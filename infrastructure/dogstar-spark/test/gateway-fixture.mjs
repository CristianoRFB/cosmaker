// TEST ONLY: isolated demo Firestore and synthetic signed Google-provider fixtures.
import {createFirebaseIdentity} from '../src/firebase-identity.mjs';
import {createDogstarGateway} from '../src/dogstar-gateway.mjs';
import {createFirestoreRest} from '../src/firestore-rest.mjs';
import {labOptions,epoch} from './intake-fixture.mjs';
const accounts=new Set(['synthetic-owner','synthetic-writer','synthetic-outsider','synthetic-reader','synthetic-client','synthetic-revoked','synthetic-no-scope','synthetic-platform-admin','synthetic-admin-stale','synthetic-admin-unclaimed']);
export function labGateway(jwk,cert,{enabled=true,intakeEnabled=true,adminEnabled=true,quotesEnabled=true,approvalEnabled=true,recoveryEnabled=true,productionEnabled=true,loseCommit=false,clock=()=>epoch*1000}={}){
 const identity=createFirebaseIdentity({apiKey:'synthetic-api-key-for-test',clock:()=>epoch,fetcher:async(url,init)=>{
  if(url==='https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com')return Response.json({'synthetic-intake':cert},{headers:{'cache-control':'max-age=300'}});
  if(url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=')){
   const token=JSON.parse(init.body).idToken,uid=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8')).sub;
   if(!accounts.has(uid))return Response.json({users:[]});
   return Response.json({users:[{localId:uid,emailVerified:true,email:uid==='synthetic-client'?'test@example.invalid':'other@example.invalid',...(['synthetic-platform-admin','synthetic-admin-unclaimed'].includes(uid)?{customAttributes:JSON.stringify({platformAdmin:true})}:{}),validSince:String(uid==='synthetic-revoked'?epoch-1:epoch-120)}]});
  }
  throw Error('unexpected egress');
 }});
 const options=labOptions(jwk,clock);
 if(loseCommit)options.firestore=()=>createFirestoreRest({mode:'emulator',project:'demo-cosmaker',origin:'http://127.0.0.1:18085',fetcher:async(url,init)=>{const response=await fetch(url,init);if(url.endsWith(':commit')&&response.ok){await response.body?.cancel();throw Error('synthetic lost commit response');}return response;}});
 return createDogstarGateway({...options,enabled,intakeEnabled,adminEnabled,quotesEnabled,approvalEnabled,recoveryEnabled,productionEnabled,origin:'http://localhost',identity});
}
