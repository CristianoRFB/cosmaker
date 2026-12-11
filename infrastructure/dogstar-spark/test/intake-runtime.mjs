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
import {deflateSync,inflateSync} from 'node:zlib';
import {createPrivateChunkStore} from '../src/private-chunks.mjs';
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
  for(const patch of [{budgetMin:null},{budgetMin:false},{budgetMax:[20]},{budgetMin:'0x10'},{eventDate:'2027-12-14'}]){
   const submissionKey=key();
   const invalid=await domainSend(mode,{...p,submissionKey,input:{...p.input,...patch}});
   assert.equal(invalid.status,400);
   assert.equal(await read(submissionPath(f.root,submissionKey)),null);
  }
  // AVT-05: the public cap count is strictly an integer, unlike material units in a quote.
  for(const quantity of [-1,0,0.5,null,'2',51,Number.MAX_SAFE_INTEGER]){
   const submissionKey=key();
   const invalid=await domainSend(mode,{...p,submissionKey,input:{...p.input,capCustomization:{...p.input.capCustomization,quantity}}});
   assert.equal(invalid.status,400);
   assert.equal(await read(submissionPath(f.root,submissionKey)),null);
  }
  assert.equal(await quoteCount(f.root),0);assert.equal(await read(f.rate),null);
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
async function gatewaySend(mode,op,data,{token=null,app=tok,origin='http://localhost',raw,method='POST',gateway=gatewayNode,loseCommit=false,submissionKey=null,privateApprovalRequired=false,legacyPortalEnabled=false,intakeQuotaMode=''}={}){
 const url='http://localhost/api/callable/'+op;
 const init={method,headers:{'content-type':'application/json',...(mode==='workerd'&&typeof raw==='string'&&Buffer.byteLength(raw)>65536?{connection:'close'}:{}),...(token?{authorization:'Bearer '+token}:{}),...(app?{'X-Firebase-AppCheck':app}:{}),...(origin?{origin}:{}),...(loseCommit?{'x-lab-lose-commit':'1'}:{}),...(privateApprovalRequired?{'x-lab-private-approval':'1'}:{}),...(legacyPortalEnabled?{'x-lab-legacy-portal':'1'}:{}),...(intakeQuotaMode?{'x-lab-intake-quota':intakeQuotaMode}:{}),...(submissionKey?{'x-submission-key':submissionKey}:{})},...(method==='POST'?{body:raw??JSON.stringify({data})}:{})};
 let r;
 try{r=mode==='node'?await (loseCommit||privateApprovalRequired||legacyPortalEnabled||intakeQuotaMode?labGateway(jwk,cert,{loseCommit,privateApprovalRequired,legacyPortalEnabled,intakeQuotaMode,clock:()=>now}):gateway).fetch(new Request(url,init)):await mf.dispatchFetch(url,init);}
 catch(e){const code=typeof e?.cause?.code==='string'&&/^[A-Z0-9_]{1,64}$/.test(e.cause.code)?e.cause.code:'UNKNOWN';throw new Error('Gateway test transport failed: '+mode+' '+method+' '+op+' '+code);}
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
  // An early 413 may close a socket with an unread body. Explicitly retire
  // that test connection; subsequent GET and invalid-token assertions still run.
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
  // AVT-04: canonical totals only; malformed inputs must leave the request and audit unchanged.
  const requestPath=f.root+'/quoteRequests/'+requestId,before=await read(requestPath),beforeAudits=(await audits(tenant)).length;
  const one=draftPayload(tenant,requestId);
  for(const patch of [{total:0},{currency:'USD'},{discount:999999},{validUntil:'2027-02-30'},{expectedStartDate:'2027-02-30'},{expectedCompletionDate:'2027-02-30'},
   {items:[{...one.items[0],unitPrice:-1}]},{items:[{...one.items[0],category:['material']}]},{items:[{...one.items[0],quantity:0}]}]){
   const denied=await gatewaySend(mode,'createQuoteDraft',{...one,...patch},writerAuth);
   assert.equal(denied.status,400,JSON.stringify(denied));
  }
  assert.deepEqual(await read(requestPath),before);
  assert.equal((await audits(tenant)).length,beforeAudits);
  // Unknown item total is discarded by the shared policy; only computed cents persist.
  const out=await gatewaySend(mode,'createQuoteDraft',{...data,items:data.items.map(item=>({...item,total:0}))},writerAuth);assert.equal(out.status,200,JSON.stringify(out));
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
  // Real manual recording in the emulator, no bank/payment provider call.
  const beforeFinal=await read(root),finalInput={atelierId:tenant,orderId,method:'pix',reference:'Synthetic verified receipt',expectedAmount:beforeFinal.amountRemaining};
  assert.equal((await gatewaySend(mode,'confirmOrderFinalPayment',finalInput,writerAuth)).status,403);
  assert.equal((await gatewaySend(mode,'confirmOrderFinalPayment',{...finalInput,expectedAmount:finalInput.expectedAmount+1},managerAuth)).status,400);
  const final=await gatewaySend(mode,'confirmOrderFinalPayment',finalInput,managerAuth);assert.equal(final.status,200,JSON.stringify(final));assert.equal(final.body.result.alreadyConfirmed,false);
  const replay=await gatewaySend(mode,'confirmOrderFinalPayment',finalInput,managerAuth);assert.equal(replay.status,200);assert.equal(replay.body.result.alreadyConfirmed,true);
  assert.equal((await read(root)).amountRemaining,0);
  assert.equal((await read(root+'/payments/final')).amount,beforeFinal.amountRemaining);
  assert.equal((await audits(tenant)).filter(x=>x.action?.stringValue==='payment.final_confirmed_manually').length,1);
  assert.equal((await stage('stage-shipping','start')).status,200);
  assert.equal((await stage('stage-shipping','complete')).body.result.status,'shipped');
  const detail=await gatewaySend(mode,'getClientOrderTracking',{atelierId:tenant,orderId},clientAuth);
  assert.equal(detail.status,200,JSON.stringify(detail));assert.equal(detail.body.result.order.progress,100);assert.equal(detail.body.result.order.status,'shipped');assert.ok(detail.body.result.history.length>5);assert.equal(detail.body.result.approvals.length,2);
  assert.equal((await gatewaySend(mode,'getClientOrderTracking',{atelierId:tenant,orderId},wrongClient)).status,403);
  const transition=(action,expectedStatus,reference='Synthetic delivery evidence',auth=managerAuth)=>gatewaySend(mode,'transitionOrderLifecycle',{atelierId:tenant,orderId,action,expectedStatus,reference},auth);
  assert.equal((await transition('complete','delivered')).status,409);
  assert.equal((await transition('confirm_delivery','shipped','Synthetic delivery evidence',writerAuth)).status,403);
  assert.equal((await transition('confirm_delivery','shipped')).body.result.status,'delivered');
  assert.equal((await transition('confirm_delivery','shipped')).body.result.alreadyApplied,true);
  assert.equal((await transition('confirm_delivery','shipped','Changed evidence')).status,400);
  assert.equal((await transition('complete','delivered','Synthetic closure evidence')).body.result.status,'completed');
  assert.equal((await transition('confirm_delivery','shipped')).body.result.status,'completed');
  const completeTracking=await gatewaySend(mode,'getClientOrderTracking',{atelierId:tenant,orderId},clientAuth);
  assert.equal(completeTracking.body.result.order.status,'completed');assert.ok(!JSON.stringify(completeTracking).includes('Synthetic delivery evidence'));
  assert.equal((await read(root+'/statusHistory/lifecycle-delivered')).source,'manual_order_confirm_delivery');
  assert.equal((await audits(tenant)).filter(x=>x.action?.stringValue==='order.confirm_delivery').length,1);
  assert.equal((await audits(tenant)).filter(x=>x.action?.stringValue==='order.complete').length,1);
  const stored=await read(root+'/productionStages/stage-fitting');assert.ok(stored.completedAt instanceof Date);assert.equal(stored.status,'completed');
  const logs=await audits(tenant);assert.ok(logs.some(x=>x.action?.stringValue==='production.client_approved_stage'&&x.actorId?.stringValue==='synthetic-client'&&x.timestamp?.timestampValue));
  assert.ok(logs.some(x=>x.action?.stringValue==='production.stage_complete'&&x.actorId?.stringValue==='synthetic-owner'&&x.timestamp?.timestampValue));
 });
 test(mode+': manual deposit bookkeeping atomic and replay does not duplicate stages/history',async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f),{quoteId}=await sentQuote(mode,f,tenant,20);
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId,decision:'approved'},clientAuth)).status,200);
  const data={atelierId:tenant,orderId:quoteId,method:'pix',reference:'Synthetic offline reconciliation'};
  const beforePath=f.root+'/orders/'+quoteId,beforeOrder=await read(beforePath),beforePayment=await read(beforePath+'/payments/deposit'),beforeAudits=(await audits(tenant)).length;
  assert.equal((await gatewaySend(mode,'confirmOrderDeposit',data,writerAuth)).status,403);
  assert.equal((await gatewaySend(mode,'confirmOrderDeposit',data,clientAuth)).status,403);
  for(const forged of [{...data,status:'paid'},{...data,amount:0},{...data,currency:'USD'}]){
   const denied=await gatewaySend(mode,'confirmOrderDeposit',forged,clientAuth);
   assert.ok([400,403].includes(denied.status),JSON.stringify(denied));
  }
  assert.deepEqual(await read(beforePath),beforeOrder);
  assert.deepEqual(await read(beforePath+'/payments/deposit'),beforePayment);
  assert.equal((await audits(tenant)).length,beforeAudits);
  const out=await gatewaySend(mode,'confirmOrderDeposit',data,managerAuth);assert.equal(out.status,200,JSON.stringify(out));assert.equal(out.body.result.alreadyConfirmed,false);
  const replay=await gatewaySend(mode,'confirmOrderDeposit',data,managerAuth);assert.equal(replay.body.result.alreadyConfirmed,true);
  assert.equal((await gatewaySend(mode,'confirmOrderDeposit',{...data,reference:'Different receipt'},managerAuth)).status,400);
  const path=f.root+'/orders/'+quoteId,order=await read(path);
  assert.equal(order.status,'confirmed');assert.equal((await read(path+'/payments/deposit')).confirmedBy,'synthetic-owner');
  assert.equal((await read(path+'/productionStages/stage-start')).status,'pending');
  assert.equal((await audits(tenant)).filter(x=>x.action?.stringValue==='payment.deposit_confirmed_manually').length,1);
 });
}

for(const mode of ['node','workerd']){
 test(mode+': unpaid order cancellation preserves snapshot and closes pending receipt with replay',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f),{quoteId}=await sentQuote(mode,f,tenant,20);
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId,decision:'approved'},clientAuth)).status,200);
  const path=f.root+'/orders/'+quoteId,before=await read(path);
  const input={atelierId:tenant,orderId:quoteId,action:'cancel_unpaid',expectedStatus:'waiting_deposit',reference:'Synthetic cancellation before work'};
  assert.equal((await gatewaySend(mode,'transitionOrderLifecycle',input,writerAuth)).status,403);
  assert.equal((await gatewaySend(mode,'transitionOrderLifecycle',{...input,atelierId:other},managerAuth)).status,403);
  const first=await gatewaySend(mode,'transitionOrderLifecycle',input,managerAuth);assert.equal(first.status,200,JSON.stringify(first));assert.equal(first.body.result.status,'cancelled');
  assert.equal((await gatewaySend(mode,'transitionOrderLifecycle',input,managerAuth)).body.result.alreadyApplied,true);
  assert.equal((await gatewaySend(mode,'transitionOrderLifecycle',{...input,reference:'Different reason'},managerAuth)).status,400);
  const saved=await read(path);assert.equal(saved.amountRemaining,0);assert.equal(saved.amountPaid,0);assert.deepEqual(saved.approvedQuoteSnapshot,before.approvedQuoteSnapshot);assert.equal((await read(path+'/payments/deposit')).status,'cancelled');
  assert.equal((await gatewaySend(mode,'confirmOrderDeposit',{atelierId:tenant,orderId:quoteId,method:'pix'},managerAuth)).status,400);
  assert.equal((await audits(tenant)).filter(x=>x.action?.stringValue==='order.cancel_unpaid').length,1);
  assert.equal((await gatewaySend(mode,'getClientOrderTracking',{atelierId:tenant,orderId:quoteId},clientAuth)).body.result.order.status,'cancelled');
 });
 test(mode+': cancellation refuses paid or already-started order',async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f),{quoteId}=await sentQuote(mode,f,tenant,20);
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId,decision:'approved'},clientAuth)).status,200);
  assert.equal((await gatewaySend(mode,'confirmOrderDeposit',{atelierId:tenant,orderId:quoteId,method:'pix'},managerAuth)).status,200);
  assert.equal((await gatewaySend(mode,'transitionOrderLifecycle',{atelierId:tenant,orderId:quoteId,action:'cancel_unpaid',expectedStatus:'confirmed',reference:'Synthetic denied cancellation'},managerAuth)).status,400);
  assert.equal((await read(f.root+'/orders/'+quoteId)).status,'confirmed');
  const zero=await sentQuote(mode,f,tenant,0);
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId:zero.quoteId,decision:'approved'},clientAuth)).status,200);
  assert.equal((await gatewaySend(mode,'updateProductionStage',{atelierId:tenant,orderId:zero.quoteId,stageId:'stage-start',action:'start'},managerAuth)).status,200);
  assert.equal((await gatewaySend(mode,'transitionOrderLifecycle',{atelierId:tenant,orderId:zero.quoteId,action:'cancel_unpaid',expectedStatus:'confirmed',reference:'Synthetic denied started work'},managerAuth)).status,400);
 });
 test(mode+': deposit confirmation races unpaid cancellation without partial ledger',async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f),{quoteId}=await sentQuote(mode,f,tenant,20);
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId,decision:'approved'},clientAuth)).status,200);
  const path=f.root+'/orders/'+quoteId;
  const outcomes=await Promise.all([
   gatewaySend(mode,'confirmOrderDeposit',{atelierId:tenant,orderId:quoteId,method:'pix',reference:'Synthetic race receipt'},managerAuth),
   gatewaySend(mode,'transitionOrderLifecycle',{atelierId:tenant,orderId:quoteId,action:'cancel_unpaid',expectedStatus:'waiting_deposit',reference:'Synthetic race cancel'},managerAuth)
  ]);
  assert.equal(outcomes.filter(x=>x.status===200).length,1,JSON.stringify(outcomes));
  const order=await read(path),payment=await read(path+'/payments/deposit'),firstStage=await read(path+'/productionStages/stage-start');
  if(order.status==='cancelled'){assert.equal(payment.status,'cancelled');assert.equal(order.amountPaid,0);assert.equal(order.amountRemaining,0);assert.equal(firstStage,null);}
  else{assert.equal(order.status,'confirmed');assert.equal(payment.status,'paid');assert.equal(order.amountPaid,payment.amount);assert.equal(Math.round((order.amountPaid+order.amountRemaining)*100),Math.round(order.approvedQuoteSnapshot.total*100));assert.equal(firstStage.status,'pending');}
 });
}
// S016 — actual Firestore + RTDB + pinned workerd. All bytes and identities synthetic.
const MB=1024*1024;
const crcTable=new Uint32Array(256);for(let i=0;i<256;i++){let c=i;for(let n=0;n<8;n++)c=c&1?0xedb88320^(c>>>1):c>>>1;crcTable[i]=c>>>0;}
function pngChunk(type,data){const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length);b.write(type,4,4,'ascii');Buffer.from(data).copy(b,8);let c=0xffffffff;for(let i=4;i<b.length-4;i++)c=crcTable[(c^b[i])&255]^(c>>>8);b.writeUInt32BE((c^0xffffffff)>>>0,b.length-4);return b;}
function syntheticPng(exactSize){
 const width=exactSize?1024:1,height=exactSize?3410:1,raw=Buffer.alloc((width*3+1)*height);
 // Each scanline has filter=0, deterministic non-sensitive RGB fixture.
 for(let y=0;y<height;y++)raw.fill((y*31+17)%256,y*(width*3+1)+1,(y+1)*(width*3+1));
 const h=Buffer.alloc(13);h.writeUInt32BE(width);h.writeUInt32BE(height,4);h[8]=8;h[9]=2;
 const z=deflateSync(raw,{level:0});assert.deepEqual(inflateSync(z),raw);
 const first=[Buffer.from('89504e470d0a1a0a','hex'),pngChunk('IHDR',h),pngChunk('IDAT',z)],last=pngChunk('IEND',Buffer.alloc(0));
 if(exactSize){const extra=exactSize-first.reduce((n,x)=>n+x.length,0)-last.length-12;assert.ok(extra>=6&&extra<65536,extra);const text=Buffer.alloc(extra,32);text.write('Note');text[4]=0;first.push(pngChunk('tEXt',text));}
 const result=Buffer.concat([...first,last]);if(exactSize)assert.equal(result.length,exactSize);return result;
}
const fileHash=b=>createHash('sha256').update(b).digest('hex');
async function newReference(mode,f,tenant,bytes,contentType='image/png'){
 const input=brief();input.references=[{name:'synthetic.png',contentType,size:bytes.length}];
 const out=await gatewaySend(mode,'createPublicQuoteRequest',input);assert.equal(out.status,200,JSON.stringify(out));
 const saved=out.body.result,ref=saved.references[0],parent=saved.requestId;
 return {kind:'reference',tenant,parent,file:ref.uploadId,secret:input.submissionKey,metadata:ref.storagePath,manifest:f.root+'/privateFileManifests/'+ref.uploadId};
}
async function fileRequest(mode,s,action,{token=null,secret=s.secret,app=tok,bytes,hash,size,index,quotaMode='',expire=false,shortTtl=false,filesEnabled=true,privateApprovalRequired=false}={}){
 const url='http://localhost/api/files/'+s.kind+'/'+s.tenant+'/'+s.parent+'/'+s.file+'/'+action+(index===undefined?'':'/'+index);
 const method=action==='chunk'?'PUT':['status','download','client-download'].includes(action)?'GET':'POST';
 const headers={...(token?{authorization:'Bearer '+token}:{}),...(secret?{'x-submission-key':secret}:{}),...(app?{'X-Firebase-AppCheck':app}:{}),...(hash?{'x-file-sha256':hash}:{}),...(size!==undefined?{'x-file-size':String(size)}:{}),...(bytes?{'content-type':'application/octet-stream'}:{}),...(quotaMode?{'x-lab-quota':quotaMode}:{}),...(expire?{'x-lab-expire':'1'}:{}),...(shortTtl?{'x-lab-short-ttl':'1'}:{}),...(privateApprovalRequired?{'x-lab-private-approval':'1'}:{})};
 const init={method,headers,...(bytes?{body:bytes}:{})};
 return mode==='node'?labGateway(jwk,cert,{clock:()=>now,quotaMode,fileOffset:expire?2000:0,shortTtl,filesEnabled,privateApprovalRequired}).fetch(new Request(url,init)):mf.dispatchFetch(url,init);
}
async function fileJson(mode,s,action,opts){const r=await fileRequest(mode,s,action,opts);return {status:r.status,body:await r.json()};}
const beginFile=(mode,s,b,extra={})=>fileJson(mode,s,'begin',{hash:fileHash(b),size:b.length,...extra});
const uploadChunk=(mode,s,b,index,extra={})=>fileJson(mode,s,'chunk',{index,bytes:b.subarray(index*MB,Math.min((index+1)*MB,b.length)),...extra});
const fileManager={token:managerAuth.token,secret:null},fileClient={token:clientAuth.token,secret:null};
const rtPath=(s,index)=>'private-files-v1/'+s.tenant+'/'+s.kind+'/'+s.parent+'/'+s.file+'/'+index;
async function fileRaw(s,index,method='GET',value){
 const r=await fetch('http://127.0.0.1:19100/'+rtPath(s,index)+'.json?ns=demo-cosmaker-default-rtdb',{method,headers:{Authorization:'Bearer owner','Content-Type':'application/json'},...(value===undefined?{}:{body:JSON.stringify(value)})});assert.equal(r.ok,true);return r.json();
}
for(const mode of ['node','workerd']){
 test(mode+': 10 MiB private reference, immutable resume, verified download and revocation',{timeout:120000},async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f),bytes=syntheticPng(10*MB),s=await newReference(mode,f,tenant,bytes);
  assert.equal((await beginFile(mode,s,bytes,{app:null})).status,401);
  assert.equal((await beginFile(mode,s,bytes,{secret:key()})).status,403);
  assert.equal((await beginFile(mode,{...s,tenant:other},bytes)).status,403);
  assert.equal((await beginFile(mode,s,bytes,{size:10*MB+1})).status,413);
  const start=performance.now(),cpu=process.cpuUsage(),mem=process.memoryUsage().rss;
  const begun=await beginFile(mode,s,bytes);assert.equal(begun.status,200,JSON.stringify(begun));assert.equal(begun.body.count,10);assert.equal(begun.body.status,'pending');
  assert.equal((await beginFile(mode,s,bytes,{hash:'0'.repeat(64)})).status,409);
  assert.equal((await beginFile(mode,s,bytes)).body.sha256,fileHash(bytes));
  assert.equal((await fileJson(mode,s,'complete')).status,409);
  assert.equal((await fileJson(mode,s,'download',fileManager)).status,409);
  const duplicate=await Promise.all([uploadChunk(mode,s,bytes,0),uploadChunk(mode,s,bytes,0)]);
  assert.ok(duplicate.some(x=>x.status===200),JSON.stringify(duplicate));assert.equal((await uploadChunk(mode,s,bytes,0)).body.replayed,true);
  const wrong=Buffer.from(bytes.subarray(0,MB));wrong[100]^=1;
  assert.equal((await fileJson(mode,s,'chunk',{index:0,bytes:wrong})).status,409);
  for(let i=1;i<10;i++){const out=await uploadChunk(mode,s,bytes,i);assert.equal(out.status,200,JSON.stringify({i,out}));assert.equal(out.body.sha256,fileHash(bytes.subarray(i*MB,(i+1)*MB)));}
  assert.equal((await read(s.metadata)).uploadStatus,'pending');
  const complete=await fileJson(mode,s,'complete');assert.equal(complete.status,200,JSON.stringify(complete));assert.equal(complete.body.status,'ready');assert.equal(complete.body.sha256,fileHash(bytes));assert.equal(complete.body.subrequests,10);
  assert.equal((await fileJson(mode,s,'complete')).body.status,'ready');assert.equal((await read(s.metadata)).sha256,fileHash(bytes));
  const callable=await gatewaySend(mode,'completePublicQuoteReferenceUpload',{tenantSlug:'dogstar-cap',requestId:s.parent,uploadId:s.file},{submissionKey:s.secret});assert.deepEqual(callable.body,{result:{uploadId:s.file,ready:true}});
  assert.equal((await fileJson(mode,s,'discard')).status,409);
  assert.equal((await fileJson(mode,s,'download')).status,403);
  assert.equal((await fileJson(mode,s,'download',{token:bearer('synthetic-outsider'),secret:null})).status,403);
  const response=await fileRequest(mode,s,'download',fileManager);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('content-disposition'),'attachment');assert.equal(response.headers.get('content-type'),'image/png');
  const out=Buffer.from(await response.arrayBuffer());assert.deepEqual(out,bytes);assert.equal(fileHash(out),response.headers.get('x-content-sha256'));
  assert.ok(Number(response.headers.get('x-transport-subrequests'))<=42);
  const measurement=process.cpuUsage(cpu);console.log('S016_PRIVATE_METRIC '+JSON.stringify({mode,bytes:bytes.length,downloadJsonBytes:Number(response.headers.get('x-transport-json-bytes')),transportSubrequests:Number(response.headers.get('x-transport-subrequests')),completeJsonBytes:complete.body.jsonBytes,wallMs:Math.round(performance.now()-start),nodeProcessCpuMicros:measurement.user+measurement.system,nodeRssDelta:process.memoryUsage().rss-mem,billingCpu:'NOT_MEASURED'}));
  // Verified account must be linked, not just possess the original submission key.
  assert.equal((await fileJson(mode,s,'client-download',fileClient)).status,403);
  await put(f.root+'/clients/synthetic-client',{userId:'synthetic-client',email:'test@example.invalid'});
  await put(f.root+'/quoteRequests/'+s.parent,{clientId:'synthetic-client'});
  const client=await fileRequest(mode,s,'client-download',fileClient);assert.equal(client.status,200);assert.equal(fileHash(Buffer.from(await client.arrayBuffer())),fileHash(bytes));
  assert.equal((await fileJson(mode,s,'client-download',{token:wrongClient.token,secret:null})).status,403);
  assert.equal((await fileJson(mode,s,'download',{token:bearer('synthetic-revoked'),secret:null})).status,401);
  await put('users/synthetic-owner',{active:false});
  assert.equal((await fileJson(mode,s,'download',fileManager)).status,403);
  const raw=await fetch('http://127.0.0.1:19100/'+rtPath(s,0)+'.json?ns=demo-cosmaker-default-rtdb');assert.equal(raw.status,401);
 });
 test(mode+': incomplete, corrupt and malformed files fail closed; discard fences late writes and expiry cleanup',{timeout:120000},async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f),bytes=syntheticPng(),s=await newReference(mode,f,tenant,bytes);
  assert.equal((await beginFile(mode,s,bytes)).status,200);
  assert.equal((await fileJson(mode,s,'chunk',{index:0,bytes:Buffer.concat([bytes,Buffer.from([0])])})).status,413);
  assert.equal((await fileJson(mode,s,'complete')).status,409);assert.equal((await read(s.metadata)).uploadStatus,'pending');
  assert.equal((await uploadChunk(mode,s,bytes,0)).status,200);
  const saved=await fileRaw(s,0);saved.bytes=Buffer.alloc(bytes.length).toString('base64');await fileRaw(s,0,'PUT',saved);
  assert.equal((await fileJson(mode,s,'complete')).status,409);assert.equal((await read(s.metadata)).uploadStatus,'pending');
  const discarded=await fileJson(mode,s,'discard');assert.equal(discarded.status,200,JSON.stringify(discarded));assert.equal(discarded.body.status,'discarded');
  assert.deepEqual(await fileRaw(s,0),{deleted:true});assert.equal((await read(s.metadata)).uploadStatus,'rejected');
  assert.equal((await fileJson(mode,s,'discard')).body.status,'discarded');
  const rawStore=createPrivateChunkStore({mode:'emulator',project:'demo-cosmaker',origin:'http://127.0.0.1:19100'});
  await assert.rejects(rawStore.put(s,0,bytes),{code:'FILE_STATE_CONFLICT'});
  assert.equal((await beginFile(mode,s,bytes)).status,409);
  const invalidBytes=Buffer.from('<html>synthetic malformed image</html>'),bad=await newReference(mode,f,tenant,invalidBytes);
  assert.equal((await beginFile(mode,bad,invalidBytes)).status,200);assert.equal((await uploadChunk(mode,bad,invalidBytes,0)).status,200);
  assert.equal((await fileJson(mode,bad,'complete')).status,400);assert.equal((await read(bad.metadata)).uploadStatus,'pending');
  const discard=await gatewaySend(mode,'discardPublicQuoteReferenceUpload',{tenantSlug:'dogstar-cap',requestId:bad.parent,uploadId:bad.file},{submissionKey:bad.secret});assert.deepEqual(discard.body,{result:{discarded:true}});
  const expired=await newReference(mode,f,tenant,bytes);
  assert.equal((await beginFile(mode,expired,bytes,{shortTtl:true})).status,200);
  assert.equal((await fileJson(mode,expired,'cleanup',fileManager)).status,409);
  const cleaned=await fileJson(mode,expired,'cleanup',{...fileManager,expire:true});assert.equal(cleaned.status,200,JSON.stringify(cleaned));assert.equal(cleaned.body.status,'discarded');assert.deepEqual(await fileRaw(expired,0),{deleted:true});
  assert.equal((await read(f.root+'/privateFileQuotas/ledger')).reservedBytes,3*1024);
  const unstarted=await newReference(mode,f,tenant,bytes);assert.equal((await fileJson(mode,unstarted,'discard')).body.status,'discarded');assert.equal(await read(unstarted.manifest),null);assert.equal((await read(unstarted.metadata)).uploadStatus,'rejected');assert.equal((await beginFile(mode,unstarted,bytes)).status,409);
 });
 test(mode+': quota denial before RTDB storage and conflicting manifest reservation',{timeout:120000},async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f),bytes=syntheticPng(),s=await newReference(mode,f,tenant,bytes);
  assert.equal((await beginFile(mode,s,bytes,{quotaMode:'tenant'})).status,429);
  assert.equal(await read(s.manifest),null);assert.equal(await fileRaw(s,0),null);assert.equal(await read(f.root+'/privateFileQuotas/ledger'),null);
  assert.equal((await beginFile(mode,s,bytes,{quotaMode:'global'})).status,429);assert.equal(await read(s.manifest),null);
  const contenders=await Promise.all([beginFile(mode,s,bytes),beginFile(mode,s,bytes,{hash:'f'.repeat(64)})]);
  assert.equal(contenders.filter(x=>x.status===200).length,1,JSON.stringify(contenders));assert.ok(contenders.every(x=>[200,409,429,503].includes(x.status)));
  const m=await read(s.manifest);assert.ok([fileHash(bytes),'f'.repeat(64)].includes(m.sha256));assert.equal((await read(f.root+'/privateFileQuotas/ledger')).objects,1);
  assert.equal((await fileJson(mode,s,'discard')).status,200);
  const trafficFile=await newReference(mode,f,tenant,bytes);
  const ledgerPath=f.root+'/privateFileQuotas/ledger',prior=await read(ledgerPath),currentMonth=new Date().toISOString().slice(0,7);
  const previousDay=new Date(Date.parse(currentMonth+'-01T00:00:00Z')-86400000).toISOString().slice(0,10);
  // Synthetic old-month ledger to prove both windows reset without resetting storage.
  await put(ledgerPath,{day:previousDay,month:previousDay.slice(0,7),trafficBytes:1234,monthTrafficBytes:1234});
  assert.equal((await beginFile(mode,trafficFile,bytes)).status,200);
  const reset=await read(ledgerPath);assert.equal(reset.month,currentMonth);assert.equal(reset.trafficBytes,0);assert.equal(reset.monthTrafficBytes,0);assert.ok(reset.reservedBytes>prior.reservedBytes);
  for(const quotaMode of ['dailyTenant','monthlyTenant','monthlyGlobal']){
   const denied=await uploadChunk(mode,trafficFile,bytes,0,{quotaMode});assert.equal(denied.status,429,JSON.stringify({quotaMode,denied}));assert.equal(await fileRaw(trafficFile,0),null);
  }
  assert.equal((await uploadChunk(mode,trafficFile,bytes,0)).status,200);
  const used=await read(ledgerPath);assert.equal(used.trafficBytes,3200000);assert.equal(used.monthTrafficBytes,3200000);
  assert.equal((await fileJson(mode,trafficFile,'discard')).status,200);
 });
 test(mode+': existing production photo contract uses private bytes and client visibility',{timeout:120000},async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f),{quoteId}=await sentQuote(mode,f,tenant,0);
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId,decision:'approved'},clientAuth)).status,200);
  const start=await gatewaySend(mode,'updateProductionStage',{atelierId:tenant,orderId:quoteId,stageId:'stage-start',action:'start'},managerAuth);assert.equal(start.status,200);
  const photoInput={atelierId:tenant,orderId:quoteId,stageId:'stage-start',caption:'Synthetic',originalName:'photo.png',contentType:'image/png',visibleToClient:false,uploadId:key()};
  assert.equal((await gatewaySend(mode,'createProductionPhotoUpload',photoInput,writerAuth)).status,403);
  const created=await gatewaySend(mode,'createProductionPhotoUpload',photoInput,managerAuth);assert.equal(created.status,200,JSON.stringify(created));
  const bytes=syntheticPng(),file=created.body.result.photoId,parent=f.root+'/orders/'+quoteId,s={kind:'photo',tenant,parent:quoteId,file,secret:null,metadata:parent+'/photos/'+file,manifest:f.root+'/privateFileManifests/'+file};
  assert.equal(created.body.result.storagePath,parent+'/production/'+file);
  assert.equal(file,photoInput.uploadId);
  assert.deepEqual((await gatewaySend(mode,'createProductionPhotoUpload',photoInput,managerAuth)).body,created.body);
  assert.equal((await gatewaySend(mode,'createProductionPhotoUpload',{...photoInput,caption:'Different'},managerAuth)).status,409);
  assert.equal((await read(s.metadata)).uploadStatus,'pending');
  assert.equal((await beginFile(mode,s,bytes,{token:writerAuth.token})).status,403);
  assert.equal((await beginFile(mode,s,bytes,fileManager)).status,200);
  assert.equal((await uploadChunk(mode,s,bytes,0,fileManager)).status,200);
  const completed=await gatewaySend(mode,'completeProductionPhotoUpload',{atelierId:tenant,orderId:quoteId,photoId:file},managerAuth);assert.deepEqual(completed.body,{result:{photoId:file,status:'ready'}});
  assert.equal((await fileJson(mode,s,'client-download',fileClient)).status,403);
  await put(s.metadata,{visibleToClient:true});
  const download=await fileRequest(mode,s,'client-download',fileClient);assert.equal(download.status,200);assert.equal(fileHash(Buffer.from(await download.arrayBuffer())),fileHash(bytes));
  // Start another photo and then move the order to a terminal state as a
  // synthetic fixture. The server must reject bytes and completion, not cleanup.
  const pendingReply=await gatewaySend(mode,'createProductionPhotoUpload',{...photoInput,uploadId:key()},managerAuth);assert.equal(pendingReply.status,200);
  const pendingId=pendingReply.body.result.photoId,pending={...s,file:pendingId,metadata:parent+'/photos/'+pendingId,manifest:f.root+'/privateFileManifests/'+pendingId};
  assert.equal((await beginFile(mode,pending,bytes,fileManager)).status,200);
  assert.equal((await uploadChunk(mode,pending,bytes,0,fileManager)).status,200);
  await put(parent,{status:'completed'});
  assert.equal((await beginFile(mode,pending,bytes,fileManager)).status,409);
  assert.equal((await uploadChunk(mode,pending,bytes,0,fileManager)).status,409);
  assert.equal((await fileJson(mode,pending,'complete',fileManager)).status,409);
  assert.equal((await read(pending.metadata)).uploadStatus,'pending');
  const retained=await fileRequest(mode,s,'client-download',fileClient);assert.equal(retained.status,200);await retained.arrayBuffer();
  await put(pending.manifest,{createdMs:1,expiresMs:2});
  assert.equal((await fileJson(mode,pending,'cleanup',fileManager)).status,200);
  assert.equal((await read(pending.manifest)).status,'discarded');
  await fileRaw(s,0,'DELETE');assert.equal((await fileJson(mode,s,'download',fileManager)).status,409);
 });
}
test('private transport is default-off and emulator store denies real provider',async()=>{
 const s={kind:'reference',tenant:'synthetic',parent:'synthetic',file:key(),secret:key()};
 assert.equal((await fileJson('node',s,'status',{filesEnabled:false})).status,404);
 assert.throws(()=>createPrivateChunkStore({mode:'production',project:'cosmaker-7c53c',origin:'https://example.invalid'}),{code:'FILE_STORE_DISABLED'});
});

const jpegFixture=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAADAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwB3gDwzoWpeFLKe409EdU2AWztbrjrysZUE89cZ6egooor63LsTWjhaajNpWXVnr16NOFWUYxSV30P/2Q==','base64');
const webpFixture=Buffer.from('UklGRmYAAABXRUJQVlA4IFoAAACwAQCdASoEAAMAAQAcJagCdAEO9qOAAP7qX4+c+ig3HEafyD1xi/MAWKs8/XuUfq+78qa/0Y2HFB+RX8vz/+TfMf38ZP/z77HzPNKy3ffyckn+Mth+USIAAAA=','base64');
function invalidScanlinePng(){
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(1);ihdr.writeUInt32BE(1,4);ihdr[8]=8;ihdr[9]=2;
 // Valid PNG CRC and valid zlib, but illegal filter 5 (and wrong decoded scanline).
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),pngChunk('IHDR',ihdr),pngChunk('IDAT',deflateSync(Buffer.from([5,1,2,3]))),pngChunk('IEND',Buffer.alloc(0))]);
}
for(const mode of ['node','workerd']){
 test(mode+': real JPEG and WebP accepted, valid CRC but invalid PNG decoded scanline rejected',async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f);
  for(const [bytes,type] of [[jpegFixture,'image/jpeg'],[webpFixture,'image/webp']]){
   const s=await newReference(mode,f,tenant,bytes,type);
   assert.equal((await beginFile(mode,s,bytes)).status,200);assert.equal((await uploadChunk(mode,s,bytes,0)).status,200);
   const complete=await fileJson(mode,s,'complete');assert.equal(complete.status,200,JSON.stringify({type,complete}));
   const downloaded=await fileRequest(mode,s,'download',fileManager);assert.equal(downloaded.status,200);assert.equal(downloaded.headers.get('content-type'),type);assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),bytes);
  }
  const bad=invalidScanlinePng(),s=await newReference(mode,f,tenant,bad);
  assert.equal((await beginFile(mode,s,bad)).status,200);assert.equal((await uploadChunk(mode,s,bad,0)).status,200);
  assert.equal((await fileJson(mode,s,'complete')).status,400);assert.equal((await read(s.metadata)).uploadStatus,'pending');
  assert.equal((await fileJson(mode,s,'discard')).status,200);
  const mismatch=await newReference(mode,f,tenant,jpegFixture,'image/png');
  assert.equal((await beginFile(mode,mismatch,jpegFixture)).status,200);assert.equal((await uploadChunk(mode,mismatch,jpegFixture,0)).status,200);
  assert.equal((await fileJson(mode,mismatch,'complete')).status,400);
  assert.equal((await fileJson(mode,mismatch,'discard')).status,200);
 });
}

for(const mode of ['node','workerd']){
 test(mode+': order conversation and notifications persist, replay is atomic and wrong principals cannot read',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f),orderId=key(),scope={atelierId:tenant,orderId};
  await put(f.root,{ownerId:'synthetic-owner'});
  await put(f.root+'/clients/synthetic-client',{userId:'synthetic-client',email:'test@example.invalid'});
  await put(f.root+'/orders/'+orderId,{quoteId:orderId,clientId:'synthetic-client',clientUserId:'synthetic-client',email:'test@example.invalid',status:'confirmed'});
  const send={...scope,messageId:key(),text:'Synthetic customer message'};
  const disabled=labGateway(jwk,cert,{messagingEnabled:false,clock:()=>now});
  assert.equal((await gatewaySend('node','sendClientOrderMessage',send,{...clientAuth,gateway:disabled})).status,404);
  assert.equal((await gatewaySend(mode,'sendClientOrderMessage',send,{...clientAuth,app:null})).status,401);
  assert.equal((await gatewaySend(mode,'sendManagementOrderMessage',send,{token:bearer('synthetic-outsider')})).status,403);
  assert.equal((await gatewaySend(mode,'sendManagementOrderMessage',send,{token:bearer('synthetic-no-scope')})).status,403);
  assert.equal((await gatewaySend(mode,'getClientOrderConversation',{...scope,atelierId:other},clientAuth)).status,403);
  assert.equal((await gatewaySend(mode,'sendClientOrderMessage',{...send,recipient:'synthetic-outsider'},clientAuth)).status,400);
  assert.equal((await gatewaySend(mode,'sendClientOrderMessage',{...send,text:123},clientAuth)).status,400);
  const first=await gatewaySend(mode,'sendClientOrderMessage',send,clientAuth);
  assert.equal(first.status,200,JSON.stringify(first));assert.equal(first.body.result.text,send.text);assert.equal(first.body.result.senderRole,'client');
  assert.deepEqual((await gatewaySend(mode,'sendClientOrderMessage',send,clientAuth)).body,first.body);
  assert.equal((await gatewaySend(mode,'sendClientOrderMessage',{...send,text:'different'},clientAuth)).status,409);
  const reply=await gatewaySend(mode,'sendManagementOrderMessage',{...scope,messageId:key(),text:'Synthetic response'},managerAuth);
  assert.equal(reply.status,200,JSON.stringify(reply));
  const chat=(await gatewaySend(mode,'getClientOrderConversation',scope,clientAuth)).body.result;
  assert.equal(chat.messages.length,2);assert.equal(chat.hasMore,false);assert.ok(chat.messages.every(m=>!('senderId' in m)));
  assert.equal((await read(f.root+'/conversations/'+orderId)).messageCount,2);
  const ownerNotes=(await gatewaySend(mode,'getManagementOrderNotifications',scope,managerAuth)).body.result.notifications;
  const clientNotes=(await gatewaySend(mode,'getClientOrderNotifications',scope,clientAuth)).body.result.notifications;
  assert.equal(ownerNotes.length,1);assert.equal(clientNotes.length,1);
  assert.equal((await gatewaySend(mode,'readClientOrderNotification',{...scope,notificationId:ownerNotes[0].id},clientAuth)).status,403);
  assert.equal((await gatewaySend(mode,'readClientOrderNotification',{...scope,notificationId:clientNotes[0].id},clientAuth)).status,200);
  assert.equal((await gatewaySend(mode,'getClientOrderNotifications',scope,clientAuth)).body.result.notifications[0].read,true);
  await put(f.root+'/clients/synthetic-client',{userId:'synthetic-outsider'});
  assert.notEqual((await gatewaySend(mode,'getClientOrderConversation',scope,clientAuth)).status,200);
 });
}

for(const mode of ['node','workerd']){
 test(mode+': scoped keyset pages across identical timestamps; global and tenant quota deny before message writes',async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f),orderId=key(),scope={atelierId:tenant,orderId};
  await put(f.root,{ownerId:'synthetic-owner'});
  await put(f.root+'/clients/synthetic-client',{userId:'synthetic-client',email:'test@example.invalid'});
  await put(f.root+'/orders/'+orderId,{quoteId:orderId,clientId:'synthetic-client',clientUserId:'synthetic-client',email:'test@example.invalid',status:'confirmed'});
  const cp=f.root+'/conversations/'+orderId,stamp=new Date(now);
  await put(cp,{schema:1,atelierId:tenant,orderId,clientUserId:'synthetic-client',messageCount:52,createdAt:stamp,updatedAt:stamp});
  const ids=Array.from({length:52},()=>key()).sort();
  await labDb().transaction({authorize:internal,writeLimit:100,execute:async tx=>{const paths=ids.map(id=>cp+'/messages/'+id);await tx.readMany(paths);paths.forEach((p,i)=>tx.create(p,{senderId:'synthetic-client',senderRole:'client',text:'Synthetic '+i,createdAt:stamp,updatedAt:stamp}));}});
  const a=await gatewaySend(mode,'getClientOrderConversation',scope,clientAuth);assert.equal(a.status,200,JSON.stringify(a));assert.equal(a.body.result.messages.length,50);
  const b=await gatewaySend(mode,'getClientOrderConversation',{...scope,afterId:a.body.result.nextCursor},clientAuth);assert.equal(b.status,200,JSON.stringify(b));assert.equal(b.body.result.messages.length,2);assert.equal(b.body.result.nextCursor,null);
  assert.deepEqual([...b.body.result.messages,...a.body.result.messages].map(x=>x.id),ids);
  assert.equal((await gatewaySend(mode,'getClientOrderConversation',{...scope,afterId:key()},clientAuth)).status,403);
  const day=stamp.toISOString().slice(0,10),month=day.slice(0,7),budget={day,month,daily:100,monthly:100};
  await put('dogstarMessagingBudgets/global',budget);
  const send={...scope,messageId:key(),text:'Quota denial'};
  assert.equal((await gatewaySend(mode,'sendClientOrderMessage',send,clientAuth)).status,429);
  assert.equal(await read(cp+'/messages/'+send.messageId),null);
  await put('dogstarMessagingBudgets/global',{day,month,daily:0,monthly:0});
  await put(f.root+'/conversationLimits/tenant',{day,month,daily:60,monthly:60});
  assert.equal((await gatewaySend(mode,'sendClientOrderMessage',send,clientAuth)).status,429);
  assert.equal(await read(cp+'/messages/'+send.messageId),null);
  await put(f.root+'/conversationLimits/tenant',{day,month,daily:0,monthly:0});
  assert.equal((await gatewaySend(mode,'sendClientOrderMessage',send,clientAuth)).status,200);
  assert.equal((await gatewaySend(mode,'sendClientOrderMessage',send,clientAuth)).status,200);
  assert.equal((await read('dogstarMessagingBudgets/global')).daily,1);
  assert.equal((await read(f.root+'/conversationLimits/tenant')).daily,1);
  const notifications=Array.from({length:52},()=>key()).sort().reverse();
  const np=f.root+'/notifications/';
  await labDb().transaction({authorize:internal,writeLimit:100,execute:async tx=>{const paths=notifications.map(id=>np+id);await tx.readMany(paths);paths.forEach(p=>tx.create(p,{userId:'synthetic-client',orderId,type:'order_message',title:'Synthetic',message:'Synthetic',read:false,createdAt:stamp}));}});
  const n=await gatewaySend(mode,'getClientOrderNotifications',scope,clientAuth);assert.equal(n.status,200,JSON.stringify(n));assert.equal(n.body.result.notifications.length,50);
  const more=await gatewaySend(mode,'getClientOrderNotifications',{...scope,afterId:n.body.result.nextCursor},clientAuth);assert.equal(more.status,200,JSON.stringify(more));assert.deepEqual([...n.body.result.notifications,...more.body.result.notifications].map(x=>x.id),notifications);
  const foreign=key();await put(np+foreign,{userId:'synthetic-outsider',orderId,type:'order_message',title:'Synthetic',message:'Synthetic',read:false,createdAt:stamp});
  assert.equal((await gatewaySend(mode,'getClientOrderNotifications',{...scope,afterId:foreign},clientAuth)).status,403);
 });
}

test('real Chromium enabled order panel against workerd and Firebase emulators, ambiguous send/reload/cross-session isolation',{timeout:120000},async()=>{
 now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f);
 await put(f.root,{ownerId:'synthetic-owner'});
 const {quoteId:orderId}=await sentQuote('workerd',f,tenant,0),scope={atelierId:tenant,orderId};
 assert.equal((await gatewaySend('workerd','respondToQuote',{atelierId:tenant,quoteId:orderId,decision:'approved'},clientAuth)).status,200);
 const root=f.root+'/orders/'+orderId;
 const {createServer}=await import('node:http'),{chromium}=await import('@playwright/test');
 const compiled=await build({entryPoints:[fileURLToPath(new URL('./order-panel-browser.tsx',import.meta.url))],bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
 const script=compiled.outputFiles[0].text;
 let loseNext=true,lostCount=0;const outcomes=[],pageErrors=[];
 const server=createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://127.0.0.1');
   if(req.method==='GET'&&url.pathname==='/'){
    const role=url.searchParams.get('role');if(!['client','manager','other'].includes(role)){res.writeHead(400).end();return;}
    const token=role==='client'?clientAuth.token:role==='manager'?managerAuth.token:wrongClient.token;
    const cfg={atelierId:tenant,orderId,role,token,appCheck:tok};
    res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
    res.end('<!doctype html><html lang="pt-BR"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script>window.__dogstarSynthetic='+JSON.stringify(cfg).replace(/</g,'\\u003c')+'</script><script src="/bundle.js"></script></body></html>');return;
   }
   if(req.method==='GET'&&url.pathname==='/bundle.js'){res.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'}).end(script);return;}
   if(!/^\/api\/(callable|files)\//.test(url.pathname)||url.search||!['GET','POST','PUT'].includes(req.method)){res.writeHead(404).end();return;}
   const chunks=[];let length=0;for await(const chunk of req){length+=chunk.length;if(length>1024*1024+1024){res.writeHead(413).end();return;}chunks.push(chunk);}
   const headers=new Headers({origin:'http://localhost'});
   for(const name of ['content-type','authorization','x-firebase-appcheck','x-submission-key','x-file-size','x-file-sha256'])if(typeof req.headers[name]==='string')headers.set(name,req.headers[name]);
   const reply=await mf.dispatchFetch('http://localhost'+url.pathname,{method:req.method,headers,...(req.method==='GET'?{}:{body:Buffer.concat(chunks)})});
   const bytes=Buffer.from(await reply.arrayBuffer());
   outcomes.push({path:url.pathname,status:reply.status});
   if(loseNext&&url.pathname==='/api/callable/sendClientOrderMessage'&&reply.ok){loseNext=false;lostCount++;res.writeHead(503,{'content-type':'application/json','cache-control':'no-store'}).end(JSON.stringify({error:{status:'UNAVAILABLE',message:'Synthetic lost confirmation'}}));return;}
   const outgoing={};for(const name of ['content-type','cache-control','content-length','x-content-sha256','x-content-type-options'])if(reply.headers.has(name))outgoing[name]=reply.headers.get(name);
   res.writeHead(reply.status,outgoing).end(bytes);
  }catch{if(!res.headersSent)res.writeHead(503);res.end();}
 });
 let browser;
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  const mobile=await browser.newContext({viewport:{width:390,height:844}}),desktop=await browser.newContext({viewport:{width:1440,height:900}});
  const customer=await mobile.newPage(),management=await desktop.newPage();
  customer.on('pageerror',error=>pageErrors.push(error.message));management.on('pageerror',error=>pageErrors.push(error.message));
  await customer.goto(origin+'/?role=client');await customer.getByText('Nenhuma mensagem registrada neste pedido.').waitFor();
  await customer.getByLabel('Mensagem',{exact:true}).fill('Synthetic browser customer');
  await customer.getByRole('button',{name:'Enviar mensagem',exact:true}).click();
  try{await customer.getByRole('alert').filter({hasText:'Envio não confirmado.'}).waitFor({timeout:15000});}catch(error){throw Error('Ambiguous commit UI failed; synthetic outcomes='+JSON.stringify(outcomes)+'; pageErrors='+JSON.stringify(pageErrors),{cause:error});}
  assert.equal(lostCount,1);
  assert.equal((await read(f.root+'/conversations/'+orderId)).messageCount,1);
  await customer.getByRole('button',{name:'Repetir envio'}).click();
  await customer.getByText('Synthetic browser customer',{exact:true}).waitFor();
  assert.equal((await read(f.root+'/conversations/'+orderId)).messageCount,1);
  await management.goto(origin+'/?role=manager');await management.getByText('Synthetic browser customer',{exact:true}).waitFor();
  await management.getByRole('button',{name:'Marcar como lida'}).click();await management.getByText('Nova mensagem no pedido · Lida',{exact:true}).waitFor();
  await management.getByLabel('Mensagem',{exact:true}).fill('Synthetic browser reply');await management.getByRole('button',{name:'Enviar mensagem',exact:true}).click();
  await management.getByText('Synthetic browser reply',{exact:true}).waitFor();
  const started=await management.evaluate(async scope=>window.labGateway.updateProductionStage({...scope,stageId:'stage-start',action:'start'}),scope);
  assert.equal(started.stageId,'stage-start');
  const updated=await management.evaluate(async scope=>window.labGateway.updateProductionStage({...scope,stageId:'stage-start',action:'progress',progress:50}),scope);
  assert.equal(updated.stageId,'stage-start');
  assert.equal(await customer.evaluate(async scope=>{try{await window.labGateway.updateProductionStage({...scope,stageId:'stage-start',action:'progress',progress:99});return false;}catch{return true;}},scope),true);
  await customer.getByRole('button',{name:'Atualizar',exact:true}).click();
  await customer.getByText('Synthetic browser reply',{exact:true}).waitFor();
  await customer.waitForFunction(expected=>Number(document.querySelector('progress')?.value)===expected,updated.progress);
  await customer.evaluate(()=>{localStorage.clear();sessionStorage.clear();});await customer.reload();
  await customer.getByText('Synthetic browser reply',{exact:true}).waitFor();
  await customer.getByRole('button',{name:'Marcar como lida'}).click();await customer.getByText('Nova mensagem no pedido · Lida',{exact:true}).waitFor();
  const clean=await browser.newContext({viewport:{width:1440,height:900}}),another=await clean.newPage();
  await another.goto(origin+'/?role=client');await another.getByText('Synthetic browser reply',{exact:true}).waitFor();
  await another.getByText('Nova mensagem no pedido · Lida',{exact:true}).waitFor();
  const outsider=await desktop.newPage();await outsider.goto(origin+'/?role=other');await outsider.getByRole('alert').waitFor();
  assert.equal(await outsider.getByText('Synthetic browser reply',{exact:true}).count(),0);
  // Browser binary SDK, real workerd, actual private RTDB data, synthetic image and tokens.
  const png=syntheticPng().toString('base64'),uploadId=key();
  const bytes=await management.evaluate(async({scope,png,uploadId})=>{
   const fixture=window.__dogstarSynthetic,raw=Uint8Array.from(atob(png),x=>x.charCodeAt(0)),file=new File([raw],'synthetic.png',{type:'image/png'});
   const reservation=await window.labGateway.createProductionPhoto({...scope,stageId:'stage-start',uploadId,originalName:file.name,contentType:file.type,caption:'Synthetic browser file',visibleToClient:true});
   const fileScope={kind:'photo',atelierId:scope.atelierId,parentId:scope.orderId,uploadId:reservation.photoId};
   const ready=await window.labTransport.upload(fileScope,file);
   if(ready.status!=='ready'||fixture.role!=='manager')throw Error('upload unconfirmed');
   const downloaded=await window.labTransport.download(fileScope);
   return Array.from(new Uint8Array(await downloaded.arrayBuffer()));
  },{scope,png,uploadId});
  assert.deepEqual(Buffer.from(bytes),Buffer.from(png,'base64'));
  const clientBytes=await customer.evaluate(async({scope,uploadId})=>Array.from(new Uint8Array(await (await window.labTransport.download({kind:'photo',atelierId:scope.atelierId,parentId:scope.orderId,uploadId},{asClient:true})).arrayBuffer())),{scope,uploadId});
  assert.deepEqual(Buffer.from(clientBytes),Buffer.from(png,'base64'));
  assert.equal((await read(root+'/photos/'+uploadId)).uploadStatus,'ready');
  const durable=await customer.evaluate(async scope=>{const r=await window.labGateway.getClientOrderRecord(scope.atelierId,scope.orderId);return {id:r.order.id,progress:r.order.progress,photos:r.productionPhotos.map(p=>({id:p.id,transport:p.transport,sha256:p.sha256})),history:r.history.length};},scope);
  const board=await management.evaluate(async scope=>{const page=await window.labGateway.listProductionBoard(scope.atelierId);return page.rows.find(r=>r.id===scope.orderId);},scope);
  assert.equal(board?.order.progress,updated.progress);assert.equal(board?.stages[0].status,'in_progress');
  assert.equal(durable.id,orderId);assert.equal(durable.progress,updated.progress);assert.equal(durable.photos.find(p=>p.id===uploadId)?.sha256,fileHash(Buffer.from(png,'base64')));assert.ok(durable.history>0);
  assert.deepEqual(pageErrors,[]);
  await clean.close();await mobile.close();await desktop.close();
 }finally{await browser?.close();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
});

for(const mode of ['node','workerd']){
 test(mode+': keyed draft replay, ambiguous commit and stale previous version protect persisted quote',async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f);
  const intake=await gatewaySend(mode,'createPublicQuoteRequest',brief());assert.equal(intake.status,200);
  const requestId=intake.body.result.requestId,base=draftPayload(tenant,requestId,100),data={...base,attemptId:key(),expectedPreviousQuoteId:null};
  const first=await gatewaySend(mode,'createQuoteDraft',data,{...writerAuth,loseCommit:true});assert.ok([200,503].includes(first.status),JSON.stringify(first));
  const replay=await gatewaySend(mode,'createQuoteDraft',data,writerAuth);assert.equal(replay.status,200,JSON.stringify(replay));
  const saved=replay.body.result,requestPath=f.root+'/quoteRequests/'+requestId;
  assert.equal((await read(requestPath)).activeQuoteId,saved.quoteId);
  assert.equal((await countItems(f.root,saved.quoteId)).length,100);
  assert.deepEqual((await gatewaySend(mode,'createQuoteDraft',data,writerAuth)).body,replay.body);
  assert.equal((await gatewaySend(mode,'createQuoteDraft',{...data,shipping:8},writerAuth)).status,409);
  assert.equal((await gatewaySend(mode,'createQuoteDraft',{...data,attemptId:key()},writerAuth)).status,409);
  assert.equal((await gatewaySend(mode,'createQuoteDraft',data,{token:bearer('synthetic-owner')})).status,409);
  const revision={...draftPayload(tenant,requestId,1),attemptId:key(),expectedPreviousQuoteId:saved.quoteId};
  const next=await gatewaySend(mode,'createQuoteDraft',revision,writerAuth);assert.equal(next.status,200,JSON.stringify(next));
  assert.notEqual(next.body.result.quoteId,saved.quoteId);
  assert.equal((await read(f.root+'/quotes/'+saved.quoteId)).status,'superseded');
  assert.deepEqual((await gatewaySend(mode,'createQuoteDraft',data,writerAuth)).body,replay.body);
  assert.equal((await read(requestPath)).activeQuoteId,next.body.result.quoteId);
 });
}

for(const mode of ['node','workerd']){
 test(mode+': scoped management briefing record and private reference projection, no public URL',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f),bytes=syntheticPng(),s=await newReference(mode,f,tenant,bytes),scope={atelierId:tenant,requestId:s.parent};
  const op='getManagementBriefingRecord';
  assert.equal((await gatewaySend(mode,op,scope,clientAuth)).status,403);
  assert.equal((await gatewaySend(mode,op,{...scope,atelierId:other},managerAuth)).status,403);
  assert.equal((await gatewaySend(mode,op,scope,{token:bearer('synthetic-outsider')})).status,403);
  const pending=await gatewaySend(mode,op,scope,managerAuth);assert.equal(pending.status,200,JSON.stringify(pending));
  assert.equal(pending.body.result.atelierId,tenant);assert.equal(pending.body.result.request.id,s.parent);
  assert.equal(pending.body.result.references.length,1);assert.equal(pending.body.result.references[0].uploadStatus,'pending');
  assert.equal((await beginFile(mode,s,bytes)).status,200);assert.equal((await uploadChunk(mode,s,bytes,0)).status,200);assert.equal((await fileJson(mode,s,'complete')).status,200);
  await put(s.metadata,{downloadUrl:'https://example.invalid/private',internalSecret:'never returned'});
  const ready=await gatewaySend(mode,op,scope,managerAuth);assert.equal(ready.status,200,JSON.stringify(ready));
  const ref=ready.body.result.references[0];assert.equal(ref.uploadStatus,'ready');assert.equal(ref.sha256,fileHash(bytes));assert.equal(ref.id,s.file);
  assert.ok(!('downloadUrl' in ref));assert.ok(!('internalSecret' in ref));assert.ok(!('uploadedBy' in ref));
  const downloaded=await fileRequest(mode,s,'download',fileManager);assert.equal(downloaded.status,200);assert.equal(fileHash(Buffer.from(await downloaded.arrayBuffer())),fileHash(bytes));
  await put(s.metadata,{transport:'legacy-storage'});
  const legacy=await gatewaySend(mode,op,scope,managerAuth);assert.equal(legacy.body.result.references[0].uploadStatus,'unavailable');assert.ok(!('sha256' in legacy.body.result.references[0]));
 });
}

for(const mode of ['node','workerd']){
 test(mode+': quote record read is scoped, publication replay safe, linked customer identity checked',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f);
  const intake=await gatewaySend(mode,'createPublicQuoteRequest',brief());assert.equal(intake.status,200);
  const requestId=intake.body.result.requestId,d=await gatewaySend(mode,'createQuoteDraft',draftPayload(tenant,requestId),writerAuth);assert.equal(d.status,200);
  const quoteId=d.body.result.quoteId,scope={atelierId:tenant,quoteId};
  const management=await gatewaySend(mode,'getManagementQuoteRecord',scope,managerAuth);assert.equal(management.status,200,JSON.stringify(management));assert.equal(management.body.result.quote.status,'draft');
  assert.equal((await gatewaySend(mode,'getManagementQuoteRecord',scope,clientAuth)).status,403);
  assert.equal((await gatewaySend(mode,'getManagementQuoteRecord',{...scope,atelierId:other},managerAuth)).status,403);
  assert.equal((await gatewaySend(mode,'getClientQuoteRecord',scope,clientAuth)).status,403);
  const published=await gatewaySend(mode,'publishQuote',scope,writerAuth);assert.equal(published.status,200);
  assert.deepEqual((await gatewaySend(mode,'publishQuote',scope,writerAuth)).body,published.body);
  const sent=await gatewaySend(mode,'getClientQuoteRecord',scope,clientAuth);assert.equal(sent.status,200,JSON.stringify(sent));assert.equal(sent.body.result.quote.status,'sent');
  assert.equal((await gatewaySend(mode,'respondToQuote',{...scope,decision:'approved'},clientAuth)).status,200);
  const approved=await gatewaySend(mode,'getClientQuoteRecord',scope,clientAuth);assert.equal(approved.status,200,JSON.stringify(approved));
  assert.equal(approved.body.result.quote.status,'approved');assert.equal(approved.body.result.responses.length,1);assert.ok(!('actorId' in approved.body.result.responses[0]));assert.ok(!('email' in approved.body.result.responses[0]));
  const wrongSameEmail={token:quoteClientToken('synthetic-same-email','test@example.invalid')};
  assert.equal((await gatewaySend(mode,'getClientQuoteRecord',scope,wrongSameEmail)).status,403);
  assert.equal((await gatewaySend(mode,'getClientQuote',scope,wrongSameEmail)).status,403);
 });
}

for(const mode of ['node','workerd']){
 test(mode+': client order full record scopes identity and strips internal notes, payment and photo metadata',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f),{quoteId:orderId}=await sentQuote(mode,f,tenant,20),scope={atelierId:tenant,orderId};
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId:orderId,decision:'approved'},clientAuth)).status,200);
  const root=f.root+'/orders/'+orderId;
  assert.equal((await gatewaySend(mode,'confirmOrderDeposit',{...scope,method:'cash',reference:'private internal reference'},managerAuth)).status,200);
  assert.equal((await gatewaySend(mode,'updateProductionStage',{...scope,stageId:'stage-start',action:'start'},managerAuth)).status,200);
  await put(root+'/productionStages/stage-start',{notes:'internal team note',assignedTo:'synthetic-owner'});
  await put(root+'/payments/deposit',{gatewayPaymentId:'private-provider-id'});
  const id=key(),hidden=key(),photo={atelierId:tenant,orderId,stageId:'stage-start',caption:'Synthetic',originalName:'photo.png',contentType:'image/png',size:100,uploadStatus:'ready',createdAt:new Date(now),uploadedBy:'synthetic-owner',sha256:'a'.repeat(64),transport:'private-rtdb-v1'};
  await put(root+'/photos/'+id,{...photo,storagePath:root+'/production/'+id,visibleToClient:true});
  await put(root+'/photos/'+hidden,{...photo,storagePath:root+'/production/'+hidden,visibleToClient:false});
  const op='getClientOrderRecord',out=await gatewaySend(mode,op,scope,clientAuth);
  assert.equal(out.status,200,JSON.stringify(out));const value=out.body.result;
  assert.equal(value.order.id,orderId);assert.equal((await read(root)).status,'confirmed');assert.equal(value.order.status,'confirmed');assert.equal(value.productionStages.find(s=>s.id==='stage-start').status,'in_progress');assert.equal(value.productionPhotos.length,1);assert.equal(value.productionPhotos[0].id,id);
  assert.ok(!JSON.stringify(value).includes('internal team note'));assert.ok(!JSON.stringify(value).includes('private internal reference'));assert.ok(!JSON.stringify(value).includes('private-provider-id'));assert.ok(!JSON.stringify(value).includes('synthetic-owner'));assert.ok(!JSON.stringify(value).includes(hidden));
  assert.equal((await gatewaySend(mode,op,scope,wrongClient)).status,403);
  assert.equal((await gatewaySend(mode,op,{...scope,atelierId:other},clientAuth)).status,403);
  assert.equal((await gatewaySend(mode,op,{...scope,orderId:key()},clientAuth)).status,404);
  await put(root+'/photos/'+id,{transport:'legacy-storage'});
  const legacy=await gatewaySend(mode,op,scope,clientAuth);assert.equal(legacy.body.result.productionPhotos[0].transport,'unavailable');assert.ok(!('sha256' in legacy.body.result.productionPhotos[0]));
 });
}

for(const mode of ['node','workerd']){
 test(mode+': management full order record preserves operational fields and separates finance permission',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f),{quoteId:orderId}=await sentQuote(mode,f,tenant,20),scope={atelierId:tenant,orderId};
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId:orderId,decision:'approved'},clientAuth)).status,200);
  const root=f.root+'/orders/'+orderId;
  assert.equal((await gatewaySend(mode,'confirmOrderDeposit',{...scope,method:'cash',reference:'internal finance ref'},managerAuth)).status,200);
  assert.equal((await gatewaySend(mode,'updateProductionStage',{...scope,stageId:'stage-start',action:'start',note:'Internal operational note'},managerAuth)).status,200);
  const uploadId=key();
  const photo=await gatewaySend(mode,'createProductionPhotoUpload',{...scope,stageId:'stage-start',uploadId,originalName:'private.png',contentType:'image/png',caption:'Private pending',visibleToClient:false},managerAuth);assert.equal(photo.status,200,JSON.stringify(photo));
  const op='getManagementOrderRecord',owner=await gatewaySend(mode,op,scope,managerAuth);assert.equal(owner.status,200,JSON.stringify(owner));
  const r=owner.body.result;assert.equal(r.paymentsRestricted,false);assert.equal(r.payments[0].reference,'internal finance ref');assert.equal(r.productionPhotos[0].uploadStatus,'pending');assert.equal(r.productionPhotos[0].visibleToClient,false);assert.equal(r.productionStages[0].notes,'Internal operational note');
  const restricted=await gatewaySend(mode,op,scope,{token:bearer('synthetic-no-scope')});assert.equal(restricted.status,200,JSON.stringify(restricted));assert.equal(restricted.body.result.paymentsRestricted,true);assert.deepEqual(restricted.body.result.payments,[]);
  for(const auth of [clientAuth,wrongClient,{token:bearer('synthetic-reader')}])assert.equal((await gatewaySend(mode,op,scope,auth)).status,403);
  assert.equal((await gatewaySend(mode,op,{...scope,atelierId:other},managerAuth)).status,403);
  const client=await gatewaySend(mode,'getClientOrderRecord',scope,clientAuth);assert.equal(client.status,200);assert.deepEqual(client.body.result.productionPhotos,[]);assert.ok(!JSON.stringify(client).includes('Internal operational note'));assert.ok(!JSON.stringify(client).includes('internal finance ref'));
 });
}

for(const mode of ['node','workerd']){
 test(mode+': private lists verify tenant, role, client UID and cursor before projection',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f),{quoteId:orderId,requestId}=await sentQuote(mode,f,tenant,0),scope={atelierId:tenant};
  const initialBriefings=await gatewaySend(mode,'listClientBriefings',scope,clientAuth);
  assert.equal(initialBriefings.status,200,JSON.stringify(initialBriefings));
  assert.equal(initialBriefings.body.result.rows[0].id,requestId);
  assert.deepEqual(Object.keys(initialBriefings.body.result.rows[0]).sort(),['createdAt','desiredDeliveryDate','id','status']);
  assert.equal(initialBriefings.body.result.rows[0].status,'quoted');
  assert.equal((await gatewaySend(mode,'listClientBriefings',scope,wrongClient)).body.result.rows.length,0);
  assert.equal((await gatewaySend(mode,'listClientBriefings',{...scope,afterId:requestId},wrongClient)).status,403);
  assert.equal((await gatewaySend(mode,'listClientBriefings',{atelierId:other},clientAuth)).status,403);
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId:orderId,decision:'approved'},clientAuth)).status,200);
  const confirmedBriefings=await gatewaySend(mode,'listClientBriefings',scope,clientAuth);
  assert.equal(confirmedBriefings.body.result.rows[0].status,'approved');
  assert.equal((await gatewaySend(mode,'listClientBriefings',scope,{token:quoteClientToken('synthetic-same-email','test@example.invalid')})).status,403);
  const root=f.root+'/orders/'+orderId;await put(root,{internalSecret:'not projected'});
  const clientOrders=await gatewaySend(mode,'listClientOrders',scope,clientAuth);assert.equal(clientOrders.status,200,JSON.stringify(clientOrders));assert.deepEqual(clientOrders.body.result.rows.map(r=>r.id),[orderId]);assert.ok(!JSON.stringify(clientOrders).includes('internalSecret'));
  const sameEmail={token:quoteClientToken('synthetic-same-email','test@example.invalid')};
  const noOrders=await gatewaySend(mode,'listClientOrders',scope,sameEmail);assert.equal(noOrders.status,200,JSON.stringify(noOrders));assert.deepEqual(noOrders.body.result.rows,[]);
  assert.equal((await gatewaySend(mode,'listClientOrders',{...scope,afterId:orderId},sameEmail)).status,403);
  assert.equal((await gatewaySend(mode,'listClientQuotes',scope,sameEmail)).status,403);
  assert.equal((await gatewaySend(mode,'listClientOrders',{atelierId:other},clientAuth)).status,403);
  const customer=await gatewaySend(mode,'listClientQuotes',scope,clientAuth);assert.equal(customer.status,200,JSON.stringify(customer));assert.deepEqual(customer.body.result.rows.map(q=>q.id),[orderId]);
  const directory=await gatewaySend(mode,'listManagementClients',scope,managerAuth);assert.equal(directory.status,200,JSON.stringify(directory));assert.equal(directory.body.result.rows[0].email,'test@example.invalid');assert.deepEqual(Object.keys(directory.body.result.rows[0]).sort(),['email','id','name','updatedAt']);
  const clientId=directory.body.result.rows[0].id;
  const detail=await gatewaySend(mode,'getManagementClient',{...scope,clientId},managerAuth);assert.equal(detail.status,200);assert.equal(detail.body.result.client.email,'test@example.invalid');
  assert.equal((await gatewaySend(mode,'getManagementClient',{...scope,clientId},clientAuth)).status,403);
  const edit={...scope,clientId,expectedName:detail.body.result.client.name,name:'Synthetic service name'};
  assert.equal((await gatewaySend(mode,'updateManagementClientName',edit,writerAuth)).status,403);
  const edited=await gatewaySend(mode,'updateManagementClientName',edit,managerAuth);assert.equal(edited.status,200,JSON.stringify(edited));assert.equal(edited.body.result.changed,true);
  assert.equal((await gatewaySend(mode,'updateManagementClientName',edit,managerAuth)).body.result.changed,false);
  assert.equal((await gatewaySend(mode,'updateManagementClientName',{...edit,name:'Stale different name'},managerAuth)).status,409);
  const storedClient=await read(f.root+'/clients/'+clientId);assert.equal(storedClient.managementName,'Synthetic service name');assert.equal(storedClient.name,detail.body.result.client.originalName);assert.equal(storedClient.email,'test@example.invalid');
  const team=await gatewaySend(mode,'listManagementTeam',scope,managerAuth);assert.equal(team.status,200,JSON.stringify(team));assert.ok(!team.body.result.rows.some(x=>['synthetic-outsider','synthetic-client'].includes(x.id)));
  assert.equal((await gatewaySend(mode,'listManagementTeam',scope,writerAuth)).status,403);
  const grant={...scope,memberId:'synthetic-reader',expectedPermissions:['quotes:read'],permissions:['clients:read','orders:read']};
  assert.equal((await gatewaySend(mode,'updateManagementMemberPermissions',{...grant,memberId:'synthetic-owner'},managerAuth)).status,403);
  assert.equal((await gatewaySend(mode,'updateManagementMemberPermissions',{...grant,memberId:'synthetic-outsider'},managerAuth)).status,403);
  assert.equal((await gatewaySend(mode,'updateManagementMemberPermissions',{...grant,permissions:['team:manage']},managerAuth)).status,400);
  assert.equal((await gatewaySend(mode,'updateManagementMemberPermissions',grant,writerAuth)).status,403);
  const updated=await gatewaySend(mode,'updateManagementMemberPermissions',grant,managerAuth);assert.equal(updated.status,200,JSON.stringify(updated));assert.equal(updated.body.result.changed,true);
  assert.equal((await gatewaySend(mode,'updateManagementMemberPermissions',grant,managerAuth)).body.result.changed,false);
  assert.equal((await gatewaySend(mode,'updateManagementMemberPermissions',{...grant,permissions:['quotes:write']},managerAuth)).status,409);
  assert.deepEqual((await read(f.root+'/members/synthetic-reader')).permissions,['clients:read','orders:read']);
  assert.equal((await gatewaySend(mode,'listManagementClients',scope,{token:bearer('synthetic-reader')})).status,200);
  // Restore fixture role for the independent insufficient-finance assertions.
  await put(f.root+'/members/synthetic-reader',{permissions:['quotes:read']});
  const finances=await gatewaySend(mode,'listManagementFinanceOrders',scope,managerAuth);assert.equal(finances.status,200,JSON.stringify(finances));assert.equal(finances.body.result.rows[0].id,orderId);assert.deepEqual(Object.keys(finances.body.result.rows[0]).sort(),['amountPaid','amountRemaining','character','id','status','total','updatedAt']);
  for(const op of ['listManagementClients','listManagementFinanceOrders']){
   for(const auth of [clientAuth,{token:bearer('synthetic-no-scope')},{token:bearer('synthetic-reader')}])assert.equal((await gatewaySend(mode,op,scope,auth)).status,403);
   assert.equal((await gatewaySend(mode,op,{atelierId:other},managerAuth)).status,403);
  }
  const management=await gatewaySend(mode,'listManagementOrders',scope,managerAuth);assert.equal(management.status,200);assert.deepEqual(management.body.result.rows.map(r=>r.id),[orderId]);
  assert.equal((await gatewaySend(mode,'listManagementOrders',scope,clientAuth)).status,403);
  assert.equal((await gatewaySend(mode,'listManagementQuotes',scope,{token:bearer('synthetic-no-scope')})).status,403);
  assert.equal((await gatewaySend(mode,'listManagementBriefings',scope,managerAuth)).status,200);
  const saved=await read(root),ids=Array.from({length:27},()=>key()).sort().reverse(),stamp=new Date(2030,0,1);
  await labDb().transaction({authorize:internal,writeLimit:30,execute:async tx=>{const paths=ids.map(id=>f.root+'/orders/'+id);await tx.readMany(paths);paths.forEach((p,i)=>tx.create(p,{...saved,quoteId:ids[i],createdAt:stamp,updatedAt:stamp}));}});
  const first=await gatewaySend(mode,'listManagementOrders',scope,managerAuth);assert.equal(first.status,200,JSON.stringify(first));assert.equal(first.body.result.rows.length,25);
  const next=await gatewaySend(mode,'listManagementOrders',{...scope,afterId:first.body.result.nextCursor},managerAuth);assert.equal(next.status,200,JSON.stringify(next));assert.deepEqual([...first.body.result.rows,...next.body.result.rows].map(x=>x.id),[...ids,orderId]);assert.equal(next.body.result.nextCursor,null);
  assert.equal((await gatewaySend(mode,'listManagementOrders',{...scope,afterId:key()},managerAuth)).status,403);
 });
}

for(const mode of ['node','workerd']){
 test(mode+': production board page uses scoped orders/stages snapshot and bounded cursor',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f),{quoteId:orderId}=await sentQuote(mode,f,tenant,0),scope={atelierId:tenant};
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId:orderId,decision:'approved'},clientAuth)).status,200);
  assert.equal((await gatewaySend(mode,'updateProductionStage',{...scope,orderId,stageId:'stage-start',action:'start'},managerAuth)).status,200);
  const eligible=await gatewaySend(mode,'getProductionAssignees',scope,managerAuth);assert.equal(eligible.status,200,JSON.stringify(eligible));assert.ok(eligible.body.result.assignees.some(x=>x.id==='synthetic-owner'));assert.ok(!eligible.body.result.assignees.some(x=>x.id==='synthetic-outsider'||x.id==='synthetic-no-scope'));
  const plan={...scope,orderId,stageId:'stage-start',assignedTo:'synthetic-owner',deadline:'2028-02-29',expectedAssignedTo:null,expectedDeadline:null};
  assert.equal((await gatewaySend(mode,'planProductionStage',{...plan,assignedTo:'synthetic-outsider'},managerAuth)).status,403);
  assert.equal((await gatewaySend(mode,'planProductionStage',{...plan,deadline:'2027-02-29'},managerAuth)).status,400);
  assert.equal((await gatewaySend(mode,'planProductionStage',plan,{token:bearer('synthetic-no-scope')})).status,403);
  const planned=await gatewaySend(mode,'planProductionStage',plan,managerAuth);assert.equal(planned.status,200,JSON.stringify(planned));assert.equal(planned.body.result.changed,true);
  const replay=await gatewaySend(mode,'planProductionStage',plan,managerAuth);assert.equal(replay.status,200);assert.equal(replay.body.result.changed,false);
  assert.equal((await gatewaySend(mode,'planProductionStage',{...plan,deadline:'2028-03-01'},managerAuth)).status,409);
  const persisted=await read(f.root+'/orders/'+orderId+'/productionStages/stage-start');assert.equal(persisted.assignedTo,'synthetic-owner');assert.equal(persisted.deadline,'2028-02-29');
  const clientRecord=await gatewaySend(mode,'getClientOrderRecord',{...scope,orderId},clientAuth);assert.equal(clientRecord.status,200);assert.ok(!('assignedTo' in clientRecord.body.result.productionStages[0]));assert.ok(!('deadline' in clientRecord.body.result.productionStages[0]));
  const op='listProductionBoard',board=await gatewaySend(mode,op,scope,managerAuth);assert.equal(board.status,200,JSON.stringify(board));
  const row=board.body.result.rows[0];assert.equal(row.id,orderId);assert.equal(row.order.status,'confirmed');assert.equal(row.stages[0].status,'in_progress');assert.equal(row.stages[0].orderProgress,row.order.progress);assert.equal(row.stages[0].assignedTo,'synthetic-owner');assert.equal(row.stages[0].deadline,'2028-02-29');
  assert.equal((await gatewaySend(mode,op,scope,clientAuth)).status,403);
  assert.equal((await gatewaySend(mode,op,{atelierId:other},managerAuth)).status,403);
  assert.equal((await gatewaySend(mode,op,scope,{token:bearer('synthetic-writer')})).status,403);
  const saved=await read(f.root+'/orders/'+orderId),ids=Array.from({length:11},()=>key()).sort().reverse(),stamp=new Date(2030,0,1);
  await labDb().transaction({authorize:internal,writeLimit:12,execute:async tx=>{const paths=ids.map(id=>f.root+'/orders/'+id);await tx.readMany(paths);paths.forEach((p,i)=>tx.create(p,{...saved,quoteId:ids[i],status:'waiting_deposit',createdAt:stamp,updatedAt:stamp}));}});
  const first=await gatewaySend(mode,op,scope,managerAuth);assert.equal(first.status,200,JSON.stringify(first));assert.equal(first.body.result.rows.length,10);
  const second=await gatewaySend(mode,op,{...scope,afterId:first.body.result.nextCursor},managerAuth);assert.equal(second.status,200,JSON.stringify(second));
  assert.deepEqual([...first.body.result.rows,...second.body.result.rows].map(x=>x.id),[...ids,orderId]);assert.equal(second.body.result.nextCursor,null);
  assert.equal((await gatewaySend(mode,op,{...scope,afterId:key()},managerAuth)).status,403);
 });
}

for(const mode of ['node','workerd']){
 test(mode+': strict production approval requires actual verified private download receipt and immutable photo hash',async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f),{quoteId:orderId}=await sentQuote(mode,f,tenant,0),scope={atelierId:tenant,orderId},root=f.root+'/orders/'+orderId,strict={...managerAuth,privateApprovalRequired:true};
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId:orderId,decision:'approved'},clientAuth)).status,200);
  const stage=(stageId,action)=>gatewaySend(mode,'updateProductionStage',{...scope,stageId,action},strict);
  for(const sid of ['stage-start','stage-modeling','stage-production']){assert.equal((await stage(sid,'start')).status,200);assert.equal((await stage(sid,'complete')).status,200);}
  assert.equal((await stage('stage-fitting','start')).status,200);
  await put(root+'/photos/synthetic-ready',{atelierId:tenant,orderId,stageId:'stage-fitting',visibleToClient:true,uploadStatus:'ready'});
  assert.equal((await stage('stage-fitting','complete')).status,400);
  const bytes=syntheticPng(),photoId=key();
  const reserved=await gatewaySend(mode,'createProductionPhotoUpload',{...scope,stageId:'stage-fitting',uploadId:photoId,originalName:'review.png',contentType:'image/png',caption:'Synthetic review',visibleToClient:true},strict);assert.equal(reserved.status,200,JSON.stringify(reserved));
  const s={kind:'photo',tenant,parent:orderId,file:photoId,secret:null,metadata:root+'/photos/'+photoId,manifest:f.root+'/privateFileManifests/'+photoId};
  assert.equal((await beginFile(mode,s,bytes,fileManager)).status,200);
  assert.equal((await uploadChunk(mode,s,bytes,0,fileManager)).status,200);
  assert.equal((await fileJson(mode,s,'complete',fileManager)).status,200);
  const completed=await stage('stage-fitting','complete');assert.equal(completed.status,200,JSON.stringify(completed));
  const approvalId=(await read(root+'/productionStages/stage-fitting')).pendingApprovalId,ap=root+'/approvals/'+approvalId,hash=fileHash(bytes);
  assert.deepEqual((await read(ap)).reviewPhotos,[{photoId,sha256:hash}]);
  const input={...scope,approvalId,decision:'approved',comment:'OK',photoId,photoSha256:hash},client={...clientAuth,privateApprovalRequired:true};
  assert.equal((await gatewaySend(mode,'respondToProductionApproval',input,client)).status,400);
  assert.equal((await gatewaySend(mode,'respondToProductionApproval',{...scope,approvalId,decision:'approved',comment:'OK'},client)).status,400);
  const downloaded=await fileRequest(mode,s,'client-download',{...fileClient,privateApprovalRequired:true});assert.equal(downloaded.status,200);assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),bytes);
  const proof=await read(ap+'/reviewReceipts/'+photoId);assert.equal(proof.actorId,'synthetic-client');assert.equal(proof.sha256,hash);
  assert.equal((await gatewaySend(mode,'respondToProductionApproval',{...input,photoSha256:'0'.repeat(64)},client)).status,400);
  await put(s.metadata,{visibleToClient:false});assert.equal((await gatewaySend(mode,'respondToProductionApproval',input,client)).status,400);
  await put(s.metadata,{visibleToClient:true});await put(ap+'/reviewReceipts/'+photoId,{reviewedMs:1});assert.equal((await gatewaySend(mode,'respondToProductionApproval',input,client)).status,400);
  assert.equal((await fileRequest(mode,s,'client-download',{...fileClient,privateApprovalRequired:true})).status,200);
  const accepted=await gatewaySend(mode,'respondToProductionApproval',input,client);assert.equal(accepted.status,200,JSON.stringify(accepted));
  assert.equal((await read(ap)).reviewedPhotoId,photoId);assert.equal((await read(ap)).reviewedPhotoSha256,hash);
  assert.deepEqual((await gatewaySend(mode,'respondToProductionApproval',input,client)).body,accepted.body);
  assert.equal((await read(root+'/productionStages/stage-fitting')).status,'completed');
 });
}

for(const mode of ['node','workerd']){
 test(mode+': legacy pending approval migration binds only valid private photos and preserves decision/history',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f),{quoteId:orderId}=await sentQuote(mode,f,tenant,0),scope={atelierId:tenant,orderId},root=f.root+'/orders/'+orderId,strict={...managerAuth,privateApprovalRequired:true};
  assert.equal((await gatewaySend(mode,'respondToQuote',{atelierId:tenant,quoteId:orderId,decision:'approved'},clientAuth)).status,200);
  const stage=(stageId,action,auth=managerAuth)=>gatewaySend(mode,'updateProductionStage',{...scope,stageId,action},auth);
  for(const sid of ['stage-start','stage-modeling','stage-production']){assert.equal((await stage(sid,'start')).status,200);assert.equal((await stage(sid,'complete')).status,200);}
  assert.equal((await stage('stage-fitting','start')).status,200);
  await put(root+'/photos/synthetic-ready',{atelierId:tenant,orderId,stageId:'stage-fitting',visibleToClient:true,uploadStatus:'ready'});
  assert.equal((await stage('stage-fitting','complete')).status,200);
  const approvalId=(await read(root+'/productionStages/stage-fitting')).pendingApprovalId,ap=root+'/approvals/'+approvalId,original=await read(ap),orderBefore=await read(root),input={...scope,approvalId},op='preparePrivateProductionApproval';
  assert.equal(original.reviewPhotos,undefined);
  assert.equal((await gatewaySend(mode,op,input,managerAuth)).status,404);
  assert.equal((await gatewaySend(mode,op,input,{...writerAuth,privateApprovalRequired:true})).status,403);
  assert.equal((await gatewaySend(mode,op,{...input,atelierId:other},strict)).status,403);
  assert.equal((await gatewaySend(mode,op,input,strict)).status,400);
  const bytes=syntheticPng(),photoId=key(),hash=fileHash(bytes);
  const reserved=await gatewaySend(mode,'createProductionPhotoUpload',{...scope,stageId:'stage-fitting',uploadId:photoId,originalName:'legacy-review.png',contentType:'image/png',caption:'Synthetic migration',visibleToClient:true},strict);assert.equal(reserved.status,200,JSON.stringify(reserved));
  const s={kind:'photo',tenant,parent:orderId,file:photoId,secret:null,metadata:root+'/photos/'+photoId,manifest:f.root+'/privateFileManifests/'+photoId};
  assert.equal((await beginFile(mode,s,bytes,fileManager)).status,200);
  assert.equal((await uploadChunk(mode,s,bytes,0,fileManager)).status,200);
  assert.equal((await fileJson(mode,s,'complete',fileManager)).status,200);
  const migrated=await gatewaySend(mode,op,input,strict);assert.equal(migrated.status,200,JSON.stringify(migrated));assert.equal(migrated.body.result.alreadyPrepared,false);
  const saved=await read(ap);assert.deepEqual(saved.reviewPhotos,[{photoId,sha256:hash}]);assert.equal(saved.status,'pending');assert.deepEqual(saved.requestedAt,original.requestedAt);assert.equal(saved.requestedBy,original.requestedBy);assert.deepEqual(await read(root),orderBefore);
  assert.equal((await read(root+'/productionStages/stage-fitting')).status,'waiting_approval');
  assert.equal((await gatewaySend(mode,op,input,strict)).body.result.alreadyPrepared,true);
  const client={...clientAuth,privateApprovalRequired:true},response={...input,decision:'approved',comment:'OK',photoId,photoSha256:hash};
  assert.equal((await gatewaySend(mode,'respondToProductionApproval',response,client)).status,400);
  const downloaded=await fileRequest(mode,s,'client-download',{...fileClient,privateApprovalRequired:true});assert.equal(downloaded.status,200);assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),bytes);
  assert.equal((await gatewaySend(mode,'respondToProductionApproval',response,client)).status,200);
  assert.equal((await gatewaySend(mode,op,input,strict)).status,400);
  assert.equal((await read(ap)).status,'approved');
 });
}

for(const mode of ['node','workerd']){
 test(mode+': pending file discovery is read-only, scoped, excludes ready files, and cleanup rechecks expiry',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f),bytes=syntheticPng(),s=await newReference(mode,f,tenant,bytes);
  const input={atelierId:tenant,kind:'reference',parentId:s.parent},op='listPendingPrivateFiles';
  const before=await read(s.metadata);
  const unstarted=await gatewaySend(mode,op,input,managerAuth);
  assert.equal(unstarted.status,200,JSON.stringify(unstarted));assert.deepEqual(unstarted.body.result.files.map(x=>[x.id,x.state]),[[s.file,'pending']]);assert.equal(unstarted.body.result.nextCursor,null);assert.deepEqual(await read(s.metadata),before);
  assert.equal((await gatewaySend(mode,op,input,{token:bearer('synthetic-reader')})).status,403);
  assert.equal((await gatewaySend(mode,op,input,clientAuth)).status,403);
  assert.equal((await gatewaySend(mode,op,{...input,atelierId:other},managerAuth)).status,403);
  assert.equal((await beginFile(mode,s,bytes)).status,200);
  const stored=await read(s.manifest);const pending=await gatewaySend(mode,op,input,managerAuth);
  assert.equal(pending.status,200,JSON.stringify(pending));assert.equal(pending.body.result.files[0].state,'pending');assert.equal(pending.body.result.files[0].expiresMs,stored.expiresMs);assert.ok(pending.body.result.quota.reservedBytes>0);assert.ok(!JSON.stringify(pending).includes('synthetic-owner'));
  assert.equal((await fileJson(mode,s,'cleanup',fileManager)).status,409);
  await put(s.manifest,{createdMs:1,expiresMs:2});
  const expired=await gatewaySend(mode,op,input,managerAuth);assert.equal(expired.status,200,JSON.stringify(expired));assert.equal(expired.body.result.files[0].state,'cleanup_eligible');
  assert.equal((await read(s.metadata)).uploadStatus,'pending');
  assert.equal((await fileJson(mode,s,'cleanup',fileManager)).status,200);
  assert.deepEqual((await gatewaySend(mode,op,input,managerAuth)).body.result.files,[]);
  const ready=await newReference(mode,f,tenant,bytes);
  assert.equal((await beginFile(mode,ready,bytes)).status,200);assert.equal((await uploadChunk(mode,ready,bytes,0)).status,200);assert.equal((await fileJson(mode,ready,'complete')).status,200);
  const readyList=await gatewaySend(mode,op,{...input,parentId:ready.parent},managerAuth);assert.equal(readyList.status,200);assert.deepEqual(readyList.body.result.files,[]);
  assert.equal((await fileJson(mode,ready,'cleanup',fileManager)).status,409);
 });
}

for(const mode of ['node','workerd']){
 test(mode+': shared legacy portal uses verified email, canonical path, bounded cursor and excludes all Dogstar records',async()=>{
  now=epoch*1000;const f=await seed(),tenant=f.root.slice(9),legacyA='legacy-a-'+key(),legacyB='legacy-b-'+key(),slugOnly='legacy-stale-'+key();
  const uid='synthetic-legacy-'+mode,email=uid+'@example.invalid',token=quoteClientToken(uid,email),auth={token,legacyPortalEnabled:true},stamp=new Date(2030,0,1);
  const common={email,createdAt:stamp,updatedAt:stamp,clientId:null,requestId:'request',status:'sent',total:100,depositAmount:10,internalSecret:'MUST_NOT_PROJECT'};
  await labDb().transaction({authorize:internal,writeLimit:50,execute:async tx=>{
   const rows=new Map([['publicAteliers/'+slugOnly,{slug:'dogstar-cap'}],['publicAteliers/'+legacyA,{slug:'legacy-a'}],['publicAteliers/'+legacyB,{slug:'legacy-b'}]]);
   for(let n=0;n<27;n++){const id='quote-'+String(n).padStart(2,'0'),t=n%2?legacyA:legacyB;rows.set('ateliers/'+t+'/quotes/'+id,{...common,atelierId:'forged-tenant'});}
   rows.set('ateliers/'+legacyA+'/quotes/quote-00',common); // Same document ID in two distinct tenants.
   rows.set(f.root+'/quotes/hidden',common);rows.set('ateliers/'+slugOnly+'/quotes/hidden',common);
   rows.set('ateliers/'+legacyA+'/quotes/draft',{...common,status:'draft'});
   rows.set('ateliers/'+legacyA+'/quotes/foreign',{...common,email:'other@example.invalid'});
   rows.set('otherRoots/legacy-'+mode+'-'+key()+'/quotes/unrelated',common);
   const order={...common,status:'confirmed',approvedQuoteSnapshot:{total:100,depositAmount:10,depositPercentage:10,internalSecret:'MUST_NOT_PROJECT'}};
   rows.set('ateliers/'+legacyA+'/orders/order',order);rows.set('ateliers/'+legacyB+'/orders/order',order);rows.set(f.root+'/orders/hidden',order);rows.set('ateliers/'+slugOnly+'/orders/hidden',order);
   await tx.readMany([...rows.keys()]);for(const [path,value] of rows)tx.create(path,value);
  }});
  const op='listLegacyClientQuotes';
  assert.equal((await gatewaySend(mode,op,{}, {token})).status,404);
  assert.equal((await gatewaySend(mode,op,{}, {legacyPortalEnabled:true})).status,401);
  assert.equal((await gatewaySend(mode,op,{}, {...auth,app:null})).status,401);
  assert.equal((await gatewaySend(mode,op,{email:'other@example.invalid'},auth)).status,400);
  assert.equal((await gatewaySend(mode,op,{afterCursor:tenant+'/hidden'},auth)).status,403);
  assert.equal((await gatewaySend(mode,op,{afterCursor:slugOnly+'/hidden'},auth)).status,403);
  assert.equal((await gatewaySend(mode,op,{afterCursor:legacyA+'/foreign'},auth)).status,403);
  const a=await gatewaySend(mode,op,{},auth);assert.equal(a.status,200,JSON.stringify(a));assert.equal(a.body.result.rows.length,25);
  const b=await gatewaySend(mode,op,{afterCursor:a.body.result.nextCursor},auth);assert.equal(b.status,200,JSON.stringify(b));assert.equal(b.body.result.nextCursor,null);
  const rows=[...a.body.result.rows,...b.body.result.rows];assert.equal(rows.length,28);assert.equal(new Set(rows.map(r=>r.atelierId+'/'+r.id)).size,28);
  assert.ok(rows.every(r=>[legacyA,legacyB].includes(r.atelierId)&&r.status==='sent'&&r.email===email));assert.ok(!JSON.stringify(rows).includes('MUST_NOT_PROJECT'));
  const orders=await gatewaySend(mode,'listLegacyClientOrders',{},auth);assert.equal(orders.status,200,JSON.stringify(orders));assert.equal(orders.body.result.rows.length,2);assert.ok(!JSON.stringify(orders).includes('MUST_NOT_PROJECT'));
  assert.equal((await gatewaySend(mode,'listLegacyClientOrders',{afterCursor:'../order'},auth)).status,400);
 });
}

for(const mode of ['node','workerd']){
 test(mode+': aggregate intake request and reference quotas are atomic, replay-safe and tenant-scoped',async()=>{
  now=epoch*1000;const f=await seed(),p=brief(),global='dogstarPublicIntakeBudgets/global',tenant=f.root+'/publicIntakeBudgets/ledger';
  const before=await read(global),opts={intakeQuotaMode:'tenant'};
  const a=await gatewaySend(mode,'createPublicQuoteRequest',p,opts);assert.equal(a.status,200,JSON.stringify(a));
  const after=await read(global),local=await read(tenant);
  assert.equal(after.dailyRequests,before.dailyRequests+1);assert.equal(after.dailyReferences,before.dailyReferences+1);
  assert.equal(local.dailyRequests,1);assert.equal(local.dailyReferences,1);
  assert.deepEqual((await gatewaySend(mode,'createPublicQuoteRequest',p,opts)).body,a.body);
  assert.equal((await gatewaySend(mode,'createPublicQuoteRequest',brief(),opts)).status,429);
  assert.deepEqual(await read(global),after);assert.deepEqual(await read(tenant),local);assert.equal(await quoteCount(f.root),1);
  const other=await seed(),otherPath=other.root+'/publicIntakeBudgets/ledger',two={...brief(),references:[...p.references,...p.references.map(x=>({...x,name:'second.png'}))]};
  assert.equal((await gatewaySend(mode,'createPublicQuoteRequest',two,{intakeQuotaMode:'references'})).status,429);
  assert.equal(await read(otherPath),null);assert.equal(await quoteCount(other.root),0);assert.deepEqual(await read(global),after);
  assert.equal((await gatewaySend(mode,'createPublicQuoteRequest',brief(),{intakeQuotaMode:'global'})).status,429);
  assert.equal(await quoteCount(other.root),0);assert.deepEqual(await read(global),after);
  const b=await gatewaySend(mode,'createPublicQuoteRequest',brief(),opts);assert.equal(b.status,200,JSON.stringify(b));
  assert.equal((await read(otherPath)).dailyRequests,1);assert.equal((await read(global)).dailyRequests,after.dailyRequests+1);
 });
}

for(const mode of ['node','workerd']){
 test(mode+': tenant-wide retention inventory paginates, blocks orphans and protects completed files',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f),bytes=syntheticPng(),pending=await newReference(mode,f,tenant,bytes),ready=await newReference(mode,f,tenant,bytes);
  assert.equal((await beginFile(mode,pending,bytes)).status,200);
  assert.equal((await beginFile(mode,ready,bytes)).status,200);
  assert.equal((await uploadChunk(mode,ready,bytes,0)).status,200);
  assert.equal((await fileJson(mode,ready,'complete')).status,200);
  await put(pending.manifest,{createdMs:1,expiresMs:2});
  const source=await read(pending.manifest),orphans=[];
  for(let i=0;i<11;i++)orphans.push(randomUUID());
  await run(async tx=>{const paths=orphans.map(id=>f.root+'/privateFileManifests/'+id);await tx.readMany(paths);for(let i=0;i<paths.length;i++)tx.create(paths[i],{...source,parent:'missing-parent',file:orphans[i],createdAt:new Date(2020,0,1)});});
  const op='listPrivateRetentionCandidates',data={atelierId:tenant,kind:'reference',status:'pending'};
  assert.equal((await gatewaySend(mode,op,data,clientAuth)).status,403);
  assert.equal((await gatewaySend(mode,op,data,{token:bearer('synthetic-reader')})).status,403);
  assert.equal((await gatewaySend(mode,op,{...data,atelierId:other},managerAuth)).status,403);
  assert.equal((await gatewaySend(mode,op,{...data,status:'invalid'},managerAuth)).status,400);
  const emptyDiscarded=await gatewaySend(mode,op,{...data,status:'discarded'},managerAuth);assert.equal(emptyDiscarded.status,200,JSON.stringify(emptyDiscarded));assert.deepEqual(emptyDiscarded.body.result.files,[]);
  assert.equal((await gatewaySend(mode,op,{...data,afterId:ready.file},managerAuth)).status,409);
  const a=await gatewaySend(mode,op,data,managerAuth);assert.equal(a.status,200,JSON.stringify(a));assert.equal(a.body.result.files.length,10);
  const b=await gatewaySend(mode,op,{...data,afterId:a.body.result.nextCursor},managerAuth);assert.equal(b.status,200,JSON.stringify(b));assert.equal(b.body.result.nextCursor,null);
  const all=[...a.body.result.files,...b.body.result.files];assert.equal(all.length,12);assert.equal(new Set(all.map(x=>x.id)).size,12);
  assert.deepEqual(all.find(x=>x.id===pending.file),{id:pending.file,parentId:pending.parent,state:'cleanup_eligible',expiresMs:2});
  assert.equal(all.filter(x=>x.state==='blocked'&&x.parentId===null).length,11);
  assert.deepEqual(await read(pending.manifest),source);
  const complete=await gatewaySend(mode,op,{...data,status:'ready'},managerAuth);assert.equal(complete.status,200,JSON.stringify(complete));assert.deepEqual(complete.body.result.files,[{id:ready.file,parentId:ready.parent,state:'protected',expiresMs:null}]);
  assert.ok(!JSON.stringify(complete).includes('sha256'));assert.equal((await fileJson(mode,ready,'cleanup',fileManager)).status,409);
  const ledgerPath=f.root+'/privateFileQuotas/ledger',before=await read(ledgerPath);
  assert.deepEqual(complete.body.result.quota,{reservedBytes:before.reservedBytes,maxBytes:48*1024*1024,objects:before.objects,maxObjects:50,dailyBytes:before.trafficBytes,maxDailyBytes:192*1024*1024,monthlyBytes:before.monthTrafficBytes,maxMonthlyBytes:384*1024*1024});
  assert.deepEqual(a.body.result.quota,b.body.result.quota);
  assert.equal(Object.hasOwn(complete.body.result,'globalQuota'),false);
  assert.equal((await fileJson(mode,pending,'cleanup',fileClient)).status,403);
  const cleaned=await fileJson(mode,pending,'cleanup',fileManager);assert.equal(cleaned.status,200,JSON.stringify(cleaned));assert.equal(cleaned.body.status,'discarded');
  const after=await read(ledgerPath);assert.equal(after.reservedBytes,before.reservedBytes-(source.reservedBytes-source.count*1024));
  assert.equal((await fileJson(mode,pending,'cleanup',fileManager)).status,200);
  assert.deepEqual(await read(ledgerPath),after);
  assert.equal((await gatewaySend(mode,op,{...data,afterId:pending.file},managerAuth)).status,409);
  const refreshed=await gatewaySend(mode,op,data,managerAuth);assert.equal(refreshed.status,200,JSON.stringify(refreshed));assert.ok(refreshed.body.result.files.every(x=>x.id!==pending.file));
  assert.equal(refreshed.body.result.quota.reservedBytes,after.reservedBytes);
  assert.equal(refreshed.body.result.quota.objects,after.objects);
  assert.equal(refreshed.body.result.quota.monthlyBytes,after.monthTrafficBytes);
  const discarded=await gatewaySend(mode,op,{...data,status:'discarded'},managerAuth);
  assert.equal(discarded.status,200,JSON.stringify(discarded));assert.deepEqual(discarded.body.result.files,[{id:pending.file,parentId:pending.parent,state:'discarded',expiresMs:null}]);assert.deepEqual(discarded.body.result.quota,refreshed.body.result.quota);
  assert.ok(!JSON.stringify(discarded).includes('sha256'));assert.equal((await read(ready.manifest)).status,'ready');
 });
}
