import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmLegacyReference} from '../../lib/legacy-reference-confirmation.ts';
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
