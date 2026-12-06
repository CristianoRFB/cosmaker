import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
if (process.env.GCLOUD_PROJECT !== 'demo-cosmaker' || process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:18080') throw Error('Local demo-cosmaker only.');
const require = createRequire(new URL('../../functions/package.json',import.meta.url));
const {createPublicQuoteRequest} = require('./lib/public/tenant.js');
const {getFirestore} = require('firebase-admin/firestore');
const db = getFirestore();

test('Dogstar production guard fails closed without App Check and limits new attempts without charging retries',async () => {
  const slugRef = db.doc('publicAtelierSlugs/dogstar-cap');
  assert.equal((await slugRef.get()).exists,false,'Never replace an existing synthetic tenant');
  const id = 'dogstar-security-'+randomUUID();
  const priorEmulator=process.env.FUNCTIONS_EMULATOR, priorSalt=process.env.COSMAKER_PUBLIC_INTAKE_RATE_SALT;
  delete process.env.FUNCTIONS_EMULATOR;
  delete process.env.COSMAKER_PUBLIC_INTAKE_RATE_SALT;
  const data = {tenantSlug:'dogstar-cap',submissionKey:randomUUID(),references:[],input:{name:'Synthetic client',email:'test@example.invalid',category:'custom_cap',urgency:'normal',desiredDeliveryDate:'2027-12-15',capCustomization:{model:'Épica',capColor:'Jeans',frontArtwork:'Synthetic embroidery',quantity:1}}};
  const invoke = (next=data,app=undefined) => createPublicQuoteRequest.run({data:next,app,rawRequest:{ip:'192.0.2.1'}});
  try {
    await db.doc('ateliers/'+id).set({active:true});
    await db.doc('publicAteliers/'+id).set({slug:'dogstar-cap',published:true,quoteRequestsEnabled:true,businessType:'caps',name:'Synthetic Dogstar'});
    await slugRef.create({slug:'dogstar-cap',atelierId:id});
    await assert.rejects(invoke(),e=>e.code==='failed-precondition');
    await assert.rejects(invoke(data,{appId:'synthetic-app'}),e=>e.code==='failed-precondition');
    process.env.COSMAKER_PUBLIC_INTAKE_RATE_SALT=randomUUID();
    const app={appId:'synthetic-app'};
    const first=await invoke(data,app);
    for(let i=0;i<6;i++) assert.equal((await invoke(data,app)).requestId,first.requestId);
    for(let i=0;i<4;i++) await invoke({...data,submissionKey:randomUUID()},app);
    await assert.rejects(invoke({...data,submissionKey:randomUUID()},app),e=>e.code==='resource-exhausted');
    assert.equal((await db.collection('ateliers/'+id+'/quoteRequests').get()).size,5);
    const limits=await db.collection('ateliers/'+id+'/publicIntakeLimits').get();
    assert.equal(limits.size,1);
    assert.equal(limits.docs[0].id.length,64);
    assert.deepEqual(Object.keys(limits.docs[0].data()).sort(),['count','startedAt']);
  }finally{
    await db.recursiveDelete(db.doc('ateliers/'+id));
    await db.doc('publicAteliers/'+id).delete();await slugRef.delete();
    if(priorEmulator===undefined) delete process.env.FUNCTIONS_EMULATOR; else process.env.FUNCTIONS_EMULATOR=priorEmulator;
    if(priorSalt===undefined) delete process.env.COSMAKER_PUBLIC_INTAKE_RATE_SALT; else process.env.COSMAKER_PUBLIC_INTAKE_RATE_SALT=priorSalt;
  }
});
