import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createAppCheckVerifier} from '../src/app-check.mjs';
const projectNumber='123456789012',appId='1:'+projectNumber+':web:1234567890abcdef',epoch=1800000000;
const config={projectId:'cosmaker-7c53c',projectNumber,allowedAppIds:[appId],clock:()=>epoch};
const seg=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const signedInput=seg({alg:'RS256',typ:'JWT',kid:'test-key'})+'.'+seg({iss:'https://firebaseappcheck.googleapis.com/'+projectNumber,aud:['projects/'+projectNumber],sub:appId,iat:epoch-30,exp:epoch+600});
const request=signature=>new Request('https://cosmaker.on10.workers.dev/api/callable/resolvePublicTenant',{headers:{'X-Firebase-AppCheck':signedInput+'.'+signature.toString('base64url')}});
test('impossible short RSA signatures are rejected before provider I/O',async()=>{
 let calls=0;const v=createAppCheckVerifier({...config,fetcher:async()=>{calls++;return new Response(null,{status:503});}});
 for(const size of [1,128,255])await assert.rejects(v.verifyRequest(request(Buffer.alloc(size))),{code:'APP_CHECK_INVALID',status:401});
 assert.equal(calls,0);
});
test('signatures beyond the supported RSA key range are rejected before provider I/O',async()=>{
 let calls=0;const v=createAppCheckVerifier({...config,fetcher:async()=>{calls++;return new Response(null,{status:503});}});
 for(const size of [513,1024,2048])await assert.rejects(v.verifyRequest(request(Buffer.alloc(size))),{code:'APP_CHECK_INVALID',status:401});
 assert.equal(calls,0);
});
test('valid signatures at both supported key-size boundaries still verify',async()=>{
 for(const modulusLength of [2048,4096]){
  const pair=generateKeyPairSync('rsa',{modulusLength});
  const jwk={...pair.publicKey.export({format:'jwk'}),kid:'test-key',alg:'RS256',use:'sig'};
  let calls=0;const v=createAppCheckVerifier({...config,fetcher:async()=>{calls++;return Response.json({keys:[jwk]},{headers:{'Cache-Control':'max-age=300'}});}});
  const signature=sign('RSA-SHA256',Buffer.from(signedInput),pair.privateKey);
  assert.deepEqual(await v.verifyRequest(request(signature)),{appId});
  assert.equal(calls,1);
  await assert.rejects(v.verifyRequest(request(Buffer.alloc(modulusLength===2048?512:256))),{code:'APP_CHECK_INVALID',status:401});
  assert.equal(calls,1);
 }
});
