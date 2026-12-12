import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

const projectId = process.env.FIREBASE_PROJECT_ID || 'demo-cosmaker';
const functionsHost = process.env.FIREBASE_FUNCTIONS_EMULATOR_HOST || '127.0.0.1:5001';
const requireFromFunctions = createRequire(resolve(process.cwd(), 'functions/package.json'));
const { initializeApp } = requireFromFunctions('firebase-admin/app');
const { getFirestore } = requireFromFunctions('firebase-admin/firestore');
const { getStorage } = requireFromFunctions('firebase-admin/storage');

function assertLocalEmulators() {
  if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:18080' || process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:19099' || process.env.FIREBASE_STORAGE_EMULATOR_HOST !== '127.0.0.1:19199' || functionsHost !== '127.0.0.1:15001' || projectId !== 'demo-cosmaker') {
    throw new Error('O fluxo público multi-tenant só pode gravar dados nos emuladores locais do projeto demo-cosmaker.');
  }
}

test('resolve slugs de A e B e diferencia slug ausente, suspenso e não publicado', async ({ page, request }) => {
  assertLocalEmulators();
  test.setTimeout(90_000);
  for (const [slug, displayName] of [['aurora-cosplay', 'Ateliê Aurora Cosplay'], ['luna-cosplay', 'Ateliê Luna Cosplay']]) {
    const response = await request.post(`http://${functionsHost}/${projectId}/us-central1/resolvePublicTenant`, {
      data: { data: { tenantSlug: slug } },
    });
    expect(response.ok()).toBe(true);
    const payload = await response.json();
    const resolution = payload.result;
    expect(resolution.status).toBe('available');
    expect(resolution.tenant.name).toBe(displayName);
    expect(resolution).not.toHaveProperty('atelierId');
    expect(resolution.tenant).not.toHaveProperty('atelierId');
  }
  const unpublished = await request.post(`http://${functionsHost}/${projectId}/us-central1/resolvePublicTenant`, {
    data: { data: { tenantSlug: 'atelier-nao-publicado-teste' } },
  });
  expect((await unpublished.json()).result).toEqual({ status: 'unpublished' });
  const unpublishedIntake = await request.post(`http://${functionsHost}/${projectId}/us-central1/createPublicQuoteRequest`, {
    data: { data: {
      tenantSlug: 'atelier-nao-publicado-teste', references: [],
      input: {
        name: 'Cliente de teste', email: 'unpublished@example.com', character: 'Personagem de teste', franchise: 'Obra de teste',
        category: 'full_cosplay', description: 'Uma solicitação detalhada suficiente para validar que o intake permanece fechado.',
        desiredDeliveryDate: '2027-12-01', urgency: 'normal',
      },
    } },
  });
  expect(unpublishedIntake.ok()).toBe(false);
  await page.goto('/aurora-cosplay', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('h1')).toContainText('Ateliê Aurora Cosplay', { timeout: 20_000 });
  await page.goto('/luna-cosplay', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('h1')).toContainText('Ateliê Luna Cosplay', { timeout: 20_000 });
  await page.goto('/slug-inexistente-teste', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Ateliê não encontrado' })).toBeVisible();
  await page.goto('/atelier-suspenso-teste', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Ateliê temporariamente indisponível' })).toBeVisible();
  await page.goto('/atelier-nao-publicado-teste', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Página ainda não publicada' })).toBeVisible();
});

test('intake e upload A × B permanecem no tenant resolvido e rejeitam atelierId adulterado', async ({ page, request }) => {
  test.setTimeout(180_000);
  assertLocalEmulators();
  const app = initializeApp({ projectId, storageBucket: `${projectId}.appspot.com` }, `public-tenant-e2e-${Date.now()}`);
  const db = getFirestore(app);
  const bucket = getStorage(app).bucket();
  const fixture = await readFile(resolve(process.cwd(), 'tests/fixtures/production-progress.png'));

  async function submitRequest(slug: string, label: string, upload: boolean) {
    const unique = `${Date.now()}-${label}`;
    await page.goto(`/${slug}/orcamento`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Solicite um orçamento' })).toBeVisible();
    const submit = page.getByRole('button', { name: 'Enviar solicitação' });
    await expect(submit).toBeEnabled({ timeout: 20_000 });
    await page.getByRole('textbox', { name: 'Personagem', exact: true }).fill(`Personagem ${label}`);
    await page.getByLabel('Obra ou franquia').fill(`Obra ${label}`);
    await page.getByLabel('Categoria do projeto').selectOption('full_cosplay');
    await page.locator('#description').fill('Solicitação de teste detalhada para validar o isolamento multi-tenant público.');
    await page.getByLabel('Data de entrega desejada').fill('2027-12-01');
    await page.getByLabel('Seu nome').fill(`Cliente ${label}`);
    await page.getByLabel('E-mail').fill('invalid-email');
    await submit.click();
    await expect(page.locator('#email-error')).toBeVisible();
    await expect(page.locator('#email')).toHaveAttribute('aria-invalid','true');
    await expect(page.locator('#email')).toHaveAttribute('aria-describedby','email-error');
    await expect(page.locator('#email')).toBeFocused();
    await page.getByLabel('E-mail').fill(`cliente-${unique}@example.com`);
    if (upload) {
      await page.locator('input[type="file"]').setInputFiles({ name: 'referencia.png', mimeType: 'image/png', buffer: fixture });
      await expect(page.getByText('referencia.png')).toBeVisible();
    }
    let lostId = '';
    const attempts: string[] = [];
    const confirmations: Array<{requestId:string;uploadId:string}> = [];
    let validatedAt: number | undefined;
    const completeCallable = 'http://' + functionsHost + '/' + projectId + '/us-central1/completePublicQuoteReferenceUpload';
    if (label === 'B') {
      await page.route(completeCallable, async route => {
        if (route.request().method() !== 'POST') { await route.continue(); return; }
        const body = route.request().postDataJSON().data;
        expect(body.tenantSlug).toBe(slug);
        confirmations.push({requestId:body.requestId,uploadId:body.uploadId});
        if (confirmations.length <= 2) {
          const response=await route.fetch();
          expect(response.ok()).toBe(true);
          expect((await response.json()).result).toEqual({uploadId:body.uploadId,ready:true});
          const saved=await db.doc('ateliers/atelier-luna/quoteRequests/'+body.requestId+'/references/'+body.uploadId).get();
          expect(saved.data()?.uploadStatus).toBe('ready');
          const timestamp=saved.data()?.validatedAt.toMillis();
          expect(timestamp).toBeGreaterThan(0);
          if (confirmations.length === 1) validatedAt=timestamp;
          else expect(timestamp).toBe(validatedAt);
          await route.abort('failed');
        } else await route.continue();
      });
    }
    const callable = 'http://' + functionsHost + '/' + projectId + '/us-central1/createPublicQuoteRequest';
    if (label === 'B') {
      await page.route(callable,async route=>{
        if(route.request().method()==='POST')attempts.push(route.request().postDataJSON().data.submissionKey);
        await route.continue();
      });
    }
    if (label === 'A') {
      await page.route(callable, async route => {
        if (route.request().method() !== 'POST') { await route.continue(); return; }
        const body = route.request().postDataJSON().data;
        expect(body.tenantSlug).toBe(slug);
        expect(body.submissionKey).toMatch(/^[0-9a-f-]{36}$/i);
        attempts.push(body.submissionKey);
        if (attempts.length === 1) {
          const response = await route.fetch();
          expect(response.ok()).toBe(true);
          lostId = (await response.json()).result.requestId;
          expect(lostId).toBeTruthy();
          await route.abort('failed');
        } else await route.continue();
      });
      // Two submissions in the same task, before React can render disabled.
      await page.locator('form').evaluate(form => {
        for (let i = 0; i < 2; i++) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      await expect(page.getByRole('alert').filter({hasText:'Não foi possível confirmar o envio. Tente novamente com os mesmos dados e arquivos.'})).toBeVisible();
      await expect(submit).toBeEnabled();
      expect(attempts).toHaveLength(1);
      const committed = await db.collection('ateliers/atelier-aurora/quoteRequests').where('email', '==', `cliente-${unique}@example.com`.toLowerCase()).get();
      expect(committed.size).toBe(1);
      expect(committed.docs[0].id).toBe(lostId);
      expect((await committed.docs[0].ref.collection('references').get()).size).toBe(1);
      // Reconstruct the same request after navigation, first proving changed input cannot replace its unresolved identity.
      const stored=await page.evaluate(slug=>sessionStorage.getItem('cosmaker:legacy-public-attempt:'+slug),slug);
      expect(stored).toBeTruthy();
      await page.reload({waitUntil:'domcontentloaded'});
      await expect(submit).toBeEnabled({timeout:20000});
      await page.getByRole('textbox',{name:'Personagem',exact:true}).fill(`Personagem ${label}`);
      await page.getByLabel('Obra ou franquia').fill(`Obra ${label}`);
      await page.getByLabel('Categoria do projeto').selectOption('full_cosplay');
      await page.locator('#description').fill('Alteração sintética não autorizada da tentativa pendente.');
      await page.getByLabel('Data de entrega desejada').fill('2027-12-01');
      await page.getByLabel('Seu nome').fill(`Cliente ${label}`);
      await page.getByLabel('E-mail').fill(`cliente-${unique}@example.com`);
      await page.locator('input[type="file"]').setInputFiles({name:'referencia.png',mimeType:'image/png',buffer:fixture});
      await submit.click();
      await expect(page.getByRole('alert').filter({hasText:'Existe um envio sem confirmação.'})).toBeVisible();
      await expect(submit).toBeEnabled();
      expect(attempts).toHaveLength(1);
      expect(await page.evaluate(slug=>sessionStorage.getItem('cosmaker:legacy-public-attempt:'+slug),slug)).toBe(stored);
      expect((await committed.docs[0].ref.get()).data()).toEqual(committed.docs[0].data());
      await page.locator('#description').fill('Solicitação de teste detalhada para validar o isolamento multi-tenant público.');
    }
    await submit.click();
    if (label === 'B') {
      await expect(page.getByRole('alert').filter({hasText:'Não foi possível confirmar o envio. Tente novamente com os mesmos dados e arquivos.'})).toBeVisible();
      await expect(submit).toBeEnabled();
      expect(confirmations).toHaveLength(2);
      expect(attempts).toHaveLength(1);
      const {requestId,uploadId}=confirmations[0];
      const saved=await db.doc('ateliers/atelier-luna/quoteRequests/'+requestId+'/references/'+uploadId).get();
      expect(saved.data()?.uploadStatus).toBe('ready');
      expect(saved.data()?.validatedAt.toMillis()).toBe(validatedAt);
      expect((await bucket.file(saved.data()?.storagePath).exists())[0]).toBe(true);
      await submit.click();
    }
    await expect(page.getByText('Solicitação registrada', { exact: true })).toBeVisible({ timeout: 60_000 });
    if (label === 'A') {
      expect(attempts).toHaveLength(2);
      expect(attempts[0]).toBe(attempts[1]);
      expect(new URL(page.url()).searchParams.get('protocolo')).toBe(lostId);
      const committed = await db.collection('ateliers/atelier-aurora/quoteRequests').where('email', '==', `cliente-${unique}@example.com`.toLowerCase()).get();
      expect(committed.size).toBe(1);
      expect((await committed.docs[0].ref.collection('references').get()).size).toBe(1);
      await page.unroute(callable);
      console.log('LEGACY_PUBLIC_LOST_CREATE_REPLY_PASS ' + JSON.stringify({ requests: 1, references: 1, sameAttempt: true, duplicateBlocked: true, scope: 'CREATE_REPLY_ONLY' }));
      console.log('LEGACY_RELOAD_ATTEMPT_PROTECTED_PASS '+JSON.stringify({changedBlocked:true,sameAttempt:true,sameProtocol:true,oneRequest:true}));
    }
    if (label === 'B') {
      expect(confirmations).toHaveLength(3);
      expect(confirmations[1]).toEqual(confirmations[0]);
      expect(confirmations[2]).toEqual(confirmations[0]);
      expect(attempts).toHaveLength(2);
      expect(attempts[0]).toBe(attempts[1]);
      expect((await db.collection('ateliers/atelier-luna/quoteRequests').where('email','==',`cliente-${unique}@example.com`.toLowerCase()).get()).size).toBe(1);
      const {requestId,uploadId}=confirmations[0];
      const ref=await db.doc('ateliers/atelier-luna/quoteRequests/'+requestId+'/references/'+uploadId).get();
      expect(ref.data()?.uploadStatus).toBe('ready');
      expect(ref.data()?.validatedAt.toMillis()).toBe(validatedAt);
      expect((await bucket.file(ref.data()?.storagePath).exists())[0]).toBe(true);
      await page.unroute(completeCallable);
      await page.unroute(callable);
      console.log('LEGACY_PUBLIC_LOST_COMPLETE_REPLY_PASS '+JSON.stringify({sameReference:true,ready:true,validatedAtUnchanged:true,confirmations:3}));
      console.log('LEGACY_PUBLIC_MULTIPLE_LOST_COMPLETE_REPLIES_PASS '+JSON.stringify({lost:2,sameAttempt:true,sameReference:true,ready:true,validatedAtUnchanged:true}));
    }
    const protocol = new URL(page.url()).searchParams.get('protocolo');
    expect(protocol).toBeTruthy();
    return { requestId: protocol!, email: `cliente-${unique}@example.com`.toLowerCase() };
  }

  try {
    const requestA = await submitRequest('aurora-cosplay', 'A', true);
    const requestARef = db.doc(`ateliers/atelier-aurora/quoteRequests/${requestA.requestId}`);
    const savedA = await requestARef.get();
    expect(savedA.exists).toBe(true);
    expect(savedA.data()?.email).toBe(requestA.email);
    expect(savedA.data()).not.toHaveProperty('atelierId');
    expect((await db.doc(`ateliers/atelier-luna/quoteRequests/${requestA.requestId}`).get()).exists).toBe(false);
    const refsA = await requestARef.collection('references').get();
    expect(refsA.size).toBe(1);
    const referenceA = refsA.docs[0].data();
    expect(referenceA.uploadStatus).toBe('ready');
    expect(referenceA.storagePath).toMatch(/^ateliers\/atelier-aurora\/quoteRequests\//);
    expect(referenceA.storagePath).not.toContain('atelier-luna');
    expect((await bucket.file(referenceA.storagePath).exists())[0]).toBe(true);
    expect((await bucket.file(referenceA.storagePath.replace('atelier-aurora', 'atelier-luna')).exists())[0]).toBe(false);

    const requestB = await submitRequest('luna-cosplay', 'B', true);
    const requestBRef = db.doc(`ateliers/atelier-luna/quoteRequests/${requestB.requestId}`);
    expect((await requestBRef.get()).data()?.email).toBe(requestB.email);
    expect((await db.doc(`ateliers/atelier-aurora/quoteRequests/${requestB.requestId}`).get()).exists).toBe(false);
    const refsB=await requestBRef.collection('references').get();
    expect(refsB.size).toBe(1);
    const referenceB = refsB.docs[0].data();
    expect(referenceB.uploadStatus).toBe('ready');
    expect(referenceB.storagePath).toMatch(/^ateliers\/atelier-luna\/quoteRequests\//);
    expect((await bucket.file(referenceB.storagePath).exists())[0]).toBe(true);
    expect((await bucket.file(referenceB.storagePath.replace('atelier-luna','atelier-aurora')).exists())[0]).toBe(false);
    const beforeA=(await requestARef.get()).data(),beforeB=(await requestBRef.get()).data();
    const countA=(await db.collection('ateliers/atelier-aurora/quoteRequests').get()).size,countB=(await db.collection('ateliers/atelier-luna/quoteRequests').get()).size;

    const forged = await request.post(`http://${functionsHost}/${projectId}/us-central1/createPublicQuoteRequest`, {
      data: { data: { tenantSlug: 'aurora-cosplay', atelierId: 'atelier-luna', input: {}, references: [] } },
    });
    expect(forged.ok()).toBe(false);
    expect((await requestARef.get()).data()).toEqual(beforeA);
    expect((await requestBRef.get()).data()).toEqual(beforeB);
    expect((await db.collection('ateliers/atelier-aurora/quoteRequests').get()).size).toBe(countA);
    expect((await db.collection('ateliers/atelier-luna/quoteRequests').get()).size).toBe(countB);
    console.log('PUBLIC_TENANT_AB_REGRESSION_PASS '+JSON.stringify({tenants:2,requests:2,uploads:2,forgedDenied:true,unchanged:true}));
    expect((await db.collection('ateliers/atelier-luna/quoteRequests').get()).docs.some((entry: { id: string }) => entry.id === requestA.requestId)).toBe(false);
  } finally {
    await app.delete();
  }
});

test('legacy attachment complete/discard contention keeps document and object consistent', async ({ request }) => {
  assertLocalEmulators();
  test.setTimeout(120_000);
  const app=initializeApp({projectId,storageBucket:projectId+'.appspot.com'},'legacy-reference-race-'+Date.now());
  const db=getFirestore(app),bucket=getStorage(app).bucket();
  const bytes=await readFile(resolve(process.cwd(),'tests/fixtures/production-progress.png'));
  const invalid=Buffer.alloc(bytes.length,0);
  const endpoint=(name:string)=>'http://'+functionsHost+'/'+projectId+'/us-central1/'+name;
  const invoke=(name:string,data:Record<string,unknown>)=>request.post(endpoint(name),{data:{data}});
  const slug='aurora-cosplay', tenant='atelier-aurora';
  const input={name:'Synthetic race fixture',email:'race-'+Date.now()+'@example.invalid',character:'Synthetic character',franchise:'Synthetic franchise',category:'full_cosplay',description:'Synthetic reference contention fixture, not a real request.',desiredDeliveryDate:'2027-12-15',urgency:'normal'};
  try {
    const created=await invoke('createPublicQuoteRequest',{tenantSlug:slug,input,references:Array.from({length:5},(_,i)=>({name:'fixture-'+i+'.png',contentType:'image/png',size:bytes.length}))});
    expect(created.ok()).toBe(true);
    const {requestId,references}=(await created.json()).result;
    expect(references).toHaveLength(5);
    for(const [i,reference] of references.entries())await bucket.file(reference.storagePath).save(i===4?invalid:bytes,{contentType:'image/png'});
    const params=(i:number,tenantSlug=slug)=>({tenantSlug,requestId,uploadId:references[i].uploadId});
    const doc=(i:number)=>db.doc('ateliers/'+tenant+'/quoteRequests/'+requestId+'/references/'+references[i].uploadId);
    const file=(i:number)=>bucket.file(references[i].storagePath);
    const complete=(i:number)=>invoke('completePublicQuoteReferenceUpload',params(i));
    const discard=(i:number)=>invoke('discardPublicQuoteReferenceUpload',params(i));
    // Ready wins: neither discard nor foreign tenant may remove a valid object.
    expect((await complete(0)).ok()).toBe(true);
    const ready=(await doc(0).get()).data();
    expect(ready?.uploadStatus).toBe('ready');
    expect((await (await discard(0)).json()).result).toEqual({discarded:false});
    const foreign=await invoke('discardPublicQuoteReferenceUpload',params(0,'luna-cosplay'));
    expect((await foreign.json()).result).toEqual({discarded:false});
    expect((await doc(0).get()).data()).toEqual(ready);
    expect((await file(0).exists())[0]).toBe(true);
    // Discard wins: subsequent completion cannot create a ready receipt.
    expect((await (await discard(1)).json()).result).toEqual({discarded:true});
    expect((await complete(1)).ok()).toBe(false);
    expect((await doc(1).get()).exists).toBe(false);
    expect((await file(1).exists())[0]).toBe(false);
    // Simulate a late in-flight object arrival AFTER the original reference deletion.
    const receipt=db.doc('ateliers/'+tenant+'/quoteRequests/'+requestId+'/legacyReferenceDiscards/'+references[1].uploadId);
    const originalReceipt=(await receipt.get()).data();
    expect(originalReceipt).toMatchObject({kind:'legacy-reference-discard-v1',storagePath:references[1].storagePath});
    await file(1).save(bytes,{contentType:'image/png'});
    expect((await file(1).exists())[0]).toBe(true);
    expect((await (await invoke('discardPublicQuoteReferenceUpload',params(1,'luna-cosplay'))).json()).result).toEqual({discarded:false});
    expect((await file(1).exists())[0]).toBe(true);
    expect((await complete(1)).ok()).toBe(false);
    expect((await (await discard(1)).json()).result).toEqual({discarded:true});
    expect((await file(1).exists())[0]).toBe(false);
    expect((await doc(1).get()).exists).toBe(false);
    expect((await receipt.get()).data()).toEqual(originalReceipt);
    expect((await (await discard(1)).json()).result).toEqual({discarded:true});
    expect((await receipt.get()).data()).toEqual(originalReceipt);
    expect((await file(0).exists())[0]).toBe(true);
    expect((await doc(0).get()).data()).toEqual(ready);
    console.log('LEGACY_LATE_ORPHAN_RETRY_PASS '+JSON.stringify({lateObjectRemoved:true,receiptUnchanged:true,foreignDenied:true,readyProtected:true}));
    // Maintenance can recover another late arrival without the client's participation.
    await file(1).save(bytes,{contentType:'image/png'});
    const sweepArgs=['scripts/sweep-legacy-reference-discards.mjs','--atelier-id='+tenant,'--tenant-slug='+slug,'--request-id='+requestId];
    const sweep=(...args:string[])=>JSON.parse(execFileSync(process.execPath,[...sweepArgs,...args],{encoding:'utf8',timeout:40000}).trim().split('\n').at(-1)!);
    expect(sweep()).toMatchObject({mode:'plan',scanned:1,candidates:1,cleaned:0});
    expect((await file(1).exists())[0]).toBe(true);
    expect(()=>execFileSync(process.execPath,sweepArgs.map(arg=>arg.startsWith('--tenant-slug=')?'--tenant-slug=luna-cosplay':arg),{stdio:'pipe',timeout:40000})).toThrow();
    expect((await file(1).exists())[0]).toBe(true);
    expect(sweep('--mode=apply')).toMatchObject({mode:'apply',scanned:1,candidates:1,cleaned:1});
    expect((await file(1).exists())[0]).toBe(false);
    expect(sweep('--mode=apply')).toMatchObject({mode:'apply',scanned:1,candidates:0,cleaned:0});
    expect((await receipt.get()).data()).toEqual(originalReceipt);
    expect((await doc(0).get()).data()).toEqual(ready);
    expect((await file(0).exists())[0]).toBe(true);
    console.log('LEGACY_BOUNDED_ORPHAN_SWEEP_PASS '+JSON.stringify({planReadOnly:true,applyRemoved:true,replayNoop:true,foreignDenied:true,readyProtected:true}));
    // Real concurrent HTTP operations: exactly one terminal state is consistent.
    const [completed,discarded]=await Promise.all([complete(2),discard(2)]);
    expect(discarded.ok()).toBe(true);
    const removed=(await discarded.json()).result.discarded;
    const record=await doc(2).get(),exists=(await file(2).exists())[0];
    if(removed){expect(completed.ok()).toBe(false);expect(record.exists).toBe(false);expect(exists).toBe(false);}
    else{expect(completed.ok()).toBe(true);expect(record.data()?.uploadStatus).toBe('ready');expect(exists).toBe(true);}
    // Recover an interrupted cleanup claim (synthetic admin fixture).
    await doc(3).update({uploadStatus:'rejected',legacyDiscardPending:true});
    expect((await complete(3)).ok()).toBe(false);
    expect((await (await discard(3)).json()).result).toEqual({discarded:true});
    expect((await doc(3).get()).exists).toBe(false);
    expect((await file(3).exists())[0]).toBe(false);
    // Invalid content uses the same irreversible cleanup path.
    expect((await complete(4)).ok()).toBe(false);
    expect((await doc(4).get()).exists).toBe(false);
    expect((await file(4).exists())[0]).toBe(false);
    console.log('LEGACY_REFERENCE_CONTENTION_PASS '+JSON.stringify({readyProtected:true,discardProtected:true,parallelConsistent:true,resume:true,invalidRemoved:true,foreignDenied:true}));
    const reviewResponse=await invoke('createPublicQuoteRequest',{tenantSlug:slug,input:{...input,email:'review-'+Date.now()+'@example.invalid'},references:[{name:'ready.png',contentType:'image/png',size:bytes.length},{name:'pending.png',contentType:'image/png',size:bytes.length}]});
    expect(reviewResponse.ok()).toBe(true);
    const review=(await reviewResponse.json()).result;
    const reviewRoot=db.doc('ateliers/'+tenant+'/quoteRequests/'+review.requestId);
    const reviewParams=(i:number)=>({tenantSlug:slug,requestId:review.requestId,uploadId:review.references[i].uploadId});
    const reviewDoc=(i:number)=>reviewRoot.collection('references').doc(review.references[i].uploadId);
    for(const reference of review.references)await bucket.file(reference.storagePath).save(bytes,{contentType:'image/png'});
    expect((await invoke('completePublicQuoteReferenceUpload',reviewParams(0))).ok()).toBe(true);
    const readyBefore=(await reviewDoc(0).get()).data(),pendingBefore=(await reviewDoc(1).get()).data();
    await reviewRoot.update({status:'under_review'});
    const requestBefore=(await reviewRoot.get()).data();
    const replay=await invoke('completePublicQuoteReferenceUpload',reviewParams(0));
    expect(replay.ok()).toBe(true);
    expect((await replay.json()).result).toEqual({uploadId:review.references[0].uploadId,ready:true});
    expect((await invoke('completePublicQuoteReferenceUpload',reviewParams(1))).ok()).toBe(false);
    expect((await reviewDoc(0).get()).data()).toEqual(readyBefore);
    expect((await reviewDoc(1).get()).data()).toEqual(pendingBefore);
    expect((await reviewRoot.get()).data()).toEqual(requestBefore);
    expect((await bucket.file(review.references[0].storagePath).exists())[0]).toBe(true);
    expect((await bucket.file(review.references[1].storagePath).exists())[0]).toBe(true);
    console.log('LEGACY_READY_RECEIPT_AFTER_REVIEW_PASS '+JSON.stringify({readyUnchanged:true,pendingDenied:true,briefingUnchanged:true}));
  } finally {await app.delete();}
});
