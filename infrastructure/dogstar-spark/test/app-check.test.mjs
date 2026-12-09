import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createAppCheckVerifier} from '../src/app-check.mjs';
const projectNumber='123456789012',appId='1:'+projectNumber+':web:1234567890abcdef';
const otherApp='1:'+projectNumber+':web:fedcba0987654321';
const gen=kid=>{const k=generateKeyPairSync('rsa',{modulusLength:2048});return {...k,jwk:{...k.publicKey.export({format:'jwk'}),kid,alg:'RS256',use:'sig'}};};
const old=gen('old'),rotated=gen('rotated'),forged=gen('forged');
const config={projectId:'cosmaker-7c53c',projectNumber,allowedAppIds:[appId]};
const epoch=1800000000;
const seg=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function token({key=old,header={},claims={},now=epoch}={}){
 const h=seg({alg:'RS256',typ:'JWT',kid:key.jwk.kid,...header}),p=seg({iss:'https://firebaseappcheck.googleapis.com/'+projectNumber,aud:['projects/'+projectNumber],sub:appId,iat:now-30,exp:now+600,...claims});
 return h+'.'+p+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+p),key.privateKey).toString('base64url');
}
const request=t=>new Request('https://synthetic.invalid/private',{headers:t===undefined?{}:{'X-Firebase-AppCheck':t}});
function harness({status,initial=old,cache='public, max-age=300'}={}){
 let now=epoch,key=initial,calls=0;
 const verifier=createAppCheckVerifier({...config,clock:()=>now,fetcher:async(url,init)=>{calls++;assert.equal(url,'https://firebaseappcheck.googleapis.com/v1/jwks');assert.equal(init.redirect,'manual');return Response.json({keys:[key.jwk]},{status:status??200,headers:{'Cache-Control':cache}});}});
 return {verifier,advance:t=>now+=t,rotate:k=>key=k,calls:()=>calls};
}
test('RS256 App Check accepted only for configured web app, cached key and minimal claim output',async()=>{
 const h=harness();assert.deepEqual(await h.verifier.verifyRequest(request(token())),{appId});
 assert.deepEqual(await h.verifier.verifyRequest(request(token())),{appId});assert.equal(h.calls(),1);
});
test('missing, invalid algorithm, type, expired, wrong project/app/audience, unsigned, forged denied',async()=>{
 const h=harness();
 await assert.rejects(h.verifier.verifyRequest(request()),{code:'APP_CHECK_REQUIRED',status:401});
 for(const t of ['debug-synthetic',token({header:{alg:'none'}}),token({header:{typ:'x'}}),token({header:{jku:'https://evil.invalid'}}),token({claims:{exp:epoch}}),token({claims:{iat:epoch+60}}),token({claims:{iss:'https://firebaseappcheck.googleapis.com/999999'}}),token({claims:{aud:['projects/999999']}}),token({claims:{sub:otherApp}}),token({key:forged,header:{kid:'old'}}),token().split('.').slice(0,2).join('.')+'.']){
   await assert.rejects(h.verifier.verifyRequest(request(t)),{code:'APP_CHECK_INVALID',status:401});
 }
 assert.equal(h.calls(),1);
});
test('key rotation uses bounded forced refresh; unknown keys do not bypass verification',async()=>{
 const h=harness();await h.verifier.verifyRequest(request(token()));
 await assert.rejects(h.verifier.verifyRequest(request(token({key:rotated}))),{code:'APP_CHECK_INVALID'});
 assert.equal(h.calls(),1);h.advance(61);h.rotate(rotated);
 assert.deepEqual(await h.verifier.verifyRequest(request(token({key:rotated,now:epoch+61}))),{appId});
 assert.equal(h.calls(),2);
 await assert.rejects(h.verifier.verifyRequest(request(token())),{code:'APP_CHECK_INVALID'});assert.equal(h.calls(),2);
});
test('configuration and provider outage fail closed; no debug bypass',async()=>{
 for(const patch of [{projectId:'demo-cosmaker'},{projectNumber:'not-number'},{allowedAppIds:[]},{allowedAppIds:['1:999999:web:12345678']}])assert.throws(()=>createAppCheckVerifier({...config,...patch}),{code:'APP_CHECK_CONFIG_INVALID'});
 const h=harness({status:503});await assert.rejects(h.verifier.verifyRequest(request(token())),{code:'APP_CHECK_UNAVAILABLE',status:503});
 const a=harness({cache:'max-age=1'});await a.verifier.verifyRequest(request(token()));a.advance(2);a.rotate(rotated);await a.verifier.verifyRequest(request(token({key:rotated})));assert.equal(a.calls(),2);
});

test('JWKS redirect cannot select an attacker key or contact another destination',async()=>{
 let calls=0;const v=createAppCheckVerifier({...config,clock:()=>epoch,fetcher:async(url,init)=>{calls++;assert.equal(url,'https://firebaseappcheck.googleapis.com/v1/jwks');assert.equal(init.redirect,'manual');return new Response(null,{status:302,headers:{Location:'https://evil.invalid/keys'}});}});
 await assert.rejects(v.verifyRequest(request(token())),{code:'APP_CHECK_UNAVAILABLE'});assert.equal(calls,1);
});


test('provider outage coalesces concurrent requests and enforces bounded retry without stale-key fallback',async()=>{
 let now=epoch,calls=0,healthy=false;
 const v=createAppCheckVerifier({...config,clock:()=>now,fetcher:async()=>{
  calls++;
  return healthy?Response.json({keys:[old.jwk]},{headers:{'Cache-Control':'max-age=1'}}):new Response(null,{status:503});
 }});
 const verify=()=>v.verifyRequest(request(token()));
 const results=await Promise.allSettled(Array.from({length:8},verify));
 assert.equal(calls,1);
 assert.ok(results.every(r=>r.status==='rejected'&&r.reason.code==='APP_CHECK_UNAVAILABLE'));
 await assert.rejects(verify(),{code:'APP_CHECK_UNAVAILABLE'});assert.equal(calls,1);
 healthy=true;now+=29;await assert.rejects(verify(),{code:'APP_CHECK_UNAVAILABLE'});assert.equal(calls,1);
 now+=1;assert.deepEqual(await verify(),{appId});assert.equal(calls,2);
 healthy=false;now+=2;await assert.rejects(verify(),{code:'APP_CHECK_UNAVAILABLE'});assert.equal(calls,3);
 await assert.rejects(verify(),{code:'APP_CHECK_UNAVAILABLE'});assert.equal(calls,3);
});
