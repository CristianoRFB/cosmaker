import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
if(process.env.GCLOUD_PROJECT!=='demo-cosmaker'||process.env.FIREBASE_DATABASE_EMULATOR_HOST!=='127.0.0.1:19100')throw Error('Only isolated synthetic emulators');
const {compatibility_date:compatibilityDate}=JSON.parse(await readFile(new URL('../hosting/wrangler.jsonc',import.meta.url),'utf8'));
const env={MODE:'emulator',PROJECT_ID:'demo-cosmaker',DATABASE_ORIGIN:'http://127.0.0.1:19100'};
const digest=b=>createHash('sha256').update(b).digest('hex');
const evidence={mode:'LOCAL_WORKERD_RTDB_EMULATOR_ONLY',billingCpu:'NOT_MEASURED',productionReady:false,samples:[]};
let mf,script;
const id=()=>randomUUID();
const fixture=size=>{const b=Buffer.alloc(size);for(let n=0;n<size;n++)b[n]=(n*31+17)%256;return b;};
async function raw(path,method='GET',value){const r=await fetch(env.DATABASE_ORIGIN+'/transport-proof/'+path+'.json?ns=demo-cosmaker-default-rtdb',{method,headers:{Authorization:'Bearer owner','Content-Type':'application/json'},...(value===undefined?{}:{body:JSON.stringify(value)})});assert.equal(r.ok,true);return r.json();}
async function put(name,bytes,hash=digest(bytes)){return mf.dispatchFetch('http://localhost/objects/'+name,{method:'PUT',headers:{'x-file-size':String(bytes.length),'x-content-sha256':hash},body:bytes});}
before(async()=>{
  const built=await build({entryPoints:[fileURLToPath(new URL('../src/worker.mjs',import.meta.url))],bundle:true,write:false,format:'esm',platform:'neutral',external:['node:crypto','node:buffer']});script=built.outputFiles[0].text;
  mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:'chunk-proof',modules:true,script,compatibilityDate,compatibilityFlags:['nodejs_compat'],bindings:env}]}));await mf.ready;
},{timeout:60000});
after(async()=>{await mf?.dispose();await mkdir('.local/dogstar-spark',{recursive:true});await writeFile('.local/dogstar-spark/transport.json',JSON.stringify(evidence,null,2)+'\n');});
for(const size of [64*1024,10*1024*1024,20*1024*1024])test('exact byte/hash roundtrip in workerd/RTDB '+size,async()=>{
  const bytes=fixture(size),name=id();const start=performance.now();const uploaded=await put(name,bytes);assert.equal(uploaded.status,201);const metadata=await uploaded.json();
  assert.equal(metadata.count,Math.ceil(size/(1024*1024)));assert.ok(metadata.subrequests<=46);
  const downloadStart=performance.now();const response=await mf.dispatchFetch('http://localhost/objects/'+name);assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'private, no-store');assert.ok(Number(response.headers.get('X-Expected-Total-Subrequests'))<=46);
  const read=Buffer.from(await response.arrayBuffer());assert.equal(read.length,size);assert.equal(digest(read),digest(bytes));
  const replay=await put(name,bytes);assert.equal(replay.status,200);assert.equal((await replay.json()).replayed,true);
  evidence.samples.push({bytes:size,chunks:metadata.count,uploadSubrequests:metadata.subrequests,downloadSubrequests:Number(response.headers.get('X-Expected-Total-Subrequests')),uploadJsonBytes:metadata.jsonBytes,uploadWallMs:downloadStart-start,downloadWallMs:performance.now()-downloadStart,sha256:digest(read)});
},{timeout:120000});
test('concurrent duplicate reservations never overwrite and divergent replay is refused',async()=>{
  const bytes=fixture(2048),name=id();const responses=await Promise.all([put(name,bytes),put(name,bytes)]);assert.ok(responses.some(r=>r.status===201));assert.ok(responses.every(r=>[200,201,409].includes(r.status)));
  const changed=Buffer.from(bytes);changed[0]^=1;assert.equal((await put(name,changed)).status,409);
  assert.equal(digest(Buffer.from(await (await mf.dispatchFetch('http://localhost/objects/'+name)).arrayBuffer())),digest(bytes));
});
test('wrong full hash, missing chunk and corrupted chunk are never served',async()=>{
  const bytes=fixture(2048),wrong=id();assert.equal((await put(wrong,bytes,'0'.repeat(64))).status,400);assert.equal((await raw('manifests/'+wrong)).status,'pending');assert.equal((await mf.dispatchFetch('http://localhost/objects/'+wrong)).status,409);
  for(const mutation of ['missing','corrupt']){const name=id();assert.equal((await put(name,bytes)).status,201);if(mutation==='missing')await raw('chunks/'+name+'/0','DELETE');else{const item=await raw('chunks/'+name+'/0');item.bytes=Buffer.alloc(bytes.length).toString('base64');await raw('chunks/'+name+'/0','PUT',item);}const r=await mf.dispatchFetch('http://localhost/objects/'+name);assert.equal(r.status,503);assert.equal(r.headers.get('content-type'),'application/json');}
});
test('failed partial upload remains unreadable and absent body is rejected',async()=>{
  const name=id();const r=await mf.dispatchFetch('http://localhost/objects/'+name,{method:'PUT',headers:{'x-file-size':'2097152','x-content-sha256':digest(fixture(2097152))},body:fixture(1024*1024)});assert.equal(r.status,400);assert.equal((await raw('manifests/'+name)).status,'pending');assert.equal((await mf.dispatchFetch('http://localhost/objects/'+name)).status,409);
  assert.equal((await mf.dispatchFetch('http://localhost/objects/'+id(),{method:'PUT'})).status,400);
});
test('raw RTDB is closed; production and remote origin refuse before transport',async()=>{
  const closed=await fetch(env.DATABASE_ORIGIN+'/transport-proof.json?ns=demo-cosmaker-default-rtdb');assert.equal(closed.status,401);assert.match(await closed.text(),/Permission denied/i);
  for(const bindings of [{},{...env,PROJECT_ID:'cosmaker-7c53c'},{...env,DATABASE_ORIGIN:'https://example.com'}]){const disabled=new Miniflare(convertV4MiniflareOptions({workers:[{name:'disabled',modules:true,script,compatibilityDate,compatibilityFlags:['nodejs_compat'],bindings}]}));try{assert.equal((await disabled.dispatchFetch('http://localhost/objects/test')).status,503);}finally{await disabled.dispose();}}
});
