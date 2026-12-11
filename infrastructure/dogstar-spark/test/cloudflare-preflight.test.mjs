import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ACCOUNT,assertCloudflarePreflightEnvironment,inspectDogstarCloudflare} from '../../../scripts/lib/dogstar-cloudflare-preflight.mjs';
const token='synthetic-read-token-only-1234',base='https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT,origin='https://cosmaker.on10.workers.dev';
const text=(name,value)=>({name,type:'plain_text',text:value}),secret=name=>({name,type:'secret_text',text:'must-not-leak'});
const appBindings=[{name:'ASSETS',type:'assets'},text('DOGSTAR_GATEWAY_ENABLED','false'),text('DOGSTAR_PROVIDER_READY','false'),text('DOGSTAR_PROJECT_ID','cosmaker-7c53c'),text('DOGSTAR_APP_ORIGIN',origin),secret('DOGSTAR_RATE_SALT'),secret('DOGSTAR_FIRESTORE_SERVICE_ACCOUNT'),secret('DOGSTAR_RTDB_SERVICE_ACCOUNT'),text('DOGSTAR_RTDB_ORIGIN','https://cosmaker-7c53c-default-rtdb.firebaseio.com'),text('DOGSTAR_WEB_API_KEY','AIza'+'x'.repeat(35)),text('DOGSTAR_PROJECT_NUMBER','123456789012'),text('DOGSTAR_WEB_APP_ID','1:123456789012:web:1234567890abcdef')];
const free={price:0,state:'Provisioned',rate_plan:{id:'workers_free',public_name:'Workers Free',is_contract:false,externally_managed:false}};
function harness({id=ACCOUNT,subdomain='on10',plans=[free],bindings=appBindings,alias=[text('COSMAKER_ORIGIN',origin),text('DOGSTAR_RELEASE_ENABLED','false')],previews=false,denied=false,extraPage=false}={}){
 const calls=[];
 const fetcher=async(url,init)=>{assert.ok(url.startsWith(base));assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer '+token);calls.push(url.slice(base.length));const path=calls.at(-1);let data;
  if(path==='')data={id};else if(path==='/workers/subdomain')data={subdomain};else if(path==='/subscriptions'){if(denied)return Response.json({error:'must-not-leak'},{status:403});data=plans;}
  else if(path==='/workers/scripts/cosmaker/settings')data={bindings,compatibility_flags:['nodejs_compat']};else if(path==='/workers/scripts/dogstar-cap-oficial/settings')data={bindings:alias};else if(path.endsWith('/subdomain'))data={enabled:true,previews_enabled:previews};else assert.fail('unexpected path');
  return Response.json({success:true,result:data,...(extraPage&&path==='/subscriptions'?{result_info:{total_pages:2}}:{})});};
 return {calls,run:()=>inspectDogstarCloudflare({token,fetcher})};
}
test('fixed account and environment guard reject other accounts and missing token',()=>{
 assertCloudflarePreflightEnvironment({CLOUDFLARE_API_TOKEN:token},['--account='+ACCOUNT]);
 for(const [env,args] of [[{},['--account='+ACCOUNT]],[{CLOUDFLARE_API_TOKEN:token},['--account=primary']],[{CLOUDFLARE_API_TOKEN:token,CF_ACCOUNT_ID:'other'},['--account='+ACCOUNT]]])assert.throws(()=>assertCloudflarePreflightEnvironment(env,args));
});
test('wrong account and wrong subdomain stop before billing or Worker queries',async()=>{
 const a=harness({id:'other'});assert.equal((await a.run()).gates.account.status,'BLOCKED');assert.deepEqual(a.calls,['']);
 const b=harness({subdomain:'on7'});assert.equal((await b.run()).gates.subdomain.status,'BLOCKED');assert.deepEqual(b.calls,['','/workers/subdomain']);
});
test('absent, paid, ambiguous, forbidden or paginated plan evidence never passes',async()=>{
 for(const opts of [{plans:[]},{plans:[{...free,price:5}]},{plans:[free,free]},{denied:true},{extraPage:true},{plans:[{...free,rate_plan:{...free.rate_plan,is_contract:true}}]}])assert.equal((await harness(opts).run()).gates.workersFreeEvidence.status,'BLOCKED');
});
test('exact closed candidate metadata passes without claiming production readiness or exposing values',async()=>{
 const h=harness();const r=await h.run();for(const key of ['account','subdomain','workersFreeEvidence','cosmaker:closedBindings','cosmaker:routing','dogstar-cap-oficial:closedBindings','dogstar-cap-oficial:routing'])assert.equal(r.gates[key].status,'PASS',key);
 assert.equal(r.productionReady,false);assert.equal(r.gates.liveCPU.status,'NOT_RUN');assert.equal(h.calls.length,7);for(const value of [token,'must-not-leak','AIza'+'x'.repeat(35)])assert.ok(!JSON.stringify(r).includes(value));
});
test('active flags, plaintext secrets, extra bindings, old origins and mismatched app IDs block',async()=>{
 const change=(name,b)=>appBindings.map(x=>x.name===name?b:x);
 for(const bindings of [change('DOGSTAR_GATEWAY_ENABLED',text('DOGSTAR_GATEWAY_ENABLED','true')),change('DOGSTAR_RATE_SALT',text('DOGSTAR_RATE_SALT','bad')),change('DOGSTAR_APP_ORIGIN',text('DOGSTAR_APP_ORIGIN','https://cosmaker.on7.workers.dev')),change('DOGSTAR_WEB_APP_ID',text('DOGSTAR_WEB_APP_ID','1:999999999999:web:12345678')),[...appBindings,{name:'UNRELATED_DB',type:'d1'}],[...appBindings,text('DOGSTAR_ADMIN_ENABLED','true')]])assert.equal((await harness({bindings}).run()).gates['cosmaker:closedBindings'].status,'BLOCKED');
});
test('alias flag and preview URLs cannot be open in closed-candidate inspection',async()=>{
 const r=await harness({alias:[text('COSMAKER_ORIGIN',origin),text('DOGSTAR_RELEASE_ENABLED','true')],previews:true}).run();
 assert.equal(r.gates['dogstar-cap-oficial:closedBindings'].status,'BLOCKED');assert.equal(r.gates['cosmaker:routing'].status,'BLOCKED');assert.equal(r.gates['dogstar-cap-oficial:routing'].status,'BLOCKED');
});
test('provider transport error is sanitized and no other account is queried',async()=>{
 let calls=0;const r=await inspectDogstarCloudflare({token,fetcher:async()=>{calls++;throw Error('must-not-leak');}});
 assert.equal(calls,1);assert.equal(r.gates.account.status,'BLOCKED');assert.ok(!JSON.stringify(r).includes('must-not-leak'));
});
