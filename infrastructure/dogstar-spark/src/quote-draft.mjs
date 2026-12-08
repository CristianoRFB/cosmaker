/** Dogstar quote draft/publish candidate. Approval and order conversion remain closed. */
import {calculateQuoteDraft,QuoteDraftFault} from '../../../functions/src/quotes/draft-policy.ts';
import {requireWorkspaceAccess} from './workspace-access.mjs';
import {IntakeFault} from './intake-guard.mjs';
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!/^__.*__$/.test(x);
const fail=(code,status)=>{throw new IntakeFault(code,status);};
const invalid=()=>fail('INVALID_INPUT',400),closed=()=>fail('QUOTE_PRECONDITION',400),deny=()=>fail('PERMISSION_DENIED',403);
const newId=()=>crypto.randomUUID();
function exact(data,keys){if(Object.keys(data).some(k=>!keys.includes(k)))invalid();}
async function authorize({read},identity,target){
 if(!id(target))invalid();
 const mapping=await read('publicAtelierSlugs/dogstar-cap');
 if(mapping?.slug!=='dogstar-cap'||mapping.atelierId!==target)deny();
 const grant=await requireWorkspaceAccess({identity,read,scope:'quotes:write',expectedAtelierId:target});
 const pub=await read('publicAteliers/'+target);
 if(grant.demoWorkspace||pub?.slug!=='dogstar-cap'||pub.businessType!=='caps'||pub.demoWorkspace===true)deny();
 return grant;
}
export async function createDogstarQuoteDraft({firestore,identity,data,clock}){
 exact(data,['atelierId','requestId','items','urgencyFee','shipping','discount','validUntil','expectedStartDate','expectedCompletionDate','depositPercentage']);
 if(!id(data.requestId))invalid();
 return (await firestore().transaction({writeLimit:104,authorize:tx=>authorize(tx,identity,data.atelierId),execute:async(tx,grant)=>{
  const now=new Date(clock());if(!Number.isFinite(now.getTime()))fail('UNAVAILABLE',503);
  let calculated;try{calculated=calculateQuoteDraft(data,now);}catch(e){if(e instanceof QuoteDraftFault)invalid();throw e;}
  const {lineItems,expectedStartDate,expectedCompletionDate,...money}=calculated;
  if(Object.values(money).some(v=>typeof v==='number'&&(!Number.isFinite(v)||Math.abs(v)>Number.MAX_SAFE_INTEGER/100)))invalid();
  const root='ateliers/'+grant.atelierId,requestPath=root+'/quoteRequests/'+data.requestId;
  const request=await tx.read(requestPath);
  if(!request)fail('NOT_FOUND',404);
  if(request.category!=='custom_cap'||typeof request.email!=='string'||!request.email.trim()||['approved','rejected','expired'].includes(request.status))closed();
  const previousId=request.activeQuoteId;
  if(previousId!=null&&!id(previousId))closed();
  const previousPath=previousId?root+'/quotes/'+previousId:null,previous=previousPath?await tx.read(previousPath):null;
  if(previousPath&&(!previous||previous.requestId!==data.requestId||previous.atelierId!==grant.atelierId||!['draft','sent'].includes(previous.status)))closed();
  const quoteId=newId(),quotePath=root+'/quotes/'+quoteId,audit='auditLogs/'+newId();
  const itemPaths=lineItems.map(()=>quotePath+'/items/'+newId());
  await tx.readMany([quotePath,audit,...itemPaths]);
  if(previousPath)tx.update(previousPath,{status:'superseded'},['supersededAt','updatedAt']);
  tx.create(quotePath,{atelierId:grant.atelierId,requestId:data.requestId,clientId:typeof request.clientId==='string'?request.clientId:null,email:request.email.trim().toLowerCase(),status:'draft',...money,...(expectedStartDate?{expectedStartDate}:{}),...(expectedCompletionDate?{expectedCompletionDate}:{}),createdBy:identity.uid},['createdAt','updatedAt']);
  lineItems.forEach((item,i)=>tx.create(itemPaths[i],item,['createdAt']));
  tx.update(requestPath,{status:'under_review',activeQuoteId:quoteId},['updatedAt']);
  tx.create(audit,{actorId:identity.uid,atelierId:grant.atelierId,action:'quote.draft_created',entity:'quote',entityId:quoteId,before:previous?{quoteId:previousId,status:previous.status}:null,after:{requestId:data.requestId,status:'draft',total:money.total,depositAmount:money.depositAmount}},['timestamp']);
  return {quoteId,subtotal:money.subtotal,total:money.total,depositAmount:money.depositAmount};
 }})).result;
}
export async function publishDogstarQuote({firestore,identity,data,clock}){
 exact(data,['atelierId','quoteId']);if(!id(data.quoteId))invalid();
 return (await firestore().transaction({authorize:tx=>authorize(tx,identity,data.atelierId),execute:async(tx,grant)=>{
  const root='ateliers/'+grant.atelierId,path=root+'/quotes/'+data.quoteId,quote=await tx.read(path);
  if(!quote)fail('NOT_FOUND',404);
  const now=new Date(clock());if(!Number.isFinite(now.getTime()))fail('UNAVAILABLE',503);
  if(quote.status!=='draft'||quote.atelierId!==grant.atelierId||!id(quote.requestId)||typeof quote.validUntil!=='string'||quote.validUntil<now.toISOString().slice(0,10))closed();
  const rp=root+'/quoteRequests/'+quote.requestId,request=await tx.read(rp),audit='auditLogs/'+newId();
  if(!request||request.activeQuoteId!==data.quoteId||request.status!=='under_review')closed();
  await tx.read(audit);
  tx.update(path,{status:'sent',sentAt:now,updatedAt:now});
  tx.update(rp,{status:'quoted',updatedAt:now});
  tx.create(audit,{actorId:identity.uid,atelierId:grant.atelierId,action:'quote.sent_to_client_portal',entity:'quote',entityId:data.quoteId,before:{status:quote.status,total:quote.total},after:{status:'sent',total:quote.total}},['timestamp']);
  return {quoteId:data.quoteId,status:'sent'};
 }})).result;
}
