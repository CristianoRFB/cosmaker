import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import { initializeApp as initializeClient, deleteApp } from 'firebase/app';
import { getFunctions, connectFunctionsEmulator, httpsCallable } from 'firebase/functions';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword, signOut } from 'firebase/auth';

const requireFromFunctions = createRequire(new URL('../../functions/package.json', import.meta.url));
const { initializeApp: initializeAdminApp } = requireFromFunctions('firebase-admin/app');
const { getFirestore } = requireFromFunctions('firebase-admin/firestore');
const { getAuth: getAdminAuth } = requireFromFunctions('firebase-admin/auth');
const projectId = 'demo-cosmaker';
const seed = randomUUID().slice(0, 8);
const capId = 'it-cap-' + seed;
const cosplayId = 'it-cosplay-' + seed;
const capSlug = 'cap-brand-' + seed;
const cosplaySlug = 'cosplay-brand-' + seed;

if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  throw new Error('Testes cap-intake exigem Firebase Emulator.');
}
const adminApp = initializeAdminApp({ projectId }, 'cap-tests-' + seed);
const db = getFirestore(adminApp);
const app = initializeClient({
  apiKey: 'emulator-only-key', authDomain: projectId + '.firebaseapp.com',
  projectId, appId: 'emulator-only-app',
}, 'cap-client-' + seed);
const functions = getFunctions(app, 'us-central1');
connectFunctionsEmulator(functions, process.env.FIREBASE_EMULATOR_HOST || '127.0.0.1',
  Number(process.env.COSMAKER_FUNCTIONS_EMULATOR_PORT || '15001'));

function invoke<T>(name: string, data: Record<string, unknown>) {
  return httpsCallable<Record<string, unknown>, T>(functions, name)(data).then(result => result.data);
}

const normalCap = {
  category: 'custom_cap',
  name: 'Cliente sintético',
  email: 'teste-cap@example.invalid',
  capCustomization: {
    model: 'Modelo sob encomenda',
    capColor: 'Jeans',
    frontArtwork: 'Símbolo bordado na frente',
    backArtwork: 'Frase no verso',
    quantity: 2,
  },
  desiredDeliveryDate: '2027-12-15',
  urgency: 'normal',
};

beforeAll(async () => {
  const batch = db.batch();
  for (const [id, slug, type] of [[capId, capSlug, 'caps'], [cosplayId, cosplaySlug, 'cosmaker']] as const) {
    batch.create(db.doc('ateliers/' + id), { name: 'Tenant sintético ' + type, active: true });
    batch.create(db.doc('publicAteliers/' + id), {
      slug, name: 'Tenant sintético ' + type, published: true, quoteRequestsEnabled: true, businessType: type,
    });
    batch.create(db.doc('publicAtelierSlugs/' + slug), { slug, atelierId: id });
  }
  await batch.commit();
}, 60000);

afterAll(async () => {
  await Promise.all([db.recursiveDelete(db.doc('ateliers/' + capId)),
    db.recursiveDelete(db.doc('ateliers/' + cosplayId))].map(p => p.catch(() => undefined)));
  await Promise.all([capId, cosplayId].map(id => db.doc('publicAteliers/' + id).delete()));
  await Promise.all([capSlug, cosplaySlug].map(slug => db.doc('publicAtelierSlugs/' + slug).delete()));
  await deleteApp(app);
  await adminApp.delete();
});

describe('Cap intake multi-tenant via callable real', () => {
  it('concurrent retry and lost-response replay commit only one request', async () => {
    const submissionKey = randomUUID();
    const payload = { tenantSlug: capSlug, input: normalCap, references: [], submissionKey };
    const results = await Promise.all(Array.from({length: 3}, () => invoke<{requestId:string}>('createPublicQuoteRequest', payload)));
    expect(new Set(results.map(result => result.requestId)).size).toBe(1);
    const replay = await invoke<{requestId:string}>('createPublicQuoteRequest', payload);
    expect(replay.requestId).toBe(results[0].requestId);
    await expect(invoke('createPublicQuoteRequest', {
      ...payload, input: {...normalCap, name: 'Different synthetic client'},
    })).rejects.toMatchObject({code: 'functions/already-exists'});
    const saved = await db.doc('ateliers/' + capId + '/quoteRequests/' + replay.requestId).get();
    expect(saved.data()?.name).toBe(normalCap.name);
  // Real Firestore contention retries plus Functions cold start can exceed Vitest's 5s unit-test default.
  }, 30_000);
  it('rejects a malformed idempotency key before creating records', async () => {
    await expect(invoke('createPublicQuoteRequest', {
      tenantSlug:capSlug, input:normalCap, references:[], submissionKey:'../../other-tenant',
    })).rejects.toMatchObject({code:'functions/invalid-argument'});
  });
  it('devolve apenas campos públicos e preserva businessType', async () => {
    const result = await invoke<{status:string;tenant:Record<string,unknown>}>('resolvePublicTenant', {tenantSlug:capSlug});
    expect(result.status).toBe('available');
    expect(result.tenant.businessType).toBe('caps');
    expect(result.tenant).not.toHaveProperty('atelierId');
  });
  it('grava somente no atelier do slug e salva personalização estruturada', async () => {
    const result = await invoke<{ requestId: string }>('createPublicQuoteRequest', {
      tenantSlug:capSlug, input:normalCap, references:[],
    });
    const saved = await db.doc('ateliers/' + capId + '/quoteRequests/' + result.requestId).get();
    expect(saved.exists).toBe(true);
    expect(saved.data()?.category).toBe('custom_cap');
    expect(saved.data()?.capCustomization).toMatchObject({quantity:2,capColor:'Jeans'});
    expect(saved.data()?.character).toBe('Modelo sob encomenda');
    expect((await db.doc('ateliers/' + cosplayId + '/quoteRequests/' + result.requestId).get()).exists).toBe(false);
  });
  it('preserves every legacy non-cap category, replay and tenant isolation', async () => {
    const capBefore=await db.collection('ateliers/'+capId+'/quoteRequests').get();
    const capRecords=capBefore.docs.map((doc: {id:string;data:()=>unknown})=>({id:doc.id,data:doc.data()}));
    for(const category of ['full_cosplay','wig','armor','prop','accessory','other']){
      const input={category,name:'Synthetic legacy customer',email:'legacy@example.invalid',
        character:'Synthetic character',franchise:'Synthetic franchise',
        description:'Synthetic legacy category request for isolation regression.',
        desiredDeliveryDate:'2027-12-15',urgency:'normal'};
      const submissionKey=randomUUID();
      const payload={tenantSlug:cosplaySlug,input,references:[],submissionKey};
      const created=await invoke<{requestId:string}>('createPublicQuoteRequest',payload);
      const replay=await invoke<{requestId:string}>('createPublicQuoteRequest',payload);
      expect(replay.requestId).toBe(created.requestId);
      const persisted=await db.doc('ateliers/'+cosplayId+'/quoteRequests/'+created.requestId).get();
      expect(persisted.exists).toBe(true);
      expect(persisted.data()).toMatchObject({category,character:input.character,franchise:input.franchise,description:input.description,email:input.email});
      expect(persisted.data()).not.toHaveProperty('capCustomization');
      expect((await db.doc('ateliers/'+capId+'/quoteRequests/'+created.requestId).get()).exists).toBe(false);
      await expect(invoke('createPublicQuoteRequest',{...payload,tenantSlug:capSlug})).rejects.toMatchObject({code:'functions/invalid-argument'});
    }
    const capAfter=await db.collection('ateliers/'+capId+'/quoteRequests').get();
    expect(capAfter.docs.map((doc: {id:string;data:()=>unknown})=>({id:doc.id,data:doc.data()}))).toEqual(capRecords);
  },60000);
  it('rejects ambiguous budgets and reversed event dates without mutating either tenant', async () => {
    const legacy={category:'full_cosplay',name:'Synthetic legacy customer',email:'budget@example.invalid',
      character:'Synthetic character',franchise:'Synthetic franchise',description:'Synthetic legacy budget and calendar regression.',
      desiredDeliveryDate:'2027-12-15',urgency:'normal'};
    const before=await Promise.all([capId,cosplayId].map(id=>db.collection('ateliers/'+id+'/quoteRequests').get()));
    for(const [tenantSlug,input] of [[capSlug,normalCap],[cosplaySlug,legacy]] as const){
      for(const patch of [{budgetMin:true},{budgetMax:[20]},{budgetMin:null},{budgetMax:'0x10'},{eventDate:'2027-12-14'}]){
        await expect(invoke('createPublicQuoteRequest',{tenantSlug,input:{...input,...patch},references:[],submissionKey:randomUUID()})).rejects.toMatchObject({code:'functions/invalid-argument'});
      }
    }
    const after=await Promise.all([capId,cosplayId].map(id=>db.collection('ateliers/'+id+'/quoteRequests').get()));
    for(let i=0;i<2;i++)expect(after[i].docs.map((doc: {id:string;data:()=>unknown})=>({id:doc.id,data:doc.data()}))).toEqual(before[i].docs.map((doc: {id:string;data:()=>unknown})=>({id:doc.id,data:doc.data()})));
    const accepted=await invoke<{requestId:string}>('createPublicQuoteRequest',{tenantSlug:cosplaySlug,input:{...legacy,budgetMin:'12.50',budgetMax:20,eventDate:'2027-12-15'},references:[],submissionKey:randomUUID()});
    expect((await db.doc('ateliers/'+cosplayId+'/quoteRequests/'+accepted.requestId).get()).data()).toMatchObject({budgetMin:12.5,budgetMax:20,eventDate:'2027-12-15'});
  },30000);
  it('rejeita cap em tenant cosplay e alteração maliciosa de atelierId', async () => {
    await expect(invoke('createPublicQuoteRequest', {
      tenantSlug:cosplaySlug, input:normalCap, references:[],
    })).rejects.toMatchObject({code:'functions/invalid-argument'});
    await expect(invoke('createPublicQuoteRequest', {
      tenantSlug:capSlug, atelierId:cosplayId, input:normalCap, references:[],
    })).rejects.toMatchObject({code:'functions/invalid-argument'});
    await expect(invoke('createPublicQuoteRequest', {
      tenantSlug:capSlug, input:{...normalCap,capCustomization:{...normalCap.capCustomization,atelierId:cosplayId}}, references:[],
    })).rejects.toMatchObject({code:'functions/invalid-argument'});
  });
  it('rejeita payload indevido e quantidade fora da política', async () => {
    await expect(invoke('createPublicQuoteRequest', {
      tenantSlug:capSlug,input:{...normalCap,capCustomization:{...normalCap.capCustomization,quantity:0}},references:[],
    })).rejects.toMatchObject({code:'functions/invalid-argument'});
  });
  it('recusa anexos de workspace DEMO mesmo por chamada direta', async () => {
    const demoId='it-demo-cap-'+seed, demoSlug='demo-cap-'+seed;
    try {
      await Promise.all([
        db.doc('ateliers/'+demoId).set({active:true,demoWorkspace:true}),
        db.doc('publicAteliers/'+demoId).set({slug:demoSlug,name:'Demo sintética',
          published:true,quoteRequestsEnabled:true,businessType:'caps'}),
        db.doc('publicAtelierSlugs/'+demoSlug).set({slug:demoSlug,atelierId:demoId}),
      ]);
      await expect(invoke('createPublicQuoteRequest',{
        tenantSlug:demoSlug,input:normalCap,references:[{name:'cap.png',contentType:'image/png',size:20}],
      })).rejects.toMatchObject({code:'functions/failed-precondition'});
    } finally {
      await db.recursiveDelete(db.doc('ateliers/'+demoId));
      await db.doc('publicAteliers/'+demoId).delete();
      await db.doc('publicAtelierSlugs/'+demoSlug).delete();
    }
  });
});

it('legacy Functions reject staged official Dogstar mutations and preserve other tenant intake', async () => {
  const tenant='it-closed-'+seed, root='ateliers/'+tenant, slug='dogstar-cap';
  const cfg=db.doc('dogstarPrivatePortalCutover/active'),mapping=db.doc('publicAtelierSlugs/'+slug);
  const uid='it-owner-'+seed,email=uid+'@example.invalid',password='Synthetic!'+randomUUID();
  const auth=getAuth(app);connectAuthEmulator(auth,'http://127.0.0.1:'+process.env.COSMAKER_AUTH_EMULATOR_PORT,{disableWarnings:true});
  const adminAuth=getAdminAuth(adminApp),requestId='synthetic-request',quoteId='synthetic-quote',orderId='synthetic-order',uploadId=randomUUID();
  expect((await cfg.get()).exists).toBe(false);expect((await mapping.get()).exists).toBe(false);
  await adminAuth.createUser({uid,email,password,emailVerified:true});
  try {
    await Promise.all([
      db.doc(root).set({active:true}),db.doc('publicAteliers/'+tenant).set({slug,published:true,quoteRequestsEnabled:true,businessType:'caps'}),
      mapping.set({slug,atelierId:tenant}),db.doc(root+'/members/'+uid).set({role:'owner',active:true,permissions:[]}),
      db.doc(root+'/quoteRequests/'+requestId).set({status:'new',email,category:'custom_cap'}),
      db.doc(root+'/quotes/'+quoteId).set({status:'sent',email,requestId,validUntil:'2030-01-01'}),
      db.doc(root+'/orders/'+orderId).set({status:'confirmed',email,clientId:uid}),
      db.doc(root+'/orders/'+orderId+'/productionStages/art').set({status:'in_progress',progress:10}),
      db.doc(root+'/orders/'+orderId+'/photos/'+uploadId).set({uploadStatus:'pending',uploadedBy:uid}),
      db.doc(root+'/quoteRequests/'+requestId+'/references/'+uploadId).set({uploadStatus:'pending'}),
    ]);
    await cfg.set({enabled:true,atelierId:tenant});
    await signInWithEmailAndPassword(auth,email,password);
    const deny=async(name:string,data:Record<string,unknown>)=>expect(invoke(name,data)).rejects.toMatchObject({code:'functions/failed-precondition'});
    await deny('createPublicQuoteRequest',{tenantSlug:slug,input:normalCap,references:[],submissionKey:randomUUID()});
    await deny('completePublicQuoteReferenceUpload',{tenantSlug:slug,requestId,uploadId});
    await deny('discardPublicQuoteReferenceUpload',{tenantSlug:slug,requestId,uploadId});
    await deny('respondToQuote',{atelierId:tenant,quoteId,decision:'approved'});
    await deny('publishQuote',{atelierId:tenant,quoteId});
    await deny('respondToProductionApproval',{atelierId:tenant,orderId,approvalId:'approval',decision:'approved'});
    await deny('confirmOrderDeposit',{atelierId:tenant,orderId,method:'pix'});
    await deny('updateProductionStage',{atelierId:tenant,orderId,stageId:'art',action:'progress',progress:50});
    await deny('createProductionPhotoUpload',{atelierId:tenant,orderId,stageId:'art',originalName:'photo.png',contentType:'image/png',visibleToClient:true});
    await deny('completeProductionPhotoUpload',{atelierId:tenant,orderId,photoId:uploadId});
    await deny('listProductionBoard',{atelierId:tenant});
    expect((await db.doc(root+'/quotes/'+quoteId).get()).data()?.status).toBe('sent');
    expect((await db.doc(root+'/orders/'+orderId+'/productionStages/art').get()).data()?.progress).toBe(10);
    expect((await db.doc(root+'/quoteRequests/'+requestId+'/references/'+uploadId).get()).exists).toBe(true);
    const allowed=await invoke<{requestId:string}>('createPublicQuoteRequest',{tenantSlug:capSlug,input:normalCap,references:[],submissionKey:randomUUID()});
    expect((await db.doc('ateliers/'+capId+'/quoteRequests/'+allowed.requestId).get()).exists).toBe(true);
    await mapping.delete();await db.doc('publicAteliers/'+tenant).delete();
    await deny('respondToQuote',{atelierId:tenant,quoteId,decision:'approved'});
  } finally {
    await signOut(auth);await cfg.delete();await mapping.delete();await db.doc('publicAteliers/'+tenant).delete();await db.recursiveDelete(db.doc(root));await adminAuth.deleteUser(uid);
  }
},60000);
