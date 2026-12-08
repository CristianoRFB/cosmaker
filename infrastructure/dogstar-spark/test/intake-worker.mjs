import {labGuard,labOptions} from './intake-fixture.mjs';
import {labGateway} from './gateway-fixture.mjs';
import {createDogstarIntake} from '../src/dogstar-intake.mjs';
export default {fetch(request,env){
 if(env.PROOF_MODE!=='synthetic-intake-only'||env.EMULATOR_ORIGIN!=='http://127.0.0.1:18085')return Response.json({code:'LAB_DISABLED'},{status:503});
 const path=new URL(request.url).pathname,jwk=JSON.parse(env.SYNTHETIC_JWK);
 if(path.startsWith('/api/'))return labGateway(jwk,env.SYNTHETIC_CERT).fetch(request);
 if(path==='/intake')return labGuard(jwk).handle(request);
 if(path==='/domain')return createDogstarIntake(labOptions(jwk)).handle(request);
 return Response.json({code:'LAB_DISABLED'},{status:503});
}};

const managerAuth={token:bearer('synthetic-owner')};
async function put(path,value){await run(async tx=>{const prior=await tx.read(path);if(prior)tx.update(path,value);else tx.create(path,value);});}
async function legacyApproved(mode,f,tenant){
 const {quoteId,requestId,draft}=await sentQuote(mode,f,tenant,20,2);
 const path=f.root+'/quotes/'+quoteId,rp=f.root+'/quoteRequests/'+requestId,quote=await read(path);
 const approvedAt=new Date(epoch*1000-60000),clientId='synthetic-client';
 const snapshot={requestId,materialsCost:quote.materialsCost,laborCost:quote.laborCost,otherCost:quote.otherCost,urgencyFee:quote.urgencyFee,shipping:quote.shipping,discount:quote.discount,subtotal:quote.subtotal,total:quote.total,depositPercentage:quote.depositPercentage,depositAmount:quote.depositAmount,validUntil:quote.validUntil,expectedStartDate:null,expectedCompletionDate:null,approvedAt};
 await put(f.root+'/clients/'+clientId,{id:clientId,userId:clientId,email:'test@example.invalid',name:'Synthetic'});
 await put(path,{status:'approved',clientId,approvedBy:clientId,approvedAt,approvedSnapshot:snapshot,clientComment:'Legacy'});
 await put(rp,{status:'approved',clientId});
 const originals=await countItems(f.root,quoteId);
 for(const row of originals){const itemId=row.name.split('/').at(-1),item=await read(path+'/items/'+itemId);await put(path+'/approvedItems/'+itemId,{...item,snapshotAt:approvedAt,internalSecret:'not copied'});await put(path+'/items/'+itemId,{total:999,internalSecret:'not visible',id:'spoofed'});}
 await put(f.root+'/measurementProfiles/profile',{clientId,active:true,name:'Synthetic measurement',updatedAt:approvedAt});
 await put(f.root+'/measurementProfiles/profile/measurements/head',{type:'circumference',label:'Head',value:58,unit:'cm',internalSecret:'not copied'});
 return {quoteId,requestId,draft,path,rp,snapshot};
}
for(const mode of ['node','workerd']){
 test(mode+': private legacy recovery uses immutable approved items, measurements and no duplicate after lost commit',async()=>{
  now=epoch*1000;const f=await seed(),{tenant,other}=await seedManagers(f);
  const {quoteId,path,snapshot}=await legacyApproved(mode,f,tenant),data={atelierId:tenant,quoteId};
  const orderPath=f.root+'/orders/'+quoteId;
  assert.equal((await gatewaySend(mode,'recoverApprovedOrder',data,writerAuth)).status,403);
  assert.equal((await gatewaySend(mode,'recoverApprovedOrder',{...data,atelierId:other},managerAuth)).status,403);
  const lost=await gatewaySend(mode,'recoverApprovedOrder',data,{...managerAuth,loseCommit:true});
  assert.equal(lost.status,503,JSON.stringify(lost));
  const order=await read(orderPath);assert.equal(order.approvedQuoteSnapshot.total,snapshot.total);
  const replay=await gatewaySend(mode,'recoverApprovedOrder',data,managerAuth);assert.deepEqual(replay.body,{result:{orderId:quoteId,alreadyRecovered:true}});
  const originals=await countItems(f.root,quoteId);
  for(const row of originals){const itemId=row.name.split('/').at(-1),item=await read(orderPath+'/items/'+itemId);assert.notEqual(item.total,999);assert.equal(item.internalSecret,undefined);}
  const measurement=await read(orderPath+'/measurementSnapshot/head');assert.equal(measurement.value,58);assert.equal(measurement.internalSecret,undefined);
  assert.equal((await read(orderPath+'/payments/deposit')).status,'pending');
  assert.equal((await audits(tenant)).filter(x=>x.action?.stringValue==='order.recovered_from_approved_quote').length,1);
  const detail=await gatewaySend(mode,'getClientQuote',data,clientAuth);assert.equal(detail.status,200);assert.ok(!JSON.stringify(detail).includes('internalSecret'));assert.ok(detail.body.result.items.every(i=>i.id!=='spoofed'));
 });
 test(mode+': recovery denies orphan destination and overflow without durable write; expiry is private and idempotent',async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f);
  const legacy=await legacyApproved(mode,f,tenant),op=f.root+'/orders/'+legacy.quoteId;
  await put(op+'/statusHistory/orphan',{status:'confirmed'});
  assert.equal((await gatewaySend(mode,'recoverApprovedOrder',{atelierId:tenant,quoteId:legacy.quoteId},managerAuth)).status,400);
  assert.equal(await read(op),null);
  const second=await sentQuote(mode,f,tenant);
  const data={atelierId:tenant,quoteId:second.quoteId};
  await put(f.root+'/quotes/'+second.quoteId,{validUntil:'2000-01-01'});
  assert.equal((await gatewaySend(mode,'expireQuote',data,clientAuth)).status,403);
  assert.deepEqual((await gatewaySend(mode,'expireQuote',data,writerAuth)).body,{result:{quoteId:second.quoteId,alreadyExpired:false}});
  assert.deepEqual((await gatewaySend(mode,'expireQuote',data,writerAuth)).body,{result:{quoteId:second.quoteId,alreadyExpired:true}});
  assert.equal((await read(f.root+'/quoteRequests/'+second.requestId)).status,'expired');
  assert.equal((await audits(tenant)).filter(x=>x.action?.stringValue==='quote.expired').length,1);
 });
 test(mode+': approved response lost after actual commit is recovered without a second order',async()=>{
  now=epoch*1000;const f=await seed(),{tenant}=await seedManagers(f),{quoteId}=await sentQuote(mode,f,tenant,0);
  const data={atelierId:tenant,quoteId,decision:'approved',comment:'Synthetic lost reply'};
  const lost=await gatewaySend(mode,'respondToQuote',data,{...clientAuth,loseCommit:true});assert.equal(lost.status,503,JSON.stringify(lost));
  assert.equal((await read(f.root+'/orders/'+quoteId)).status,'confirmed');
  assert.deepEqual((await gatewaySend(mode,'respondToQuote',data,clientAuth)).body,{result:{quoteId,decision:'approved'}});
  assert.equal((await audits(tenant)).filter(x=>x.action?.stringValue==='order.created_from_approved_quote').length,1);
 });
}
