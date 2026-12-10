import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPrivateKey,sign} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createFirebaseIdentity,PROJECT_ID} from '../src/firebase-identity.mjs';
const epoch=1800000000,dir=mkdtempSync(join(tmpdir(),'dogstar-identity-egress-'));
let pem,key;
try{
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=synthetic-egress','-days','1','-keyout',join(dir,'test.key'),'-out',join(dir,'test.crt')],{stdio:'ignore'});
 pem=readFileSync(join(dir,'test.crt'),'utf8');key=createPrivateKey(readFileSync(join(dir,'test.key')));
}finally{rmSync(dir,{recursive:true,force:true});}
const seg=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const input=seg({alg:'RS256',kid:'test-key'})+'.'+seg({sub:'user-a',iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,exp:epoch+300,iat:epoch,auth_time:epoch-20,email_verified:true,firebase:{sign_in_provider:'password'}});
const request=signature=>new Request('https://cosmaker.on10.workers.dev/api/callable/resolvePublicTenant',{headers:{authorization:'Bearer '+input+'.'+signature.toString('base64url')}});
const valid=request(sign('RSA-SHA256',Buffer.from(input),key));
function harness(cache='public, max-age=300'){
 let certCalls=0,lookupCalls=0,healthy=true;
 const identity=createFirebaseIdentity({apiKey:'synthetic-api-key-for-test',clock:()=>epoch,fetcher:async(url,init)=>{
  assert.equal(init.redirect,'manual');
  if(url.startsWith('https://www.googleapis.com/')){certCalls++;return healthy?Response.json({'test-key':pem},{headers:{'Cache-Control':cache}}):new Response(null,{status:503});}
  assert.ok(url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup?'));lookupCalls++;
  return Response.json({users:[{localId:'user-a',emailVerified:true,validSince:String(epoch-30)}]});
 }});
 return {identity,counts:()=>[certCalls,lookupCalls],outage:()=>{healthy=false;}};
}
test('impossible short RS256 signatures do not trigger identity provider I/O',async()=>{
 const h=harness();h.outage();
 for(const size of [1,128,255])await assert.rejects(h.identity.authenticate(request(Buffer.alloc(size))),{code:'UNAUTHENTICATED',status:401});
 assert.deepEqual(h.counts(),[0,0]);
});
test('no-store and no-cache require a fresh certificate response, including during outage',async()=>{
 for(const cache of ['no-store, max-age=300','no-cache, max-age=300']){
  const h=harness(cache);await h.identity.authenticate(valid);h.outage();
  await assert.rejects(h.identity.authenticate(valid),{code:'IDENTITY_UNAVAILABLE',status:503});
  assert.deepEqual(h.counts(),[2,1]);
 }
});
test('permitted certificate cache still reuses keys but never account decisions',async()=>{
 const h=harness();
 for(let i=0;i<2;i++)assert.deepEqual(await h.identity.authenticate(valid),{uid:'user-a',authTime:epoch-20});
 assert.deepEqual(h.counts(),[1,2]);
});
