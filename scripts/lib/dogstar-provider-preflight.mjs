/** Fixed-target, read-only provider verification. No deploy, no mutation, no PII output. */
const project='cosmaker-7c53c', sharedHost='cosmaker.on10.workers.dev';
const p='projects/'+project, db=p+'/databases/(default)';
const appPattern=/^1:([1-9]\d{5,19}):web:[a-f0-9]{8,64}$/;
const rtdbPattern=/^https:\/\/cosmaker-7c53c-default-rtdb(?:\.firebaseio\.com|\.[a-z0-9-]{1,40}\.firebasedatabase\.app)$/;
const servicePattern=/^[a-z][a-z0-9-]{2,62}@cosmaker-7c53c\.iam\.gserviceaccount\.com$/;
const normalizeText=s=>typeof s==='string'?s.replace(/\r\n/g,'\n').trim():null;
const denyOnlyRules=x=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===1&&x.rules&&typeof x.rules==='object'&&!Array.isArray(x.rules)&&Object.keys(x.rules).length===2&&x.rules['.read']===false&&x.rules['.write']===false;
const fieldKey=f=>[f.fieldPath,f.order??null,f.arrayConfig??null];
export function readyIndex(want,actual){
 if(actual.state!=='READY'||actual.queryScope!==want.queryScope||!Array.isArray(actual.fields))return false;
 const expected=want.fields.map(fieldKey),fields=actual.fields.map(fieldKey);
 // Firestore automatically appends __name__; explicit descending cursor uses
 // the same direction as the final ordered field.
 if(fields.at(-1)?.[0]==='__name__'){
  const last=expected.at(-1);
  if(fields.at(-1)[1]!==last[1])return false;
  fields.pop();
 }
 return JSON.stringify(fields)===JSON.stringify(expected);
}
export function assertPreflightEnvironment(env,args){
 if(args.length!==1||args[0]!=='--project=cosmaker-7c53c'||['FIRESTORE_EMULATOR_HOST','FIREBASE_AUTH_EMULATOR_HOST','FIREBASE_DATABASE_EMULATOR_HOST','FIREBASE_STORAGE_EMULATOR_HOST','STORAGE_EMULATOR_HOST'].some(k=>Boolean(env[k]))||(env.GCLOUD_PROJECT&&env.GCLOUD_PROJECT!==project)||(env.GOOGLE_CLOUD_PROJECT&&env.GOOGLE_CLOUD_PROJECT!==project))throw Error('Fixed production target required; no emulators');
}
async function boundedJson(response){
 if(!response.body)throw Error('Empty response');
 const reader=response.body.getReader();let size=0;const chunks=[];
 try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>2*1024*1024){await reader.cancel();throw Error('Response too large');}chunks.push(Buffer.from(r.value));}return JSON.parse(Buffer.concat(chunks,size).toString('utf8'));}
 finally{reader.releaseLock();}
}
export async function inspectDogstarProvider({getToken,fetcher=fetch,env={},indexes,firestoreRules,rtdbRules}){
 const gates={};const mark=(name,status,reason)=>{gates[name]={status,reason};};
 const summary=()=>({projectId:project,readOnly:true,metadataReady:Object.values(gates).filter(x=>x.status==='PASS').length,productionReady:false,gates});
 let token;try{token=await getToken();if(typeof token!=='string'||token.length<16||token.length>16384||/\s/.test(token))throw Error('Invalid token');}catch{mark('credentials','BLOCKED','ADC unavailable');return summary();}
 mark('credentials','PASS','ADC acquired; not runtime credentials');
 async function get(name,url,validate){
  try{
   const response=await fetcher(url,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)});
   if(!response.ok){try{await response.body?.cancel();}catch{}mark(name,'BLOCKED','HTTP '+response.status);return null;}
   const data=await boundedJson(response);const ok=validate(data);
   mark(name,ok?'PASS':'BLOCKED',ok?'Verified metadata':'Metadata mismatch or incomplete');return ok?data:null;
  }catch{mark(name,'BLOCKED','Transport or invalid response');return null;}
 }
 const billing=await get('billing','https://cloudbilling.googleapis.com/v1/'+p+'/billingInfo',x=>x.projectId===project&&x.billingEnabled===false);
 const meta=await get('project','https://firebase.googleapis.com/v1beta1/'+p,x=>x.projectId===project&&x.state==='ACTIVE'&&/^[1-9]\d{5,19}$/.test(String(x.projectNumber)));
 const number=meta?String(meta.projectNumber):null;
 const apps=await get('webApp','https://firebase.googleapis.com/v1beta1/'+p+'/webApps?pageSize=100',x=>Array.isArray(x.apps)&&!x.nextPageToken&&x.apps.filter(a=>a.displayName==='cosmaker'&&appPattern.test(a.appId)&&a.projectId===project&&a.appId.split(':')[1]===number&&a.state==='ACTIVE').length===1);
 const app=apps?.apps.find(a=>a.displayName==='cosmaker'&&a.projectId===project&&a.state==='ACTIVE'&&appPattern.test(a.appId)&&a.appId.split(':')[1]===number);
 let webConfig=null;
 if(app){
  const appPath=p+'/webApps/'+encodeURIComponent(app.appId);
  webConfig=await get('webConfig','https://firebase.googleapis.com/v1beta1/'+appPath+'/config',x=>x.projectId===project&&x.appId===app.appId&&x.messagingSenderId===number&&x.authDomain===project+'.firebaseapp.com'&&/^AIza[A-Za-z0-9_-]{35}$/.test(x.apiKey)&&(!env.NEXT_PUBLIC_FIREBASE_API_KEY||env.NEXT_PUBLIC_FIREBASE_API_KEY===x.apiKey)&&(!env.DOGSTAR_WEB_API_KEY||env.DOGSTAR_WEB_API_KEY===x.apiKey)&&(!env.NEXT_PUBLIC_FIREBASE_APP_ID||env.NEXT_PUBLIC_FIREBASE_APP_ID===x.appId)&&(!env.DOGSTAR_WEB_APP_ID||env.DOGSTAR_WEB_APP_ID===x.appId)&&(!env.DOGSTAR_PROJECT_NUMBER||env.DOGSTAR_PROJECT_NUMBER===number));
  await get('appCheckRegistration','https://firebaseappcheck.googleapis.com/v1/projects/'+number+'/apps/'+encodeURIComponent(app.appId)+'/recaptchaV3Config',x=>x.name==='projects/'+number+'/apps/'+app.appId+'/recaptchaV3Config');
 }else{mark('webConfig','NOT_RUN','Web app not verified');mark('appCheckRegistration','NOT_RUN','Web app not verified');}
 await get('authentication','https://identitytoolkit.googleapis.com/admin/v2/'+p+'/config',x=>Array.isArray(x.authorizedDomains)&&x.authorizedDomains.includes(sharedHost)&&x.signIn?.email?.enabled===true);
 const firestore=await get('firestore','https://firestore.googleapis.com/v1/'+db,x=>x.name===db&&x.type==='FIRESTORE_NATIVE');
 const release=await get('firestoreRelease','https://firebaserules.googleapis.com/v1/'+p+'/releases/cloud.firestore',x=>x.name===p+'/releases/cloud.firestore'&&typeof x.rulesetName==='string'&&new RegExp('^projects/'+project+'/rulesets/[A-Za-z0-9_-]{1,128}$').test(x.rulesetName));
 if(release)await get('firestoreRules','https://firebaserules.googleapis.com/v1/'+release.rulesetName,x=>Array.isArray(x.source?.files)&&x.source.files.length===1&&Boolean(normalizeText(firestoreRules))&&normalizeText(x.source.files[0].content)===normalizeText(firestoreRules));
 else mark('firestoreRules','NOT_RUN','Rules release unavailable');
 if(firestore&&Array.isArray(indexes)&&indexes.length){
  for(const group of [...new Set(indexes.map(x=>x.collectionGroup))]){
   if(!/^[A-Za-z0-9_-]{1,80}$/.test(group))throw Error('Invalid index manifest');
   const wanted=indexes.filter(x=>x.collectionGroup===group);
   await get('indexes:'+group,'https://firestore.googleapis.com/v1/'+db+'/collectionGroups/'+group+'/indexes?pageSize=100',x=>Array.isArray(x.indexes)&&!x.nextPageToken&&wanted.every(w=>x.indexes.some(a=>readyIndex(w,a))));
  }
 }else mark('indexes','NOT_RUN','Firestore or index manifest unavailable');
 let instance=null;
 if(number){
  const matchesInstance=i=>i.state==='ACTIVE'&&rtdbPattern.test(String(i.databaseUrl??'').replace(/\/$/,''))&&i.name?.startsWith('projects/'+number+'/locations/')&&i.name?.endsWith('/instances/cosmaker-7c53c-default-rtdb');
  const instances=await get('rtdbInstance','https://firebasedatabase.googleapis.com/v1beta/projects/'+number+'/locations/-/instances?pageSize=100',x=>Array.isArray(x.instances)&&!x.nextPageToken&&x.instances.filter(matchesInstance).length===1);
  instance=instances?.instances.find(matchesInstance);
 }else mark('rtdbInstance','NOT_RUN','Project number unavailable');
 if(instance){
  const origin=instance.databaseUrl.replace(/\/$/,'');
  await get('rtdbRules',origin+'/.settings/rules.json',x=>denyOnlyRules(x)&&denyOnlyRules(rtdbRules)&&(!env.DOGSTAR_RTDB_ORIGIN||env.DOGSTAR_RTDB_ORIGIN===origin));
 }else mark('rtdbRules','NOT_RUN','RTDB instance unavailable');
 // Only metadata, never enumerate users, customers or orders. The fixed tenant
 // pin can be read after confirming billing disabled and Firestore exists.
 if(billing&&firestore){
  const fields='?mask.fieldPaths=slug&mask.fieldPaths=atelierId';
  const mapping=await get('tenantMapping','https://firestore.googleapis.com/v1/'+db+'/documents/publicAtelierSlugs/dogstar-cap'+fields,x=>x.fields?.slug?.stringValue==='dogstar-cap'&&/^[A-Za-z0-9_-]{1,128}$/.test(x.fields?.atelierId?.stringValue??'')&&!/^(__|demo-|synthetic-|proof-|atelier-dogstar-preview$)/.test(x.fields.atelierId.stringValue));
  if(mapping){
   const id=mapping.fields.atelierId.stringValue;
   await get('tenantPublic','https://firestore.googleapis.com/v1/'+db+'/documents/publicAteliers/'+id+'?mask.fieldPaths=slug&mask.fieldPaths=businessType&mask.fieldPaths=demoWorkspace',x=>x.fields?.slug?.stringValue==='dogstar-cap'&&x.fields?.businessType?.stringValue==='caps'&&x.fields?.demoWorkspace?.booleanValue!==true&&(!env.NEXT_PUBLIC_DOGSTAR_ATELIER_ID||env.NEXT_PUBLIC_DOGSTAR_ATELIER_ID===id)&&(!env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID||env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID===id));
   await get('tenantActive','https://firestore.googleapis.com/v1/'+db+'/documents/ateliers/'+id+'?mask.fieldPaths=active&mask.fieldPaths=demoWorkspace',x=>x.fields?.active?.booleanValue===true&&x.fields?.demoWorkspace?.booleanValue!==true);
  }else{mark('tenantPublic','NOT_RUN','Tenant mapping unavailable');mark('tenantActive','NOT_RUN','Tenant mapping unavailable');}
 }else mark('tenantMapping','NOT_RUN','Billing disabled and Firestore must be verified first');
 const fs=env.DOGSTAR_FIRESTORE_SERVICE_EMAIL,rt=env.DOGSTAR_RTDB_SERVICE_EMAIL;
 if(servicePattern.test(fs??'')&&servicePattern.test(rt??'')&&fs!==rt){
  for(const [key,email] of [['firestoreServiceAccount',fs],['rtdbServiceAccount',rt]])await get(key,'https://iam.googleapis.com/v1/'+p+'/serviceAccounts/'+encodeURIComponent(email),x=>x.projectId===project&&x.email===email&&x.disabled!==true);
 }else mark('serviceAccounts','NOT_RUN','Two distinct expected service account emails required');
 mark('effectiveIam','NOT_RUN','Effective grants, inherited roles and actual runtime key access require independent verification');
 mark('appCheckAttestation','NOT_RUN','Registration does not prove browser attestation or site-key match');
 mark('workerBindings','NOT_RUN','Separate Cloudflare authenticated readback required');
 mark('capacity','NOT_RUN','Real CPU/quotas and live traffic not verified');
 return summary();
}
