import test from 'node:test';
import assert from 'node:assert/strict';
import {legacyReferenceDisposition as disposition} from '../../functions/src/public/reference-disposition.ts';
const path='ateliers/a/quoteRequests/r/references/f';
const record=uploadStatus=>({storagePath:path,uploadStatus});
test('only a canonical pending reference can be claimed',()=>{
 assert.equal(disposition(record('pending'),path),'claim');
 for(const value of [undefined,{},record('ready'),record('rejected'),record('unavailable'),{...record('pending'),storagePath:path+'/other'},{...record('pending'),legacyDiscardPending:true}])assert.equal(disposition(value,path),'deny');
});
test('interrupted cleanup can resume only its own rejected claim',()=>{
 assert.equal(disposition({...record('rejected'),legacyDiscardPending:true},path),'resume');
 assert.equal(disposition({...record('ready'),legacyDiscardPending:true},path),'deny');
 assert.equal(disposition({...record('rejected'),legacyDiscardPending:true},path+'/other'),'deny');
});
