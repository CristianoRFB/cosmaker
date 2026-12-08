// TEST ONLY. No production deployment target or data.
import {createFirestoreRest} from '../src/firestore-rest.mjs';
import {createAppCheckVerifier} from '../src/app-check.mjs';
import {createIntakeGuard} from '../src/intake-guard.mjs';
export const address='192.0.2.10',salt='synthetic-test-salt-not-a-production-secret',epoch=1800000000;
export function labDb(){return createFirestoreRest({mode:'emulator',project:'demo-cosmaker',origin:'http://127.0.0.1:18085'});}
export function labOptions(jwk,clock=()=>epoch*1000){
 const appCheck=createAppCheckVerifier({projectId:'cosmaker-7c53c',projectNumber:'123456789012',allowedAppIds:['1:123456789012:web:1234567890abcdef'],clock:()=>epoch,fetcher:async url=>{
  if(url!=='https://firebaseappcheck.googleapis.com/v1/jwks')throw Error('unexpected provider');
  return Response.json({keys:[{...jwk,kid:'synthetic-intake',alg:'RS256',use:'sig'}]},{headers:{'Cache-Control':'max-age=300'}});
 }});
 return {firestore:labDb,appCheck,rateSalt:salt,readTrustedAddress:()=>address,clock,budgets:{globalDailyRequests:1000,tenantDailyRequests:1000,globalMonthlyRequests:10000,tenantMonthlyRequests:10000,globalDailyReferences:5000,tenantDailyReferences:5000,globalMonthlyReferences:50000,tenantMonthlyReferences:50000}};
}
export function labGuard(jwk,clock=()=>epoch*1000){
 return createIntakeGuard({...labOptions(jwk,clock),
  prepare:async({input,references})=>({input:{color:input.color,quantity:input.quantity},descriptors:references}),
  stage:async({tx,root,requestId,normalized,now})=>{
   const p=root+'/quoteRequests/'+requestId;await tx.read(p);tx.create(p,{...normalized.input,createdAt:new Date(now)});
   if(normalized.input.quantity===999)throw Error('synthetic rollback secret');
   return {requestId,references:[]};
  }
 });
}
