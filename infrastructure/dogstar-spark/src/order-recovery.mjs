import {defaultProductionStages} from '../../../functions/src/orders/production-template.ts';
import {authorizeDogstarManager,id,fail,invalid,closed,deny,exact,email} from './order-access.mjs';
import {approvedSnapshot,projectItem,projectReference,projectMeasurement} from './order-projection.mjs';
const uuid=()=>crypto.randomUUID();
const money=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=Number.MAX_SAFE_INTEGER/100;
function safeItem(row){const item=projectItem(row);if(typeof item.description!=='string'||!['material','labor','other'].includes(item.category)||!money(item.quantity)||item.quantity<=0||!money(item.unitPrice)||!money(item.total))closed();return item;}
export async function recoverDogstarOrder({firestore,identity,data,clock}){
 exact(data,['atelierId','quoteId']);if(!id(data.quoteId))invalid();
 const quoteId=data.quoteId;
 return (await firestore().transaction({writeLimit:230,authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'orders:manage'),execute:async(tx,g)=>{
  const path=g.root+'/quotes/'+quoteId,orderPath=g.root+'/orders/'+quoteId,q=await tx.read(path);
  if(!q)fail('NOT_FOUND',404);
  if(q.status!=='approved'||q.atelierId!==g.target||!id(q.requestId)||!id(q.clientId)||!id(q.approvedBy)||!email(q.email))closed();
  const snapshot=approvedSnapshot(q.approvedSnapshot);
  if(snapshot.requestId!==q.requestId)closed();
  const rp=g.root+'/quoteRequests/'+q.requestId,cp=g.root+'/clients/'+q.clientId;
  const [request,client,order]=await tx.readMany([rp,cp,orderPath]);
  if(!request||request.category!=='custom_cap'||request.status!=='approved'||request.activeQuoteId!==quoteId||request.clientId!==q.clientId||email(request.email)!==email(q.email)||!client||client.userId!==q.approvedBy||email(client.email)!==email(q.email))closed();
  if(order){
   if(order.quoteId!==quoteId||order.requestId!==q.requestId||order.clientId!==q.clientId||order.clientUserId!==q.approvedBy||email(order.email)!==email(q.email))closed();
   return {orderId:quoteId,alreadyRecovered:true};
  }
  const rows=await tx.queryCollection(path+'/approvedItems');
  if(!rows.length)closed();
  const items=rows.map(x=>({id:x.id,data:safeItem(x.data)}));
  // An absent parent can still have subcollections. Never overwrite old evidence.
  for(const col of ['items','files','measurementSnapshot','payments','productionStages','statusHistory','photos','approvals','messages']){
   if((await tx.queryCollection(orderPath+'/'+col,{limit:1,truncate:true})).length)closed();
  }
  const references=await tx.queryCollection(rp+'/references',{limit:5});
  const profiles=await tx.queryCollection(g.root+'/measurementProfiles',{filters:[{fieldPath:'clientId',value:q.clientId},{fieldPath:'active',value:true}],orderBy:'updatedAt',limit:1,truncate:true});
  const profile=profiles[0],measurements=profile?await tx.queryCollection(g.root+'/measurementProfiles/'+profile.id+'/measurements'):[];
  const audit='auditLogs/'+uuid(),history=orderPath+'/statusHistory/'+uuid(),payment=snapshot.depositAmount>0?orderPath+'/payments/deposit':null,stages=payment?[]:defaultProductionStages;
  const targets=[audit,history,...(payment?[payment]:[]),...stages.map(s=>orderPath+'/productionStages/'+s.id),...items.map(i=>orderPath+'/items/'+i.id),...references.map(r=>orderPath+'/files/'+r.id),...measurements.map(m=>orderPath+'/measurementSnapshot/'+m.id)];
  for(let i=0;i<targets.length;i+=110)await tx.readMany(targets.slice(i,i+110));
  const status=payment?'waiting_deposit':'confirmed';
  tx.create(orderPath,{quoteId,requestId:q.requestId,clientId:q.clientId,clientUserId:q.approvedBy,clientName:typeof request.name==='string'?request.name:'Cliente',email:email(q.email),character:request.character,franchise:request.franchise,category:request.category,description:request.description,status,priority:request.urgency==='urgent'?'high':'normal',progress:0,amountPaid:0,amountRemaining:snapshot.total,expectedDeliveryDate:request.desiredDeliveryDate,approvedQuoteSnapshot:snapshot},['createdAt','updatedAt']);
  for(const i of items)tx.create(orderPath+'/items/'+i.id,{...i.data,sourceQuoteItemId:i.id});
  for(const r of references){const {createdAt,...value}=projectReference(r.data);if(value.storagePath!==rp+'/references/'+r.id)closed();tx.create(orderPath+'/files/'+r.id,{...value,source:'quote_request'},['createdAt']);}
  for(const m of measurements)tx.create(orderPath+'/measurementSnapshot/'+m.id,{...projectMeasurement(m.data),sourceProfileId:profile.id,sourceMeasurementId:m.id,profileName:typeof profile.data.name==='string'?profile.data.name:null},['capturedAt']);
  if(payment)tx.create(payment,{type:'deposit',amount:snapshot.depositAmount,method:null,status:'pending',gateway:null,gatewayPaymentId:null},['createdAt','updatedAt']);
  for(const stage of stages)tx.create(orderPath+'/productionStages/'+stage.id,{...stage,atelierId:g.target,orderId:quoteId,status:'pending',progress:0},['createdAt','updatedAt']);
  tx.create(history,{status,actorId:identity.uid,source:'quote_approved_recovery'},['createdAt']);
  tx.create(audit,{actorId:identity.uid,atelierId:g.target,action:'order.recovered_from_approved_quote',entity:'order',entityId:quoteId,before:null,after:{quoteId,status,total:snapshot.total,depositAmount:snapshot.depositAmount,approvedBy:q.approvedBy}},['timestamp']);
  return {orderId:quoteId,alreadyRecovered:false};
 }})).result;
}
export async function expireDogstarQuote({firestore,identity,data,clock}){
 exact(data,['atelierId','quoteId']);if(!id(data.quoteId))invalid();
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'quotes:write'),execute:async(tx,g)=>{
  const path=g.root+'/quotes/'+data.quoteId,q=await tx.read(path);
  if(!q)fail('NOT_FOUND',404);if(q.atelierId!==g.target||!id(q.requestId))closed();
  if(q.status==='expired')return {quoteId:data.quoteId,alreadyExpired:true};
  const now=new Date(clock());if(!Number.isFinite(now.getTime())||q.status!=='sent'||typeof q.validUntil!=='string'||q.validUntil>=now.toISOString().slice(0,10))closed();
  const rp=g.root+'/quoteRequests/'+q.requestId,r=await tx.read(rp),audit='auditLogs/'+uuid();await tx.read(audit);
  tx.update(path,{status:'expired',expiredAt:now,updatedAt:now});
  if(r?.activeQuoteId===data.quoteId)tx.update(rp,{status:'expired',updatedAt:now});
  tx.create(audit,{actorId:identity.uid,atelierId:g.target,action:'quote.expired',entity:'quote',entityId:data.quoteId,before:{status:q.status,total:q.total},after:{status:'expired',total:q.total}},['timestamp']);
  return {quoteId:data.quoteId,alreadyExpired:false};
 }})).result;
}
