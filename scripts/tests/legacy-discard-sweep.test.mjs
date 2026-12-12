import test from 'node:test';
import assert from 'node:assert/strict';
import {parseLegacySweep,isCanonicalDiscardReceipt} from '../lib/legacy-discard-sweep.mjs';
const env={GCLOUD_PROJECT:'demo-cosmaker',FIREBASE_PROJECT_ID:'demo-cosmaker',FIRESTORE_EMULATOR_HOST:'127.0.0.1:18080',FIREBASE_STORAGE_EMULATOR_HOST:'127.0.0.1:19199',FIREBASE_FUNCTIONS_EMULATOR_HOST:'127.0.0.1:15001'};
const args=['--atelier-id=atelier-a','--tenant-slug=tenant-a','--request-id=synthetic-request'];
test('default is a bounded read-only plan and apply is explicit',()=>{
 assert.equal(parseLegacySweep(args,env).mode,'plan');assert.equal(parseLegacySweep([...args,'--mode=apply'],env).mode,'apply');
});
test('rejects nonlocal endpoints, project mismatch, missing scope and duplicate arguments',()=>{
 for(const key of Object.keys(env))assert.throws(()=>parseLegacySweep(args,{...env,[key]:'foreign'}));
 for(const argv of [[],[...args,'--all'],[...args,'--mode=delete'],[...args,'--request-id=other-request'],['--atelier-id=../a',...args.slice(1)]])assert.throws(()=>parseLegacySweep(argv,env));
});
test('only canonical server discard receipts are eligible',()=>{
 const scope=parseLegacySweep(args,env),id='12345678-1234-4234-9234-123456789abc';
 const receipt={kind:'legacy-reference-discard-v1',storagePath:`ateliers/atelier-a/quoteRequests/synthetic-request/references/${id}`};
 assert.equal(isCanonicalDiscardReceipt(scope,id,receipt),true);
 for(const record of [undefined,{...receipt,kind:'other'},{...receipt,storagePath:receipt.storagePath.replace('atelier-a','atelier-b')}])assert.equal(isCanonicalDiscardReceipt(scope,id,record),false);
 assert.equal(isCanonicalDiscardReceipt(scope,'../x',receipt),false);
});
