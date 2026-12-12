import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPrivateChunkStore,digest} from '../src/private-chunks.mjs';
const scope={tenant:'synthetic-tenant',kind:'photo',parent:'synthetic-order',file:'synthetic-file'};
const bytes=new Uint8Array([1,2,3,4]);
const harness=fetcher=>createPrivateChunkStore({mode:'emulator',project:'demo-cosmaker',origin:'http://127.0.0.1:19100',fetcher});
test('successful status with missing or divergent chunk echo never confirms persistence',async()=>{
 for(const echo of [()=>null,()=>({}),row=>({...row,size:3}),row=>({...row,sha256:'0'.repeat(64)}),row=>({...row,bytes:'AAAAAA=='}),row=>({...row,deleted:true})]){
  let calls=0;const s=harness(async(_url,init)=>{calls++;assert.equal(init.headers['if-match'],'null_etag');return Response.json(echo(JSON.parse(init.body)));});
  await assert.rejects(s.put(scope,0,bytes),{code:'FILE_STORE_UNAVAILABLE',status:503});assert.equal(calls,1);
 }
});
test('retention acknowledgement must be a pure tombstone, not a retained payload',async()=>{
 const s=harness(async()=>Response.json({deleted:true,bytes:'AQIDBA=='}));
 await assert.rejects(s.tombstone(scope,0),{code:'FILE_STORE_UNAVAILABLE',status:503});
});
test('exact echo, ambiguous-write replay and pure tombstone preserve the existing protocol',async()=>{
 let row=null,calls=0,ambiguous=true;
 const s=harness(async(_url,init)=>{calls++;const next=JSON.parse(init.body);if(next.deleted){row=next;return Response.json(row);}if(row)return Response.json(row,{status:412});row=next;if(ambiguous){ambiguous=false;return Response.json(null);}return Response.json(row);});
 await assert.rejects(s.put(scope,0,bytes),{code:'FILE_STORE_UNAVAILABLE',status:503});
 assert.deepEqual(await s.put(scope,0,bytes),{sha256:digest(bytes),replayed:true});
 await s.tombstone(scope,0);assert.deepEqual(row,{deleted:true});assert.equal(calls,3);
 const fresh=harness(async(_url,init)=>Response.json(JSON.parse(init.body)));
 assert.deepEqual(await fresh.put(scope,0,bytes),{sha256:digest(bytes),replayed:false});
});
