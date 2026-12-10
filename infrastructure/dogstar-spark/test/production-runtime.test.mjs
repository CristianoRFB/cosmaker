import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {generateKeyPairSync} from 'node:crypto';
const built=await build({entryPoints:[fileURLToPath(new URL('../src/production-runtime.mjs',import.meta.url))],bundle:true,write:false,format:'esm',platform:'node'});
const {createProductionDogstarHandler,boundedProviderFetch,isDogstarGatewayPath}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const origin='https://cosmaker.on10.workers.dev',rtdb='https://cosmaker-7c53c-default-rtdb.firebaseio.com';
const request=(path='/api/callable/resolvePublicTenant',data={tenantSlug:'other'})=>new Request(origin+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({data})});
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const secret=JSON.stringify({type:'service_account',project_id:'cosmaker-7c53c',client_email:'synthetic-gateway@cosmaker-7c53c.iam.gserviceaccount.com',private_key_id:'0'.repeat(40),private_key:privateKey.export({type:'pkcs8',format:'pem'}),token_uri:'https://oauth2.googleapis.com/token'});
const env={DOGSTAR_GATEWAY_ENABLED:'true',DOGSTAR_PROVIDER_READY:'true',DOGSTAR_PROJECT_ID:'cosmaker-7c53c',DOGSTAR_APP_ORIGIN:origin,DOGSTAR_RATE_SALT:'synthetic-test-salt-not-production-000',DOGSTAR_RTDB_ORIGIN:rtdb,DOGSTAR_FIRESTORE_SERVICE_ACCOUNT:secret,DOGSTAR_RTDB_SERVICE_ACCOUNT:JSON.stringify({...JSON.parse(secret),client_email:'synthetic-rtdb@cosmaker-7c53c.iam.gserviceaccount.com',private_key_id:'1'.repeat(40)}),DOGSTAR_WEB_API_KEY:'AIza'+'x'.repeat(35),DOGSTAR_PROJECT_NUMBER:'123456789012',DOGSTAR_WEB_APP_ID:'1:123456789012:web:1234567890abcdef'};
test('route dispatch is exact; disabled, incomplete and foreign configuration fail before egress',async()=>{
 for(const p of ['/api/callable','/api/callable/resolvePublicTenant','/api/files','/api/files/reference/x'])assert.equal(isDogstarGatewayPath(p),true);
 for(const p of ['/','/dogstar-cap','/api/callable-else','/api/files-extra'])assert.equal(isDogstarGatewayPath(p),false);
 const handler=createProductionDogstarHandler({fetcher:()=>assert.fail('unexpected provider egress')});
 for(const bad of [{},{...env,DOGSTAR_GATEWAY_ENABLED:'false'},{...env,DOGSTAR_PROVIDER_READY:undefined},{...env,DOGSTAR_PROJECT_ID:'other'},{...env,DOGSTAR_APP_ORIGIN:'https://other.invalid'},{...env,DOGSTAR_APP_ORIGIN:'https://cosmaker.on7.workers.dev'},{...env,DOGSTAR_APP_ORIGIN:'https://cosmaker.crisf-bueno10.workers.dev'},{...env,DOGSTAR_RTDB_ORIGIN:'https://other.invalid'},{...env,DOGSTAR_FIRESTORE_SERVICE_ACCOUNT:'invalid'},{...env,DOGSTAR_WEB_APP_ID:'invalid'},{...env,DOGSTAR_WEB_API_KEY:'demo-key'},{...env,DOGSTAR_RTDB_SERVICE_ACCOUNT:secret},{...env,DOGSTAR_ADMIN_ENABLED:'yes'}]){
  const r=await handler.fetch(request(),bad);assert.equal(r.status,503);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal((await r.json()).error.status,'UNAVAILABLE');
 }
 const foreign=await handler.fetch(new Request('https://dogstar-cap-oficial.on10.workers.dev/api/callable/resolvePublicTenant'),env);
 assert.equal(foreign.status,503);
 const legacy=await handler.fetch(new Request('https://cosmaker.on7.workers.dev/api/callable/resolvePublicTenant'),env);
 assert.equal(legacy.status,503);
 const retired=await handler.fetch(new Request('https://cosmaker.crisf-bueno10.workers.dev/api/callable/resolvePublicTenant'),env);
 assert.equal(retired.status,503);
});
test('synthetic configuration reaches actual gateway but denies other slug and closed intake before provider access',async()=>{
 const handler=createProductionDogstarHandler({fetcher:()=>assert.fail('unexpected provider egress')});
 const resolve=await handler.fetch(request(),env);assert.equal(resolve.status,200);assert.deepEqual(await resolve.json(),{result:{status:'not_found'}});
 const closed=await handler.fetch(request('/api/callable/createPublicQuoteRequest',{}),env);assert.equal(closed.status,400);
 const denied=await handler.fetch(request('/api/callable/getClientOrderRecord',{}),env);assert.equal(denied.status,401);
});
test('aggregate provider budget spans all allowlisted adapters and refuses arbitrary egress',async()=>{
 const calls=[];const f=boundedProviderFetch(async(url)=>{calls.push(url);return new Response('ok');},rtdb,3);
 for(const url of ['https://oauth2.googleapis.com/token','https://firestore.googleapis.com/v1/test',rtdb+'/file.json'])await f(url,{redirect:'manual'});
 await assert.rejects(f('https://identitytoolkit.googleapis.com/v1/test',{redirect:'manual'}));
 await assert.rejects(f('https://evil.invalid/',{redirect:'manual'}));
 await assert.rejects(f('https://firestore.googleapis.com/v1/test',{redirect:'follow'}));
 assert.equal(calls.length,3);
});
