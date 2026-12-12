import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

if (process.env.GCLOUD_PROJECT !== 'demo-cosmaker' || !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST || '')) {
  throw Error('Run only against local Firestore Emulator, project demo-cosmaker.');
}
const require = createRequire(new URL('../../functions/package.json', import.meta.url));
const { getFirestore } = require('firebase-admin/firestore');
const { createPublicQuoteRequest } = require('./lib/public/tenant.js');
const db = getFirestore();
const nonce = randomUUID().slice(0, 8);
const slug = 'idempotency-' + nonce;
const atelierId = 'idempotency-' + nonce;
const input = { name:'Synthetic client', email:'synthetic@example.invalid', category:'custom_cap',
  capCustomization:{model:'Ultimate',capColor:'Jeans',frontArtwork:'Synthetic embroidered symbol',backArtwork:'Plain back',quantity:1},
  desiredDeliveryDate:'2027-12-15',urgency:'normal' };
const invoke = data => createPublicQuoteRequest.run({data});

test('one committed request across concurrent retries, lost response, and replay; reject key conflicts', async () => {
  try {
    await db.doc('ateliers/' + atelierId).set({active:true});
    await db.doc('publicAteliers/' + atelierId).set({slug,name:'Synthetic brand',businessType:'caps',published:true,quoteRequestsEnabled:true});
    await db.doc('publicAtelierSlugs/' + slug).set({slug,atelierId});
    const payload = {tenantSlug:slug,input,references:[],submissionKey:randomUUID()};
    const concurrent = await Promise.all([invoke(payload),invoke(payload),invoke(payload)]);
    assert.equal(new Set(concurrent.map(r => r.requestId)).size, 1, 'concurrent retries must share one confirmed protocol');
    assert.equal((await invoke(payload)).requestId, concurrent[0].requestId);
    assert.equal((await db.collection('ateliers/' + atelierId + '/quoteRequests').get()).size, 1);
    await assert.rejects(invoke({...payload,input:{...input,name:'Changed client'}}), e => e.code === 'already-exists');
    await assert.rejects(invoke({...payload,submissionKey:'../another-tenant'}), e => e.code === 'invalid-argument');
    await db.doc('publicAteliers/' + atelierId).update({quoteRequestsEnabled:false});
    await assert.rejects(invoke({...payload,submissionKey:randomUUID()}), e => e.code === 'failed-precondition');
    assert.equal((await db.collection('ateliers/' + atelierId + '/quoteRequests').get()).size, 1);
  } finally {
    await db.recursiveDelete(db.doc('ateliers/' + atelierId));
    await db.doc('publicAteliers/' + atelierId).delete();
    await db.doc('publicAtelierSlugs/' + slug).delete();
  }
});
