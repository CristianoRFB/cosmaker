import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {randomUUID,createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
if(process.env.GCLOUD_PROJECT!=='demo-cosmaker'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18085')throw Error('Synthetic emulator only');
const dir=mkdtempSync(join(tmpdir(),'dogstar-worker-proof-'));
let privateKey,cert;
try{
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=synthetic-worker-proof','-days','1','-keyout',join(dir,'key.pem'),'-out',join(dir,'cert.pem')],{stdio:'ignore'});
 privateKey=createPrivateKey(readFileSync(join(dir,'key.pem')));cert=readFileSync(join(dir,'cert.pem'),'utf8');
}finally{rmSync(dir,{recursive:true,force:true});}
const publicJwk=createPublicKey(privateKey).export({format:'jwk'});
const sa={type:'service_account',project_id:'cosmaker-7c53c',client_email:'synthetic-gateway@cosmaker-7c53c.iam.gserviceaccount.com',private_key_id:'0'.repeat(40),private_key:privateKey.export({type:'pkcs8',format:'pem'}),token_uri:'https://oauth2.googleapis.com/token'};
const env={PROOF_MODE:'synthetic-workerd-only',EMULATOR_ORIGIN:'http://127.0.0.1:18085',RUN_ID:randomUUID(),SYNTHETIC_SA:JSON.stringify(sa),SYNTHETIC_RSA_JWK:JSON.stringify(publicJwk),SYNTHETIC_CERT:cert};
const {compatibility_date:compatibilityDate}=JSON.parse(await readFile(new URL('../hosting/wrangler.jsonc',import.meta.url),'utf8'));
let mf;
before(async()=>{
 const built=await build({entryPoints:[fileURLToPath(new URL('./security-worker.mjs',import.meta.url))],bundle:true,write:false,format:'esm',platform:'neutral',external:['node:crypto','node:buffer']});
 mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:'security-proof',modules:true,script:built.outputFiles[0].text,compatibilityDate,compatibilityFlags:['nodejs_compat'],bindings:env}]}));await mf.ready;
},{timeout:60000});
after(async()=>{await mf?.dispose();});
const jwt=claims=>{const h=Buffer.from(JSON.stringify({alg:'RS256',typ:'JWT',kid:'synthetic-key'})).toString('base64url'),p=Buffer.from(JSON.stringify(claims)).toString('base64url');return h+'.'+p+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+p),privateKey).toString('base64url');};
const post=(path,headers={})=>mf.dispatchFetch('http://localhost'+path,{method:'POST',headers});
test('workerd: real Firestore emulator transactions, same-transaction workspace check, cross tenant and revocation',async()=>{
 const r=await post('/firestore'),body=await r.json();assert.equal(r.status,200,JSON.stringify(body));assert.deepEqual(body,{created:true,cross:true,revoked:true,data:{count:1,color:'Jeans'}});
});
test('workerd: real WebCrypto OAuth assertion verified against synthetic key, fixed REST contract without Google egress',async()=>{
 const r=await post('/oauth'),body=await r.json();assert.equal(r.status,200,JSON.stringify(body));assert.deepEqual(body,{success:true,exchange:1,rpc:3});
});
test('workerd: Firebase identity RS256 and revocation lookup contract, rejects malformed credential',async()=>{
 const now=1800000000,token=jwt({iss:'https://securetoken.google.com/cosmaker-7c53c',aud:'cosmaker-7c53c',sub:'synthetic-user',iat:now-10,auth_time:now-60,exp:now+300,email_verified:true,firebase:{sign_in_provider:'password'}});
 const r=await post('/identity',{authorization:'Bearer '+token}),body=await r.json();assert.equal(r.status,200,JSON.stringify(body));assert.deepEqual(body,{ok:true});
 assert.equal((await post('/identity',{authorization:'Bearer invalid'})).status,401);
});
test('workerd: App Check valid signed token accepted; absent and unauthorized app rejected',async()=>{
 const now=1800000000,claims={iss:'https://firebaseappcheck.googleapis.com/123456789012',aud:['projects/123456789012'],sub:'1:123456789012:web:1234567890abcdef',iat:now-10,exp:now+300};
 const r=await post('/app-check',{'X-Firebase-AppCheck':jwt(claims)}),body=await r.json();assert.equal(r.status,200,JSON.stringify(body));assert.deepEqual(body,{ok:true});
 assert.equal((await post('/app-check')).status,401);assert.equal((await post('/app-check',{'X-Firebase-AppCheck':jwt({...claims,sub:'1:123456789012:web:fedcba0987654321'})})).status,401);
});
