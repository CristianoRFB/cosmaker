import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createPrivateKey, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFirebaseIdentity, PROJECT_ID } from '../src/firebase-identity.mjs';

const dir=mkdtempSync(join(tmpdir(),'cosmaker-identity-'));
let pem,key,other;
try {
  for(const n of ['trusted','wrong']) execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=synthetic-'+n,'-days','1','-keyout',join(dir,n+'.key'),'-out',join(dir,n+'.crt')],{stdio:'ignore'});
  pem=readFileSync(join(dir,'trusted.crt'),'utf8');
  key=createPrivateKey(readFileSync(join(dir,'trusted.key')));
  other=createPrivateKey(readFileSync(join(dir,'wrong.key')));
} finally { rmSync(dir,{recursive:true,force:true}); }
const now=1800000000;
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function token(patch={},header={},k=key) {
  const h=enc({alg:'RS256',kid:'test-key',...header});
  const p=enc({sub:'user-a',iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,exp:now+300,iat:now,auth_time:now-20,email_verified:true,firebase:{sign_in_provider:'password'},...patch});
  return h+'.'+p+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+p),k).toString('base64url');
}
const req=t=>new Request('https://cosmaker.invalid/private',{headers:{authorization:'Bearer '+t}});
function harness(user={},opts={}) {
  const calls=[];
  const identity=createFirebaseIdentity({apiKey:'synthetic-api-key-for-test',clock:()=>now,fetcher:async(url,init)=>{
    calls.push({url,init});
    if(url.startsWith('https://www.googleapis.com/'))return Response.json({'test-key':pem},{headers:{'Cache-Control':'public, max-age=300'}});
    if(opts.status)return Response.json({}, {status:opts.status});
    return Response.json({users:[{localId:'user-a',emailVerified:true,validSince:String(now-30),...user}]});
  }});
  return {identity,calls};
}
test('signed Firebase session and fresh account lookup, cache keys not account decisions',async()=>{
  const {identity,calls}=harness();
  for(let i=0;i<2;i++)assert.deepEqual(await identity.authenticate(req(token())),{uid:'user-a',authTime:now-20});
  assert.equal(calls.length,3);
  assert.match(calls[1].url,/^https:\/\/identitytoolkit\.googleapis\.com\/v1\/accounts:lookup\?/);
  assert.ok(calls.every(x=>x.init.redirect==='manual'));
  assert.equal(JSON.parse(calls[1].init.body).idToken.split('.').length,3);
});
test('rejects foreign project, algorithm confusion, expired, future, forged, tenant and unknown key before lookup',async()=>{
  const {identity,calls}=harness();
  for(const t of [token({aud:'other-project'}),token({iss:'https://attacker.invalid'}),token({exp:now}),token({iat:now+1}),token({auth_time:now+1}),token({sub:''}),token({firebase:{tenant:'other'}}),token({}, {alg:'none'}),token({}, {jku:'https://attacker.invalid'}),token({}, {kid:'unknown'}),token({}, {},other), 'a.b.','invalid']) {
    await assert.rejects(identity.authenticate(req(t)),{code:'UNAUTHENTICATED'});
  }
  assert.equal(calls.filter(x=>x.url.includes('accounts:lookup')).length,0);
});
test('disabled, revoked, mismatched, absent revocation timestamp or unverified email never authorize',async()=>{
  for(const user of [{disabled:true},{localId:'other'},{validSince:String(now)},{validSince:null},{validSince:'invalid'}]) {
    await assert.rejects(harness(user).identity.authenticate(req(token())),{code:'UNAUTHENTICATED'});
  }
  await assert.rejects(harness({emailVerified:false}).identity.authenticate(req(token())),{code:'EMAIL_NOT_VERIFIED'});
  await assert.rejects(harness().identity.authenticate(req(token({email_verified:false}))),{code:'EMAIL_NOT_VERIFIED'});
});
test('lookup outage fails closed; no fallback or emulator credentials',async()=>{
  await assert.rejects(harness({}, {status:503}).identity.authenticate(req(token())),{code:'IDENTITY_UNAVAILABLE'});
  await assert.rejects(harness({}, {status:400}).identity.authenticate(req(token())),{code:'UNAUTHENTICATED'});
  assert.throws(()=>createFirebaseIdentity({}),{code:'IDENTITY_UNAVAILABLE'});
});

test('identity certificate redirect fails closed without contacting redirect target',async()=>{
 let calls=0;const identity=createFirebaseIdentity({apiKey:'synthetic-api-key-for-test',clock:()=>now,fetcher:async(url,init)=>{calls++;assert.ok(url.startsWith('https://www.googleapis.com/robot/v1/metadata/x509/'));assert.equal(init.redirect,'manual');return new Response(null,{status:307,headers:{Location:'https://evil.invalid'}});}});
 await assert.rejects(identity.authenticate(req(token())),{code:'IDENTITY_UNAVAILABLE'});assert.equal(calls,1);
});
