/** Fixed Dogstar list operations only; no caller-provided paths, field names or limits. */
import {authorizeDogstarManager,authorizeDogstarClient,id,invalid,deny,closed} from './order-access.mjs';
import {pick,projectQuote,approvedSnapshot} from './order-projection.mjs';
const policies=Object.freeze({
 listManagementClients:{collection:'clients',scope:'clients:read',orderBy:'updatedAt'},
 listManagementFinanceOrders:{collection:'orders',scope:'finance:read',orderBy:'updatedAt',finance:true},
 listManagementBriefings:{collection:'quoteRequests',scope:'quotes:read',orderBy:'createdAt'},
 listManagementQuotes:{collection:'quotes',scope:'quotes:read',orderBy:'createdAt'},
 listManagementOrders:{collection:'orders',scope:'orders:read',orderBy:'updatedAt'},
 listClientBriefings:{collection:'quoteRequests',client:true,orderBy:'createdAt'},
 listClientQuotes:{collection:'quotes',client:true,orderBy:'createdAt'},
 listClientOrders:{collection:'orders',client:true,orderBy:'createdAt'},
});
const visible=['sent','approved','rejected','expired'];
const briefingStatuses=['new','under_review','quoted','adjustment_requested','approved','rejected','expired'];
function projectClientBriefing({id:rowId,data:r}){
 if(!id(rowId)||r.category!=='custom_cap'||!briefingStatuses.includes(r.status)||!(r.createdAt instanceof Date)||!Number.isFinite(r.createdAt.getTime())||typeof r.desiredDeliveryDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(r.desiredDeliveryDate))closed();
 // Public intake may precede account linking. Keep this verified-recipient
 // projection deliberately minimal, even after binding to a client UID.
 return {id:rowId,status:r.status,createdAt:r.createdAt,desiredDeliveryDate:r.desiredDeliveryDate};
}
function projectDirectoryClient({id:rowId,data:c}){
 if(!id(rowId)||typeof c.name!=='string'||c.name.length>200||typeof c.email!=='string'||c.email.length>320||!c.email.includes('@')||!(c.updatedAt instanceof Date)||!Number.isFinite(c.updatedAt.getTime()))closed();
 return {id:rowId,name:c.name,email:c.email,updatedAt:c.updatedAt};
}
function projectFinanceOrder({id:rowId,data:o}){
 if(!id(rowId)||o.quoteId!==rowId||!id(o.requestId)||typeof o.character!=='string'||!(o.updatedAt instanceof Date)||!Number.isFinite(o.updatedAt.getTime()))closed();
 const snapshot=approvedSnapshot(o.approvedQuoteSnapshot);
 if(snapshot.requestId!==o.requestId)closed();
 for(const v of [o.amountPaid,o.amountRemaining])if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>Number.MAX_SAFE_INTEGER/100)closed();
 const statuses=['requested','quoted','waiting_deposit','confirmed','waiting_materials','scheduled','modeling','in_production','fitting','adjustments','finishing','waiting_final_payment','ready_to_ship','shipped','delivered','completed','paused','cancelled','refunded'];
 if(!statuses.includes(o.status))closed();
 return {id:rowId,character:o.character,status:o.status,total:snapshot.total,amountPaid:o.amountPaid,amountRemaining:o.amountRemaining,updatedAt:o.updatedAt};
}
const PAGE=25;
const orderFields=['quoteId','requestId','clientId','clientName','email','character','franchise','category','description','status','priority','progress','amountPaid','amountRemaining','expectedDeliveryDate','createdAt','updatedAt'];
export function projectOrderRow(row,target){
 const {id:rowId,data:o}=row;
 if(!id(rowId)||o.quoteId!==rowId||!id(o.requestId))closed();
 const snapshot=approvedSnapshot(o.approvedQuoteSnapshot);
 if(snapshot.requestId!==o.requestId)closed();
 return {...pick(o,orderFields),id:rowId,atelierId:target,approvedQuoteSnapshot:pick(snapshot,['total','depositAmount','depositPercentage','expectedStartDate','expectedCompletionDate'])};
}
export const listOperations=new Set(Object.keys(policies));
export async function dogstarList({firestore,identity,data,op,briefingProjection}){
 const policy=policies[op];if(!policy||!id(data.atelierId)||Object.keys(data).some(k=>!['atelierId','afterId'].includes(k))||(data.afterId!==undefined&&!id(data.afterId)))invalid();
 return (await firestore().transaction({authorize:tx=>policy.client?authorizeDogstarClient(tx,identity,data.atelierId):authorizeDogstarManager(tx,identity,data.atelierId,policy.scope),execute:async(tx,g)=>{
  const path=g.root+'/'+policy.collection,filters=policy.client?(policy.collection==='quotes'?[{fieldPath:'email',value:identity.email},{fieldPath:'status',op:'IN',value:visible}]:policy.collection==='quoteRequests'?[{fieldPath:'email',value:identity.email}]:[{fieldPath:'clientUserId',value:identity.uid},{fieldPath:'email',value:identity.email}]):[];
  const checkClient=async rows=>{
   if(!policy.client)return;
   const clientIds=new Set();
   for(const row of rows){
    const r=row.data;
    if(r.email!==identity.email||(policy.collection==='orders'&&r.clientUserId!==identity.uid)||(policy.collection==='quotes'&&!visible.includes(r.status)))deny();
    if(r.clientId!=null){if(!id(r.clientId))deny();clientIds.add(r.clientId);}
    else if(policy.collection==='orders')deny();
   }
   const ids=[...clientIds];if(ids.length){
    const linked=await tx.readMany(ids.map(x=>g.root+'/clients/'+x));
    if(linked.some(c=>c?.userId!==identity.uid||c.email!==identity.email))deny();
   }
  };
  if(data.afterId!==undefined){
   const anchor=await tx.read(path+'/'+data.afterId);
   if(!anchor||!(anchor[policy.orderBy] instanceof Date))deny();
   await checkClient([{id:data.afterId,data:anchor}]);
  }
  const rows=await tx.queryCollection(path,{filters,orderBy:policy.orderBy,limit:PAGE+1,truncate:true,...(data.afterId?{afterId:data.afterId}:{})});
  const page=rows.slice(0,PAGE);await checkClient(page);
  const result=page.map(row=>{
   if(policy.collection==='quoteRequests')return policy.client?projectClientBriefing(row):briefingProjection(row.data,row.id);
   if(policy.collection==='clients')return projectDirectoryClient(row);
   if(policy.finance)return projectFinanceOrder(row);
   if(policy.collection==='orders')return projectOrderRow(row,g.target);
   if(row.data.atelierId!==g.target||!id(row.data.requestId))closed();
   return {...projectQuote(row.data),id:row.id};
  });
  return {atelierId:g.target,rows:result,nextCursor:rows.length>PAGE?page.at(-1).id:null};
 }})).result;
}

/** Board pages contain at most ten orders and twenty stages per order, one snapshot. */
export async function dogstarProductionBoard({firestore,identity,data}){
 if(!id(data.atelierId)||Object.keys(data).some(k=>!['atelierId','afterId'].includes(k))||(data.afterId!==undefined&&!id(data.afterId)))invalid();
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'orders:read'),execute:async(tx,g)=>{
  const root=g.root+'/orders';
  if(data.afterId!==undefined){const anchor=await tx.read(root+'/'+data.afterId);if(!anchor||!(anchor.updatedAt instanceof Date))deny();}
  const rows=await tx.queryCollection(root,{orderBy:'updatedAt',limit:11,truncate:true,...(data.afterId?{afterId:data.afterId}:{})});
  const page=rows.slice(0,10);
  const result=await Promise.all(page.map(async row=>{
   const order=projectOrderRow(row,g.target);
   const terminal=['cancelled','refunded','completed','delivered'].includes(order.status);
   const stages=terminal?[]:await tx.queryCollection(root+'/'+row.id+'/productionStages',{limit:20});
   const ordinals=new Set();
   const projected=stages.map(({id:stageId,data:s})=>{
    if(!id(stageId)||s.atelierId!==g.target||s.orderId!==row.id||!Number.isSafeInteger(s.order)||s.order<0||ordinals.has(s.order)||!['pending','in_progress','waiting_approval','approved','completed','blocked'].includes(s.status))closed();
    ordinals.add(s.order);
    return {id:stageId,atelierId:g.target,orderId:row.id,...pick(s,['name','order','status','progress','progressWeight','requiresClientApproval']),pendingApprovalId:s.pendingApprovalId??null,notes:s.notes??null,assignedTo:s.assignedTo??null,deadline:s.deadline??null,character:order.character,clientName:order.clientName,expectedDeliveryDate:order.expectedDeliveryDate,priority:order.priority,orderStatus:order.status,orderProgress:order.progress};
   }).sort((a,b)=>a.order-b.order);
   return {id:row.id,order,stages:projected};
  }));
  return {atelierId:g.target,rows:result,nextCursor:rows.length>10?page.at(-1).id:null};
 }})).result;
}
