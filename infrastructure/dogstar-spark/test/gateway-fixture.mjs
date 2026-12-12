// TEST ONLY: isolated demo Firestore and synthetic signed Google-provider fixtures.
import {createFirebaseIdentity} from '../src/firebase-identity.mjs';
import {createDogstarGateway} from '../src/dogstar-gateway.mjs';
import {createFirestoreRest} from '../src/firestore-rest.mjs';
import {createPrivateChunkStore} from '../src/private-chunks.mjs';
import {labOptions,epoch} from './intake-fixture.mjs';
const accounts=new Set(['synthetic-owner','synthetic-assistant','synthetic-writer','synthetic-outsider','synthetic-reader','synthetic-client','synthetic-legacy-node','synthetic-legacy-workerd','synthetic-same-email','synthetic-revoked','synthetic-no-scope','synthetic-platform-admin','synthetic-admin-stale','synthetic-admin-unclaimed']);
export function labGateway(jwk,cert,{enabled=true,intakeEnabled=true,adminEnabled=true,quotesEnabled=true,approvalEnabled=true,recoveryEnabled=true,productionEnabled=true,filesEnabled=true,messagingEnabled=true,legacyPortalEnabled=false,privateApprovalRequired=false,quotaMode='',intakeQuotaMode='',fileOffset=0,shortTtl=false,loseCommit=false,clock=()=>epoch*1000}={}){
 const identity=createFirebaseIdentity({apiKey:'synthetic-api-key-for-test',clock:()=>epoch,fetcher:async(url,init)=>{
  if(url==='https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com')return Response.json({'synthetic-intake':cert},{headers:{'cache-control':'max-age=300'}});
  if(url.startsWith('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=')){
   const token=JSON.parse(init.body).idToken,uid=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString('utf8')).sub;
   if(!accounts.has(uid))return Response.json({users:[]});
   return Response.json({users:[{localId:uid,emailVerified:true,email:uid==='synthetic-assistant'?'assistant@example.invalid':uid.startsWith('synthetic-legacy-')?uid+'@example.invalid':['synthetic-client','synthetic-same-email'].includes(uid)?'test@example.invalid':'other@example.invalid',...(['synthetic-platform-admin','synthetic-admin-unclaimed'].includes(uid)?{customAttributes:JSON.stringify({platformAdmin:true})}:{}),validSince:String(uid==='synthetic-revoked'?epoch-1:epoch-120)}]});
  }
  throw Error('unexpected egress');
 }});
 const options=labOptions(jwk,clock);
 if(loseCommit)options.firestore=()=>createFirestoreRest({mode:'emulator',project:'demo-cosmaker',origin:'http://127.0.0.1:18085',fetcher:async(url,init)=>{const response=await fetch(url,init);if(url.endsWith(':commit')&&response.ok){await response.body?.cancel();throw Error('synthetic lost commit response');}return response;}});
 const intakeBudgets={...options.budgets};
 if(intakeQuotaMode==='tenant')intakeBudgets.tenantDailyRequests=1;
 if(intakeQuotaMode==='references')intakeBudgets.tenantDailyReferences=1;
 if(intakeQuotaMode==='global'){intakeBudgets.globalDailyRequests=1;intakeBudgets.tenantDailyRequests=1;}
 const MiB=1024*1024;
 const fileLimits={globalBytes:256*MiB,tenantBytes:48*MiB,globalObjects:1000,tenantObjects:50,globalDailyBytes:512*MiB,tenantDailyBytes:192*MiB,globalMonthlyBytes:1024*MiB,tenantMonthlyBytes:384*MiB,pendingTtlMs:shortTtl?1000:86400000,receiptMaxAgeMs:86400000};
 if(quotaMode==='tenant')fileLimits.tenantBytes=1;
 if(quotaMode==='global'){fileLimits.globalBytes=MiB;fileLimits.tenantBytes=MiB;}
 if(quotaMode==='monthlyTenant')fileLimits.tenantMonthlyBytes=1;
 if(quotaMode==='monthlyGlobal'){fileLimits.globalMonthlyBytes=4*MiB;fileLimits.tenantMonthlyBytes=4*MiB;}
 if(quotaMode==='dailyTenant')fileLimits.tenantDailyBytes=1;
 return createDogstarGateway({...options,intakeBudgets,filesEnabled,fileLimits,fileClock:()=>Date.now()+fileOffset,chunkStore:()=>createPrivateChunkStore({mode:'emulator',project:'demo-cosmaker',origin:'http://127.0.0.1:19100'}),enabled,intakeEnabled,adminEnabled,quotesEnabled,approvalEnabled,recoveryEnabled,productionEnabled,messagingEnabled,legacyPortalEnabled,privateApprovalRequired,origin:'http://localhost',identity});
}
