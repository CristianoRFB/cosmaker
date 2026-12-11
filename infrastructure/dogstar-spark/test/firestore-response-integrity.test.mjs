import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createFirestoreRest,encodeValue} from '../src/firestore-rest.mjs';
const config={mode:'emulator',project:'demo-cosmaker',origin:'http://127.0.0.1:18085'};
const time='2026-12-10T12:00:00Z',root='projects/demo-cosmaker/databases/(default)/documents/';
const allowed=async()=>({ok:true});
function harness({receipts=[{updateTime:time}],rows=[]}={}){
 const calls=[];
 const db=createFirestoreRest({...config,fetcher:async(url,init)=>{
  assert.ok(url.startsWith(config.origin+'/v1/'));assert.equal(init.redirect,'manual');
  const op=url.slice(url.lastIndexOf(':')),body=JSON.parse(init.body);calls.push(op);
  if(op===':beginTransaction')return Response.json({transaction:'dGVzdA=='});
  if(op===':batchGet')return Response.json(body.documents.map(missing=>({missing})));
  if(op===':rollback')return Response.json({});
  if(op===':commit')return Response.json({commitTime:time,writeResults:receipts});
  if(op===':runQuery')return Response.json(rows.map(({path,data})=>({document:{name:root+path,updateTime:time,fields:encodeValue(data).mapValue.fields}})));
  assert.fail('unexpected RPC');
 }});
 return {db,calls};
}
async function create(h){
 return h.db.transaction({authorize:allowed,execute:async tx=>{
  await tx.read('orders/item');tx.create('orders/item',{qty:1});return 'saved';
 }});
}
test('missing, null or invalid write receipts never confirm persistence or replay a commit',async()=>{
 for(const receipt of [{},null,{updateTime:'invalid'}]){
  const h=harness({receipts:[receipt]});
  await assert.rejects(create(h),{code:'COMMIT_UNKNOWN',status:503});
  assert.deepEqual(h.calls,[':beginTransaction',':batchGet',':commit',':rollback']);
 }
});
test('valid write receipt preserves success with the same request budget',async()=>{
 const h=harness();const result=await create(h);
 assert.equal(result.result,'saved');assert.equal(result.subrequests,3);assert.equal(result.attempts,1);
});
test('each write in a multi-write commit needs its own valid receipt',async()=>{
 const h=harness({receipts:[{updateTime:time},{}]});
 await assert.rejects(h.db.transaction({authorize:allowed,execute:async tx=>{
  await tx.readMany(['orders/a','orders/b']);tx.create('orders/a',{qty:1});tx.create('orders/b',{qty:2});
 }}),{code:'COMMIT_UNKNOWN'});
 assert.equal(h.calls.filter(c=>c===':commit').length,1);
});
const query=h=>h.db.transaction({authorize:allowed,execute:tx=>tx.queryCollection('ateliers/tenant/orders',{filters:[{fieldPath:'clientId',value:'client-a'}],orderBy:'createdAt'})});
test('provider rows outside requested filters never reach caller projection',async()=>{
 const h=harness({rows:[{path:'ateliers/tenant/orders/item',data:{clientId:'other',createdAt:new Date(time)}}]});
 await assert.rejects(query(h),{code:'INVALID_RESPONSE'});
 assert.deepEqual(h.calls,[':beginTransaction',':runQuery',':rollback']);
});
test('ordered queries reject missing or non-timestamp order fields',async()=>{
 for(const data of [{clientId:'client-a'},{clientId:'client-a',createdAt:time}]){
  const h=harness({rows:[{path:'ateliers/tenant/orders/item',data}]});
  await assert.rejects(query(h),{code:'INVALID_RESPONSE'});
 }
});
test('matching query rows retain projection and read-only request budget',async()=>{
 const data={clientId:'client-a',createdAt:new Date(time)};
 const h=harness({rows:[{path:'ateliers/tenant/orders/item',data}]});
 const result=await query(h);assert.deepEqual(result.result,[{id:'item',data}]);
 assert.equal(result.subrequests,3);assert.deepEqual(h.calls,[':beginTransaction',':runQuery',':rollback']);
});
