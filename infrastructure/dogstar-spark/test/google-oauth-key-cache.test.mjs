import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,verify} from 'node:crypto';
import {createGoogleDatastoreTokenProvider,createGoogleRealtimeDatabaseTokenProvider} from '../src/google-oauth.mjs';
const now=1800000000,token='synthetic-access-token-12345',url='https://oauth2.googleapis.com/token';
const weak=generateKeyPairSync('rsa',{modulusLength:1024}),strong=generateKeyPairSync('rsa',{modulusLength:2048});
const secret=pair=>JSON.stringify({type:'service_account',project_id:'cosmaker-7c53c',client_email:'synthetic-gateway@cosmaker-7c53c.iam.gserviceaccount.com',private_key_id:'0'.repeat(40),private_key:pair.privateKey.export({type:'pkcs8',format:'pem'}),token_uri:url});
const providers=[['datastore',createGoogleDatastoreTokenProvider,'https://www.googleapis.com/auth/datastore'],['rtdb',createGoogleRealtimeDatabaseTokenProvider,'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email']];
for(const [name,create,scope] of providers){
 test(name+' never caches or uses a rejected weak RSA key on retry',async()=>{
  let calls=0;const provider=create({serviceAccountJson:secret(weak),clock:()=>now,fetcher:async()=>{calls++;return Response.json({access_token:token,token_type:'Bearer',expires_in:3600});}});
  for(let i=0;i<3;i++)await assert.rejects(provider.getToken(),{code:'OAUTH_CONFIG_INVALID',status:503});
  assert.equal(calls,0);
 });
 test(name+' accepts valid RSA keys with fixed scope and single-flight cache',async()=>{
  let calls=0;const provider=create({serviceAccountJson:secret(strong),clock:()=>now,fetcher:async(target,init)=>{
   calls++;assert.equal(target,url);assert.equal(init.redirect,'manual');
   const [h,p,s]=new URLSearchParams(init.body).get('assertion').split('.');
   assert.ok(verify('RSA-SHA256',Buffer.from(h+'.'+p),strong.publicKey,Buffer.from(s,'base64url')));
   assert.equal(JSON.parse(Buffer.from(p,'base64url')).scope,scope);
   return Response.json({access_token:token,token_type:'Bearer',expires_in:3600});
  }});
  assert.deepEqual(await Promise.all([provider.getToken(),provider.getToken()]),[token,token]);
  assert.equal(await provider.getToken(),token);assert.equal(calls,1);
 });
}
