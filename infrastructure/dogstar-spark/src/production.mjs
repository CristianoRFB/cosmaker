/** Candidate production operations; no real payment or upload provider is invoked. */
import {defaultProductionStages,calculateWeightedProductionProgress,orderStatusForStage} from '../../../functions/src/orders/production-template.ts';
import {authorizeDogstarManager,authorizeDogstarClient,id,fail,invalid,closed,deny,exact,email} from './order-access.mjs';
import {privateApprovalPhoto} from './private-files.mjs';
import {pick,approvedSnapshot,projectItem} from './order-projection.mjs';
const uuid=()=>crypto.randomUUID();
const activeOrderStatuses=new Set(['confirmed','scheduled','modeling','in_production','fitting','adjustments','finishing','ready_to_ship','paused']);
const stageStatuses=new Set(['pending','in_progress','waiting_approval','approved','completed','blocked']);
const stamp=clock=>{const now=new Date(clock());if(!Number.isFinite(now.getTime()))fail('UNAVAILABLE',503);return now;};
const money=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
async function stagesOf(tx,path,target,orderId){
 const rows=await tx.queryCollection(path+'/productionStages');
 if(!rows.length)closed();
 const stages=rows.map(({id:stageId,data})=>({...data,id:stageId}));
 if(stages.some(s=>s.atelierId!==target||s.orderId!==orderId||!stageStatuses.has(s.status)||typeof s.name!=='string'||!Number.isSafeInteger(s.order)||s.order<0||!Number.isFinite(s.progress)||s.progress<0||s.progress>100||!Number.isFinite(s.progressWeight)||s.progressWeight<0)||new Set(stages.map(s=>s.order)).size!==stages.length)closed();
 return stages.sort((a,b)=>a.order-b.order);
}
const weighted=(stages,stageId,progress)=>calculateWeightedProductionProgress(stages.map(s=>({progress:s.id===stageId?progress:s.progress,progressWeight:s.progressWeight})));
function orderCheck(order,orderId){if(!order)fail('NOT_FOUND',404);if(order.quoteId!==orderId||!id(order.requestId)||!money(order.amountRemaining))closed();}
async function clientOrder(tx,g,identity,orderId){
 const path=g.root+'/orders/'+orderId,order=await tx.read(path);orderCheck(order,orderId);
 if(order.clientUserId!==identity.uid||email(order.email)!==identity.email||!id(order.clientId))deny();
 const client=await tx.read(g.root+'/clients/'+order.clientId);
 if(!client||client.userId!==identity.uid||email(client.email)!==identity.email)deny();
 return {path,order};
}
export async function confirmDogstarDeposit({firestore,identity,data,clock}){
 exact(data,['atelierId','orderId','method','reference']);if(!id(data.orderId)||!['pix','bank_transfer','cash','other'].includes(data.method))invalid();
 const reference=typeof data.reference==='string'?data.reference.trim():'';if(reference.length>120)invalid();
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'payments:write'),execute:async(tx,g)=>{
  const path=g.root+'/orders/'+data.orderId,pp=path+'/payments/deposit',order=await tx.read(path),payment=await tx.read(pp);
  orderCheck(order,data.orderId);
  const snapshot=approvedSnapshot(order.approvedQuoteSnapshot);
  if(snapshot.requestId!==order.requestId)closed();
  const amount=cents(payment?.amount),total=cents(snapshot.total),deposit=cents(snapshot.depositAmount);
  if(payment?.type!=='deposit'||amount<=0||amount!==deposit||amount>total||payment.gateway!=null||payment.gatewayPaymentId!=null)closed();
  if(order.status==='confirmed'&&payment.status==='paid'){
   if(payment.method!==data.method||(payment.reference??null)!==(reference||null)||cents(order.amountPaid)!==amount||cents(order.amountRemaining)!==total-amount)closed();
   return {orderId:data.orderId,status:'confirmed',alreadyConfirmed:true};
  }
  if(order.status!=='waiting_deposit'||payment.status!=='pending'||payment.paidAt!=null||cents(order.amountPaid)!==0||cents(order.amountRemaining)!==total)closed();
  const stagePaths=defaultProductionStages.map(s=>path+'/productionStages/'+s.id);
  const history=path+'/statusHistory/'+uuid(),audit='auditLogs/'+uuid(),existing=await tx.readMany([...stagePaths,history,audit]);
  if(existing.slice(0,stagePaths.length).some(s=>s!==null))closed();
  const now=stamp(clock);
  tx.update(pp,{status:'paid',method:data.method,reference:reference||null,confirmedBy:identity.uid,paidAt:now,updatedAt:now});
  tx.update(path,{status:'confirmed',amountPaid:amount/100,amountRemaining:(total-amount)/100,updatedAt:now});
  defaultProductionStages.forEach((s,i)=>tx.create(stagePaths[i],{...s,atelierId:g.target,orderId:data.orderId,status:'pending',progress:0},['createdAt','updatedAt']));
  tx.create(history,{status:'confirmed',actorId:identity.uid,source:'manual_deposit_confirmation'},['createdAt']);
  tx.create(audit,{actorId:identity.uid,atelierId:g.target,action:'payment.deposit_confirmed_manually',entity:'order',entityId:data.orderId,before:{orderStatus:order.status,paymentStatus:payment.status,amount:amount/100},after:{orderStatus:'confirmed',paymentStatus:'paid',method:data.method,reference:reference||null}},['timestamp']);
  return {orderId:data.orderId,status:'confirmed',alreadyConfirmed:false};
 }})).result;
}
// Only a manually reconciled receipt. Never calls a bank, Pix or payment provider.
const cents=v=>{if(typeof v!=='number'||!Number.isFinite(v)||v<0||!Number.isSafeInteger(Math.round(v*100))||Math.abs(v*100-Math.round(v*100))>0.00001)closed();return Math.round(v*100);};
export async function confirmDogstarFinalPayment({firestore,identity,data,clock}){
 exact(data,['atelierId','orderId','method','reference','expectedAmount']);
 if(!id(data.orderId)||!['pix','bank_transfer','cash','other'].includes(data.method)||typeof data.reference!=='string'||data.reference.trim().length<4||data.reference.trim().length>120||typeof data.expectedAmount!=='number'||!Number.isFinite(data.expectedAmount)||data.expectedAmount<=0||!Number.isSafeInteger(Math.round(data.expectedAmount*100))||Math.abs(data.expectedAmount*100-Math.round(data.expectedAmount*100))>0.00001)invalid();
 const reference=data.reference.trim(),expected=cents(data.expectedAmount);
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'payments:write'),execute:async(tx,g)=>{
  const path=g.root+'/orders/'+data.orderId,pp=path+'/payments/final',order=await tx.read(path);
  orderCheck(order,data.orderId);
  const snapshot=approvedSnapshot(order.approvedQuoteSnapshot);
  if(snapshot.requestId!==order.requestId)closed();
  const total=cents(snapshot.total),paid=cents(order.amountPaid),remaining=cents(order.amountRemaining);
  const records=await tx.queryCollection(path+'/payments',{limit:3});
  const final=records.find(r=>r.id==='final')?.data,deposit=records.find(r=>r.id==='deposit')?.data;
  if(records.some(r=>!['deposit','final'].includes(r.id)))closed();
  const depositCents=cents(snapshot.depositAmount);
  if(depositCents>0?(deposit?.type!=='deposit'||deposit.status!=='paid'||cents(deposit.amount)!==depositCents):Boolean(deposit))closed();
  if(final?.status==='paid'){
   if(final.type!=='final'||cents(final.amount)!==expected||final.method!==data.method||final.reference!==reference||paid!==total||remaining!==0||expected+depositCents!==total||!['ready_to_ship','shipped','delivered','completed'].includes(order.status))closed();
   return {orderId:data.orderId,status:order.status,alreadyConfirmed:true};
  }
  if(order.status!=='waiting_final_payment'||remaining<=0||expected!==remaining||paid!==depositCents||paid+remaining!==total||final&& (final.type!=='final'||final.status!=='pending'||cents(final.amount)!==remaining))closed();
  const stages=await stagesOf(tx,path,g.target,data.orderId),shipping=stages.find(s=>s.id==='stage-shipping');
  if(!shipping||shipping.status!=='pending'||shipping.progress!==0||stages.length!==defaultProductionStages.length||defaultProductionStages.some(s=>!stages.some(x=>x.id===s.id&&x.order===s.order))||stages.some(s=>s.order<shipping.order&&(!['completed','approved'].includes(s.status)||s.progress!==100)))closed();
  const history=path+'/statusHistory/'+uuid(),audit='auditLogs/'+uuid(),now=stamp(clock);
  await tx.readMany([pp,history,audit]);
  const values={type:'final',amount:remaining/100,status:'paid',method:data.method,reference,confirmedBy:identity.uid,paidAt:now,updatedAt:now,gateway:null,gatewayPaymentId:null};
  if(final)tx.update(pp,values);else tx.create(pp,values,['createdAt']);
  tx.update(path,{status:'ready_to_ship',amountPaid:total/100,amountRemaining:0,updatedAt:now});
  tx.create(history,{status:'ready_to_ship',actorId:identity.uid,source:'manual_final_payment_confirmation'},['createdAt']);
  tx.create(audit,{actorId:identity.uid,atelierId:g.target,action:'payment.final_confirmed_manually',entity:'order',entityId:data.orderId,before:{orderStatus:order.status,amountRemaining:remaining/100},after:{orderStatus:'ready_to_ship',amountRemaining:0,amount:remaining/100,method:data.method}},['timestamp']);
  return {orderId:data.orderId,status:'ready_to_ship',alreadyConfirmed:false};
 }})).result;
}
/** Manual lifecycle confirmation, not a carrier, bank or refund integration.
 * Unpaid, not-started cancellations only; paid cancellations need approved policy.
 * Fixed history receipt supports replay after a lost response. */
export async function transitionDogstarOrderLifecycle({firestore,identity,data,clock}){
 exact(data,['atelierId','orderId','action','expectedStatus','reference']);
 const {orderId,action,expectedStatus}=data;
 const next={cancel_unpaid:'cancelled',confirm_delivery:'delivered',complete:'completed'}[action];
 if(!id(orderId)||!['cancel_unpaid','confirm_delivery','complete'].includes(action)||typeof data.reference!=='string'||data.reference.trim().length<4||data.reference.trim().length>200||/[\u0000-\u001f\u007f]/.test(data.reference)||!(action==='cancel_unpaid'?['waiting_deposit','confirmed'].includes(expectedStatus):expectedStatus===(action==='confirm_delivery'?'shipped':'delivered')))invalid();
 const reference=data.reference.trim(),source='manual_order_'+action;
 return (await firestore().transaction({authorize:async tx=>{
  const g=await authorizeDogstarManager(tx,identity,data.atelierId,'orders:manage');
  if(action==='cancel_unpaid')await authorizeDogstarManager(tx,identity,data.atelierId,'payments:write');
  return g;
 },execute:async(tx,g)=>{
  const path=g.root+'/orders/'+orderId,history=path+'/statusHistory/lifecycle-'+next;
  const [order,prior]=await tx.readMany([path,history]);orderCheck(order,orderId);
  const snapshot=approvedSnapshot(order.approvedQuoteSnapshot);
  if(snapshot.requestId!==order.requestId)closed();
  const total=cents(snapshot.total),paid=cents(order.amountPaid),remaining=cents(order.amountRemaining);
  if(prior){
   if(prior.status!==next||prior.source!==source||prior.previousStatus!==expectedStatus||prior.reference!==reference||!(prior.createdAt instanceof Date)||!(order.status===next||(next==='delivered'&&order.status==='completed'))||remaining!==0||(next==='cancelled'?paid!==0:paid!==total))closed();
   return {orderId,status:order.status,alreadyApplied:true};
  }
  if(order.status!==expectedStatus)fail('CONFLICT',409);
  const records=await tx.queryCollection(path+'/payments',{limit:3});
  if(records.some(r=>!['deposit','final'].includes(r.id)))closed();
  const deposit=records.find(r=>r.id==='deposit')?.data,final=records.find(r=>r.id==='final')?.data,depositCents=cents(snapshot.depositAmount);
  if(action==='cancel_unpaid'){
   if(paid!==0||remaining!==total||order.progress!==0||final)closed();
   if(expectedStatus==='waiting_deposit'){
    if(depositCents<=0||deposit?.type!=='deposit'||deposit.status!=='pending'||cents(deposit.amount)!==depositCents||deposit.gateway!=null||deposit.gatewayPaymentId!=null||deposit.paidAt!=null)closed();
    if((await tx.queryCollection(path+'/productionStages',{limit:1,truncate:true})).length)closed();
   }else{
    if(depositCents!==0||deposit)closed();
    const stages=await stagesOf(tx,path,g.target,orderId);
    if(stages.length!==defaultProductionStages.length||defaultProductionStages.some(s=>!stages.some(x=>x.id===s.id&&x.order===s.order))||stages.some(s=>s.status!=='pending'||s.progress!==0||s.startedAt!=null||s.pendingApprovalId!=null))closed();
   }
   if((await tx.queryCollection(path+'/approvals',{limit:1,truncate:true})).length||(await tx.queryCollection(path+'/photos',{limit:1,truncate:true})).length)closed();
  }else{
   if(paid!==total||remaining!==0||order.progress!==100)closed();
   if(depositCents>0?(deposit?.type!=='deposit'||deposit.status!=='paid'||cents(deposit.amount)!==depositCents):Boolean(deposit))closed();
   const balance=total-depositCents;
   if(balance>0?(final?.type!=='final'||final.status!=='paid'||cents(final.amount)!==balance):Boolean(final))closed();
   const stages=await stagesOf(tx,path,g.target,orderId);
   if(stages.length!==defaultProductionStages.length||defaultProductionStages.some(s=>!stages.some(x=>x.id===s.id&&x.order===s.order))||stages.some(s=>!['completed','approved'].includes(s.status)||s.progress!==100||s.pendingApprovalId!=null))closed();
   if(action==='complete'){
    const delivered=await tx.read(path+'/statusHistory/lifecycle-delivered');
    if(delivered?.status!=='delivered'||delivered.source!=='manual_order_confirm_delivery'||!(delivered.createdAt instanceof Date))closed();
   }
  }
  const now=stamp(clock),audit='auditLogs/'+uuid();await tx.read(audit);
  if(action==='cancel_unpaid'&&deposit)tx.update(path+'/payments/deposit',{status:'cancelled',updatedAt:now,cancelledAt:now,cancelledBy:identity.uid});
  tx.update(path,{status:next,updatedAt:now,...(action==='cancel_unpaid'?{amountRemaining:0,cancelledAt:now}:action==='confirm_delivery'?{deliveredAt:now}:{completedAt:now})});
  tx.create(history,{status:next,previousStatus:expectedStatus,actorId:identity.uid,source,reference,createdAt:now});
  tx.create(audit,{actorId:identity.uid,atelierId:g.target,action:'order.'+action,entity:'order',entityId:orderId,before:{status:order.status,amountRemaining:remaining/100},after:{status:next,amountRemaining:action==='cancel_unpaid'?0:remaining/100}},['timestamp']);
  return {orderId,status:next,alreadyApplied:false};
 }})).result;
}
const validDeadline=v=>v===null||(typeof v==='string'&&/^20\d\d-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v);
const assigneeEligible=(m,p,target)=>m?.active===true&&p?.active===true&&p.accountType==='atelier_member'&&p.atelierId===target&&(['owner','admin'].includes(m.role)||(Array.isArray(m.permissions)&&m.permissions.includes('orders:manage')));
export async function getDogstarProductionAssignees({firestore,identity,data}){
 exact(data,['atelierId']);
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'orders:manage'),execute:async(tx,g)=>{
  // No unbounded scan or silently truncated selector.
  const members=await tx.queryCollection(g.root+'/members',{filters:[{fieldPath:'active',value:true}],limit:51,truncate:true});
  if(members.length>50||members.some(x=>!id(x.id)))closed();
  const profiles=await tx.readMany(members.map(x=>'users/'+x.id));
  return {atelierId:g.target,assignees:members.flatMap((m,i)=>assigneeEligible(m.data,profiles[i],g.target)?[{id:m.id,name:typeof profiles[i].name==='string'&&profiles[i].name.trim()?profiles[i].name.trim().slice(0,120):m.id}]:[]).sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id))};
 }})).result;
}
export async function planDogstarProductionStage({firestore,identity,data,clock}){
 exact(data,['atelierId','orderId','stageId','assignedTo','deadline','expectedAssignedTo','expectedDeadline']);
 const {orderId,stageId,assignedTo,deadline,expectedAssignedTo,expectedDeadline}=data;
 if(!id(orderId)||!id(stageId)||!(assignedTo===null||id(assignedTo))||!(expectedAssignedTo===null||id(expectedAssignedTo))||!validDeadline(deadline)||!validDeadline(expectedDeadline))invalid();
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'orders:manage'),execute:async(tx,g)=>{
  const path=g.root+'/orders/'+orderId,sp=path+'/productionStages/'+stageId;
  const [order,stage]=await tx.readMany([path,sp]);orderCheck(order,orderId);
  if(!activeOrderStatuses.has(order.status)||!stage||stage.atelierId!==g.target||stage.orderId!==orderId||!['pending','in_progress','blocked'].includes(stage.status))closed();
  if(assignedTo!==null){
   const [member,profile]=await tx.readMany([g.root+'/members/'+assignedTo,'users/'+assignedTo]);
   if(!assigneeEligible(member,profile,g.target))deny();
  }
  const oldAssigned=stage.assignedTo??null,oldDeadline=stage.deadline??null;
  if(!(oldAssigned===null||id(oldAssigned))||!validDeadline(oldDeadline))closed();
  if(oldAssigned===assignedTo&&oldDeadline===deadline)return {orderId,stageId,assignedTo,deadline,changed:false};
  if(oldAssigned!==expectedAssignedTo||oldDeadline!==expectedDeadline)fail('CONFLICT',409);
  const now=stamp(clock),update=sp+'/updates/'+uuid(),audit='auditLogs/'+uuid();
  await tx.readMany([update,audit]);
  const before={assignedTo:oldAssigned,deadline:oldDeadline},after={assignedTo,deadline};
  tx.update(sp,{...after,updatedAt:now});tx.update(path,{updatedAt:now});
  tx.create(update,{actorId:identity.uid,action:'plan',before,after,createdAt:now});
  tx.create(audit,{actorId:identity.uid,atelierId:g.target,action:'production.stage_plan',entity:'order',entityId:orderId,before:{stageId,...before},after:{stageId,...after}},['timestamp']);
  return {orderId,stageId,...after,changed:true};
 }})).result;
}

export async function updateDogstarProductionStage({firestore,identity,data,clock,privateApprovalRequired=false}){
 exact(data,['atelierId','orderId','stageId','action','progress','note']);const {orderId,stageId,action}=data;
 if(!id(orderId)||!id(stageId)||!['start','progress','complete','block'].includes(action))invalid();
 const note=typeof data.note==='string'?data.note.trim():'',progress=data.progress===undefined?undefined:Number(data.progress);
 if(note.length>600||(action==='block'&&note.length<4)||(action==='progress'&&(!Number.isInteger(progress)||progress<1||progress>99)))invalid();
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'orders:manage'),execute:async(tx,g)=>{
  const path=g.root+'/orders/'+orderId,sp=path+'/productionStages/'+stageId,order=await tx.read(path);
  orderCheck(order,orderId);if(!activeOrderStatuses.has(order.status))closed();
  const stages=await stagesOf(tx,path,g.target,orderId),current=stages.find(s=>s.id===stageId);if(!current)fail('NOT_FOUND',404);
  if(action==='start'){
   if(!['pending','blocked'].includes(current.status)||stages.some(s=>s.order<current.order&&!['completed','approved'].includes(s.status)))closed();
   if(stageId==='stage-shipping'&&order.amountRemaining>0)closed();
  }else if(current.status!=='in_progress')closed();
  // Strict monotonic progress: competing stale/lower updates cannot silently overwrite a higher value.
  if(action==='progress'&&progress<current.progress)closed();
  if(action==='progress'&&progress===current.progress&&(!note||note===current.notes))return {orderId,stageId,status:order.status,progress:order.progress};
  const now=stamp(clock);
  let stageStatus=current.status,stageProgress=current.progress,orderStatus=order.status,approvalId=null,approvalPath,event,notification,reviewPhotos;
  if(action==='start'){stageStatus='in_progress';orderStatus=orderStatusForStage(stageId,'start');}
  if(action==='progress')stageProgress=progress;
  if(action==='block'){stageStatus='blocked';orderStatus='paused';}
  if(action==='complete'){
   stageProgress=100;
   if(current.requiresClientApproval===true){
    const photos=await tx.queryCollection(path+'/photos',{filters:[{fieldPath:'stageId',value:stageId},{fieldPath:'visibleToClient',value:true},{fieldPath:'uploadStatus',value:'ready'}],limit:privateApprovalRequired?50:1,truncate:!privateApprovalRequired});
    if(!photos.length||photos.some(x=>x.data.atelierId!==g.target||x.data.orderId!==orderId))closed();
    if(privateApprovalRequired){
     const manifests=await tx.readMany(photos.map(x=>g.root+'/privateFileManifests/'+x.id));
     reviewPhotos=photos.map((x,i)=>privateApprovalPhoto(x.data,manifests[i],{tenant:g.target,orderId,stageId,photoId:x.id})).filter(Boolean);
     if(!reviewPhotos.length)closed();
    }
    if(current.pendingApprovalId)closed();
    stageStatus='waiting_approval';approvalId=uuid();approvalPath=path+'/approvals/'+approvalId;event=approvalPath+'/events/'+uuid();
    if(id(order.clientUserId))notification=g.root+'/notifications/'+uuid();
   }else{stageStatus='completed';orderStatus=stageId==='stage-finishing'&&order.amountRemaining===0?'ready_to_ship':orderStatusForStage(stageId,'complete');}
  }
  const update=sp+'/updates/'+uuid(),history=path+'/statusHistory/'+uuid(),audit='auditLogs/'+uuid();
  await tx.readMany([update,history,audit,...(approvalPath?[approvalPath,event]:[]),...(notification?[notification]:[])]);
  const resultProgress=weighted(stages,stageId,stageProgress);
  if(approvalPath){
   tx.create(approvalPath,{atelierId:g.target,orderId,stageId,stageName:current.name,clientId:order.clientId??null,status:'pending',requestedBy:identity.uid,requestedAt:now,comment:note||null,...(reviewPhotos?{reviewPhotos}:{})});
   tx.create(event,{actorId:identity.uid,action:'requested',comment:note||null,createdAt:now});
   if(notification)tx.create(notification,{userId:order.clientUserId,type:'approval_required',title:'Aprovação de etapa necessária',message:'A etapa '+current.name+' do projeto '+String(order.character)+' aguarda sua aprovação.',orderId,createdAt:now,read:false});
  }
  tx.update(sp,{status:stageStatus,progress:stageProgress,...(note?{notes:note}:{}),...(action==='start'&&!current.startedAt?{startedAt:now}:{}),...(action==='complete'&&stageStatus==='completed'?{completedAt:now}:{}),...(approvalId?{pendingApprovalId:approvalId}:{}),updatedAt:now});
  tx.update(path,{status:orderStatus,progress:resultProgress,updatedAt:now});
  tx.create(update,{actorId:identity.uid,action,before:{status:current.status,progress:current.progress},after:{status:stageStatus,progress:stageProgress},note:note||null,createdAt:now});
  if(orderStatus!==order.status)tx.create(history,{status:orderStatus,actorId:identity.uid,source:'production_stage_'+action,createdAt:now});
  tx.create(audit,{actorId:identity.uid,atelierId:g.target,action:'production.stage_'+action,entity:'order',entityId:orderId,before:{stageId,status:current.status,progress:current.progress,orderStatus:order.status},after:{stageId,status:stageStatus,progress:stageProgress,orderStatus}},['timestamp']);
  return {orderId,stageId,status:orderStatus,progress:resultProgress};
 }})).result;
}
/** Migrate a pending legacy approval without inventing a review or changing its decision. */
export async function prepareDogstarPrivateApproval({firestore,identity,data,clock}){
 exact(data,['atelierId','orderId','approvalId']);const {orderId,approvalId}=data;
 if(!id(orderId)||!id(approvalId))invalid();
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'orders:manage'),execute:async(tx,g)=>{
  const path=g.root+'/orders/'+orderId,ap=path+'/approvals/'+approvalId;
  const [order,approval]=await tx.readMany([path,ap]);orderCheck(order,orderId);
  if(!approval)fail('NOT_FOUND',404);
  if(!activeOrderStatuses.has(order.status)||approval.status!=='pending'||approval.atelierId!==g.target||approval.orderId!==orderId||!id(order.clientId)||!id(order.clientUserId)||approval.clientId!==order.clientId||!id(approval.stageId)||approval.respondedBy!=null||approval.respondedAt!=null||approval.reviewedPhotoId!=null||approval.reviewedPhotoSha256!=null)closed();
  const stageId=approval.stageId,stage=await tx.read(path+'/productionStages/'+stageId),client=await tx.read(g.root+'/clients/'+order.clientId);
  if(!stage||stage.atelierId!==g.target||stage.orderId!==orderId||stage.status!=='waiting_approval'||stage.requiresClientApproval!==true||stage.pendingApprovalId!==approvalId||!client||client.userId!==order.clientUserId||!email(order.email)||email(client.email)!==email(order.email))closed();
  if(approval.reviewPhotos!==undefined){
   // Never rebind an existing snapshot, even if the caller retries after a lost response.
   if(!Array.isArray(approval.reviewPhotos)||!approval.reviewPhotos.length||approval.reviewPhotos.length>50||new Set(approval.reviewPhotos.map(x=>x?.photoId)).size!==approval.reviewPhotos.length||approval.reviewPhotos.some(x=>!id(x?.photoId)||typeof x.sha256!=='string'||! /^[a-f0-9]{64}$/.test(x.sha256)))closed();
   return {orderId,approvalId,status:'pending',photoCount:approval.reviewPhotos.length,alreadyPrepared:true};
  }
  const photos=await tx.queryCollection(path+'/photos',{filters:[{fieldPath:'stageId',value:stageId},{fieldPath:'visibleToClient',value:true},{fieldPath:'uploadStatus',value:'ready'}],limit:50});
  if(!photos.length||photos.some(x=>x.data.atelierId!==g.target||x.data.orderId!==orderId))closed();
  const manifests=await tx.readMany(photos.map(x=>g.root+'/privateFileManifests/'+x.id));
  const reviewPhotos=photos.map((x,i)=>privateApprovalPhoto(x.data,manifests[i],{tenant:g.target,orderId,stageId,photoId:x.id})).filter(Boolean).sort((a,b)=>a.photoId.localeCompare(b.photoId));
  if(!reviewPhotos.length)closed();
  const event=ap+'/events/'+uuid(),audit='auditLogs/'+uuid(),now=stamp(clock);
  await tx.readMany([event,audit]);
  tx.update(ap,{reviewPhotos,privateReviewPreparedAt:now,privateReviewPreparedBy:identity.uid});
  tx.create(event,{actorId:identity.uid,action:'private_review_prepared',createdAt:now,photoCount:reviewPhotos.length});
  tx.create(audit,{actorId:identity.uid,atelierId:g.target,action:'production.private_review_prepared',entity:'order',entityId:orderId,before:{approvalId,status:'pending'},after:{approvalId,status:'pending',photoCount:reviewPhotos.length}},['timestamp']);
  return {orderId,approvalId,status:'pending',photoCount:reviewPhotos.length,alreadyPrepared:false};
 }})).result;
}

export async function respondDogstarProductionApproval({firestore,identity,data,clock,privateApprovalRequired=false,reviewClock=clock,reviewMaxAgeMs}){
 exact(data,['atelierId','orderId','approvalId','decision','comment','photoId','photoSha256']);const {orderId,approvalId,decision,photoId,photoSha256}=data;
 if(privateApprovalRequired&&(!id(photoId)||typeof photoSha256!=='string'||! /^[a-f0-9]{64}$/.test(photoSha256)))invalid();
 if(!privateApprovalRequired&&(photoId!==undefined||photoSha256!==undefined))fail('UNAVAILABLE',503);
 if(!id(orderId)||!id(approvalId)||!['approved','changes_requested'].includes(decision))invalid();
 const comment=typeof data.comment==='string'?data.comment.trim():'';if(comment.length>1000||(decision==='changes_requested'&&comment.length<5))invalid();
 return (await firestore().transaction({authorize:tx=>authorizeDogstarClient(tx,identity,data.atelierId),execute:async(tx,g)=>{
  const {path,order}=await clientOrder(tx,g,identity,orderId);
  const ap=path+'/approvals/'+approvalId,approval=await tx.read(ap);if(!approval)fail('NOT_FOUND',404);
  if(approval.atelierId!==g.target||approval.orderId!==orderId||approval.clientId!==order.clientId||!id(approval.stageId))deny();
  if(approval.status===decision&&approval.respondedBy===identity.uid&&approval.responseComment===(comment||null)&&(!privateApprovalRequired||(approval.reviewedPhotoId===photoId&&approval.reviewedPhotoSha256===photoSha256)))return {orderId,approvalId,status:decision,progress:order.progress};
  if(approval.status!=='pending'||!activeOrderStatuses.has(order.status))closed();
  const stageId=approval.stageId,sp=path+'/productionStages/'+stageId,stages=await stagesOf(tx,path,g.target,orderId),current=stages.find(s=>s.id===stageId);
  if(!current||current.status!=='waiting_approval'||current.pendingApprovalId!==approvalId)closed();
  if(privateApprovalRequired){
   if(!Array.isArray(approval.reviewPhotos)||!approval.reviewPhotos.some(x=>x.photoId===photoId&&x.sha256===photoSha256))closed();
   const [metadata,manifest,receipt]=await tx.readMany([path+'/photos/'+photoId,g.root+'/privateFileManifests/'+photoId,ap+'/reviewReceipts/'+photoId]);
   const eligible=privateApprovalPhoto(metadata,manifest,{tenant:g.target,orderId,stageId,photoId}),nowMs=reviewClock();
   if(!eligible||eligible.sha256!==photoSha256||receipt?.actorId!==identity.uid||receipt.approvalId!==approvalId||receipt.photoId!==photoId||receipt.sha256!==photoSha256||!Number.isSafeInteger(receipt.reviewedMs)||!Number.isSafeInteger(nowMs)||!Number.isSafeInteger(reviewMaxAgeMs)||reviewMaxAgeMs<1||receipt.reviewedMs>nowMs||nowMs-receipt.reviewedMs>reviewMaxAgeMs)closed();
  }
  const now=stamp(clock),accepted=decision==='approved',stageStatus=accepted?'completed':'in_progress',stageProgress=accepted?100:50,orderStatus=accepted?order.status:'adjustments',progress=weighted(stages,stageId,stageProgress);
  const event=ap+'/events/'+uuid(),history=path+'/statusHistory/'+uuid(),audit='auditLogs/'+uuid();await tx.readMany([event,history,audit]);
  tx.update(ap,{status:decision,respondedBy:identity.uid,responseComment:comment||null,respondedAt:now,...(privateApprovalRequired?{reviewedPhotoId:photoId,reviewedPhotoSha256:photoSha256}:{})});
  tx.create(event,{actorId:identity.uid,action:decision,comment:comment||null,createdAt:now,...(privateApprovalRequired?{photoId,photoSha256}:{})});
  tx.update(sp,{status:stageStatus,progress:stageProgress,pendingApprovalId:null,...(accepted?{completedAt:now}:{notes:comment}),updatedAt:now});
  tx.update(path,{status:orderStatus,progress,updatedAt:now});
  tx.create(history,{status:orderStatus,actorId:identity.uid,source:accepted?'client_approved_production_stage':'client_requested_production_adjustment',createdAt:now});
  tx.create(audit,{actorId:identity.uid,atelierId:g.target,action:accepted?'production.client_approved_stage':'production.client_requested_adjustment',entity:'order',entityId:orderId,before:{approvalStatus:approval.status,stageStatus:current.status,orderStatus:order.status},after:{approvalStatus:decision,stageStatus,orderStatus,comment:comment||null}},['timestamp']);
  return {orderId,approvalId,status:decision,progress};
 }})).result;
}
export async function getDogstarOrderTracking({firestore,identity,data}){
 exact(data,['atelierId','orderId']);if(!id(data.orderId))invalid();
 return (await firestore().transaction({authorize:tx=>authorizeDogstarClient(tx,identity,data.atelierId),execute:async(tx,g)=>{
  const {path,order}=await clientOrder(tx,g,identity,data.orderId);
  const [stages,history,approvals]=await Promise.all([tx.queryCollection(path+'/productionStages'),tx.queryCollection(path+'/statusHistory'),tx.queryCollection(path+'/approvals')]);
  const project=(rows,fields)=>rows.map(x=>({...pick(x.data,fields),id:x.id}));
  return {order:{...pick(order,['quoteId','requestId','character','status','progress','expectedDeliveryDate','createdAt','updatedAt']),id:data.orderId,atelierId:g.target},stages:project(stages,['name','order','status','progress','progressWeight','requiresClientApproval','pendingApprovalId','updatedAt']).sort((a,b)=>a.order-b.order),history:project(history,['status','source','createdAt']).sort((a,b)=>Number(a.createdAt)-Number(b.createdAt)),approvals:project(approvals,['stageId','stageName','status','requestedAt','respondedAt','responseComment'])};
 }})).result;
}

/** Full client-facing record. Never return internal team notes, actor IDs or provider data.
 * The bounded reads are performed inside the same authorized Firestore transaction.
 */
export async function getDogstarClientOrderRecord(options){return getDogstarOrderRecord(options,false);}
export async function getDogstarManagementOrderRecord(options){return getDogstarOrderRecord(options,true);}
async function getDogstarOrderRecord({firestore,identity,data},management){
 exact(data,['atelierId','orderId']);if(!id(data.orderId))invalid();
 return (await firestore().transaction({authorize:tx=>management?authorizeDogstarManager(tx,identity,data.atelierId,'orders:read'):authorizeDogstarClient(tx,identity,data.atelierId),execute:async(tx,g)=>{
  const path=g.root+'/orders/'+data.orderId;
  const order=management?await tx.read(path):(await clientOrder(tx,g,identity,data.orderId)).order;
  orderCheck(order,data.orderId);
  let paymentsRestricted=false;
  if(management&&!['owner','admin'].includes(g.role)){
   const member=await tx.read(g.root+'/members/'+identity.uid);
   paymentsRestricted=!Array.isArray(member?.permissions)||!member.permissions.includes('finance:read');
  }
  const snapshot=approvedSnapshot(order.approvedQuoteSnapshot);
  if(snapshot.requestId!==order.requestId)closed();
  const [items,files,history,measurements,stages,photos,approvals,payments]=await Promise.all([
    tx.queryCollection(path+'/items'),tx.queryCollection(path+'/files'),tx.queryCollection(path+'/statusHistory'),tx.queryCollection(path+'/measurementSnapshot'),
    tx.queryCollection(path+'/productionStages'),tx.queryCollection(path+'/photos',management?{}:{filters:[{fieldPath:'visibleToClient',value:true},{fieldPath:'uploadStatus',value:'ready'}]}),
    tx.queryCollection(path+'/approvals'),paymentsRestricted?Promise.resolve([]):tx.queryCollection(path+'/payments')
  ]);
  const project=(rows,fields)=>rows.map(x=>({...pick(x.data,fields),id:x.id}));
  const scope={atelierId:g.target,orderId:data.orderId};
  const stageRows=stages.map(({id:stageId,data:s})=>{
   if(s.atelierId!==g.target||s.orderId!==data.orderId)closed();
   return {...pick(s,['name','order','status','progress','progressWeight','requiresClientApproval','pendingApprovalId','updatedAt',...(management?['notes','assignedTo','deadline']:[])]),id:stageId,...scope};
  }).sort((a,b)=>a.order-b.order);
  const knownStages=new Set(stageRows.map(s=>s.id));
  const photoRows=photos.map(({id:photoId,data:r})=>{
   if(r.atelierId!==g.target||r.orderId!==data.orderId||!knownStages.has(r.stageId)||r.storagePath!==path+'/production/'+photoId||typeof r.visibleToClient!=='boolean'||!['pending','ready','rejected'].includes(r.uploadStatus)||(!management&&(r.visibleToClient!==true||r.uploadStatus!=='ready')))closed();
   const privateReady=r.uploadStatus==='ready'&&r.transport==='private-rtdb-v1'&&typeof r.sha256==='string'&&/^[a-f0-9]{64}$/.test(r.sha256)&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[0-9a-f]{12}$/i.test(photoId);
   return {...pick(r,['stageId','storagePath','caption','originalName','contentType','size','visibleToClient','uploadStatus','createdAt',...(management?['uploadedBy']:[])]),size:r.size??0,id:photoId,...scope,...(privateReady?{sha256:r.sha256,transport:'private-rtdb-v1'}:r.uploadStatus==='ready'?{transport:'unavailable'}:{})};
  }).sort((a,b)=>Number(a.createdAt)-Number(b.createdAt)||a.id.localeCompare(b.id));
  const approvalRows=approvals.map(({id:approvalId,data:a})=>{
   if(a.atelierId!==g.target||a.orderId!==data.orderId||a.clientId!==order.clientId||!knownStages.has(a.stageId))closed();
   const reviewPhotos=a.reviewPhotos;
   if(reviewPhotos!==undefined&&(!Array.isArray(reviewPhotos)||reviewPhotos.length<1||reviewPhotos.length>50||reviewPhotos.some(x=>!id(x?.photoId)||typeof x.sha256!=='string'||! /^[a-f0-9]{64}$/.test(x.sha256))||new Set(reviewPhotos.map(x=>x.photoId)).size!==reviewPhotos.length))closed();
   return {...pick(a,['stageId','stageName','clientId','status','requestedAt','respondedAt','responseComment',...(management?['respondedBy']:[])]),id:approvalId,...scope,...(reviewPhotos?{reviewPhotos:reviewPhotos.map(x=>({photoId:x.photoId,sha256:x.sha256}))}:{})};
  }).sort((a,b)=>Number(a.requestedAt)-Number(b.requestedAt)||a.id.localeCompare(b.id));
  const fileRows=files.map(({id:fileId,data:f})=>{
   if(f.storagePath!==g.root+'/quoteRequests/'+order.requestId+'/references/'+fileId)closed();
   return {...pick(f,['storagePath','originalName','contentType','size','source','createdAt']),id:fileId};
  });
  return {...(management?{paymentsRestricted}:{}),order:{...pick(order,['quoteId','requestId','clientId','clientName','email','character','franchise','category','description','status','priority','progress','amountPaid','amountRemaining','expectedDeliveryDate','createdAt','updatedAt']),id:data.orderId,atelierId:g.target,approvedQuoteSnapshot:pick(snapshot,['total','depositAmount','depositPercentage','expectedStartDate','expectedCompletionDate'])},
   items:items.map(x=>({...projectItem(x.data),id:x.id})),files:fileRows,
   history:project(history,['status','source','createdAt',...(management?['actorId']:[])]).sort((a,b)=>Number(a.createdAt)-Number(b.createdAt)||a.id.localeCompare(b.id)),
   measurements:project(measurements,['type','label','value','unit','capturedAt',...(management?['notes','profileName','sourceProfileId','sourceMeasurementId']:[])]),productionStages:stageRows,productionPhotos:photoRows,approvals:approvalRows,
   payments:project(payments,['type','amount','status','dueDate','paidAt','createdAt',...(management?['method','reference']:[])])};
 }})).result;
}
