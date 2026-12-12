import test from 'node:test';
import assert from 'node:assert/strict';
import {createLegacyPublicAttempt} from '../../lib/legacy-public-attempt.ts';
const records=new Map();
Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:k=>records.get(k)??null,setItem:(k,v)=>records.set(k,v),removeItem:k=>records.delete(k)}});
const payload={email:'synthetic@example.invalid',description:'Original synthetic request'};
const file=text=>new File([text],'fixture.png',{type:'image/png'});
test('reloaded form cannot replace an unresolved attempt with edited data or bytes',async()=>{
 const original=createLegacyPublicAttempt('aurora');original.begin();const key=await original.prepare(payload,[file('abc')]);original.end();
 const saved=records.get('cosmaker:legacy-public-attempt:aurora');
 const reloaded=createLegacyPublicAttempt('aurora');reloaded.begin();
 assert.equal(await reloaded.prepare({...payload,description:'Edited'},[file('abc')]),null);
 assert.equal(await reloaded.prepare(payload,[file('xyz')]),null);
 assert.equal(records.get('cosmaker:legacy-public-attempt:aurora'),saved);
 assert.equal(await reloaded.prepare(payload,[file('abc')]),key);
 reloaded.complete();reloaded.end();
 assert.equal(records.has('cosmaker:legacy-public-attempt:aurora'),false);
});
test('a different tenant can proceed independently',async()=>{
 const first=createLegacyPublicAttempt('first');first.begin();const key=await first.prepare(payload,[]);first.end();
 const second=createLegacyPublicAttempt('second');second.begin();assert.notEqual(await second.prepare({...payload,description:'Other'},[]),key);second.complete();second.end();
 assert.ok(records.has('cosmaker:legacy-public-attempt:first'));
});
