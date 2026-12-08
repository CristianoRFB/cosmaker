import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,generateKeyPairSync,sign,createHmac,createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {labDb,labGuard,address,salt,epoch} from './intake-fixture.mjs';
if(process.env.GCLOUD_PROJECT!=='demo-cosmaker'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18085')throw Error('Synthetic emulator only');
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk=publicKey.export({format:'jwk'});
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
 const built=await build({entryPoints:[fileURLToPath(new URL('./intake-worker.mjs',import.meta.url))],bundle:true,write:false,format:'esm',platform:'neutral'});
 mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:'intake-proof',modules:true,script:built.outputFiles[0].text,compatibilityDate,compatibilityFlags:['nodejs_compat'],bindings:{PROOF_MODE:'synthetic-intake-only',EMULATOR_ORIGIN:'http://127.0.0.1:18085',SYNTHETIC_JWK:JSON.stringify(jwk)}}]}));await mf.ready;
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
  assert.ok(successes.length>=1,JSON.stringify(results.map(r=>r.status)));
  assert.ok(results.every(r=>[200,409,503].includes(r.status)),JSON.stringify(results.map(r=>r.status)));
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
  assert.ok(committed.length>=1&&committed.length<=5,JSON.stringify(results.map(r=>r.status)));
  assert.equal(new Set(committed.map(c=>c.saved.requestId)).size,committed.length);
  assert.equal((await read(f.rate)).count,committed.length);
  for(let i=committed.length;i<5;i++){const p=body();const r=await send(mode,p);assert.equal(r.status,200,JSON.stringify(r));}
  assert.equal((await send(mode,body())).status,429);
  assert.deepEqual(await send(mode,committed[0].p),{status:200,body:{requestId:committed[0].saved.requestId,references:[]}});
  assert.equal((await read(f.rate)).count,5);assert.equal(await quoteCount(f.root),5);
  if(mode==='node'){now+=599999;assert.equal((await send(mode,body())).status,429);now++;assert.equal((await send(mode,body())).status,200);assert.equal((await read(f.rate)).count,1);}
 });
}
