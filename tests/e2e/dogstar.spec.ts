import {test,expect,type Page,type FrameLocator,type TestInfo} from '@playwright/test';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {readFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {initializeApp,deleteApp} from 'firebase/app';
import {getAuth,connectAuthEmulator,signInWithEmailAndPassword} from 'firebase/auth';
import {getFunctions,connectFunctionsEmulator,httpsCallable} from 'firebase/functions';
const requireAdmin=createRequire(resolve('functions/package.json'));
const {initializeApp:adminApp}=requireAdmin('firebase-admin/app');
const {getFirestore}=requireAdmin('firebase-admin/firestore');
if(process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18080'||process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:19099'||!process.env.COSMAKER_PREVIEW_PASSWORD)throw Error('Dogstar QA needs synthetic emulators');
const admin=adminApp({projectId:'demo-cosmaker'},'dogstar-qa-'+randomUUID());
const db=getFirestore(admin);
const root='ateliers/atelier-dogstar-preview';
test.use({hasTouch:true,screenshot:'off',trace:'off'});
test.afterAll(async()=>{await admin.delete();});
const qaWidths=[320,360,390,768,1024,1440,1920] as const;
async function captureResponsive(page:Page,info:TestInfo,label:string,width:number,frame?:FrameLocator){
  await page.setViewportSize({width,height:900});
  await page.evaluate(async()=>{await document.fonts.ready;});
  if(frame)await frame.locator('html').evaluate(async el=>{await el.ownerDocument.fonts.ready;});
  const pageGeometry=await page.locator('html').evaluate(el=>({width:innerWidth,scrollWidth:el.scrollWidth}));
  const frameGeometry=frame?await frame.locator('html').evaluate(el=>({width:innerWidth,scrollWidth:el.scrollWidth})):null;
  expect(pageGeometry.scrollWidth,label+' page overflow at '+width).toBeLessThanOrEqual(pageGeometry.width+1);
  if(frameGeometry)expect(frameGeometry.scrollWidth,label+' frame overflow at '+width).toBeLessThanOrEqual(frameGeometry.width+1);
  // Capture local only; never publish reference images. Hashes and dimensions are
  // diagnostic evidence, not a claim that anyone inspected the pixels.
  const viewport=await page.screenshot({path:info.outputPath(label+'-'+width+'-viewport.png'),animations:'disabled'});
  const full=await page.screenshot({path:info.outputPath(label+'-'+width+'-full.png'),fullPage:true,animations:'disabled'});
  console.log('DOGSTAR_RESPONSIVE_CAPTURE '+JSON.stringify({label,width,height:900,pageGeometry,frameGeometry,viewportSha256:createHash('sha256').update(viewport).digest('hex'),fullSha256:createHash('sha256').update(full).digest('hex'),pixelReview:'NOT_RUN'}));
}

test('Loja > Studio Jeans > confirmed protocol > separate authorized session > real workflow persists',async({page,browser},info)=>{
  test.setTimeout(240000);
  await page.goto('/dogstar-cap-preview');
  const studio=page.frameLocator('iframe[title="Vitrine e personalizador Dogstar Cap"]');
  await expect(studio.getByRole('button',{name:'Produção — acesso da equipe'})).toBeVisible();
  const manifest=await readFile('tests/fixtures/dogstar-assets.sha256','utf8');
  for(const line of manifest.trim().split(/\r?\n/)){
    const [hash,path]=line.split('  ');const filename=path.split('/').pop();
    const response=await page.request.get('/dogstar-storefront/assets/'+filename);
    expect(response.ok()).toBe(true);expect(createHash('sha256').update(await response.body()).digest('hex')).toBe(hash);
  }
  for(const width of qaWidths)await captureResponsive(page,info,'loja',width,studio);
  await page.setViewportSize({width:390,height:900});
  await studio.locator('[data-action="custom"]:visible').first().click();
  await studio.getByRole('button',{name:'Selecionar Jeans',exact:true}).click();
  await expect(studio.locator('#previewColor')).toHaveText('Jeans');
  for(const [side,label] of [['front','Frente'],['back','Parte de trás'],['top','Cima e aba']]){
    await studio.getByRole('button',{name:label,exact:true}).click();
    await expect(studio.locator('#capPreview')).toHaveAttribute('data-side',side);
    await expect(studio.locator('#capPreview [fill="#56779A"]').first()).toBeAttached();
    for(const width of qaWidths)await captureResponsive(page,info,'studio-'+side,width,studio);
    await page.setViewportSize({width:390,height:900});
  }
  await studio.getByRole('button',{name:'Selecionar Jeans',exact:true}).focus();
  await expect(studio.getByRole('button',{name:'Selecionar Jeans',exact:true})).toBeFocused();
  await page.keyboard.press('Space');
  await expect(studio.getByRole('button',{name:'Selecionar Jeans',exact:true})).toHaveAttribute('aria-pressed','true');
  await studio.locator('#note').fill('Bordado sintético para teste automatizado');
  await studio.locator('#backNote').fill('Verso sintético sem dados pessoais');
  await studio.getByRole('button',{name:'Continuar para o briefing'}).click();
  await expect(page.getByRole('heading',{name:'Finalize sua solicitação'})).toBeVisible();
  await expect(page.locator('#capColor')).toHaveValue('Jeans');
  await expect(page.locator('#referenceFiles')).toHaveCount(0);
  await page.locator('#name').fill('Cliente sintético QA');await page.locator('#email').fill('dogstar-qa@example.invalid');
  await page.locator('#desiredDeliveryDate').fill(new Date(Date.now()+60*86400000).toISOString().slice(0,10));
  await page.getByRole('button',{name:'Enviar solicitação de orçamento'}).dblclick();
  await expect(page).toHaveURL(/orcamento\/sucesso\?protocolo=/);
  await expect(page.getByText('Solicitação registrada',{exact:true})).toBeVisible();
  const protocol=new URL(page.url()).searchParams.get('protocolo')!;
  const saved=await db.doc(root+'/quoteRequests/'+protocol).get();expect(saved.exists).toBe(true);expect(saved.data().capCustomization.capColor).toBe('Jeans');
  expect((await db.collection(root+'/quoteRequests').where('email','==','dogstar-qa@example.invalid').get()).size).toBe(1);
  // Reload retains the reference, but cannot certify the URL value without a server response.
  await page.reload();
  await expect(page.getByText('Protocolo informado',{exact:true})).toBeVisible();
  await expect(page.getByText(protocol,{exact:true})).toBeVisible();
  await expect(page.getByText('Solicitação registrada',{exact:true})).toHaveCount(0);
  await page.goto('/dogstar-cap-preview/orcamento/sucesso?protocolo=synthetic-not-a-receipt');
  await expect(page.getByText('Protocolo informado',{exact:true})).toBeVisible();
  await expect(page.getByText('Solicitação registrada',{exact:true})).toHaveCount(0);
  await page.goto('/dogstar-cap-preview/orcamento/sucesso?protocolo=invalid%2Fscope');
  await expect(page.getByText('Confirmação indisponível',{exact:true})).toBeVisible();
  expect((await db.collection(root+'/quoteRequests').where('email','==','dogstar-qa@example.invalid').get()).size).toBe(1);

  const staff=await browser.newContext({viewport:{width:1440,height:900}});const team=await staff.newPage();
  await team.goto('/login');await team.locator('#email').fill('dogstar-preview@cosmaker.test');await team.locator('#password').fill(process.env.COSMAKER_PREVIEW_PASSWORD!);await team.getByRole('button',{name:'Entrar',exact:true}).click();
  await expect(team).toHaveURL(/\/atelier$/);await team.goto('/atelier/dogstar');
  await expect(team.getByRole('heading',{name:'Recebido',exact:true})).toBeVisible();await expect(team.getByLabel('Cor: Jeans')).toBeVisible();
  await team.getByRole('searchbox').fill('Jeans');await expect(team.getByLabel('Cor: Jeans')).toBeVisible();
  for(const width of qaWidths)await captureResponsive(team,info,'production',width);
  await team.setViewportSize({width:1440,height:900});
  await team.getByRole('button',{name:'03 · Gestão',exact:true}).click();await expect(team.getByRole('heading',{name:/Tudo sob/})).toBeVisible();
  for(const width of qaWidths)await captureResponsive(team,info,'management',width);
  await team.setViewportSize({width:1440,height:900});

  // Use the existing authorized callable, with an actual Auth Emulator token; no manual status rewrite.
  const client=initializeApp({apiKey:'demo-api-key',projectId:'demo-cosmaker'},'dogstar-workflow-'+randomUUID());
  try{const auth=getAuth(client);connectAuthEmulator(auth,'http://127.0.0.1:19099',{disableWarnings:true});await signInWithEmailAndPassword(auth,'dogstar-preview@cosmaker.test',process.env.COSMAKER_PREVIEW_PASSWORD!);const functions=getFunctions(client);connectFunctionsEmulator(functions,'127.0.0.1',15001);
    await httpsCallable(functions,'createQuoteDraft')({atelierId:'atelier-dogstar-preview',requestId:protocol,items:[{description:'Estudo sintético sem cobrança',category:'labor',quantity:1,unitPrice:0}],urgencyFee:0,shipping:0,discount:0,depositPercentage:0,validUntil:new Date(Date.now()+30*86400000).toISOString().slice(0,10)});
  }finally{await deleteApp(client);}
  await team.reload();await expect(team.locator('[data-stage="art"]').getByLabel('Cor: Jeans')).toBeVisible();
  expect((await db.doc(root+'/quoteRequests/'+protocol).get()).data().status).toBe('under_review');
  await staff.close();
});

test('private navigation requires login and closed intake never creates a request',async({page})=>{
  test.setTimeout(90000);
  await page.goto('/dogstar-cap-preview');const frame=page.frameLocator('iframe');
  await frame.getByRole('button',{name:'Gestão — acesso da equipe'}).click();await expect(page).toHaveURL(/\/login\?next=/);
  await db.doc('publicAteliers/atelier-dogstar-preview').update({quoteRequestsEnabled:false});
  try{await page.goto('/dogstar-cap-preview');await frame.locator('[data-action="custom"]:visible').first().click();await frame.locator('#note').fill('Teste de recebimento fechado');await frame.getByRole('button',{name:'Continuar para o briefing'}).click();await expect(page.getByRole('status')).toContainText('fechado');await expect(page.getByRole('heading',{name:'Finalize sua solicitação'})).toHaveCount(0);}finally{await db.doc('publicAteliers/atelier-dogstar-preview').update({quoteRequestsEnabled:true});}
});

test('official-shaped synthetic Studio allows reference selection without submitting; closed demo stays isolated',async({page})=>{
  test.setTimeout(90000);
  await page.setViewportSize({width:390,height:900});
  const id='synthetic-dogstar-public-form',slug='dogstar-cap';
  const refs=[db.doc('ateliers/'+id),db.doc('publicAteliers/'+id),db.doc('publicAtelierSlugs/'+slug)];
  const batch=db.batch();
  batch.create(refs[0],{active:true,demoWorkspace:false,name:'Synthetic public form'});
  batch.create(refs[1],{slug,name:'Synthetic public form',businessType:'caps',published:true,quoteRequestsEnabled:true});
  batch.create(refs[2],{slug,atelierId:id});
  await batch.commit();
  try{
    await page.goto('/'+slug);
    const studio=page.frameLocator('iframe[title="Vitrine e personalizador Dogstar Cap"]');
    await studio.locator('[data-action="custom"]:visible').first().click();
    await studio.getByRole('button',{name:'Selecionar Jeans',exact:true}).click();
    await studio.locator('#note').fill('Referência sintética para briefing');
    // The sticky mobile header previously intercepted the real pointer.
    const next=studio.getByRole('button',{name:'Continuar para o briefing'});
    await expect(studio.locator('html')).toHaveAttribute('data-dogstar-view','custom');
    await expect(studio.locator('.header')).toHaveCSS('position','relative');
    await next.scrollIntoViewIfNeeded();
    expect(await next.evaluate(el=>{const r=el.getBoundingClientRect();const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return Boolean(hit&&el.contains(hit));})).toBe(true);
    await next.click();
    await expect(page.getByRole('heading',{name:'Finalize sua solicitação'})).toBeVisible();
    await expect(page.locator('#capColor')).toHaveValue('Jeans');
    const input=page.locator('#referenceFiles');
    await expect(input).toBeAttached();
    await input.setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jI1sAAAAASUVORK5CYII=','base64')});
    await expect(page.getByText('synthetic.png',{exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Remover synthetic.png',exact:true}).click();
    await expect(page.getByText('synthetic.png',{exact:true})).toHaveCount(0);
    await input.setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jI1sAAAAASUVORK5CYII=','base64')});
    await expect(page.getByText('synthetic.png',{exact:true})).toBeVisible();
    expect((await refs[0].collection('quoteRequests').get()).empty).toBe(true);
    await page.getByRole('button',{name:'Voltar ao Studio'}).click();
    await expect(studio.locator('#previewColor')).toHaveText('Jeans');
    await page.goto('/dogstar-cap-preview');
    const demo=page.frameLocator('iframe[title="Vitrine e personalizador Dogstar Cap"]');
    await demo.locator('[data-action="custom"]:visible').first().click();
    await demo.getByRole('button',{name:'Continuar para o briefing'}).click();
    await expect(page.getByRole('heading',{name:'Finalize sua solicitação'})).toBeVisible();
    await expect(page.locator('#referenceFiles')).toHaveCount(0);
  }finally{
    const cleanup=db.batch();for(const ref of refs)cleanup.delete(ref);await cleanup.commit();
  }
});
