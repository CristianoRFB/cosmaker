import test from 'node:test';
import assert from 'node:assert/strict';
import {createLegacyPublicAttempt} from '../../lib/legacy-public-attempt.ts';
const records = new Map();
Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:k=>records.get(k)??null,setItem:(k,v)=>records.set(k,v),removeItem:k=>records.delete(k)}});
const file=(text,modified=1)=>new File([text],'sample.png',{type:'image/png',lastModified:modified});
const payload={email:'synthetic@example.invalid',description:'Synthetic confidential description'};
test('locks before awaiting, then retries exact payload and content with the same key',async()=>{
 const guard=createLegacyPublicAttempt('aurora');
 assert.equal(guard.begin(),true);assert.equal(guard.begin(),false);
 const first=await guard.prepare(payload,[file('abc')]);guard.end();
 assert.equal(guard.begin(),true);assert.equal(await guard.prepare(payload,[file('abc',2)]),first);
 assert.equal(await guard.prepare(payload,[file('xyz')]),null);
 assert.equal(await guard.prepare({...payload,description:'changed'},[file('abc')]),null);guard.end();
});
test('reload reuses only matching tenant and content; storage contains no payload or file names',async()=>{
 const guard=createLegacyPublicAttempt('aurora');guard.begin();const first=await guard.prepare(payload,[file('abc')]);guard.end();
 const reloaded=createLegacyPublicAttempt('aurora');reloaded.begin();assert.equal(await reloaded.prepare(payload,[file('abc',99)]),first);reloaded.end();
 const other=createLegacyPublicAttempt('luna');other.begin();assert.notEqual(await other.prepare(payload,[file('abc')]),first);other.end();
 const saved=records.get('cosmaker:legacy-public-attempt:aurora');
 assert.deepEqual(Object.keys(JSON.parse(saved)).sort(),['fingerprint','key']);
 assert.ok(!saved.includes(payload.email)&&!saved.includes('sample.png')&&!saved.includes(payload.description));
});
test('confirmed completion permits a new intentional identical request',async()=>{
 const guard=createLegacyPublicAttempt('aurora');guard.begin();const first=await guard.prepare(payload,[file('abc')]);guard.complete();guard.end();
 assert.equal(records.has('cosmaker:legacy-public-attempt:aurora'),false);
 const next=createLegacyPublicAttempt('aurora');next.begin();assert.notEqual(await next.prepare(payload,[file('abc')]),first);next.end();
});
test('blocked storage still preserves in-memory retry identity',async()=>{
 const old=globalThis.sessionStorage;Object.defineProperty(globalThis,'sessionStorage',{configurable:true,get(){throw Error('blocked');}});
 try{const guard=createLegacyPublicAttempt('blocked');guard.begin();const key=await guard.prepare(payload,[]);guard.end();guard.begin();assert.equal(await guard.prepare(payload,[]),key);guard.end();}finally{Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:old});}
});
