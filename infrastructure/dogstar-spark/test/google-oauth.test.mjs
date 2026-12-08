import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,verify} from 'node:crypto';
import {createGoogleDatastoreTokenProvider} from '../src/google-oauth.mjs';
import {createProductionFirestoreFactory,createFirestoreRest} from '../src/firestore-rest.mjs';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const account={type:'service_account',project_id:'cosmaker-7c53c',client_email:'synthetic-gateway@cosmaker-7c53c.iam.gserviceaccount.com',private_key_id:'0'.repeat(40),private_key:privateKey.export({type:'pkcs8',format:'pem'}),token_uri:'https://oauth2.googleapis.com/token'};
const secret=JSON.stringify(account);
const token='synthetic-access-token-12345';
const time='2026-12-07T12:00:00.000Z';
let now=1800000000;
const response=()=>Response.json({access_token:token,token_type:'Bearer',expires_in:3600});
const parts=jwt=>jwt.split('.');
function inspectAssertion(init){
 const params=new URLSearchParams(init.body),[h,p,s]=parts(params.get('assertion'));
 assert.equal(params.get('grant_type'),'urn:ietf:params:oauth:grant-type:jwt-bearer');
 assert.equal(verify('RSA-SHA256',Buffer.from(h+'.'+p),publicKey,Buffer.from(s,'base64url')),true);
 assert.deepEqual(JSON.parse(Buffer.from(h,'base64url')),{alg:'RS256',typ:'JWT',kid:account.private_key_id});
 const c=JSON.parse(Buffer.from(p,'base64url'));
 assert.deepEqual(c,{iss:account.client_email,scope:'https://www.googleapis.com/auth/datastore',aud:account.token_uri,iat:now,exp:now+300});
 assert.equal(init.redirect,'manual');
}
test('OAuth JWT signed by generated RSA key, datastore scope only, cache single flight and refresh',async()=>{
 now=1800000000;let calls=0;
 const provider=createGoogleDatastoreTokenProvider({serviceAccountJson:secret,clock:()=>now,fetcher:async(url,init)=>{assert.equal(url,account.token_uri);inspectAssertion(init);calls++;return response();}});
 assert.deepEqual(await Promise.all([provider.getToken(),provider.getToken()]),[token,token]);assert.equal(calls,1);
 now+=3479;assert.equal(await provider.getToken(),token);assert.equal(calls,1);
 now++;assert.equal(await provider.getToken(),token);assert.equal(calls,2);
});
test('invalid credential configuration fails before egress; OAuth upstream errors sanitized',async()=>{
 for(const patch of [{project_id:'another-project'},{client_email:'test@evil.invalid'},{token_uri:'https://evil.invalid'},{private_key_id:'wrong'},{private_key:'invalid'}]){
   assert.throws(()=>createGoogleDatastoreTokenProvider({serviceAccountJson:JSON.stringify({...account,...patch}),fetcher:()=>assert.fail('egress')}),{code:'OAUTH_CONFIG_INVALID'});
 }
 for(const mock of [()=>{throw Error('sensitive-upstream');},()=>Response.json({error:'sensitive-upstream'},{status:403}),()=>Response.json({access_token:'short',token_type:'Bearer',expires_in:3600}),()=>Response.json({access_token:token,token_type:'Bearer',expires_in:3600,scope:'https://www.googleapis.com/auth/cloud-platform'})]){
   const provider=createGoogleDatastoreTokenProvider({serviceAccountJson:secret,clock:()=>now,fetcher:mock});await assert.rejects(provider.getToken(),{message:'OAUTH_UNAVAILABLE',code:'OAUTH_UNAVAILABLE'});
 }
});
test('candidate disabled by default and legacy emulator factory cannot use production',()=>{
 assert.throws(()=>createProductionFirestoreFactory({serviceAccountJson:secret}),{code:'PRODUCTION_DISABLED'});
 assert.throws(()=>createFirestoreRest({mode:'production',project:'cosmaker-7c53c',origin:'https://firestore.googleapis.com'}),{code:'EMULATOR_ONLY'});
});
test('production candidate routes only fixed project and bearer from server; authorization precedes writes',async()=>{
 const calls=[];
 const factory=createProductionFirestoreFactory({enabled:true,serviceAccountJson:secret,clock:()=>now,fetcher:async(url,init)=>{
   calls.push(url);if(url===account.token_uri)return response();
   assert.ok(url.startsWith('https://firestore.googleapis.com/v1/projects/cosmaker-7c53c/databases/(default)/documents:'));
   assert.equal(init.headers.Authorization,'Bearer '+token);const body=JSON.parse(init.body);
   if(url.endsWith(':beginTransaction'))return Response.json({transaction:'dGVzdA=='});
   if(url.endsWith(':batchGet'))return Response.json([{missing:body.documents[0]}]);
   if(url.endsWith(':rollback'))return Response.json({});
   if(url.endsWith(':commit')){assert.equal(body.writes[0].update.name,'projects/cosmaker-7c53c/databases/(default)/documents/orders/item');assert.equal(body.writes[0].currentDocument.exists,false);return Response.json({commitTime:time,writeResults:[{updateTime:time}]});}
   assert.fail('unexpected endpoint');
 }});
 await assert.rejects(factory().transaction({authorize:async()=>null,execute:async()=>assert.fail('denied')}),{code:'PERMISSION_DENIED'});
 assert.equal(calls.filter(x=>x.endsWith(':commit')).length,0);
 const value=await factory().transaction({authorize:async()=>({tenant:'synthetic'}),execute:async tx=>{await tx.read('orders/item');tx.create('orders/item',{quantity:1});return 'created';}});
 assert.equal(value.result,'created');assert.equal(calls.filter(x=>x===account.token_uri).length,1);
 assert.equal(calls.filter(x=>x.endsWith(':commit')).length,1);
 assert.ok(!JSON.stringify(value).includes(token));
});
test('OAuth failure cannot start Firestore and provider 401 is not replayed',async()=>{
 const failed=createProductionFirestoreFactory({enabled:true,serviceAccountJson:secret,fetcher:async url=>{assert.equal(url,account.token_uri);return Response.json({error:'private'},{status:403});}});
 await assert.rejects(failed().transaction({authorize:async()=>({}),execute:async()=>assert.fail('executed')}),{code:'OAUTH_UNAVAILABLE'});
 let requests=0;
 const denied=createProductionFirestoreFactory({enabled:true,serviceAccountJson:secret,fetcher:async url=>{if(url===account.token_uri)return response();requests++;return Response.json({error:{status:'UNAUTHENTICATED'}},{status:401});}});
 await assert.rejects(denied().transaction({authorize:async()=>({}),execute:async()=>assert.fail('executed')}),{code:'FIRESTORE_REJECTED'});
 assert.equal(requests,1);
});

test('OAuth redirect is refused and no redirect target is contacted',async()=>{
 let calls=0;const provider=createGoogleDatastoreTokenProvider({serviceAccountJson:secret,clock:()=>now,fetcher:async(url,init)=>{calls++;assert.equal(url,account.token_uri);assert.equal(init.redirect,'manual');return new Response(null,{status:307,headers:{Location:'https://evil.invalid/token'}});}});
 await assert.rejects(provider.getToken(),{code:'OAUTH_UNAVAILABLE'});assert.equal(calls,1);
});
