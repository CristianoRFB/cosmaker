import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,generateKeyPairSync,sign,createHmac,createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {labDb,labGuard,labOptions,address,salt,epoch} from './intake-fixture.mjs';
if(process.env.GCLOUD_PROJECT!=='demo-cosmaker'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18085')throw Error('Synthetic emulator only');
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk=publicKey.export({format:'jwk'});
const certDir=mkdtempSync(join(tmpdir(),'dogstar-gateway-cert-'));let cert;
try{
 writeFileSync(join(certDir,'key.pem'),privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 execFileSync('openssl',['req','-new','-x509','-key',join(certDir,'key.pem'),'-subj','/CN=synthetic-gateway-test','-days','1','-out',join(certDir,'cert.pem')],{stdio:'ignore'});
 cert=readFileSync(join(certDir,'cert.pem'),'utf8');
}finally{rmSync(certDir,{recursive:true,force:true});}
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const claims={iss:'https://firebaseappcheck.googleapis.com/123456789012',aud:['projects/123456789012'],sub:'1:123456789012:web:1234567890abcdef',iat:epoch-10,exp:epoch+300};
const jwt=(p=claims)=>{const data=enc({alg:'RS256',typ:'JWT',kid:'synthetic-intake'})+'.'+enc(p);return data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url');};
const tok=jwt(),key=()=>randomUUID(),body=(submissionKey=key(),quantity=1)=>({tenantSlug:'dogstar-cap',submissionKey,input:{color:'Jeans',quantity},references:[]});
const internal=async()=>({synthetic:true});
const run=execute=>labDb().transaction({authorize:internal,execute});
const bucket=createHmac('sha256',salt).update(address).digest('hex');
const submissionPath=(root,k)=>root+'/publicQuoteSubmissions/'+createHash('sha256').update(k).digest('hex');
let mf,now=epoch*1000;
const node=labGuard(jwk,()=>now);
before(async()=>{
 const {compatibility_date:compatibilityDate}=JSON.parse(await readFile(new URL('../hosting/wrangler.jsonc',import.meta.url),'utf8'));
 const built=await build({entryPoints:[fileURLToPath(new URL('./intake-worker.mjs',import.meta.url))],bundle:true,write:false,format:'esm',platform:'neutral',external:['node:crypto','node:buffer']});
 mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:'intake-proof',modules:true,script:built.outputFiles[0].text,compatibilityDate,compatibilityFlags:['nodejs_compat'],bindings:{PROOF_MODE:'synthetic-intake-only',EMULATOR_ORIGIN:'http://127.0.0.1:18085',SYNTHETIC_JWK:JSON.stringify(jwk),SYNTHETIC_CERT:cert}}]}));await mf.ready;
},{timeout:60000});
after(async()=>{await mf?.dispose();});
async function seed(){
 const tenant='proof-'+randomUUID(),root='ateliers/'+tenant,slug='publicAtelierSlugs/dogstar-cap',pub='publicAteliers/'+tenant;
 await run(async tx=>{
  const old=await tx.read(slug);await tx.read(root);await tx.read(pub);
  if(old===null)tx.create(slug,{atelierId:tenant,slug:'dogstar-cap'});else tx.update(slug,{atelierId:tenant,slug:'dogstar-cap'});
  tx.create(root,{active:true});tx.create(pub,{published:true,quoteRequestsEnabled:true,businessType:'caps',slug:'dogstar-cap'});
 });
 return {root,pub,rate:root+'/publicIntakeLimits/'+bucket};
}
async function send(mode,p,token=tok,extra={}){
 const init={method:'POST',headers:{'content-type':'application/json',...(token===null?{}:{'X-Firebase-AppCheck':token}),...extra},body:typeof p==='string'?p:JSON.stringify(p)};
 const r=mode==='node'?await node.handle(new Request('http://localhost/intake',init)):await mf.dispatchFetch('http://localhost/intake',init);
 return {status:r.status,body:await r.json()};
}
async function read(path){return (await run(tx=>tx.read(path))).result;}
async function quoteCount(root){const r=await fetch('http://127.0.0.1:18085/v1/projects/demo-cosmaker/databases/(default)/documents/'+root+'/quoteRequests',{headers:{Authorization:'Bearer owner'}});assert.equal(r.status,200);const data=await r.json();assert.ok(!data.nextPageToken);return (data.documents??[]).length;}
for(const mode of ['node','workerd']){
 test(mode+': App Check, limits and transaction failure close before any durable effect',async()=>{
  now=epoch*1000;const f=await seed(),p=body();
  assert.equal((await send(mode,p,null)).status,401);
  assert.equal((await send(mode,p,'invalid')).status,401);
  assert.equal((await send(mode,p,jwt({...claims,sub:'1:123456789012:web:abcdef1234567890'}))).status,401);
  assert.equal((await send(mode,p,jwt({...claims,exp:epoch}))).status,401);
  assert.equal((await send(mode,'x'.repeat(65537),null)).status,413);
  assert.equal((await send(mode,{...p,atelierId:'other'})).status,400);
  const failed=body(key(),999);
  assert.deepEqual(await send(mode,failed),{status:503,body:{code:'INTAKE_UNAVAILABLE'}});
  assert.equal(await read(f.rate),null);assert.equal(await read(submissionPath(f.root,failed.submissionKey)),null);assert.equal(await quoteCount(f.root),0);
  await run(async tx=>{await tx.read(f.pub);tx.update(f.pub,{quoteRequestsEnabled:false});});
  assert.equal((await send(mode,p)).status,403);assert.equal(await read(f.rate),null);
 });
 test(mode+': 20 simultaneous same-key requests, exactly one committed quote and no duplicate charge',{timeout:120000},async()=>{
  now=epoch*1000;const f=await seed(),p=body();
  const results=await Promise.all(Array.from({length:20},()=>send(mode,p)));
  // Contention may reject requests with bounded retries. At least one must commit.
  const successes=results.filter(r=>r.status===200);
  assert.ok(successes.length>=1,JSON.stringify(results.map(r=>({status:r.status,code:r.body?.code??null}))));
  assert.ok(results.every(r=>[200,409,503].includes(r.status)),JSON.stringify(results.map(r=>({status:r.status,code:r.body?.code??null}))));
  assert.equal(new Set(successes.map(r=>r.body.requestId)).size,1);
  const saved=await read(submissionPath(f.root,p.submissionKey));
  assert.equal(saved.requestId,successes[0].body.requestId);
  assert.equal((await read(f.rate)).count,1);
  assert.equal((await read(f.root+'/quoteRequests/'+saved.requestId)).color,'Jeans');
  assert.deepEqual(await send(mode,p),successes[0]);
  assert.equal((await send(mode,{...p,input:{color:'Jeans',quantity:2}})).status,409);
  assert.equal((await read(f.rate)).count,1);assert.equal(await quoteCount(f.root),1);
 });
 test(mode+': concurrent distinct submissions never exceed cap; replay at cap and window boundary',{timeout:120000},async()=>{
  now=epoch*1000;const f=await seed(),ps=Array.from({length:10},()=>body());
  const results=await Promise.all(ps.map(p=>send(mode,p)));
  assert.ok(results.every(r=>[200,409,429,503].includes(r.status)));
  const committed=[];
  for(const p of ps){const saved=await read(submissionPath(f.root,p.submissionKey));if(saved)committed.push({p,saved});}
  assert.ok(committed.length>=1&&committed.length<=5,JSON.stringify(results.map(r=>({status:r.status,code:r.body?.code??null}))));
  assert.equal(new Set(committed.map(c=>c.saved.requestId)).size,committed.length);
  assert.equal((await read(f.rate)).count,committed.length);
  for(let i=committed.length;i<5;i++){const p=body();const r=await send(mode,p);assert.equal(r.status,200,JSON.stringify(r));}
  assert.equal((await send(mode,body())).status,429);
  assert.deepEqual(await send(mode,committed[0].p),{status:200,body:{requestId:committed[0].saved.requestId,references:[]}});
  assert.equal((await read(f.rate)).count,5);assert.equal(await quoteCount(f.root),5);
  if(mode==='node'){now+=599999;assert.equal((await send(mode,body())).status,429);now++;assert.equal((await send(mode,body())).status,200);assert.equal((await read(f.rate)).count,1);}
 });
}

const domainBuild=await build({entryPoints:[fileURLToPath(new URL('../src/dogstar-intake.mjs',import.meta.url))],bundle:true,write:false,format:'esm',platform:'neutral'});
const {createDogstarIntake}=await import('data:text/javascript;base64,'+Buffer.from(domainBuild.outputFiles[0].text).toString('base64'));
const domainNode=createDogstarIntake(labOptions(jwk,()=>now));
const brief=(submissionKey=key())=>({tenantSlug:'dogstar-cap',submissionKey,input:{name:' Synthetic client ',email:'TEST@EXAMPLE.INVALID',category:'custom_cap',urgency:'normal',desiredDeliveryDate:'2027-12-15',capCustomization:{model:'Épica',capColor:'Jeans',frontArtwork:' Synthetic embroidery ',quantity:2}},references:[{name:'example.png',contentType:'image/png',size:10485760}]});
const goldenInput={clientId:null,name:'Synthetic client',email:'test@example.invalid',character:'Épica',franchise:'Marca de bonés',category:'custom_cap',description:'Boné personalizado. Modelo: Épica. Cor: Jeans. Frente: Synthetic embroidery. Quantidade: 2.',capCustomization:{model:'Épica',capColor:'Jeans',frontArtwork:'Synthetic embroidery',quantity:2},desiredDeliveryDate:'2027-12-15',urgency:'normal',status:'new'};
const domainSend=async(mode,p,token=tok)=>{
 const init={method:'POST',headers:{'content-type':'application/json',...(token===null?{}:{'X-Firebase-AppCheck':token})},body:JSON.stringify(p)};
 const r=mode==='node'?await domainNode.handle(new Request('http://localhost/domain',init)):await mf.dispatchFetch('http://localhost/domain',init);
 return {status:r.status,body:await r.json()};
};
for(const mode of ['node','workerd']){
 test(mode+': full commercial briefing, pending reference, exact fingerprint and replay',{timeout:120000},async()=>{
  now=epoch*1000;const f=await seed(),p=brief();
  const out=await domainSend(mode,p);assert.equal(out.status,200,JSON.stringify(out));
  assert.match(out.body.requestId,/^[A-Za-z0-9]{20}$/);assert.equal(out.body.references.length,1);
  const q=await read(f.root+'/quoteRequests/'+out.body.requestId);
  assert.ok(q.createdAt instanceof Date&&Number.isFinite(q.createdAt.getTime()));
  assert.deepEqual(q,{...goldenInput,createdAt:q.createdAt,updatedAt:q.createdAt});
  const ref=out.body.references[0];assert.equal(ref.storagePath,f.root+'/quoteRequests/'+out.body.requestId+'/references/'+ref.uploadId);
  assert.deepEqual(await read(ref.storagePath),{storagePath:ref.storagePath,originalName:'example.png',contentType:'image/png',size:10485760,uploadStatus:'pending',createdAt:q.createdAt});
  const ledger=await read(submissionPath(f.root,p.submissionKey));
  assert.deepEqual(ledger.createdAt,q.createdAt);
  assert.equal(ledger.payloadHash,createHash('sha256').update(JSON.stringify({input:goldenInput,descriptors:p.references})).digest('hex'));
  assert.deepEqual(await domainSend(mode,p),out);
  assert.equal((await domainSend(mode,{...p,input:{...p.input,capCustomization:{...p.input.capCustomization,quantity:3}}})).status,409);
  assert.equal(await quoteCount(f.root),1);assert.equal((await read(f.rate)).count,1);
 });
 test(mode+': full domain refuses invalid fields, model/color, manipulated tenant and closed intake',async()=>{
  now=epoch*1000;const f=await seed(),p=brief();
  for(const patch of [{name:''},{email:'bad'},{desiredDeliveryDate:'2027-02-30'},{category:'other'},{atelierId:'elsewhere'},{capCustomization:{...p.input.capCustomization,model:'Fake'}},{capCustomization:{...p.input.capCustomization,capColor:'Fake'}}]){
   assert.equal((await domainSend(mode,{...p,input:{...p.input,...patch}})).status,400);
  }
  assert.equal((await domainSend(mode,{...p,tenantSlug:'another-tenant'})).status,400);
  assert.equal((await domainSend(mode,{...p,references:[{...p.references[0],size:10485761}]})).status,400);
  assert.equal((await domainSend(mode,p,null)).status,401);
  await run(async tx=>{await tx.read(f.pub);tx.update(f.pub,{published:false});});
  assert.equal((await domainSend(mode,p)).status,403);
  await run(async tx=>{await tx.read(f.pub);tx.update(f.pub,{published:true,quoteRequestsEnabled:false});});
  assert.equal((await domainSend(mode,p)).status,403);
  await run(async tx=>{await tx.read(f.pub);await tx.read(f.root);tx.update(f.pub,{quoteRequestsEnabled:true});tx.update(f.root,{active:false});});
  assert.equal((await domainSend(mode,p)).status,403);
  assert.equal(await quoteCount(f.root),0);assert.equal(await read(f.rate),null);
 });
 test(mode+': full commercial 20-way retry persists one quote and one pending reference',{timeout:120000},async()=>{
  now=epoch*1000;const f=await seed(),p=brief();
  const results=await Promise.all(Array.from({length:20},()=>domainSend(mode,p)));
  const successes=results.filter(r=>r.status===200);
  assert.ok(successes.length>=1,JSON.stringify(results.map(r=>({status:r.status,code:r.body?.code??null}))));
  assert.ok(results.every(r=>[200,409,503].includes(r.status)));
  assert.equal(new Set(successes.map(r=>JSON.stringify(r.body))).size,1);
  assert.equal(await quoteCount(f.root),1);assert.equal((await read(f.rate)).count,1);
  const saved=await read(submissionPath(f.root,p.submissionKey));
  assert.equal(saved.requestId,successes[0].body.requestId);
  assert.equal((await read(saved.references[0].storagePath)).uploadStatus,'pending');
  assert.deepEqual(await domainSend(mode,p),successes[0]);
 });
}
test('legacy Functions fingerprint and 20-character request ID replay without a new quote or quota',async()=>{
 now=epoch*1000;const f=await seed(),p=brief(),requestId='LegacyRequestABC1234',uploadId=randomUUID(),quote=f.root+'/quoteRequests/'+requestId,storagePath=quote+'/references/'+uploadId,ledger=submissionPath(f.root,p.submissionKey);
 const payloadHash=createHash('sha256').update(JSON.stringify({input:goldenInput,descriptors:p.references})).digest('hex');
 await run(async tx=>{
  for(const path of [quote,storagePath,ledger])await tx.read(path);
  tx.create(quote,{...goldenInput,createdAt:new Date(now),updatedAt:new Date(now)});
  tx.create(storagePath,{storagePath,originalName:'example.png',contentType:'image/png',size:10485760,uploadStatus:'pending',createdAt:new Date(now)});
  tx.create(ledger,{requestId,references:[{uploadId,storagePath}],payloadHash,createdAt:new Date(now)});
 });
 assert.deepEqual(await domainSend('workerd',p),{status:200,body:{requestId,references:[{uploadId,storagePath}]}});
 assert.equal(await quoteCount(f.root),1);assert.equal(await read(f.rate),null);
});
test('ambiguous committed response returns no confirmation; replay recovers durable protocol without a duplicate',async()=>{
 now=epoch*1000;const f=await seed(),p=brief();let dropped=false;
 const {createFirestoreRest}=await import('../src/firestore-rest.mjs');
 const guarded=createDogstarIntake({...labOptions(jwk,()=>now),firestore:()=>createFirestoreRest({mode:'emulator',project:'demo-cosmaker',origin:'http://127.0.0.1:18085',fetcher:async(url,init)=>{
  const r=await fetch(url,init);if(!dropped&&url.endsWith(':commit')&&r.ok){dropped=true;await r.text();throw Error('simulated lost commit response');}return r;
 }})});
 const r=await guarded.handle(new Request('http://localhost/domain',{method:'POST',headers:{'content-type':'application/json','X-Firebase-AppCheck':tok},body:JSON.stringify(p)}));
 assert.equal(r.status,503);assert.deepEqual(await r.json(),{code:'COMMIT_UNKNOWN'});assert.equal(dropped,true);
 const stored=await read(submissionPath(f.root,p.submissionKey));assert.ok(stored);
 const retry=await domainSend('node',p);assert.equal(retry.status,200);assert.equal(retry.body.requestId,stored.requestId);
 assert.equal(await quoteCount(f.root),1);assert.equal((await read(f.rate)).count,1);
});

const gwBuild=await build({entryPoints:[fileURLToPath(new URL('./gateway-fixture.mjs',import.meta.url))],bundle:true,write:false,format:'esm',platform:'neutral',external:['node:crypto','node:buffer']});
const {labGateway}=await import('data:text/javascript;base64,'+Buffer.from(gwBuild.outputFiles[0].text).toString('base64'));
const gatewayNode=labGateway(jwk,cert,{clock:()=>now});
const bearer=uid=>jwt({iss:'https://securetoken.google.com/cosmaker-7c53c',aud:'cosmaker-7c53c',sub:uid,iat:epoch-10,auth_time:epoch-60,exp:epoch+300,email_verified:true,firebase:{sign_in_provider:'password'}});
async function gatewaySend(mode,op,data,{token=null,app=tok,origin='http://localhost',raw,method='POST',gateway=gatewayNode,loseCommit=false}={}){
 const url='http://localhost/api/callable/'+op;
 const init={method,headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{}),...(app?{'X-Firebase-AppCheck':app}:{}),...(origin?{origin}:{}),...(loseCommit?{'x-lab-lose-commit':'1'}:{})},...(method==='POST'?{body:raw??JSON.stringify({data})}:{})};
 const r=mode==='node'?await (loseCommit?labGateway(jwk,cert,{loseCommit:true,clock:()=>now}):gateway).fetch(new Request(url,init)):await mf.dispatchFetch(url,init);
 return {status:r.status,body:await r.json(),cache:r.headers.get('cache-control')};
}
async function seedManagers(f){
 const tenant=f.root.slice('ateliers/'.length),other='other-'+randomUUID();
 const records=new Map([['ateliers/'+other,{active:true}]]);
 for(const [uid,role,permissions,atelierId,accountType] of [
  ['synthetic-owner','owner',[],tenant,'atelier_member'],
  ['synthetic-reader','member',['quotes:read'],tenant,'atelier_member'],
  ['synthetic-writer','member',['quotes:write'],tenant,'atelier_member'],
  ['synthetic-no-scope','member',['orders:read'],tenant,'atelier_member'],
  ['synthetic-outsider','owner',[],other,'atelier_member'],
  ['synthetic-client','owner',[],tenant,'client'],
  ['synthetic-revoked','owner',[],tenant,'atelier_member']
 ]){
  records.set('users/'+uid,{active:true,accountType,atelierId});
  records.set('ateliers/'+atelierId+'/members/'+uid,{active:true,role,permissions});
 }
 await run(async tx=>{
  const rows=new Map();for(const path of records.keys())rows.set(path,await tx.read(path));
  for(const [path,value] of records)if(rows.get(path)===null)tx.create(path,value);else tx.update(path,value);
 });
 return {tenant,other};
}
for(const mode of ['node','workerd']){
 test(mode+': callable resolver exposes only public fields and preserves unavailable states',async()=>{
  now=epoch*1000;const f=await seed();
  await run(async tx=>{await tx.read(f.pub);tx.update(f.pub,{name:' Synthetic Dogstar ',tagline:' Synthetic public line ',brandColor:'#56779A',privateNote:'not public'});});
  const expected={slug:'dogstar-cap',name:'Synthetic Dogstar',tagline:'Synthetic public line',brandColor:'#56779A',published:true,quoteRequestsEnabled:true,businessType:'caps',demoWorkspace:false};
  assert.deepEqual(await gatewaySend(mode,'resolvePublicTenant',{tenantSlug:' dogstar-cap '},{app:null}),{status:200,body:{result:{status:'available',tenant:expected}},cache:'no-store'});
  assert.deepEqual((await gatewaySend(mode,'resolvePublicTenant',{tenantSlug:'another-brand'})).body,{result:{status:'not_found'}});
  assert.deepEqual((await gatewaySend(mode,'resolvePublicTenant',{tenantSlug:'../wrong'})).body,{result:{status:'invalid_slug'}});
  await run(async tx=>{await tx.read(f.pub);tx.update(f.pub,{published:false});});
  assert.deepEqual((await gatewaySend(mode,'resolvePublicTenant',{tenantSlug:'dogstar-cap'})).body,{result:{status:'unpublished'}});
  await run(async tx=>{await tx.read(f.root);tx.update(f.root,{active:false});});
  assert.deepEqual((await gatewaySend(mode,'resolvePublicTenant',{tenantSlug:'dogstar-cap'})).body,{result:{status:'suspended'}});
 });
 test(mode+': callable creates persisted briefing; authorized management rereads same record and refuses cross-tenant/revoked/client access',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f),p=brief();
  const out=await gatewaySend(mode,'createPublicQuoteRequest',p);
  assert.equal(out.status,200,JSON.stringify(out));const {requestId,references}=out.body.result;
  assert.equal(references.length,1);assert.equal(await quoteCount(f.root),1);
  const stored=await read(f.root+'/quoteRequests/'+requestId);
  assert.equal(stored.capCustomization.capColor,'Jeans');
  await run(async tx=>{const path=f.root+'/quoteRequests/'+requestId;await tx.read(path);tx.update(path,{internalSecret:'not a projected field',capCustomization:{...stored.capCustomization,internalSecret:'not a projected field'}});});
  for(const uid of ['synthetic-owner','synthetic-reader','synthetic-writer']){
   const detail=await gatewaySend(mode,'getManagementBriefing',{requestId},{token:bearer(uid)});
   assert.equal(detail.status,200,JSON.stringify(detail));assert.equal(detail.body.result.id,requestId);assert.equal(detail.body.result.capCustomization.capColor,'Jeans');assert.equal(detail.body.result.email,'test@example.invalid');assert.ok(!JSON.stringify(detail).includes('internalSecret'));assert.equal(detail.cache,'no-store');
  }
  for(const uid of ['synthetic-outsider','synthetic-client','synthetic-no-scope','synthetic-revoked']){
   const deny=await gatewaySend(mode,'getManagementBriefing',{requestId},{token:bearer(uid)});
   assert.ok([401,403].includes(deny.status),JSON.stringify(deny));assert.ok(!JSON.stringify(deny).includes('test@example.invalid'));
  }
  assert.equal((await gatewaySend(mode,'getManagementBriefing',{requestId})).status,401);
  assert.equal((await gatewaySend(mode,'getManagementBriefing',{requestId},{token:'invalid'})).status,401);
  assert.equal((await gatewaySend(mode,'getManagementBriefing',{requestId},{token:bearer('synthetic-owner'),app:null})).status,401);
  assert.equal((await gatewaySend(mode,'getManagementBriefing',{requestId,atelierId:other},{token:bearer('synthetic-owner')})).status,400);
  assert.equal((await gatewaySend(mode,'getManagementBriefing',{requestId:'../other'},{token:bearer('synthetic-owner')})).status,400);
  const wrong=key().replaceAll('-','');assert.equal((await gatewaySend(mode,'getManagementBriefing',{requestId:wrong},{token:bearer('synthetic-owner')})).status,404);
  await run(async tx=>{const member=f.root+'/members/synthetic-owner';await tx.read(member);tx.update(member,{active:false});});
  assert.equal((await gatewaySend(mode,'getManagementBriefing',{requestId},{token:bearer('synthetic-owner')})).status,403);
  assert.deepEqual((await gatewaySend(mode,'createPublicQuoteRequest',p)).body,out.body);
  assert.equal((await gatewaySend(mode,'createPublicQuoteRequest',{...p,input:{...p.input,capCustomization:{...p.input.capCustomization,quantity:3}}})).body.error.status,'ALREADY_EXISTS');
  assert.equal(await quoteCount(f.root),1);
 });
 test(mode+': unknown routes, cross origin, invalid envelope and excess body fail closed',async()=>{
  assert.equal((await gatewaySend(mode,'arbitraryFirestoreRead',{path:'users/synthetic-owner'})).status,404);
  assert.equal((await gatewaySend(mode,'resolvePublicTenant',{tenantSlug:'dogstar-cap'},{origin:'https://foreign.invalid'})).status,403);
  assert.equal((await gatewaySend(mode,'resolvePublicTenant',{}, {raw:'{"data":{},"extra":1}'})).status,400);
  assert.equal((await gatewaySend(mode,'resolvePublicTenant',{}, {raw:'x'.repeat(65537)})).status,413);
  assert.equal((await gatewaySend(mode,'resolvePublicTenant',{}, {method:'GET'})).status,405);
  assert.equal((await gatewaySend(mode,'resolvePublicTenant',{tenantSlug:'dogstar-cap'},{token:'invalid'})).status,401);
 });
}
test('gateway and intake activation defaults fail closed without configuration or database access',async()=>{
 const disabled=labGateway(jwk,cert,{enabled:false});
 assert.equal((await gatewaySend('node','resolvePublicTenant',{tenantSlug:'dogstar-cap'},{gateway:disabled})).status,503);
 const intakeClosed=labGateway(jwk,cert,{intakeEnabled:false});
 assert.equal((await gatewaySend('node','createPublicQuoteRequest',brief(),{gateway:intakeClosed})).body.error.status,'FAILED_PRECONDITION');
});

// Commercial policy tests use only synthetic emulator docs. Direct fixture writes are
// isolated to demo-cosmaker; dotted map keys are literal names, not update field paths.
async function seedCommercialDocument(path,fields){
 if(!/^ateliers\/proof-[a-f0-9-]+\/commercial\/(?:state|config)$/.test(path))throw Error('Synthetic fixture path required');
 const r=await fetch('http://127.0.0.1:18085/v1/projects/demo-cosmaker/databases/(default)/documents/'+path,{method:'PATCH',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},body:JSON.stringify({fields})});
 assert.equal(r.status,200,await r.text());
}
const s=v=>({stringValue:v}),b=v=>({booleanValue:v}),map=fields=>({mapValue:{fields}});
const commercialState=(planId,subscriptionStatus,trialUntil)=>({planId:s(planId),subscriptionStatus:s(subscriptionStatus),...(trialUntil===undefined?{}:{trialUntil:s(trialUntil)})});
const ownerAuth={token:bearer('synthetic-owner')};
const readCommercial=(mode,options=ownerAuth,data=null)=>gatewaySend(mode,'getTenantCommercialContext',data,options);
const readFeature=(mode,key,options=ownerAuth)=>gatewaySend(mode,'getTenantFeatureAccess',{featureKey:key},options);
const deniedFeature=featureKey=>({featureKey,allowed:false,available:false,implemented:false,configured:false,reason:'unknown_feature'});
for(const mode of ['node','workerd']){
 test(mode+': commercial context preserves pending assignment, all plans, subscription states and trial expiry boundary',async()=>{
  now=epoch*1000;const f=await seed();await seedManagers(f);
  const path=f.root+'/commercial/state';
  const empty=await readCommercial(mode);
  assert.deepEqual(empty,{status:200,body:{result:{assignment:'pending_assignment',state:null,demoWorkspace:false,temporaryAccessExpired:false}},cache:'no-store'});
  for(const planId of ['essencial','pro','premium']){
   await seedCommercialDocument(path,commercialState(planId,'active'));
   assert.deepEqual((await readCommercial(mode)).body,{result:{assignment:'assigned',state:{planId,subscriptionStatus:'active'},demoWorkspace:false,temporaryAccessExpired:false}});
  }
  for(const subscriptionStatus of ['suspended','past_due','cancelled']){
   await seedCommercialDocument(path,commercialState('premium',subscriptionStatus));
   const out=await readCommercial(mode);assert.equal(out.status,200);assert.equal(out.body.result.state.subscriptionStatus,subscriptionStatus);
   assert.equal(out.body.result.temporaryAccessExpired,false);
   assert.deepEqual((await readFeature(mode,'payments.checkout')).body,{result:deniedFeature('payments.checkout')});
  }
  for(const [offset,expired] of [[1,false],[0,true],[-1,true]]){
   const trialUntil=new Date(epoch*1000+offset).toISOString();
   await seedCommercialDocument(path,commercialState('premium','trial',trialUntil));
   const out=await readCommercial(mode);
   assert.deepEqual(out.body,{result:{assignment:'assigned',state:{planId:'premium',subscriptionStatus:'trial',trialUntil},demoWorkspace:false,temporaryAccessExpired:expired}});
  }
  // Existing no-plan/trial-without-date semantics are not silently repaired.
  await seedCommercialDocument(path,commercialState('premium','trial'));
  assert.equal((await readCommercial(mode)).body.result.temporaryAccessExpired,false);
  const trialUntil=new Date(epoch*1000-1).toISOString();
  await seedCommercialDocument(path,commercialState('premium','demo',trialUntil));
  assert.equal((await readCommercial(mode)).body.result.temporaryAccessExpired,true);
  // Reading never changes a subscription, generates a charge or creates any quote.
  assert.deepEqual(await read(path),{planId:'premium',subscriptionStatus:'demo',trialUntil});
  assert.equal(await quoteCount(f.root),0);
 });
 test(mode+': literal entitlement maps never activate TEST_ONLY; forged benefits and commercial writes denied',async()=>{
  now=epoch*1000;const f=await seed();await seedManagers(f);
  const statePath=f.root+'/commercial/state',configPath=f.root+'/commercial/config',featureKey='test_only.operation_probe';
  const stored={planId:'premium',subscriptionStatus:'active',entitlementOverrides:{[featureKey]:true},limitOverrides:{'test_only.operation_count':99}};
  await seedCommercialDocument(statePath,{...commercialState('premium','active'),entitlementOverrides:map({[featureKey]:b(true)}),limitOverrides:map({'test_only.operation_count':{integerValue:'99'}})});
  await seedCommercialDocument(configPath,{featureConfig:map({[featureKey]:b(true)})});
  assert.deepEqual((await readCommercial(mode)).body.result.state,stored);
  assert.deepEqual((await readFeature(mode,featureKey)).body,{result:deniedFeature(featureKey)});
  assert.deepEqual((await readFeature(mode,'unapproved.feature')).body,{result:deniedFeature('unapproved.feature')});
  for(const data of [{planId:'premium'},{entitlementOverrides:{[featureKey]:true}},{atelierId:f.root.slice(9)},{allowTestOnly:true}]){
   assert.equal((await readCommercial(mode,ownerAuth,data)).status,400);
   assert.equal((await gatewaySend(mode,'getTenantFeatureAccess',{featureKey,...data},ownerAuth)).status,400);
  }
  for(const op of ['runTestOnlyCommercialOperation','setTenantCommercialState','assignPlan','createCheckout','chargeSubscription']){
   assert.equal((await gatewaySend(mode,op,{},ownerAuth)).status,404);
  }
  assert.deepEqual(await read(statePath),stored);
  assert.deepEqual(await read(configPath),{featureConfig:{[featureKey]:true}});
  assert.equal(await quoteCount(f.root),0);
 });
 test(mode+': context active membership and settings permissions, revoked and malformed state fail closed',async()=>{
  now=epoch*1000;const f=await seed();const {tenant}=await seedManagers(f);
  const statePath=f.root+'/commercial/state';
  await seedCommercialDocument(statePath,commercialState('premium','active'));
  for(const uid of ['synthetic-reader','synthetic-writer','synthetic-no-scope']){
   const opts={token:bearer(uid)};
   assert.equal((await readCommercial(mode,opts)).status,200);
   assert.equal((await readFeature(mode,'unapproved.feature',opts)).status,403);
  }
  const settings=f.root+'/members/synthetic-no-scope';
  await run(async tx=>{await tx.read(settings);tx.update(settings,{permissions:['atelier:settings']});});
  assert.equal((await readFeature(mode,'unapproved.feature',{token:bearer('synthetic-no-scope')})).status,200);
  for(const uid of ['synthetic-outsider','synthetic-client','synthetic-revoked']){
   const opts={token:bearer(uid)};
   assert.ok([401,403].includes((await readCommercial(mode,opts)).status));
   assert.ok([401,403].includes((await readFeature(mode,'unapproved.feature',opts)).status));
  }
  assert.equal((await readCommercial(mode,{token:null})).status,401);
  assert.equal((await readCommercial(mode,{token:'invalid'})).status,401);
  assert.equal((await readCommercial(mode,{...ownerAuth,app:null})).status,401);
  await seedCommercialDocument(statePath,commercialState('unknown','active'));
  const invalidState=await readCommercial(mode);
  assert.equal(invalidState.status,400);assert.equal(invalidState.body.error.status,'FAILED_PRECONDITION');
  assert.ok(!JSON.stringify(invalidState).includes('unknown'));
  await seedCommercialDocument(statePath,commercialState('premium','trial','not-a-date'));
  assert.equal((await readCommercial(mode)).body.error.status,'FAILED_PRECONDITION');
  await seedCommercialDocument(statePath,commercialState('premium','active'));
  await run(async tx=>{const p='users/synthetic-owner';await tx.read(p);tx.update(p,{active:false});});
  assert.equal((await readCommercial(mode)).status,403);
  await run(async tx=>{const p='users/synthetic-owner';await tx.read(p);tx.update(p,{active:true,atelierId:tenant});await Promise.resolve();});
  await run(async tx=>{const p=f.root+'/members/synthetic-owner';await tx.read(p);tx.update(p,{active:false});});
  assert.equal((await readCommercial(mode)).status,403);
  await run(async tx=>{const p=f.root;await tx.read(p);tx.update(p,{active:false});});
  assert.equal((await readCommercial(mode,{token:bearer('synthetic-reader')})).status,403);
 });
}

const platformToken=(uid,claim=true)=>jwt({iss:'https://securetoken.google.com/cosmaker-7c53c',aud:'cosmaker-7c53c',sub:uid,iat:epoch-10,auth_time:epoch-60,exp:epoch+300,email_verified:true,firebase:{sign_in_provider:'password'},...(claim?{platformAdmin:true}:{})});
const adminAuth={token:platformToken('synthetic-platform-admin')};
const adminOp='updatePlatformTenantCommercialState';
const adminPayload=(target,operation,extra={})=>({atelierId:target,operation,reason:'Synthetic authorized commercial audit',...extra});
async function seedPlatform(){
 const profiles=['synthetic-platform-admin','synthetic-admin-stale','synthetic-admin-unclaimed'].map(uid=>'users/'+uid);
 await run(async tx=>{const old=await Promise.all(profiles.map(p=>tx.read(p)));for(let i=0;i<profiles.length;i++){const v={active:true,accountType:'platform_admin'};if(old[i])tx.update(profiles[i],v);else tx.create(profiles[i],v);}});
}
async function audits(target){
 const res=await fetch('http://127.0.0.1:18085/v1/projects/demo-cosmaker/databases/(default)/documents:runQuery',{method:'POST',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},body:JSON.stringify({structuredQuery:{from:[{collectionId:'auditLogs'}],where:{fieldFilter:{field:{fieldPath:'atelierId'},op:'EQUAL',value:{stringValue:target}}},limit:100}})});
 assert.equal(res.status,200);const rows=await res.json();return rows.filter(x=>x.document).map(x=>x.document.fields);
}
for(const mode of ['node','workerd']){
 test(mode+': global admin signed and live claim plus active global profile; atomic audit and preserved operational suspension',async()=>{
  now=epoch*1000;const f=await seed();const {tenant,other}=await seedManagers(f);await seedPlatform();
  const path=f.root+'/commercial/state',data=adminPayload(tenant,'assign_plan',{planId:'pro',subscriptionStatus:'active'});
  assert.equal((await gatewaySend(mode,adminOp,data)).status,401);
  for(const token of [bearer('synthetic-owner'),platformToken('synthetic-admin-stale'),platformToken('synthetic-admin-unclaimed',false),platformToken('synthetic-owner')]){
   assert.equal((await gatewaySend(mode,adminOp,data,{token})).status,403);
  }
  assert.equal((await gatewaySend(mode,adminOp,data,{...adminAuth,app:null})).status,401);
  assert.equal((await gatewaySend(mode,adminOp,{...data,atelierId:other},adminAuth)).status,403);
  assert.equal(await read(path),null);assert.equal((await audits(tenant)).length,0);
  await run(async tx=>{await tx.read(f.root);tx.update(f.root,{active:false});});
  const result=await gatewaySend(mode,adminOp,data,adminAuth);assert.equal(result.status,200,JSON.stringify(result));
  assert.deepEqual(await read(path),result.body.result.state);assert.equal((await read(f.root)).active,false);
  assert.equal(result.body.result.state.planId,'pro');assert.equal(result.body.result.state.subscriptionStatus,'active');
  const logs=await audits(tenant);assert.equal(logs.length,1);assert.equal(logs[0].actorId.stringValue,'synthetic-platform-admin');assert.equal(logs[0].action.stringValue,'platform.commercial.plan_assigned');assert.equal(logs[0].before.nullValue,null);assert.ok(logs[0].timestamp.timestampValue);
  const suspension=await gatewaySend(mode,adminOp,adminPayload(tenant,'set_status',{subscriptionStatus:'suspended'}),adminAuth);
  assert.equal(suspension.status,200,JSON.stringify(suspension));assert.equal((await read(path)).subscriptionStatus,'suspended');assert.equal((await audits(tenant)).length,2);
  assert.equal((await gatewaySend(mode,adminOp,adminPayload(tenant,'set_entitlement_override',{featureKey:'test_only.operation_probe',enabled:true}),adminAuth)).status,400);
  assert.equal((await gatewaySend(mode,adminOp,{...data,actorId:'forged'},adminAuth)).status,400);
  await run(async tx=>{const profile='users/synthetic-platform-admin';await tx.read(profile);tx.update(profile,{accountType:'atelier_member'});});
  assert.equal((await gatewaySend(mode,adminOp,data,adminAuth)).status,403);
  assert.equal((await read(path)).subscriptionStatus,'suspended');assert.equal((await audits(tenant)).length,2);
 });
 test(mode+': simultaneous trial grant is one-time, with a single committed audit and no charge',async()=>{
  now=epoch*1000;const f=await seed();const {tenant}=await seedManagers(f);await seedPlatform();
  const data=adminPayload(tenant,'start_trial');
  const results=await Promise.all(Array.from({length:4},()=>gatewaySend(mode,adminOp,data,adminAuth)));
  assert.equal(results.filter(r=>r.status===200).length,1,JSON.stringify(results.map(r=>r.status)));
  assert.ok(results.every(r=>[200,400,409,503].includes(r.status)));
  const stored=await read(f.root+'/commercial/state');assert.equal(stored.subscriptionStatus,'trial');assert.equal(stored.planId,'premium');assert.ok(Date.parse(stored.trialUntil)>epoch*1000);
  assert.equal((await audits(tenant)).length,1);
  assert.equal((await gatewaySend(mode,adminOp,data,adminAuth)).status,400);
  assert.equal((await audits(tenant)).length,1);
  assert.equal(await quoteCount(f.root),0);
 });
}
test('admin activation is separately disabled',async()=>{
 const gateway=labGateway(jwk,cert,{adminEnabled:false});
 assert.equal((await gatewaySend('node',adminOp,{}, {...adminAuth,gateway})).status,404);
});

const draftPayload=(tenant,requestId,n=1)=>({atelierId:tenant,requestId,items:Array.from({length:n},()=>({description:'Synthetic cap',category:'material',quantity:3,unitPrice:0.335})),urgencyFee:1.25,shipping:2.5,discount:0.5,depositPercentage:20,validUntil:'2028-01-01'});
const writerAuth={token:bearer('synthetic-writer')};
async function countItems(root,quoteId){
 const res=await fetch('http://127.0.0.1:18085/v1/projects/demo-cosmaker/databases/(default)/documents/'+root+'/quotes/'+quoteId+'/items?pageSize=110',{headers:{Authorization:'Bearer owner'}});
 assert.equal(res.status,200);const data=await res.json();assert.ok(!data.nextPageToken);return data.documents??[];
}
for(const mode of ['node','workerd']){
 test(mode+': authorized quote draft preserves 100 items, cents, audit and revision history',async()=>{
  now=epoch*1000;const f=await seed();const {tenant,other}=await seedManagers(f);
  const intake=await gatewaySend(mode,'createPublicQuoteRequest',brief());assert.equal(intake.status,200);
  const requestId=intake.body.result.requestId,data=draftPayload(tenant,requestId,100);
  for(const uid of ['synthetic-reader','synthetic-outsider','synthetic-client','synthetic-no-scope'])assert.equal((await gatewaySend(mode,'createQuoteDraft',data,{token:bearer(uid)})).status,403);
  assert.equal((await gatewaySend(mode,'createQuoteDraft',{...data,atelierId:other},writerAuth)).status,403);
  assert.equal((await gatewaySend(mode,'createQuoteDraft',draftPayload(tenant,requestId,101),writerAuth)).status,400);
  const out=await gatewaySend(mode,'createQuoteDraft',data,writerAuth);assert.equal(out.status,200,JSON.stringify(out));
  const {quoteId,total,depositAmount}=out.body.result;
  assert.equal(total,104.25);assert.equal(depositAmount,20.85);
  const items=await countItems(f.root,quoteId);assert.equal(items.length,100);
  const request=await read(f.root+'/quoteRequests/'+requestId);assert.equal(request.activeQuoteId,quoteId);assert.equal(request.status,'under_review');
  const quote=await read(f.root+'/quotes/'+quoteId);assert.equal(quote.requestId,requestId);assert.equal(quote.total,total);
  const sent=await gatewaySend(mode,'publishQuote',{atelierId:tenant,quoteId},writerAuth);assert.equal(sent.status,200,JSON.stringify(sent));
  assert.equal((await read(f.root+'/quoteRequests/'+requestId)).status,'quoted');
  const revision=await gatewaySend(mode,'createQuoteDraft',draftPayload(tenant,requestId),writerAuth);assert.equal(revision.status,200,JSON.stringify(revision));
  assert.equal((await read(f.root+'/quotes/'+quoteId)).status,'superseded');
  assert.equal((await countItems(f.root,quoteId)).length,100);
  assert.equal((await gatewaySend(mode,'publishQuote',{atelierId:tenant,quoteId},writerAuth)).status,400);
  assert.equal((await audits(tenant)).filter(x=>x.entity?.stringValue==='quote').length,3);
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId,decision:'approved'},writerAuth)).status,403);
 });
}

const quoteClientToken=(uid,email)=>jwt({iss:'https://securetoken.google.com/cosmaker-7c53c',aud:'cosmaker-7c53c',sub:uid,iat:epoch-10,auth_time:epoch-60,exp:epoch+300,email,email_verified:true,firebase:{sign_in_provider:'password'}});
const clientAuth={token:quoteClientToken('synthetic-client','test@example.invalid')};
const wrongClient={token:quoteClientToken('synthetic-reader','other@example.invalid')};
async function sentQuote(mode,f,tenant,depositPercentage=20,n=1){
 const intake=await gatewaySend(mode,'createPublicQuoteRequest',brief());assert.equal(intake.status,200,JSON.stringify(intake));
 const requestId=intake.body.result.requestId,draft=await gatewaySend(mode,'createQuoteDraft',{...draftPayload(tenant,requestId,n),depositPercentage},writerAuth);
 assert.equal(draft.status,200,JSON.stringify(draft));const quoteId=draft.body.result.quoteId;
 const sent=await gatewaySend(mode,'publishQuote',{atelierId:tenant,quoteId},writerAuth);assert.equal(sent.status,200,JSON.stringify(sent));
 return {quoteId,requestId,draft:draft.body.result};
}
for(const mode of ['node','workerd']){
 test(mode+': correct client reads and concurrent approval creates one deterministic order, immutable item snapshots and pending deposit',async()=>{
  now=epoch*1000;const f=await seed();const {tenant}=await seedManagers(f);
  const {quoteId,requestId,draft}=await sentQuote(mode,f,tenant,20,100),data={atelierId:tenant,quoteId,decision:'approved',comment:'Synthetic acceptance'};
  assert.equal((await gatewaySend(mode,'getClientQuote',{atelierId:tenant,quoteId},wrongClient)).status,403);
  const detail=await gatewaySend(mode,'getClientQuote',{atelierId:tenant,quoteId},clientAuth);assert.equal(detail.status,200,JSON.stringify(detail));assert.equal(detail.body.result.items.length,100);
  assert.equal((await gatewaySend(mode,'respondToQuote',data,wrongClient)).status,403);
  const results=await Promise.all(Array.from({length:4},()=>gatewaySend(mode,'respondToQuote',data,clientAuth)));
  assert.ok(results.some(r=>r.status===200),JSON.stringify(results.map(r=>({status:r.status,code:r.body.error?.status}))));
  const replay=await gatewaySend(mode,'respondToQuote',data,clientAuth);assert.equal(replay.status,200,JSON.stringify(replay));
  const order=await read(f.root+'/orders/'+quoteId),quote=await read(f.root+'/quotes/'+quoteId);
  assert.equal(quote.status,'approved');assert.equal(order.quoteId,quoteId);assert.equal(order.requestId,requestId);assert.equal(order.clientUserId,'synthetic-client');assert.equal(order.amountPaid,0);assert.equal(order.amountRemaining,draft.total);assert.equal(order.status,'waiting_deposit');
  assert.equal((await read(f.root+'/orders/'+quoteId+'/payments/deposit')).status,'pending');
  assert.equal((await read(f.root+'/quoteRequests/'+requestId)).status,'approved');
  const docs=await countItems(f.root,quoteId);
  for(const row of docs.slice(0,2)){const itemId=row.name.split('/').at(-1);assert.ok(await read(f.root+'/quotes/'+quoteId+'/approvedItems/'+itemId));assert.ok(await read(f.root+'/orders/'+quoteId+'/items/'+itemId));}
  assert.equal((await audits(tenant)).filter(x=>x.action?.stringValue==='order.created_from_approved_quote').length,1);
  assert.equal((await audits(tenant)).filter(x=>x.action?.stringValue==='quote.client_approved').length,1);
  assert.equal((await gatewaySend(mode,'createQuoteDraft',draftPayload(tenant,requestId),writerAuth)).status,400);
 });
 test(mode+': rejection, expiry, adjustments and zero-deposit approval preserve lifecycle',async()=>{
  now=epoch*1000;const f=await seed();const {tenant}=await seedManagers(f);
  const first=await sentQuote(mode,f,tenant),data={atelierId:tenant,quoteId:first.quoteId,decision:'request_changes',comment:'Synthetic revision requested'};
  assert.equal((await gatewaySend(mode,'respondToQuote',data,clientAuth)).status,200);
  assert.equal((await read(f.root+'/quoteRequests/'+first.requestId)).status,'adjustment_requested');
  assert.equal((await gatewaySend(mode,'respondToQuote',{...data,decision:'rejected'},clientAuth)).status,200);
  assert.equal((await read(f.root+'/quotes/'+first.quoteId)).status,'rejected');assert.equal(await read(f.root+'/orders/'+first.quoteId),null);
  const expired=await sentQuote(mode,f,tenant);
  await run(async tx=>{const p=f.root+'/quotes/'+expired.quoteId;await tx.read(p);tx.update(p,{validUntil:'2000-01-01'});});
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId:expired.quoteId,decision:'approved'},clientAuth)).status,400);
  assert.equal(await read(f.root+'/orders/'+expired.quoteId),null);
  const zero=await sentQuote(mode,f,tenant,0);
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId:zero.quoteId,decision:'approved'},clientAuth)).status,200);
  const order=await read(f.root+'/orders/'+zero.quoteId);assert.equal(order.status,'confirmed');assert.equal(await read(f.root+'/orders/'+zero.quoteId+'/payments/deposit'),null);
  assert.equal((await read(f.root+'/orders/'+zero.quoteId+'/productionStages/stage-start')).status,'pending');
 });
}

const managerAuth={token:bearer('synthetic-owner')};
async function put(path,value){await run(async tx=>{const prior=await tx.read(path);if(prior)tx.update(path,value);else tx.create(path,value);});}
async function legacyApproved(mode,f,tenant){
 const {quoteId,requestId,draft}=await sentQuote(mode,f,tenant,20,2);
 const path=f.root+'/quotes/'+quoteId,rp=f.root+'/quoteRequests/'+requestId,quote=await read(path);
 const approvedAt=new Date(epoch*1000-60000),clientId='synthetic-client';
 const snapshot={requestId,materialsCost:quote.materialsCost,laborCost:quote.laborCost,otherCost:quote.otherCost,urgencyFee:quote.urgencyFee,shipping:quote.shipping,discount:quote.discount,subtotal:quote.subtotal,total:quote.total,depositPercentage:quote.depositPercentage,depositAmount:quote.depositAmount,validUntil:quote.validUntil,expectedStartDate:null,expectedCompletionDate:null,approvedAt};
 await put(f.root+'/clients/'+clientId,{id:clientId,userId:clientId,email:'test@example.invalid',name:'Synthetic'});
 await put(path,{status:'approved',clientId,approvedBy:clientId,approvedAt,approvedSnapshot:snapshot,clientComment:'Legacy'});
 await put(rp,{status:'approved',clientId});
 const originals=await countItems(f.root,quoteId);
 for(const row of originals){const itemId=row.name.split('/').at(-1),item=await read(path+'/items/'+itemId);await put(path+'/approvedItems/'+itemId,{...item,snapshotAt:approvedAt,internalSecret:'not copied'});await put(path+'/items/'+itemId,{total:999,internalSecret:'not visible',id:'spoofed'});}
 await put(f.root+'/measurementProfiles/profile',{clientId,active:true,name:'Synthetic measurement',updatedAt:approvedAt});
 await put(f.root+'/measurementProfiles/profile/measurements/head',{type:'circumference',label:'Head',value:58,unit:'cm',internalSecret:'not copied'});
 return {quoteId,requestId,draft,path,rp,snapshot};
}
for(const mode of ['node','workerd']){
 test(mode+': private legacy recovery uses immutable approved items, measurements and no duplicate after lost commit',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f);
  const {quoteId,path,snapshot}=await legacyApproved(mode,f,tenant),data={atelierId:tenant,quoteId};
  const orderPath=f.root+'/orders/'+quoteId;
  assert.equal((await gatewaySend(mode,'recoverApprovedOrder',data,writerAuth)).status,403);
  assert.equal((await gatewaySend(mode,'recoverApprovedOrder',{...data,atelierId:other},managerAuth)).status,403);
  const lost=await gatewaySend(mode,'recoverApprovedOrder',data,{...managerAuth,loseCommit:true});
  assert.equal(lost.status,503,JSON.stringify(lost));
  const order=await read(orderPath);assert.equal(order.approvedQuoteSnapshot.total,snapshot.total);
  const replay=await gatewaySend(mode,'recoverApprovedOrder',data,managerAuth);assert.deepEqual(replay.body,{result:{orderId:quoteId,alreadyRecovered:true}});
  const originals=await countItems(f.root,quoteId);
  for(const row of originals){const itemId=row.name.split('/').at(-1),item=await read(orderPath+'/items/'+itemId);assert.notEqual(item.total,999);assert.equal(item.internalSecret,undefined);}
  const measurement=await read(orderPath+'/measurementSnapshot/head');assert.equal(measurement.value,58);assert.equal(measurement.internalSecret,undefined);
  assert.equal((await read(orderPath+'/payments/deposit')).status,'pending');
  assert.equal((await audits(tenant)).filter(x=>x.action?.stringValue==='order.recovered_from_approved_quote').length,1);
  const detail=await gatewaySend(mode,'getClientQuote',data,clientAuth);assert.equal(detail.status,200);assert.ok(!JSON.stringify(detail).includes('internalSecret'));assert.ok(detail.body.result.items.every(i=>i.id!=='spoofed'&&i.total!==999));
 });
 test(mode+': recovery denies orphan destination and overflow without durable write; expiry is private and idempotent',async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f);
  const legacy=await legacyApproved(mode,f,tenant),op=f.root+'/orders/'+legacy.quoteId;
  await put(op+'/statusHistory/orphan',{status:'confirmed'});
  assert.equal((await gatewaySend(mode,'recoverApprovedOrder',{atelierId:tenant,quoteId:legacy.quoteId},managerAuth)).status,400);
  assert.equal(await read(op),null);
  const overflow=await legacyApproved(mode,f,tenant);
  const extra=Array.from({length:99},(_,i)=>overflow.path+'/approvedItems/extra-'+i);
  await labDb().transaction({writeLimit:110,authorize:internal,execute:async tx=>{await tx.readMany(extra);for(const p of extra)tx.create(p,{description:'Extra',category:'material',quantity:1,unitPrice:1,total:1});}});
  assert.equal((await gatewaySend(mode,'recoverApprovedOrder',{atelierId:tenant,quoteId:overflow.quoteId},managerAuth)).status,503);
  assert.equal(await read(f.root+'/orders/'+overflow.quoteId),null);
  const second=await sentQuote(mode,f,tenant);
  const data={atelierId:tenant,quoteId:second.quoteId};
  await put(f.root+'/quotes/'+second.quoteId,{validUntil:'2000-01-01'});
  assert.equal((await gatewaySend(mode,'expireQuote',data,clientAuth)).status,403);
  assert.deepEqual((await gatewaySend(mode,'expireQuote',data,writerAuth)).body,{result:{quoteId:second.quoteId,alreadyExpired:false}});
  assert.deepEqual((await gatewaySend(mode,'expireQuote',data,writerAuth)).body,{result:{quoteId:second.quoteId,alreadyExpired:true}});
  assert.equal((await read(f.root+'/quoteRequests/'+second.requestId)).status,'expired');
  assert.equal((await audits(tenant)).filter(x=>x.action?.stringValue==='quote.expired').length,1);
 });
 test(mode+': approved response lost after actual commit is recovered without a second order',async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f),{quoteId}=await sentQuote(mode,f,tenant,0);
  const data={atelierId:tenant,quoteId,decision:'approved',comment:'Synthetic lost reply'};
  const lost=await gatewaySend(mode,'respondToQuote',data,{...clientAuth,loseCommit:true});assert.equal(lost.status,503,JSON.stringify(lost));
  assert.equal((await read(f.root+'/orders/'+quoteId)).status,'confirmed');
  assert.deepEqual((await gatewaySend(mode,'respondToQuote',data,clientAuth)).body,{result:{quoteId,decision:'approved'}});
  assert.equal((await audits(tenant)).filter(x=>x.action?.stringValue==='order.created_from_approved_quote').length,1);
 });
}


for(const mode of ['node','workerd']){
 test(mode+': production stages, permission and race guards, client approval and tracking persist',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f),{quoteId}=await sentQuote(mode,f,tenant,0);
  const orderId=quoteId,root=f.root+'/orders/'+orderId;
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId,decision:'approved'},clientAuth)).status,200);
  const stage=(stageId,action,extra={},auth=managerAuth)=>gatewaySend(mode,'updateProductionStage',{atelierId:tenant,orderId,stageId,action,...extra},auth);
  assert.equal((await stage('stage-start','start',{},writerAuth)).status,403);
  assert.equal((await gatewaySend(mode,'updateProductionStage',{atelierId:other,orderId,stageId:'stage-start',action:'start'},managerAuth)).status,403);
  assert.equal((await stage('stage-modeling','start')).status,400);
  assert.equal((await stage('stage-start','start')).status,200);
  const updates=await Promise.all([stage('stage-start','progress',{progress:20}),stage('stage-start','progress',{progress:80})]);
  assert.ok(updates.some(x=>x.status===200));assert.equal((await read(root+'/productionStages/stage-start')).progress,80);
  assert.equal((await stage('stage-start','progress',{progress:10})).status,400);
  assert.equal((await stage('stage-start','block',{note:'Synthetic material delay'})).body.result.status,'paused');
  assert.equal((await stage('stage-start','start')).status,200);
  assert.equal((await stage('stage-start','complete')).status,200);
  for(const sid of ['stage-modeling','stage-production']){assert.equal((await stage(sid,'start')).status,200);assert.equal((await stage(sid,'complete')).status,200);}
  assert.equal((await stage('stage-fitting','start')).status,200);
  assert.equal((await stage('stage-fitting','complete')).status,400);
  await put(root+'/photos/synthetic-ready',{atelierId:tenant,orderId,stageId:'stage-fitting',visibleToClient:true,uploadStatus:'ready'});
  assert.equal((await stage('stage-fitting','complete')).status,200);
  let fitting=await read(root+'/productionStages/stage-fitting'),approvalId=fitting.pendingApprovalId;
  assert.equal(fitting.status,'waiting_approval');
  const response=(decision,comment,auth=clientAuth)=>gatewaySend(mode,'respondToProductionApproval',{atelierId:tenant,orderId,approvalId,decision,comment},auth);
  assert.equal((await response('approved','OK',wrongClient)).status,403);
  assert.equal((await response('changes_requested','Synthetic fitting adjustment')).status,200);
  assert.equal((await read(root)).status,'adjustments');
  assert.equal((await stage('stage-fitting','complete')).status,200);
  approvalId=(await read(root+'/productionStages/stage-fitting')).pendingApprovalId;
  assert.equal((await response('approved','OK')).status,200);
  assert.equal((await response('approved','OK')).status,200);
  assert.equal((await stage('stage-finishing','start')).status,200);
  assert.equal((await stage('stage-finishing','complete')).body.result.status,'waiting_final_payment');
  assert.equal((await stage('stage-shipping','start')).status,400);
  // Synthetic fixture represents externally reconciled final balance. No actual payment or gateway call.
  await put(root,{amountRemaining:0});
  await put(root,{status:'ready_to_ship'});
  assert.equal((await stage('stage-shipping','start')).status,200);
  assert.equal((await stage('stage-shipping','complete')).body.result.status,'shipped');
  const detail=await gatewaySend(mode,'getClientOrderTracking',{atelierId:tenant,orderId},clientAuth);
  assert.equal(detail.status,200,JSON.stringify(detail));assert.equal(detail.body.result.order.progress,100);assert.equal(detail.body.result.order.status,'shipped');assert.ok(detail.body.result.history.length>5);assert.equal(detail.body.result.approvals.length,2);
  assert.equal((await gatewaySend(mode,'getClientOrderTracking',{atelierId:tenant,orderId},wrongClient)).status,403);
  const stored=await read(root+'/productionStages/stage-fitting');assert.ok(stored.completedAt instanceof Date);assert.equal(stored.status,'completed');
  const logs=await audits(tenant);assert.ok(logs.some(x=>x.action?.stringValue==='production.client_approved_stage'&&x.actorId?.stringValue==='synthetic-client'&&x.timestamp?.timestampValue));
  assert.ok(logs.some(x=>x.action?.stringValue==='production.stage_complete'&&x.actorId?.stringValue==='synthetic-owner'&&x.timestamp?.timestampValue));
 });
 test(mode+': manual deposit bookkeeping atomic and replay does not duplicate stages/history',async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f),{quoteId}=await sentQuote(mode,f,tenant,20);
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId,decision:'approved'},clientAuth)).status,200);
  const data={atelierId:tenant,orderId:quoteId,method:'pix',reference:'Synthetic offline reconciliation'};
  assert.equal((await gatewaySend(mode,'confirmOrderDeposit',data,writerAuth)).status,403);
  const out=await gatewaySend(mode,'confirmOrderDeposit',data,managerAuth);assert.equal(out.status,200,JSON.stringify(out));assert.equal(out.body.result.alreadyConfirmed,false);
  const replay=await gatewaySend(mode,'confirmOrderDeposit',data,managerAuth);assert.equal(replay.body.result.alreadyConfirmed,true);
  const path=f.root+'/orders/'+quoteId,order=await read(path);
  assert.equal(order.status,'confirmed');assert.equal((await read(path+'/payments/deposit')).confirmedBy,'synthetic-owner');
  assert.equal((await read(path+'/productionStages/stage-start')).status,'pending');
  assert.equal((await audits(tenant)).filter(x=>x.action?.stringValue==='payment.deposit_confirmed_manually').length,1);
 });
}
