import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import {createIntakeGuard,IntakeFault,intakeLimits} from '../src/intake-guard.mjs';
const salt='synthetic-test-salt-not-a-production-secret';
const root='ateliers/proof-tenant',address='192.0.2.10';
const valid=()=>({tenantSlug:'dogstar-cap',submissionKey:randomUUID(),input:{color:'Jeans',quantity:1},references:[]});
const req=(body,headers={})=>new Request('https://synthetic.invalid/intake',{method:'POST',headers:{'content-type':'application/json',...headers},body:typeof body==='string'?body:JSON.stringify(body)});
function harness(overrides={}){
 let checks=0,transactions=0,now=1800000000000,stageCount=0;
 const db=new Map([['publicAtelierSlugs/dogstar-cap',{atelierId:'proof-tenant',slug:'dogstar-cap'}],[root,{active:true}],['publicAteliers/proof-tenant',{published:true,quoteRequestsEnabled:true,slug:'dogstar-cap',businessType:'caps'}]]);
 const guard=createIntakeGuard({rateSalt:salt,appCheck:{verifyRequest:async()=>{checks++;return {appId:'synthetic'};}},readTrustedAddress:()=>address,clock:()=>now,
  firestore:()=>({transaction:async({authorize,execute})=>{
   transactions++;const writes=new Map(),read=async p=>structuredClone(db.get(p)??null);
   const grant=await authorize({read});const result=await execute({read,readMany:async paths=>Promise.all(paths.map(read)),create:(p,v)=>{assert.ok(!db.has(p));writes.set(p,v);},update:(p,v)=>{assert.ok(db.has(p));writes.set(p,{...db.get(p),...v});}},grant);
   for(const [p,v] of writes)db.set(p,v);return {result};
  }}),prepare:async({input,references})=>({input,descriptors:references}),stage:async({tx,root,requestId,normalized,now})=>{stageCount++;const p=root+'/quoteRequests/'+requestId;await tx.read(p);tx.create(p,{...normalized.input,createdAt:new Date(now)});return {requestId,references:[]};},...overrides});
 return {guard,db,advance:n=>now+=n,stats:()=>({checks,transactions,stageCount}),handle:async body=>{const r=await guard.handle(req(body));return {status:r.status,body:await r.json()};}};
}
test('5 per 10 min; replay at cap does not charge; changed payload refused; boundary resets',async()=>{
 const h=harness(),first=valid(),a=await h.handle(first);assert.equal(a.status,200);
 for(let n=0;n<4;n++)assert.equal((await h.handle(valid())).status,200);
 assert.equal((await h.handle(valid())).status,429);
 assert.deepEqual(await h.handle(first),a);
 assert.equal((await h.handle({...first,input:{color:'Jeans',quantity:2}})).status,409);
 const p=root+'/publicIntakeLimits/'+createHmac('sha256',salt).update(address).digest('hex');
 assert.equal(h.db.get(p).count,5);assert.equal(h.stats().stageCount,5);
 assert.ok(!JSON.stringify([...h.db]).includes(address));assert.ok(!JSON.stringify([...h.db]).includes(first.submissionKey));
 h.advance(intakeLimits.windowMs-1);assert.equal((await h.handle(valid())).status,429);
 h.advance(1);assert.equal((await h.handle(valid())).status,200);assert.equal(h.db.get(p).count,1);
});
test('body limit precedes App Check and DB, including chunked body; spoofed tenant rejected',async()=>{
 const h=harness();let r=await h.guard.handle(req('x'.repeat(intakeLimits.maxBodyBytes+1)));assert.equal(r.status,413);
 r=await h.guard.handle(req('{}',{'content-length':String(intakeLimits.maxBodyBytes+1)}));assert.equal(r.status,413);
 assert.deepEqual(h.stats(),{checks:0,transactions:0,stageCount:0});
 for(const p of [{atelierId:'other'},{input:{atelierId:'other'}},{tenantSlug:'another'},{submissionKey:'not-a-key'}])assert.equal((await h.handle({...valid(),...p})).status,400);
 assert.equal(h.stats().transactions,0);
});
test('closed or malformed tenant/rate, attestation outage, untrusted IP and unknown error fail closed',async()=>{
 for(const patch of [{published:false},{quoteRequestsEnabled:false},{demoWorkspace:true},{businessType:'cosmaker'}]){const h=harness();Object.assign(h.db.get('publicAteliers/proof-tenant'),patch);assert.equal((await h.handle(valid())).status,403);assert.equal(h.stats().stageCount,0);}
 const h=harness();const p=root+'/publicIntakeLimits/'+createHmac('sha256',salt).update(address).digest('hex');h.db.set(p,{startedAt:1800000000001,count:1});assert.equal((await h.handle(valid())).status,503);assert.equal(h.stats().stageCount,0);
 for(const code of ['APP_CHECK_REQUIRED','APP_CHECK_INVALID','APP_CHECK_UNAVAILABLE']){const h=harness({appCheck:{verifyRequest:async()=>{throw new IntakeFault(code,503);}}});const r=await h.handle(valid());assert.equal(r.body.code,code);assert.equal(h.stats().transactions,0);}
 const bad=harness({readTrustedAddress:()=> '192.0.2.10, 203.0.113.1'});assert.equal((await bad.handle(valid())).status,503);assert.equal(bad.stats().transactions,0);
 const outage=harness({firestore:()=>{throw Error('secret-identifier');}});assert.deepEqual(await outage.handle(valid()),{status:503,body:{code:'INTAKE_UNAVAILABLE'}});
});
test('IPv6 canonical representation and mapped IPv4 use same bucket; forged forwarded header ignored',async()=>{
 let addr='::ffff:192.0.2.10';const h=harness({readTrustedAddress:()=>addr});assert.equal((await h.handle(valid())).status,200);
 addr='192.0.2.10';assert.equal((await h.guard.handle(req(valid(),{'x-forwarded-for':'203.0.113.1'}))).status,200);
 const p=root+'/publicIntakeLimits/'+createHmac('sha256',salt).update(address).digest('hex');assert.equal(h.db.get(p).count,2);
 addr='2001:0db8:0:0:0:0:0:1';assert.equal((await h.handle(valid())).status,200);
 addr='2001:db8::1';assert.equal((await h.handle(valid())).status,200);
 assert.equal(h.db.get(root+'/publicIntakeLimits/'+createHmac('sha256',salt).update(addr).digest('hex')).count,2);
});

test('domain stage cannot report a fake quote, create across tenants or leave partial writes',async()=>{
 for(const stage of [
  async({requestId})=>({requestId,references:[]}),
  async({tx,requestId})=>{await tx.read('ateliers/other/quoteRequests/'+requestId);return {requestId,references:[]};},
  async({tx,root,requestId})=>{const p=root+'/quoteRequests/'+requestId;await tx.read(p);tx.create(p,{fake:true});throw Error('private domain detail');}
 ]){
  const h=harness({stage});assert.deepEqual(await h.handle(valid()),{status:503,body:{code:'INTAKE_UNAVAILABLE'}});
  assert.equal(h.db.size,3);
 }
});

test('private atelier demo flag and inconsistent slug mapping close intake',async()=>{
 for(const [path,patch] of [[root,{demoWorkspace:true}],['publicAtelierSlugs/dogstar-cap',{slug:'other'}],[root,{active:false}]]){
  const h=harness();Object.assign(h.db.get(path),patch);
  assert.equal((await h.handle(valid())).status,403);
  assert.equal(h.stats().stageCount,0);
 }
});
