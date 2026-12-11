import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createFirestoreRest,encodeValue,decodeValue} from '../src/firestore-rest.mjs';
import {requireWorkspaceAccess} from '../src/workspace-access.mjs';
const config={mode:'emulator',project:'demo-cosmaker',origin:'http://127.0.0.1:18085'};
const root='projects/demo-cosmaker/databases/(default)/documents/';
const time='2026-12-07T12:00:00.123456Z';
const allowed=async()=>({atelierId:'synthetic'});
const call=(db,execute,authorize=allowed)=>db.transaction({authorize,execute});
function harness(opts={}){
  const calls=[];let commits=0;
  const db=createFirestoreRest({...config,...opts.config,fetcher:async(url,init)=>{
    const op=url.slice(url.lastIndexOf(':')),body=JSON.parse(init.body);
    calls.push({op,body,redirect:init.redirect});
    if(op===':beginTransaction')return Response.json({transaction:'dGVzdA=='});
    if(op===':batchGet'){
      const name=body.documents[0], path=name.slice(root.length);
      if(opts.wrongName)return Response.json([{missing:root+'wrong/path'}]);
      const data=opts.records?.[path];
      return Response.json([data?{found:{name,updateTime:time,fields:encodeValue(data).mapValue.fields}}:{missing:name}]);
    }
    if(op===':rollback'){if(opts.rollbackNetwork)throw Error('rollback unavailable');return Response.json({});}
    if(op===':commit'){
      commits++;
      if(opts.network)throw Error('private provider error');
      if(commits<=(opts.aborted??0))return Response.json({error:{status:'ABORTED'}},{status:409});
      return Response.json({commitTime:time,writeResults:body.writes.map(()=>({updateTime:time}))});
    }
    throw Error('unexpected RPC');
  }});
  return {db,calls};
}
test('strict supported types round trip; dangerous, unsafe or unsupported values fail closed',()=>{
  const value={name:'Jeans',count:5,price:1.25,active:true,deleted:null,created:new Date(time),tags:['x',3],meta:{ok:true}};
  assert.deepEqual(decodeValue(encodeValue(value)),value);
  for(const v of [undefined,NaN,Infinity,2**54,[[1]],JSON.parse('{"__proto__":1}'),{'a.b':1},new Set()])assert.throws(()=>encodeValue(v));
  for(const v of [{integerValue:'9007199254740993'},{doubleValue:'NaN'},{referenceValue:'x'},{stringValue:'a',booleanValue:true}])assert.throws(()=>decodeValue(v));
});
test('only exact synthetic emulator destination; no route or prod credentials',()=>{
  for(const patch of [{mode:'production'},{project:'cosmaker-7c53c'},{origin:'https://firestore.googleapis.com'},{origin:'http://127.0.0.1:18085@evil.example'},{maxRequests:41},{maxAttempts:4}])assert.throws(()=>createFirestoreRest({...config,...patch}));
});
test('read, create, field-mask update and version precondition in single commit',async()=>{
  const {db,calls}=harness({records:{'orders/one':{old:'kept',qty:1}}});
  const out=await call(db,async tx=>{
    assert.equal((await tx.read('orders/one')).qty,1);
    assert.equal(await tx.read('orders/two'),null);
    tx.update('orders/one',{qty:2});
    tx.create('orders/two',{color:'Jeans'});
    return 'protocol-synthetic';
  });
  assert.equal(out.result,'protocol-synthetic');assert.equal(out.subrequests,4);
  const {writes}=calls.find(c=>c.op===':commit').body;
  assert.equal(writes[0].update.name,root+'orders/one');
  assert.equal(writes[1].update.name,root+'orders/two');
  assert.deepEqual(writes[0].currentDocument,{updateTime:time});
  assert.deepEqual(writes[0].updateMask,{fieldPaths:['qty']});
  assert.deepEqual(writes[1].currentDocument,{exists:false});
  assert.ok(calls.every(c=>c.redirect==='manual'));
  await assert.rejects(call(db,async()=>null),{code:'OPERATION_ALREADY_USED'});
});
test('explicit ABORTED retries entire transaction and authorization, at most three',async()=>{
  const {db,calls}=harness({aborted:2});let auth=0;
  const out=await call(db,async tx=>{await tx.read('orders/two');tx.create('orders/two',{qty:1});return 'ok';},async()=>{auth++;return {atelierId:'synthetic'};});
  assert.equal(out.attempts,3);assert.equal(auth,3);
  assert.equal(calls.filter(c=>c.op===':rollback').length,2);
  const blocked=harness({aborted:3});
  await assert.rejects(call(blocked.db,async tx=>{await tx.read('orders/two');tx.create('orders/two',{qty:1});}),{code:'ABORTED'});
  assert.equal(blocked.calls.filter(c=>c.op===':commit').length,3);
});
test('ambiguous commit never retries; business rejection rolls back with no commit',async()=>{
  const a=harness({network:true});let count=0;
  await assert.rejects(call(a.db,async tx=>{count++;await tx.read('orders/one');tx.create('orders/one',{qty:1});return 1;}),{code:'COMMIT_UNKNOWN'});
  assert.equal(count,1);assert.equal(a.calls.filter(c=>c.op===':commit').length,1);
  const b=harness();
  await assert.rejects(call(b.db,async tx=>{await tx.read('orders/one');tx.create('orders/one',{qty:1});throw Error('abort');}),/abort/);
  assert.equal(b.calls.filter(c=>c.op===':commit').length,0);
  assert.equal(b.calls.at(-1).op,':rollback');
});
test('authorization denial and cross-tenant profile cannot reach writes',async()=>{
  const {db,calls}=harness({records:{'users/user-a':{active:true,accountType:'atelier_member',atelierId:'atelier-a'},'ateliers/atelier-a':{active:true},'ateliers/atelier-a/members/user-a':{active:true,role:'owner'}}});
  await assert.rejects(call(db,async()=>assert.fail('write callback ran'),({read})=>requireWorkspaceAccess({identity:{uid:'user-a'},scope:'quotes:write',expectedAtelierId:'atelier-b',read})),{code:'PERMISSION_DENIED'});
  assert.equal(calls.some(c=>c.op===':commit'),false);
});
test('reject unsafe paths, response substitution, read-after-write and budget exhaustion',async()=>{
  for(const p of ['../secret','orders/a/b','orders/%2F','orders/a?x=1','orders/__name__']){
    const {db,calls}=harness();await assert.rejects(call(db,tx=>tx.read(p)),{code:'INVALID_PATH'});
    assert.equal(calls.some(c=>c.op===':batchGet'),false);
  }
  const bad=harness({wrongName:true});await assert.rejects(call(bad.db,tx=>tx.read('orders/a')),{code:'INVALID_RESPONSE'});
  const seq=harness();await assert.rejects(call(seq.db,async tx=>{await tx.read('orders/a');tx.create('orders/a',{qty:1});await tx.read('orders/b');}),{code:'READ_AFTER_WRITE'});
  const low=harness({config:{maxRequests:4}});await assert.rejects(call(low.db,async tx=>{for(const p of ['a','b','c'])await tx.read('orders/'+p);}),{code:'SUBREQUEST_BUDGET'});
  assert.equal(low.calls.length,4);assert.equal(low.calls.at(-1).op,':rollback');
});

test('read-only transaction closes with rollback; never expects write metadata or reports success if close fails',async()=>{
  const a=harness({records:{'orders/one':{qty:7}}});
  assert.deepEqual((await call(a.db,tx=>tx.read('orders/one'))).result,{qty:7});
  assert.deepEqual(a.calls.map(c=>c.op),[':beginTransaction',':batchGet',':rollback']);
  const b=harness({rollbackNetwork:true});
  await assert.rejects(call(b.db,tx=>tx.read('orders/one')),{code:'FIRESTORE_UNAVAILABLE'});
  assert.deepEqual(b.calls.map(c=>c.op),[':beginTransaction',':batchGet',':rollback']);
});

test('manual redirect refusal prevents token forwarding; commit redirect is ambiguous and not retried',async()=>{
 let calls=0;const db=createFirestoreRest({...config,fetcher:async(url,init)=>{calls++;assert.equal(init.redirect,'manual');assert.ok(url.startsWith(config.origin));return new Response(null,{status:307,headers:{Location:'https://evil.invalid'}});}});
 await assert.rejects(call(db,async()=>assert.fail('executed')),{code:'FIRESTORE_REJECTED'});assert.equal(calls,1);
 const seen=[];const d=createFirestoreRest({...config,fetcher:async(url,init)=>{seen.push(url);assert.ok(url.startsWith(config.origin));assert.equal(init.redirect,'manual');const body=JSON.parse(init.body);if(url.endsWith(':beginTransaction'))return Response.json({transaction:'dGVzdA=='});if(url.endsWith(':batchGet'))return Response.json([{missing:body.documents[0]}]);if(url.endsWith(':commit'))return new Response(null,{status:307,headers:{Location:'https://evil.invalid'}});if(url.endsWith(':rollback'))return Response.json({});assert.fail('unexpected');}});
 await assert.rejects(call(d,async tx=>{await tx.read('orders/one');tx.create('orders/one',{qty:1});}),{code:'COMMIT_UNKNOWN'});assert.equal(seen.filter(x=>x.endsWith(':commit')).length,1);
});

test('REQUEST_TIME transforms preserve creation precondition and reject unknown confirmation',async()=>{
 const seen=[];
 const mock=async(url,init)=>{
  const body=JSON.parse(init.body);seen.push({url,body});
  if(url.endsWith(':beginTransaction'))return Response.json({transaction:'dGVzdA=='});
  if(url.endsWith(':batchGet'))return Response.json([{missing:body.documents[0]}]);
  if(url.endsWith(':commit'))return Response.json({commitTime:'2026-12-08T00:00:00Z',writeResults:[{updateTime:'2026-12-08T00:00:00Z',transformResults:[{timestampValue:'2026-12-08T00:00:00Z'},{timestampValue:'2026-12-08T00:00:00Z'}]}]});
  if(url.endsWith(':rollback'))return Response.json({});
  throw Error('unexpected');
 };
 const db=createFirestoreRest({mode:'emulator',project:'demo-cosmaker',origin:'http://127.0.0.1:18085',fetcher:mock});
 await db.transaction({authorize:async()=>({ok:true}),execute:async tx=>{await tx.read('quotes/one');tx.create('quotes/one',{status:'new'},['createdAt','updatedAt']);}});
 const w=seen.find(x=>x.url.endsWith(':commit')).body.writes[0];
 assert.deepEqual(w.currentDocument,{exists:false});assert.deepEqual(w.update.fields,{status:{stringValue:'new'}});
 assert.deepEqual(w.updateTransforms,[{fieldPath:'createdAt',setToServerValue:'REQUEST_TIME'},{fieldPath:'updatedAt',setToServerValue:'REQUEST_TIME'}]);
 const bad=createFirestoreRest({mode:'emulator',project:'demo-cosmaker',origin:'http://127.0.0.1:18085',fetcher:async(url,init)=>url.endsWith(':commit')?Response.json({commitTime:'2026-12-08T00:00:00Z',writeResults:[{}]}):mock(url,init)});
 await assert.rejects(bad.transaction({authorize:async()=>({ok:true}),execute:async tx=>{await tx.read('quotes/one');tx.create('quotes/one',{status:'new'},['createdAt']);}}),{code:'COMMIT_UNKNOWN'});
 const invalid=createFirestoreRest({mode:'emulator',project:'demo-cosmaker',origin:'http://127.0.0.1:18085',fetcher:mock});
 await assert.rejects(invalid.transaction({authorize:async()=>({ok:true}),execute:async tx=>{await tx.read('quotes/one');tx.create('quotes/one',{status:'new'},['arbitrary']);}}),{code:'INVALID_TRANSFORM'});
});

test('nested literal commercial keys decode safely; write field-path restriction unchanged',()=>{
 const value={mapValue:{fields:{featureConfig:{mapValue:{fields:{'test_only.operation_probe':{booleanValue:true}}}}}}};
 assert.deepEqual(decodeValue(value),{featureConfig:{'test_only.operation_probe':true}});
 assert.throws(()=>encodeValue({featureConfig:{'test_only.operation_probe':true}}),{code:'INVALID_FIELD'});
 for(const k of ['a.constructor','a.prototype','a.__proto__','a..b','a/b']){
  assert.throws(()=>decodeValue({mapValue:{fields:{featureConfig:{mapValue:{fields:{[k]:{booleanValue:true}}}}}}}));
 }
});

test('full document replacement requires prior read/version, omits update mask, and supports audit REQUEST_TIME',async()=>{
 const {db,calls}=harness({records:{'commercial/state':{old:'must disappear',planId:'pro'}}});
 await call(db,async tx=>{await tx.read('commercial/state');tx.replace('commercial/state',{planId:'premium'});});
 const w=calls.find(c=>c.op===':commit').body.writes[0];
 assert.equal(w.updateMask,undefined);assert.deepEqual(w.currentDocument,{updateTime:time});assert.deepEqual(w.update.fields,{planId:{stringValue:'premium'}});
});

test('bounded batch read validates all names and opt-in write ceiling',async()=>{
 const config={mode:'emulator',project:'demo-cosmaker',origin:'http://127.0.0.1:18085'};
 const seen=[];
 const db=createFirestoreRest({...config,fetcher:async(url,init)=>{
  const body=JSON.parse(init.body);seen.push({url,body});
  if(url.endsWith(':beginTransaction'))return Response.json({transaction:'dGVzdA=='});
  if(url.endsWith(':batchGet'))return Response.json([...body.documents].reverse().map(missing=>({missing})));
  if(url.endsWith(':commit'))return Response.json({commitTime:time,writeResults:body.writes.map(()=>({updateTime:time}))});
  if(url.endsWith(':rollback'))return Response.json({});
  throw Error('unexpected');
 }});
 const paths=Array.from({length:100},(_,i)=>'quotes/item-'+i);
 await db.transaction({writeLimit:104,authorize:allowed,execute:async tx=>{assert.deepEqual(await tx.readMany(paths),Array(100).fill(null));for(const p of paths)tx.create(p,{count:1});}});
 assert.equal(seen.filter(x=>x.url.endsWith(':batchGet')).length,1);assert.equal(seen.find(x=>x.url.endsWith(':commit')).body.writes.length,100);
});
