import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectDogstarProvider} from '../../../scripts/lib/dogstar-provider-preflight.mjs';
const project='cosmaker-7c53c',number='123456789012',app='1:'+number+':web:abcdef1234567890';
const db='projects/'+project+'/databases/(default)',rules="rules_version = '2';",rtdbRules={rules:{'.read':false,'.write':false}};
const apiKey='AIza'+'x'.repeat(35),origin='https://'+project+'-default-rtdb.firebaseio.com';
const instance={name:'projects/'+number+'/locations/us-central1/instances/'+project+'-default-rtdb',databaseUrl:origin,state:'ACTIVE'};
const token='synthetic-token-for-test-only';
function fixture({localRules=rules,remoteRules=rules,localRtdb=rtdbRules,remoteRtdb=rtdbRules,instances=[instance],env={}}={}){
 const calls=[];
 const fetcher=async(url,init)=>{
  calls.push(url);assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer '+token);
  if(url.includes('/billingInfo'))return Response.json({projectId:project,billingEnabled:false});
  if(url.includes('/webApps?pageSize'))return Response.json({apps:[{projectId:project,displayName:'cosmaker',appId:app,state:'ACTIVE'}]});
  if(url.includes('/webApps/')&&url.endsWith('/config'))return Response.json({projectId:project,appId:app,messagingSenderId:number,authDomain:project+'.firebaseapp.com',apiKey});
  if(url.includes('firebase.googleapis.com'))return Response.json({projectId:project,projectNumber:number,state:'ACTIVE'});
  if(url.includes('firebaseappcheck.googleapis.com'))return Response.json({name:'projects/'+number+'/apps/'+app+'/recaptchaV3Config'});
  if(url.includes('identitytoolkit.googleapis.com'))return Response.json({authorizedDomains:['cosmaker.on10.workers.dev'],signIn:{email:{enabled:true}}});
  if(url.includes('/releases/cloud.firestore'))return Response.json({name:'projects/'+project+'/releases/cloud.firestore',rulesetName:'projects/'+project+'/rulesets/fixed'});
  if(url.includes('/rulesets/'))return Response.json({source:{files:[{content:remoteRules}]}});
  if(url.includes('firebasedatabase.googleapis.com'))return Response.json({instances});
  if(url.includes('/.settings/rules.json'))return Response.json(remoteRtdb);
  if(url.includes('/documents/publicAtelierSlugs/'))return Response.json({fields:{slug:{stringValue:'dogstar-cap'},atelierId:{stringValue:'official-tenant'}}});
  if(url.includes('/documents/publicAteliers/'))return Response.json({fields:{slug:{stringValue:'dogstar-cap'},businessType:{stringValue:'caps'},demoWorkspace:{booleanValue:false}}});
  if(url.includes('/documents/ateliers/'))return Response.json({fields:{active:{booleanValue:true},demoWorkspace:{booleanValue:false}}});
  if(url.endsWith(db))return Response.json({name:db,type:'FIRESTORE_NATIVE'});
  return new Response(null,{status:404});
 };
 return {calls,run:()=>inspectDogstarProvider({getToken:async()=>token,fetcher,env,firestoreRules:localRules,rtdbRules:localRtdb})};
}
test('missing or empty rule sources never produce a Firestore rules PASS',async()=>{
 for(const value of [null,'','   ']){
  const r=await fixture({localRules:value,remoteRules:value}).run();
  assert.equal(r.gates.firestoreRules.status,'BLOCKED');assert.equal(r.productionReady,false);
 }
 assert.equal((await fixture().run()).gates.firestoreRules.status,'PASS');
});
test('RTDB verification rejects a local manifest with additional policies',async()=>{
 const localRtdb={rules:{'.read':false,'.write':false,unreviewed:{'.read':true}}};
 assert.equal((await fixture({localRtdb}).run()).gates.rtdbRules.status,'BLOCKED');
 assert.equal((await fixture({remoteRtdb:localRtdb}).run()).gates.rtdbRules.status,'BLOCKED');
 assert.equal((await fixture().run()).gates.rtdbRules.status,'PASS');
});
test('RTDB selects the exact verified project instance, not a preceding foreign match',async()=>{
 const foreign={...instance,name:instance.name.replace(number,'987654321098'),databaseUrl:'https://'+project+'-default-rtdb.europe-west1.firebasedatabase.app'};
 const f=fixture({instances:[foreign,instance]});const r=await f.run();
 assert.equal(r.gates.rtdbRules.status,'PASS');
 assert.deepEqual(f.calls.filter(u=>u.includes('/.settings/rules.json')),[origin+'/.settings/rules.json']);
});
test('provided runtime key and both public tenant pins must agree with provider metadata',async()=>{
 const r=await fixture({env:{DOGSTAR_WEB_API_KEY:'AIza'+'z'.repeat(35),NEXT_PUBLIC_DOGSTAR_ATELIER_ID:'official-tenant',NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID:'foreign-tenant'}}).run();
 assert.equal(r.gates.webConfig.status,'BLOCKED');assert.equal(r.gates.tenantPublic.status,'BLOCKED');
 const ok=await fixture({env:{DOGSTAR_WEB_API_KEY:apiKey,NEXT_PUBLIC_DOGSTAR_ATELIER_ID:'official-tenant',NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID:'official-tenant'}}).run();
 assert.equal(ok.gates.webConfig.status,'PASS');assert.equal(ok.gates.tenantPublic.status,'PASS');assert.equal(ok.productionReady,false);
 assert.ok(!JSON.stringify(ok).includes(apiKey));assert.ok(!JSON.stringify(ok).includes('official-tenant'));
});
