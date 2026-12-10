import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectDogstarProvider,readyIndex,assertPreflightEnvironment} from '../../../scripts/lib/dogstar-provider-preflight.mjs';
const p='cosmaker-7c53c',number='123456789012',app='1:'+number+':web:abcdef1234567890',rules='rules_version = \'2\';',rtdbRules={rules:{'.read':false,'.write':false}};
const index={collectionGroup:'orders',queryScope:'COLLECTION',fields:[{fieldPath:'email',order:'ASCENDING'},{fieldPath:'createdAt',order:'DESCENDING'}]};
const ready={...index,state:'READY',fields:[...index.fields,{fieldPath:'__name__',order:'DESCENDING'}]};
test('preflight target is fixed, rejects emulators and requires READY exact index including cursor direction',()=>{
 assertPreflightEnvironment({},['--project='+p]);
 for(const env of [{FIRESTORE_EMULATOR_HOST:'localhost'},{GCLOUD_PROJECT:'wrong'}])assert.throws(()=>assertPreflightEnvironment(env,['--project='+p]));
 assert.throws(()=>assertPreflightEnvironment({},['--project=wrong']));
 assert.equal(readyIndex(index,ready),true);
 assert.equal(readyIndex(index,{...ready,state:'CREATING'}),false);
 assert.equal(readyIndex(index,{...ready,fields:[...index.fields,{fieldPath:'__name__',order:'ASCENDING'}]}),false);
});
test('read-only preflight sanitizes provider responses and never certifies release',async()=>{
 const calls=[];const token='synthetic-oauth-value-not-real';
 const fetcher=async(url,init)=>{
  calls.push(url);assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer '+token);
  let data;
  if(url.includes('billingInfo'))data={projectId:p,billingEnabled:false};
  else if(url.includes('/webApps?pageSize'))data={apps:[{displayName:'cosmaker',projectId:p,appId:app,state:'ACTIVE'}]};
  else if(url.includes('/webApps/')&&url.endsWith('/config'))data={projectId:p,appId:app,messagingSenderId:number,authDomain:p+'.firebaseapp.com',apiKey:'AIza'+'x'.repeat(35)};
  else if(url.includes('firebase.googleapis.com'))data={projectId:p,projectNumber:number,state:'ACTIVE'};
  else if(url.includes('recaptchaV3Config'))data={name:'projects/'+number+'/apps/'+app+'/recaptchaV3Config',siteSecret:'secret-must-not-appear'};
  else if(url.includes('identitytoolkit'))data={authorizedDomains:['cosmaker.on7.workers.dev'],signIn:{email:{enabled:true}}};
  else if(url.includes('releases/cloud.firestore'))data={name:'projects/'+p+'/releases/cloud.firestore',rulesetName:'projects/'+p+'/rulesets/fixed'};
  else if(url.includes('/rulesets/'))data={source:{files:[{content:rules}]}};
  else if(url.includes('/indexes?'))data={indexes:[ready]};
  else if(url.includes('firebasedatabase.googleapis.com'))data={instances:[{name:'projects/'+number+'/locations/us-central1/instances/'+p+'-default-rtdb',state:'ACTIVE',databaseUrl:'https://'+p+'-default-rtdb.firebaseio.com'}]};
  else if(url.includes('/.settings/rules.json'))data=rtdbRules;
  else if(url.includes('/publicAtelierSlugs/'))data={fields:{slug:{stringValue:'dogstar-cap'},atelierId:{stringValue:'official-tenant'}}};
  else if(url.includes('/publicAteliers/'))data={fields:{slug:{stringValue:'dogstar-cap'},businessType:{stringValue:'caps'},demoWorkspace:{booleanValue:false}}};
  else if(url.includes('/documents/ateliers/'))data={fields:{active:{booleanValue:true}}};
  else if(url.includes('firestore.googleapis.com'))data={name:'projects/'+p+'/databases/(default)',type:'FIRESTORE_NATIVE'};
  else assert.fail('Unexpected endpoint '+url);
  return Response.json(data);
 };
 const result=await inspectDogstarProvider({getToken:async()=>token,fetcher,indexes:[index],firestoreRules:rules,rtdbRules});
 assert.equal(result.productionReady,false);
 for(const k of ['billing','webConfig','authentication','appCheckRegistration','firestoreRules','indexes:orders','rtdbRules','tenantActive'])assert.equal(result.gates[k].status,'PASS',k);
 assert.equal(result.gates.effectiveIam.status,'NOT_RUN');assert.equal(result.gates.appCheckAttestation.status,'NOT_RUN');
 assert.ok(!JSON.stringify(result).includes('secret-must-not-appear'));assert.ok(!JSON.stringify(result).includes(token));assert.ok(!JSON.stringify(result).includes('official-tenant'));assert.ok(calls.length>10);
});
test('credential failure, forbidden reads and billing uncertainty fail closed without customer data',async()=>{
 const absent=await inspectDogstarProvider({getToken:async()=>{throw Error('private-secret');},fetcher:()=>assert.fail()});
 assert.equal(absent.gates.credentials.status,'BLOCKED');assert.ok(!JSON.stringify(absent).includes('private-secret'));
 const calls=[];const denied=await inspectDogstarProvider({getToken:async()=>'synthetic-oauth-value-not-real',fetcher:async(url)=>{calls.push(url);return Response.json({error:'secret-must-not-appear'},{status:403});},indexes:[index],firestoreRules:rules,rtdbRules});
 assert.equal(denied.gates.billing.status,'BLOCKED');assert.equal(denied.gates.tenantMapping.status,'NOT_RUN');assert.ok(!calls.some(x=>x.includes('/documents/')));assert.equal(denied.productionReady,false);assert.ok(!JSON.stringify(denied).includes('secret-must-not-appear'));
});
