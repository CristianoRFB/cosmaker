/** Read-only, fixed-account, closed-release metadata inspection. No deploy authority. */
export const ACCOUNT='5fd47b2cd33c3e822b4db96354bd5f8f';
const base='https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT;
const origin='https://cosmaker.on10.workers.dev',project='cosmaker-7c53c';
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const tokenValid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{20,256}$/.test(x);
export function assertCloudflarePreflightEnvironment(env,args){
 if(args.length!==1||args[0]!=='--account='+ACCOUNT||[env.CLOUDFLARE_ACCOUNT_ID,env.CF_ACCOUNT_ID].some(x=>x!==undefined&&x!==ACCOUNT)||!tokenValid(env.CLOUDFLARE_API_TOKEN))throw Error('Fixed authorized account and read token required');
}
async function boundedJson(response){
 if(!response.body)throw Error('Missing body');
 const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let size=0,text='';
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1024*1024){await reader.cancel();throw Error('Response limit');}text+=decoder.decode(value,{stream:true});}return JSON.parse(text+decoder.decode());}
 finally{reader.releaseLock();}
}
function bindingsMap(settings){
 if(!record(settings)||!Array.isArray(settings.bindings)||settings.bindings.length>32)return null;
 const map=new Map();for(const b of settings.bindings){if(!record(b)||typeof b.name!=='string'||map.has(b.name)||typeof b.type!=='string')return null;map.set(b.name,b);}
 return map;
}
const textIs=(m,k,v)=>m.get(k)?.type==='plain_text'&&m.get(k).text===v;
const textMatches=(m,k,re)=>m.get(k)?.type==='plain_text'&&typeof m.get(k).text==='string'&&re.test(m.get(k).text);
function aliasClosed(settings){const m=bindingsMap(settings);return Boolean(m&&m.size===2&&textIs(m,'COSMAKER_ORIGIN',origin)&&textIs(m,'DOGSTAR_RELEASE_ENABLED','false'));}
function sharedClosed(settings){
 const m=bindingsMap(settings);if(!m)return false;
 const required=['ASSETS','DOGSTAR_GATEWAY_ENABLED','DOGSTAR_PROVIDER_READY','DOGSTAR_PROJECT_ID','DOGSTAR_APP_ORIGIN','DOGSTAR_RATE_SALT','DOGSTAR_FIRESTORE_SERVICE_ACCOUNT','DOGSTAR_RTDB_SERVICE_ACCOUNT','DOGSTAR_RTDB_ORIGIN','DOGSTAR_WEB_API_KEY','DOGSTAR_PROJECT_NUMBER','DOGSTAR_WEB_APP_ID'];
 const optional=['DOGSTAR_INTAKE_ENABLED','DOGSTAR_ADMIN_ENABLED','DOGSTAR_LEGACY_PORTAL_ENABLED'];
 if(required.some(k=>!m.has(k))||[...m.keys()].some(k=>!required.includes(k)&&!optional.includes(k)))return false;
 if(!Array.isArray(settings.compatibility_flags)||!settings.compatibility_flags.includes('nodejs_compat')||m.get('ASSETS').type!=='assets')return false;
 if(!textIs(m,'DOGSTAR_GATEWAY_ENABLED','false')||!textIs(m,'DOGSTAR_PROVIDER_READY','false')||optional.some(k=>m.has(k)&&!textIs(m,k,'false'))||!textIs(m,'DOGSTAR_PROJECT_ID',project)||!textIs(m,'DOGSTAR_APP_ORIGIN',origin))return false;
 if(['DOGSTAR_RATE_SALT','DOGSTAR_FIRESTORE_SERVICE_ACCOUNT','DOGSTAR_RTDB_SERVICE_ACCOUNT'].some(k=>m.get(k).type!=='secret_text'))return false;
 if(!textMatches(m,'DOGSTAR_RTDB_ORIGIN',/^https:\/\/cosmaker-7c53c-default-rtdb(?:\.firebaseio\.com|\.[a-z0-9-]{1,40}\.firebasedatabase\.app)$/)||!textMatches(m,'DOGSTAR_WEB_API_KEY',/^AIza[A-Za-z0-9_-]{35}$/)||!textMatches(m,'DOGSTAR_PROJECT_NUMBER',/^[1-9]\d{5,19}$/))return false;
 return textMatches(m,'DOGSTAR_WEB_APP_ID',new RegExp('^1:'+m.get('DOGSTAR_PROJECT_NUMBER').text+':web:[a-f0-9]{8,64}$'));
}
function freeEvidence(rows){
 if(!Array.isArray(rows)||rows.some(x=>!record(x)))return false;
 const workers=rows.filter(x=>/workers/i.test(String(x.rate_plan?.id??'')+' '+String(x.rate_plan?.public_name??'')));
 // Absence of a paid subscription is NOT affirmative Free evidence. Unknown or
 // multiple Workers entries need dashboard/billing review. No contract inference.
 return workers.length===1&&workers[0].rate_plan?.public_name==='Workers Free'&&workers[0].price===0&&['Provisioned','Paid'].includes(workers[0].state)&&workers[0].rate_plan.is_contract===false&&workers[0].rate_plan.externally_managed===false&&/^(free|workers_free)$/i.test(workers[0].rate_plan.id??'');
}
export async function inspectDogstarCloudflare({token,fetcher=fetch}={}){
 const gates={},mark=(k,status,reason)=>{gates[k]={status,reason};};
 const finish=()=>({accountId:ACCOUNT,subdomain:'on10',readOnly:true,productionReady:false,gates});
 if(!tokenValid(token)){mark('credentials','BLOCKED','Authorized read token required');return finish();}
 async function get(name,suffix,validate){
  try{const r=await fetcher(base+suffix,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)});
   if(!r.ok){try{await r.body?.cancel();}catch{}mark(name,'BLOCKED','HTTP '+r.status);return false;}
   const j=await boundedJson(r);const complete=j?.result_info?.total_pages===undefined||j.result_info.total_pages===1;
   const ok=j?.success===true&&complete&&validate(j.result);mark(name,ok?'PASS':'BLOCKED',ok?'Verified metadata':'Missing, ambiguous or mismatched metadata');return Boolean(ok);
  }catch{mark(name,'BLOCKED','Transport or invalid response');return false;}
 }
 if(!await get('account','',x=>x?.id===ACCOUNT))return finish();
 if(!await get('subdomain','/workers/subdomain',x=>x?.subdomain==='on10'))return finish();
 await get('workersFreeEvidence','/subscriptions',freeEvidence);
 for(const [worker,validate] of [['cosmaker',sharedClosed],['dogstar-cap-oficial',aliasClosed]]){
  const path='/workers/scripts/'+worker;
  await get(worker+':closedBindings',path+'/settings',validate);
  await get(worker+':routing',path+'/subdomain',x=>x?.enabled===true&&x.previews_enabled===false);
 }
 for(const k of ['activeDeployment','providerIAM','appCheckAttestation','liveCPU','sharedQuota','releaseAuthorization'])mark(k,'NOT_RUN','Independent operational evidence required');
 return finish();
}
