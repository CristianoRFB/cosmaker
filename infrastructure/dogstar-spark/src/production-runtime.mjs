/** Server-only composition of the fixed-project Dogstar gateway.
 * Deployment candidate: no environment flag is enabled by default.
 * Do not use this module as proof of provider IAM, App Check or production capacity.
 */
import {createDogstarGateway} from './dogstar-gateway.mjs';
import {createFirebaseIdentity} from './firebase-identity.mjs';
import {createAppCheckVerifier} from './app-check.mjs';
import {createProductionFirestoreFactory} from './firestore-rest.mjs';
import {createProductionPrivateChunkStoreFactory} from './private-chunks.mjs';
import {defaultIntakeBudgets} from './intake-guard.mjs';

const project='cosmaker-7c53c',origin='https://cosmaker.crisf-bueno10.workers.dev';
const MiB=1024*1024;
const fileLimits=Object.freeze({globalBytes:256*MiB,tenantBytes:48*MiB,globalObjects:1000,tenantObjects:50,globalDailyBytes:512*MiB,tenantDailyBytes:192*MiB,globalMonthlyBytes:1024*MiB,tenantMonthlyBytes:384*MiB,pendingTtlMs:86400000,receiptMaxAgeMs:86400000});
const providerHosts=new Set(['oauth2.googleapis.com','firestore.googleapis.com','www.googleapis.com','identitytoolkit.googleapis.com','firebaseappcheck.googleapis.com']);
const unavailable=()=>Response.json({error:{status:'UNAVAILABLE',message:'Serviço temporariamente indisponível.'}},{status:503,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export function isDogstarGatewayPath(path){
 return ['/api/callable','/api/files'].some(prefix=>path===prefix||path.startsWith(prefix+'/'));
}
// Bound aggregate external requests from *all* provider adapters, including OAuth,
// identity and App Check. The per-adapter limits alone cannot bound a composed request.
export function boundedProviderFetch(fetcher,rtdbOrigin,limit=46){
 if(typeof fetcher!=='function'||!Number.isSafeInteger(limit)||limit<1||limit>46)throw Error('Invalid provider budget');
 const allowed=new Set([...providerHosts,new URL(rtdbOrigin).hostname]);
 let count=0;
 return async(url,init)=>{
  const u=new URL(url);
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||!allowed.has(u.hostname)||init?.redirect!=='manual')throw Error('Provider route rejected');
  if(++count>limit)throw Error('Provider request budget exhausted');
  return fetcher(url,init);
 };
}
function serviceIdentity(raw){
 if(typeof raw!=='string'||raw.length>16384)throw Error('Invalid service account');
 const a=JSON.parse(raw);
 if(a?.type!=='service_account'||a.project_id!==project||typeof a.client_email!=='string'||! /^[a-z][a-z0-9-]{2,62}@cosmaker-7c53c\.iam\.gserviceaccount\.com$/.test(a.client_email))throw Error('Invalid service identity');
 return a.client_email;
}
function trustedIngressAddress(request){
 // Only the Cloudflare edge request is eligible. Reject indicated Worker
 // subrequests; never accept X-Forwarded-For or a value in the JSON payload.
 // IP is only one anti-abuse signal; identity, App Check and aggregate quotas
 // remain independent, and the edge provenance still needs real homologation.
 if(!request.cf||request.cf.worker?.upstream_zone||request.headers.has('cf-worker'))return null;
 return request.headers.get('CF-Connecting-IP');
}
export function createProductionDogstarHandler({fetcher=fetch}={}){
 return Object.freeze({async fetch(request,env={}){
  try{
   if(env.DOGSTAR_GATEWAY_ENABLED!=='true'||env.DOGSTAR_PROVIDER_READY!=='true'||env.DOGSTAR_PROJECT_ID!==project||env.DOGSTAR_APP_ORIGIN!==origin||new URL(request.url).origin!==origin)return unavailable();
   if(typeof env.DOGSTAR_RATE_SALT!=='string'||env.DOGSTAR_RATE_SALT.length<32||env.DOGSTAR_RATE_SALT.length>512)return unavailable();
   const rtdb=env.DOGSTAR_RTDB_ORIGIN;
   if(typeof rtdb!=='string'||!/^https:\/\/cosmaker-7c53c-default-rtdb(?:\.firebaseio\.com|\.[a-z0-9-]{1,40}\.firebasedatabase\.app)$/.test(rtdb))return unavailable();
   if(!/^AIza[A-Za-z0-9_-]{35}$/.test(env.DOGSTAR_WEB_API_KEY??''))return unavailable();
   if(serviceIdentity(env.DOGSTAR_FIRESTORE_SERVICE_ACCOUNT)===serviceIdentity(env.DOGSTAR_RTDB_SERVICE_ACCOUNT))return unavailable();
   if(['DOGSTAR_INTAKE_ENABLED','DOGSTAR_ADMIN_ENABLED','DOGSTAR_LEGACY_PORTAL_ENABLED'].some(k=>env[k]!==undefined&&!['true','false'].includes(env[k])))return unavailable();
   // Per-invocation dependencies avoid cross-request pending I/O in workerd.
   // Warm-cache/retry coalescing across invocations is not claimed here.
   const egress=boundedProviderFetch(fetcher,rtdb);
   const firestore=createProductionFirestoreFactory({enabled:true,serviceAccountJson:env.DOGSTAR_FIRESTORE_SERVICE_ACCOUNT,fetcher:egress});
   const chunkStore=createProductionPrivateChunkStoreFactory({enabled:true,instanceOrigin:rtdb,serviceAccountJson:env.DOGSTAR_RTDB_SERVICE_ACCOUNT,fetcher:egress});
   const identity=createFirebaseIdentity({apiKey:env.DOGSTAR_WEB_API_KEY,fetcher:egress});
   const appCheck=createAppCheckVerifier({projectId:project,projectNumber:env.DOGSTAR_PROJECT_NUMBER,allowedAppIds:[env.DOGSTAR_WEB_APP_ID],fetcher:egress});
   const gateway=createDogstarGateway({enabled:true,origin,firestore,chunkStore,identity,appCheck,rateSalt:env.DOGSTAR_RATE_SALT,readTrustedAddress:trustedIngressAddress,fileLimits,intakeBudgets:defaultIntakeBudgets,
    intakeEnabled:env.DOGSTAR_INTAKE_ENABLED==='true',
    adminEnabled:env.DOGSTAR_ADMIN_ENABLED==='true',
    legacyPortalEnabled:env.DOGSTAR_LEGACY_PORTAL_ENABLED==='true',
    quotesEnabled:true,approvalEnabled:true,recoveryEnabled:true,productionEnabled:true,filesEnabled:true,messagingEnabled:true,privateApprovalRequired:true});
   return await gateway.fetch(request);
  }catch{return unavailable();}
 }});
}
