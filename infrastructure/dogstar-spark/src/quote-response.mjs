/** Candidate: approval + deterministic order in a single Firestore transaction.
 * No external payment, trigger, customer account creation or public query route.
 */
import {defaultProductionStages} from '../../../functions/src/orders/production-template.ts';
import {IntakeFault} from './intake-guard.mjs';
import {authorizeDogstarManager} from './order-access.mjs';
import {projectQuote,projectItem,projectResponse,projectReference,projectMeasurement,pick} from './order-projection.mjs';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!/^__.*__$/.test(x);
const fail=(code,status)=>{throw new IntakeFault(code,status);};
const deny=()=>fail('PERMISSION_DENIED',403),invalid=()=>fail('INVALID_INPUT',400),closed=()=>fail('QUOTE_PRECONDITION',400);
const newId=()=>crypto.randomUUID();
const normalizeEmail=x=>typeof x==='string'?x.trim().toLowerCase():'';
function exact(data,keys){if(Object.keys(data).some(k=>!keys.includes(k)))invalid();}
async function authorize({read},identity,target){
 if(!id(target)||!id(identity?.uid)||!identity.email)deny();
 const mapping=await read('publicAtelierSlugs/dogstar-cap');
 if(mapping?.slug!=='dogstar-cap'||mapping.atelierId!==target)deny();
 const [atelier,pub,profile]=await Promise.all([read('ateliers/'+target),read('publicAteliers/'+target),read('users/'+identity.uid)]);
 if(atelier?.active!==true||atelier.demoWorkspace===true||pub?.slug!=='dogstar-cap'||pub.businessType!=='caps'||pub.demoWorkspace===true||profile?.active===false)deny();
 return {root:'ateliers/'+target,target};
}
const quoteAccess=(q,g,identity)=>{
 if(!q)fail('NOT_FOUND',404);
 if(q.atelierId!==g.target||normalizeEmail(q.email)!==identity.email)deny();
};
export async function getDogstarClientQuote({firestore,identity,data,safeRecord=false}){
 exact(data,['atelierId','quoteId']);if(!id(data.quoteId))invalid();
 return (await firestore().transaction({authorize:tx=>authorize(tx,identity,data.atelierId),execute:async(tx,g)=>{
  const path=g.root+'/quotes/'+data.quoteId,q=await tx.read(path);quoteAccess(q,g,identity);
  if(!['sent','approved','rejected','expired'].includes(q.status))deny();
  if(q.clientId!=null){if(!id(q.clientId))deny();const client=await tx.read(g.root+'/clients/'+q.clientId);if(!client||client.userId!==identity.uid||normalizeEmail(client.email)!==identity.email)deny();}
  const items=await tx.queryCollection(path+(q.status==='approved'?'/approvedItems':'/items')),responses=await tx.queryCollection(path+'/responses');
  // ID is derived from the path, never a stored spoofed id; nested fields explicitly projected.
  return {quote:{...projectQuote(q),id:data.quoteId},items:items.map(x=>({...projectItem(x.data),id:x.id})),responses:responses.map(x=>({...(safeRecord?pick(x.data,['decision','comment','createdAt']):projectResponse(x.data)),id:x.id})).sort((a,b)=>Number(a.createdAt)-Number(b.createdAt)||a.id.localeCompare(b.id))};
 }})).result;
}
export async function getDogstarManagementQuote({firestore,identity,data}){
 exact(data,['atelierId','quoteId']);if(!id(data.quoteId))invalid();
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'quotes:read'),execute:async(tx,g)=>{
  const path=g.root+'/quotes/'+data.quoteId,q=await tx.read(path);
  if(!q)fail('NOT_FOUND',404);
  if(q.atelierId!==g.target||!id(q.requestId)||!['draft','sent','approved','rejected','expired','superseded'].includes(q.status))closed();
  const items=await tx.queryCollection(path+(q.status==='approved'?'/approvedItems':'/items')),responses=await tx.queryCollection(path+'/responses');
  return {quote:{...projectQuote(q),id:data.quoteId},items:items.map(x=>({...projectItem(x.data),id:x.id})),responses:responses.map(x=>({...projectResponse(x.data),id:x.id})).sort((a,b)=>Number(a.createdAt)-Number(b.createdAt)||a.id.localeCompare(b.id))};
 }})).result;
}
export async function respondDogstarQuote({firestore,identity,data,clock}){
 exact(data,['atelierId','quoteId','decision','comment']);
 if(!id(data.quoteId)||!['approved','rejected','request_changes'].includes(data.decision))invalid();
 const comment=typeof data.comment==='string'?data.comment.trim():'';
 if(comment.length>1000||(data.decision==='request_changes'&&comment.length<5))invalid();
 const {decision,quoteId}=data;
 return (await firestore().transaction({writeLimit:330,authorize:tx=>authorize(tx,identity,data.atelierId),execute:async(tx,g)=>{
  const root=g.root,path=root+'/quotes/'+quoteId,orderPath=root+'/orders/'+quoteId;
  const q=await tx.read(path);quoteAccess(q,g,identity);
  // Retries of the same final decision return the durable result without another response/audit/order.
  if(q.status==='approved'&&decision==='approved'&&q.approvedBy===identity.uid&&q.clientComment===comment){
   const order=await tx.read(orderPath);
   if(order?.quoteId!==quoteId||order.requestId!==q.requestId||order.clientId!==q.clientId||order.clientUserId!==identity.uid)closed();
   return {quoteId,decision};
  }
  if(q.status==='rejected'&&decision==='rejected'&&q.rejectedBy===identity.uid&&q.clientComment===comment)return {quoteId,decision};
  const now=new Date(clock());if(!Number.isFinite(now.getTime()))fail('UNAVAILABLE',503);
  if(q.status!=='sent'||typeof q.validUntil!=='string'||q.validUntil<now.toISOString().slice(0,10)||!id(q.requestId))closed();
  const requestPath=root+'/quoteRequests/'+q.requestId,request=await tx.read(requestPath);
  if(!request||request.activeQuoteId!==quoteId||normalizeEmail(request.email)!==identity.email||!['quoted','adjustment_requested'].includes(request.status))closed();
  const matches=await tx.queryCollection(root+'/clients',{filters:[{fieldPath:'email',value:identity.email}],limit:1});
  const match=matches[0];
  const clientId=match?.id??identity.uid,clientPath=root+'/clients/'+clientId,client=await tx.read(clientPath);
  if(client&&(normalizeEmail(client.email)!==identity.email||(typeof client.userId==='string'&&client.userId!==identity.uid)))deny();
  if(q.clientId!=null&&q.clientId!==clientId||request.clientId!=null&&request.clientId!==clientId)deny();
  const responsePath=path+'/responses/'+newId(),audit='auditLogs/'+newId(),targets=[responsePath,audit];
  let snapshot,items=[],references=[],measurements=[],measurementProfile,stages=[],orderAudit,history,payment;
  if(decision==='approved'){
   if(await tx.read(orderPath))closed();
   for(const key of ['materialsCost','laborCost','urgencyFee','shipping','discount','subtotal','total','depositPercentage','depositAmount'])if(typeof q[key]!=='number'||!Number.isFinite(q[key])||q[key]<0||q[key]>Number.MAX_SAFE_INTEGER/100)closed();
   if(q.depositPercentage>100||q.depositAmount>q.total)closed();
   snapshot={requestId:q.requestId,materialsCost:q.materialsCost,laborCost:q.laborCost,otherCost:q.otherCost??0,urgencyFee:q.urgencyFee,shipping:q.shipping,discount:q.discount,subtotal:q.subtotal,total:q.total,depositPercentage:q.depositPercentage,depositAmount:q.depositAmount,validUntil:q.validUntil,expectedStartDate:q.expectedStartDate??null,expectedCompletionDate:q.expectedCompletionDate??null,approvedAt:now};
   items=await tx.queryCollection(path+'/items');
   if(!items.length)closed();
   references=await tx.queryCollection(requestPath+'/references',{limit:5});
   const profiles=await tx.queryCollection(root+'/measurementProfiles',{filters:[{fieldPath:'clientId',value:clientId},{fieldPath:'active',value:true}],orderBy:'updatedAt',limit:1,truncate:true});
   measurementProfile=profiles[0];
   if(measurementProfile)measurements=await tx.queryCollection(root+'/measurementProfiles/'+measurementProfile.id+'/measurements');
   orderAudit='auditLogs/'+newId();history=orderPath+'/statusHistory/'+newId();payment=q.depositAmount>0?orderPath+'/payments/deposit':null;
   stages=payment?[]:defaultProductionStages;
   targets.push(orderAudit,history,...(payment?[payment]:[]),...stages.map(s=>orderPath+'/productionStages/'+s.id),...items.flatMap(i=>[path+'/approvedItems/'+i.id,orderPath+'/items/'+i.id]),...references.map(r=>orderPath+'/files/'+r.id),...measurements.map(m=>orderPath+'/measurementSnapshot/'+m.id));
  }
  for(let i=0;i<targets.length;i+=110)await tx.readMany(targets.slice(i,i+110));
  tx.create(responsePath,{decision,comment,actorId:identity.uid,email:identity.email},['createdAt']);
  const clientFields={id:clientId,userId:identity.uid,name:typeof request.name==='string'?request.name:'',email:identity.email,...(typeof request.phone==='string'&&request.phone?{phone:request.phone}:{})};
  if(client)tx.update(clientPath,clientFields,['updatedAt']);else tx.create(clientPath,{...clientFields,totalSpent:0,orderCount:0},['createdAt','updatedAt']);
  if(decision==='request_changes'){
   tx.update(requestPath,{clientId,status:'adjustment_requested',updatedAt:now});
   tx.update(path,{clientId,lastClientResponseAt:now,updatedAt:now});
  }else if(decision==='rejected'){
   tx.update(path,{clientId,status:'rejected',rejectedAt:now,rejectedBy:identity.uid,clientComment:comment,updatedAt:now});
   tx.update(requestPath,{clientId,status:'rejected',updatedAt:now});
  }else{
   tx.update(path,{clientId,status:'approved',approvedAt:now,approvedBy:identity.uid,clientComment:comment,approvedSnapshot:snapshot,updatedAt:now});
   tx.update(requestPath,{clientId,status:'approved',updatedAt:now});
   const initialStatus=payment?'waiting_deposit':'confirmed';
   tx.create(orderPath,{quoteId,requestId:q.requestId,clientId,clientUserId:identity.uid,clientName:typeof request.name==='string'?request.name:'Cliente',email:identity.email,character:request.character,franchise:request.franchise,category:request.category,description:request.description,status:initialStatus,priority:request.urgency==='urgent'?'high':'normal',progress:0,amountPaid:0,amountRemaining:q.total,expectedDeliveryDate:request.desiredDeliveryDate,approvedQuoteSnapshot:snapshot},['createdAt','updatedAt']);
   for(const i of items){
    const approved={...projectItem(i.data),snapshotAt:now};
    tx.create(path+'/approvedItems/'+i.id,approved);
    tx.create(orderPath+'/items/'+i.id,{...approved,sourceQuoteItemId:i.id});
   }
   for(const r of references){const {createdAt,...value}=projectReference(r.data);if(value.storagePath!==requestPath+'/references/'+r.id)closed();tx.create(orderPath+'/files/'+r.id,{...value,source:'quote_request'},['createdAt']);}
   for(const m of measurements){const value=projectMeasurement(m.data);tx.create(orderPath+'/measurementSnapshot/'+m.id,{...value,sourceProfileId:measurementProfile.id,sourceMeasurementId:m.id,profileName:measurementProfile.data.name??null},['capturedAt']);}
   if(payment)tx.create(payment,{type:'deposit',amount:q.depositAmount,method:null,status:'pending',gateway:null,gatewayPaymentId:null},['createdAt','updatedAt']);
   for(const stage of stages)tx.create(orderPath+'/productionStages/'+stage.id,{...stage,atelierId:g.target,orderId:quoteId,status:'pending',progress:0},['createdAt','updatedAt']);
   tx.create(history,{status:initialStatus,actorId:identity.uid,source:'quote_approved'},['createdAt']);
   tx.create(orderAudit,{actorId:identity.uid,atelierId:g.target,action:'order.created_from_approved_quote',entity:'order',entityId:quoteId,before:null,after:{quoteId,status:initialStatus,total:q.total,depositAmount:q.depositAmount}},['timestamp']);
  }
  tx.create(audit,{actorId:identity.uid,atelierId:g.target,action:decision==='request_changes'?'quote.client_adjustment_requested':'quote.client_'+decision,entity:'quote',entityId:quoteId,before:{status:q.status,total:q.total},after:{status:decision==='request_changes'?q.status:decision,comment}},['timestamp']);
  return {quoteId,decision};
 }})).result;
}
