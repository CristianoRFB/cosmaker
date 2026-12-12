import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assertIamAuditEnvironment,inspectDogstarIam} from '../../../scripts/lib/dogstar-iam-preflight.mjs';
const project='cosmaker-7c53c',number='123456789012',token='synthetic-adc-token-not-real';
const env={DOGSTAR_FIRESTORE_SERVICE_EMAIL:'synthetic-fs@cosmaker-7c53c.iam.gserviceaccount.com',DOGSTAR_RTDB_SERVICE_EMAIL:'synthetic-rt@cosmaker-7c53c.iam.gserviceaccount.com'};
const instance={name:'projects/'+number+'/locations/us-central1/instances/cosmaker-7c53c-default-rtdb',state:'ACTIVE',databaseUrl:'https://cosmaker-7c53c-default-rtdb.firebaseio.com'};
const endpoint='https://policytroubleshooter.googleapis.com/v3beta/iam:troubleshoot';
const allowedFs=new Set(['datastore.databases.get','datastore.entities.get','datastore.entities.list','datastore.entities.create','datastore.entities.update']);
const allowedRt=new Set(['firebasedatabase.instances.get','firebasedatabase.instances.update']);
function fixture({billing=false,instances=[instance],alter,deny=false,missingToken=false,metaProject=project}={}){
 const calls=[];const fetcher=async(url,init)=>{calls.push({url,method:init.method});assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer '+token);
  if(url.includes('billingInfo'))return Response.json({projectId:project,billingEnabled:billing});
  if(url.includes('firebase.googleapis.com'))return Response.json({projectId:metaProject,projectNumber:number,state:'ACTIVE'});
  if(url.includes('firebasedatabase.googleapis.com'))return Response.json({instances});
  assert.equal(url,endpoint);assert.equal(init.method,'POST');if(deny)return Response.json({error:'private-policy-details'},{status:403});
  const {accessTuple}=JSON.parse(init.body);assert.ok(accessTuple.fullResourceName.includes(number));
  const actual=(accessTuple.principal===env.DOGSTAR_FIRESTORE_SERVICE_EMAIL?allowedFs:allowedRt).has(accessTuple.permission)?'CAN_ACCESS':'CANNOT_ACCESS';
  const data={overallAccessState:actual,accessTuple,allowPolicyExplanation:{private:'private-policy-details'}};
  return Response.json(alter?alter(data):data);
 };
 return {calls,run:()=>inspectDogstarIam({env,fetcher,getToken:async()=>{if(missingToken)throw Error('private-token');return token;}})};
}
test('fixed project and distinct identities required before any ADC or egress',async()=>{
 assertIamAuditEnvironment(env,['--project='+project,'--iam-audit']);
 for(const patch of [{DOGSTAR_RTDB_SERVICE_EMAIL:env.DOGSTAR_FIRESTORE_SERVICE_EMAIL},{DOGSTAR_FIRESTORE_SERVICE_EMAIL:'other@example.com'},{GCLOUD_PROJECT:'other'},{FIRESTORE_EMULATOR_HOST:'localhost'}])assert.throws(()=>assertIamAuditEnvironment({...env,...patch},['--project='+project,'--iam-audit']));
 const r=await inspectDogstarIam({env:{},getToken:()=>assert.fail('token'),fetcher:()=>assert.fail('egress')});assert.equal(r.gates.identities.status,'BLOCKED');
});
test('billing, project mismatch and unverified instance stop before troubleshooting',async()=>{
 for(const opts of [{billing:true},{metaProject:'other'},{instances:[{...instance,name:instance.name.replace(number,'999999999999')}]},{instances:[instance,instance]}]){const f=fixture(opts);const r=await f.run();assert.ok(Object.values(r.gates).some(x=>x.status==='BLOCKED'));assert.ok(f.calls.every(x=>x.method==='GET'));}
 const f=fixture({missingToken:true});const r=await f.run();assert.equal(r.gates.credentials.status,'BLOCKED');assert.equal(f.calls.length,0);
});
test('bounded required/forbidden permission matrix uses only verified project resources and sanitizes results',async()=>{
 const f=fixture();const r=await f.run();assert.equal(r.gates.selectedPermissions.status,'PASS');assert.equal(r.results.length,28);assert.ok(r.results.every(x=>x.status==='PASS'));assert.equal(f.calls.length,31);assert.equal(r.productionReady,false);assert.equal(r.gates.tenantBoundary.status,'NOT_RUN');
 for(const privateValue of [token,env.DOGSTAR_FIRESTORE_SERVICE_EMAIL,env.DOGSTAR_RTDB_SERVICE_EMAIL,'private-policy-details'])assert.ok(!JSON.stringify(r).includes(privateValue));
});
test('overprivilege, missing required access and unknown policy state fail closed',async()=>{
 for(const actual of ['CAN_ACCESS','UNKNOWN_INFO','UNKNOWN_CONDITIONAL']){const r=await fixture({alter:x=>x.accessTuple.permission==='datastore.entities.delete'?{...x,overallAccessState:actual}:x}).run();assert.equal(r.gates.selectedPermissions.status,'BLOCKED');}
 const r=await fixture({alter:x=>x.accessTuple.permission==='datastore.entities.create'?{...x,overallAccessState:'CANNOT_ACCESS'}:x}).run();assert.equal(r.gates.selectedPermissions.status,'BLOCKED');
});
test('403 and substituted access tuple stop remaining diagnostics without retry',async()=>{
 for(const opts of [{deny:true},{alter:x=>({...x,accessTuple:{...x.accessTuple,principal:'other@example.com'}})}]){const f=fixture(opts);const r=await f.run();assert.equal(r.gates.selectedPermissions.status,'BLOCKED');assert.equal(f.calls.filter(x=>x.url===endpoint).length,1);assert.equal(r.results.filter(x=>x.status==='NOT_RUN').length,27);assert.ok(!JSON.stringify(r).includes('private-policy-details'));}
});
