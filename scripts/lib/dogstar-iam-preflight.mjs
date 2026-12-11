/** Bounded, diagnostic-only IAM audit. No role changes, API activation or data access. */
const project='cosmaker-7c53c',p='projects/'+project;
const endpoint='https://policytroubleshooter.googleapis.com/v3beta/iam:troubleshoot';
const emailPattern=/^[a-z][a-z0-9-]{2,62}@cosmaker-7c53c\.iam\.gserviceaccount\.com$/;
const numberPattern=/^[1-9]\d{5,19}$/;
const rtdbOrigin=/^https:\/\/cosmaker-7c53c-default-rtdb(?:\.firebaseio\.com|\.[a-z0-9-]{1,40}\.firebasedatabase\.app)\/?$/;
const validToken=x=>typeof x==='string'&&x.length>=16&&x.length<=16384&&!/\s/.test(x);
const validIdentities=(fs,rt)=>emailPattern.test(fs??'')&&emailPattern.test(rt??'')&&fs!==rt;
export function assertIamAuditEnvironment(env,args){
 if(args.length!==2||args[0]!=='--project='+project||args[1]!=='--iam-audit'||!validIdentities(env.DOGSTAR_FIRESTORE_SERVICE_EMAIL,env.DOGSTAR_RTDB_SERVICE_EMAIL)||['FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST','FIREBASE_DATABASE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST','STORAGE_EMULATOR_HOST'].some(k=>Boolean(env[k]))||[env.GCLOUD_PROJECT,env.GOOGLE_CLOUD_PROJECT].some(x=>x&&x!==project))throw Error('Fixed project and two distinct expected runtime identities required');
}
async function json(response){
 if(!response.body)throw Error('Missing body');const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let total=0,text='';
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>2*1024*1024){await reader.cancel();throw Error('Response limit');}text+=decoder.decode(value,{stream:true});}return JSON.parse(text+decoder.decode());}finally{reader.releaseLock();}
}
const fsRequired=['datastore.databases.get','datastore.entities.get','datastore.entities.list','datastore.entities.create','datastore.entities.update'];
const fsForbidden=['datastore.entities.delete','datastore.databases.bulkDelete','datastore.databases.delete','datastore.databases.export','datastore.databases.import'];
const rtRequired=['firebasedatabase.instances.get','firebasedatabase.instances.update'];
const projectForbidden=['resourcemanager.projects.setIamPolicy','iam.serviceAccounts.create','serviceusage.services.enable','firebaseauth.users.delete'];
function checks(fs,rt,number,instance){
 const db='//firestore.googleapis.com/projects/'+number+'/databases/(default)',rtdb='//firebasedatabase.googleapis.com/'+instance,pr='//cloudresourcemanager.googleapis.com/projects/'+number;
 const out=[];const add=(identity,principal,fullResourceName,permissions,want)=>{for(const permission of permissions)out.push({identity,accessTuple:{principal,fullResourceName,permission},want});};
 add('firestore',fs,db,fsRequired,'CAN_ACCESS');add('firestore',fs,db,fsForbidden,'CANNOT_ACCESS');
 add('rtdb',rt,db,fsRequired,'CANNOT_ACCESS');add('rtdb',rt,db,['datastore.entities.delete'],'CANNOT_ACCESS');
 add('rtdb',rt,rtdb,rtRequired,'CAN_ACCESS');add('firestore',fs,rtdb,rtRequired,'CANNOT_ACCESS');
 add('firestore',fs,pr,projectForbidden,'CANNOT_ACCESS');add('rtdb',rt,pr,projectForbidden,'CANNOT_ACCESS');
 return out;
}
export async function inspectDogstarIam({getToken,fetcher=fetch,env={}}={}){
 const gates={},results=[];const mark=(name,status,reason)=>{gates[name]={status,reason};};
 const finish=()=>({projectId:project,readOnly:true,productionReady:false,gates,results});
 const fs=env.DOGSTAR_FIRESTORE_SERVICE_EMAIL,rt=env.DOGSTAR_RTDB_SERVICE_EMAIL;
 if(!validIdentities(fs,rt)){mark('identities','BLOCKED','Two distinct expected identities required');return finish();}
 let token;try{token=await getToken();if(!validToken(token))throw Error('Invalid token');}catch{mark('credentials','BLOCKED','Authorized ADC unavailable');return finish();}
 async function request(url,body){
  const response=await fetcher(url,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!response.ok){try{await response.body?.cancel();}catch{}return {http:response.status};}return {data:await json(response)};
 }
 async function metadata(name,url,validate){try{const r=await request(url);if(r.http){mark(name,'BLOCKED','HTTP '+r.http);return null;}if(!validate(r.data)){mark(name,'BLOCKED','Missing or mismatched metadata');return null;}mark(name,'PASS','Verified metadata');return r.data;}catch{mark(name,'BLOCKED','Transport or invalid response');return null;}}
 if(!await metadata('billing','https://cloudbilling.googleapis.com/v1/'+p+'/billingInfo',x=>x?.projectId===project&&x.billingEnabled===false))return finish();
 const meta=await metadata('project','https://firebase.googleapis.com/v1beta1/'+p,x=>x?.projectId===project&&x.state==='ACTIVE'&&numberPattern.test(String(x.projectNumber)));if(!meta)return finish();
 const number=String(meta.projectNumber),matches=i=>i?.state==='ACTIVE'&&rtdbOrigin.test(i.databaseUrl??'')&&new RegExp('^projects/'+number+'/locations/[a-z0-9-]{1,40}/instances/cosmaker-7c53c-default-rtdb$').test(i.name??'');
 const instances=await metadata('rtdbInstance','https://firebasedatabase.googleapis.com/v1beta/projects/'+number+'/locations/-/instances?pageSize=100',x=>Array.isArray(x?.instances)&&!x.nextPageToken&&x.instances.filter(matches).length===1);if(!instances)return finish();
 const plan=checks(fs,rt,number,instances.instances.find(matches).name);
 let stopped=false;for(const check of plan){const {identity,accessTuple,want}=check;const label={identity,permission:accessTuple.permission,expected:want};
  if(stopped){results.push({...label,status:'NOT_RUN',reason:'Earlier diagnostic failure'});continue;}
  try{const r=await request(endpoint,{accessTuple});if(r.http){results.push({...label,status:'BLOCKED',reason:'HTTP '+r.http});stopped=true;continue;}
   const x=r.data,echo=x?.accessTuple,actual=x?.overallAccessState;
   if(!echo||echo.principal!==accessTuple.principal||echo.fullResourceName!==accessTuple.fullResourceName||echo.permission!==accessTuple.permission||!['CAN_ACCESS','CANNOT_ACCESS','UNKNOWN_INFO','UNKNOWN_CONDITIONAL','OVERALL_ACCESS_STATE_UNSPECIFIED'].includes(actual)){results.push({...label,status:'BLOCKED',reason:'Missing or mismatched access tuple/state'});stopped=true;continue;}
   results.push({...label,status:actual===want?'PASS':'BLOCKED',actual});
  }catch{results.push({...label,status:'BLOCKED',reason:'Transport or invalid response'});stopped=true;}
 }
 mark('selectedPermissions',results.every(x=>x.status==='PASS')?'PASS':'BLOCKED','Bounded checks only; not an exhaustive least-privilege certification');
 mark('runtimeCredentialAccess','NOT_RUN','Verify actual key/identity mapping separately');
 mark('tenantBoundary','NOT_RUN','Server IAM bypasses document/path rules; RTDB instance update includes broad data and rules access');
 mark('remainingPolicies','NOT_RUN','Review all other roles, conditions, inherited policies and unified access policies');
 return finish();
}
