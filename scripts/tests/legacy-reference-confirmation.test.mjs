import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmLegacyReference,settleLegacyReference} from '../../lib/legacy-reference-confirmation.ts';
const ready={data:{uploadId:'reference',ready:true}};
test('recovers one lost confirmation response without repeating upload',async()=>{
 let confirmations=0;await confirmLegacyReference('reference',async()=>{if(++confirmations===1)throw Object.assign(Error('lost'),{code:'functions/unavailable'});return ready;});assert.equal(confirmations,2);
});
test('does not retry a definitive domain rejection',async()=>{
 let confirmations=0;await assert.rejects(confirmLegacyReference('reference',async()=>{confirmations++;throw Object.assign(Error('denied'),{code:'functions/permission-denied'});}));assert.equal(confirmations,1);
});
test('rejects repeated malformed or mismatched readiness and bounds retries',async()=>{
 for(const result of [{data:{uploadId:'reference',ready:false}},{data:{uploadId:'other',ready:true}}]){let confirmations=0;await assert.rejects(confirmLegacyReference('reference',async()=>{confirmations++;return result;}));assert.equal(confirmations,2);}
});
test('repeated lost confirmations leave the reference intact for a later attempt',async()=>{
 let uploads=0,checks=0,discards=0;
 const upload=async()=>{if(++uploads>1)throw Object.assign(Error('already exists'),{code:'storage/unauthorized'});};
 const confirm=async()=>{if(++checks<=2)throw Object.assign(Error('lost'),{code:'functions/unavailable'});return ready;};
 const discard=async()=>{discards++;};
 await assert.rejects(settleLegacyReference('reference',upload,confirm,discard));
 assert.equal(discards,0);assert.equal(uploads,1);assert.equal(checks,2);
 assert.equal(await settleLegacyReference('reference',upload,confirm,discard),true);
 assert.equal(discards,0);assert.equal(checks,3);
});
test('only a definite missing or invalid receipt permits cleanup',async()=>{
 for(const code of ['functions/not-found','functions/invalid-argument','functions/failed-precondition','functions/permission-denied','functions/resource-exhausted']){
  let discards=0;const invoke=()=>settleLegacyReference('reference',async()=>{},async()=>{throw Object.assign(Error('domain'),{code});},async()=>{discards++;});
  if(/permission-denied|resource-exhausted/.test(code)){await assert.rejects(invoke());assert.equal(discards,0);}else{assert.equal(await invoke(),false);assert.equal(discards,1);}
 }
});
test('a failed cleanup is not reported as a settled attachment failure',async()=>{
 await assert.rejects(settleLegacyReference('reference',async()=>{},async()=>{throw Object.assign(Error('missing'),{code:'functions/not-found'});},async()=>{throw Error('cleanup unavailable');}),/cleanup unavailable/);
});
