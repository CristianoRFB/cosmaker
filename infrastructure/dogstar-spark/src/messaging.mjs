import {createHash} from 'node:crypto';
import {authorizeDogstarClient,authorizeDogstarManager,id,exact,email,invalid,deny,closed,fail} from './order-access.mjs';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
const digest=(...parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const date=x=>x instanceof Date&&Number.isFinite(x.getTime());
const text=x=>typeof x==='string'&&x.length>0&&x.length<=2000;
const projection=(row,id)=>{if(!row||!['client','management'].includes(row.senderRole)||!text(row.text)||!date(row.createdAt))closed();return {id,senderRole:row.senderRole,text:row.text,createdAt:row.createdAt};};
const noteProjection=(row,id)=>{if(typeof row.type!=='string'||typeof row.title!=='string'||typeof row.message!=='string'||typeof row.read!=='boolean'||!date(row.createdAt))closed();return {id,type:row.type,title:row.title,message:row.message,read:row.read,createdAt:row.createdAt};};
// A conversation has exactly one verified linked order and one client. Legacy ambiguous
// conversation documents are not adopted. A client never supplies a recipient or sender.
export async function dogstarMessaging({firestore,identity,data,op,clock}){
 const client=op.startsWith('getClient')||op.startsWith('sendClient')||op.startsWith('readClient');
 const send=op.startsWith('send'),mark=op.startsWith('read'),notes=op.endsWith('Notifications')||mark;
 exact(data,['atelierId','orderId',...(send?['messageId','text']:mark?['notificationId']:['afterId'])]);
 if(!id(data.orderId)||(send&&(!uuid(data.messageId)||typeof data.text!=='string'||!text(data.text.trim())))||(mark&&!id(data.notificationId)))invalid();
 if(data.afterId!==undefined&&!id(data.afterId))invalid();
 const role=client?'client':'management';
 return (await firestore().transaction({authorize:tx=>client?authorizeDogstarClient(tx,identity,data.atelierId):authorizeDogstarManager(tx,identity,data.atelierId,send?'orders:manage':'orders:read'),execute:async(tx,g)=>{
  const order=await tx.read(g.root+'/orders/'+data.orderId);
  if(!order)fail('NOT_FOUND',404);
  if(order.quoteId!==data.orderId||!id(order.clientId)||!id(order.clientUserId)||!email(order.email))closed();
  const linked=await tx.read(g.root+'/clients/'+order.clientId);
  if(linked?.userId!==order.clientUserId||email(linked.email)!==email(order.email))closed();
  if(client&&(order.clientUserId!==identity.uid||email(order.email)!==identity.email))deny();
  if(notes){
   const path=g.root+'/notifications';
   if(mark){
    const n=await tx.read(path+'/'+data.notificationId);
    if(!n||n.userId!==identity.uid||n.orderId!==data.orderId)deny();
    if(n.read!==true)tx.update(path+'/'+data.notificationId,{read:true});
    return {id:data.notificationId,read:true};
   }
   if(data.afterId!==undefined){
    const anchor=await tx.read(path+'/'+data.afterId);
    if(!anchor||anchor.userId!==identity.uid||anchor.orderId!==data.orderId||!date(anchor.createdAt))deny();
   }
   const rows=await tx.queryCollection(path,{filters:[{fieldPath:'userId',value:identity.uid},{fieldPath:'orderId',value:data.orderId}],orderBy:'createdAt',limit:51,truncate:true,afterId:data.afterId});
   const page=rows.slice(0,50);
   return {notifications:page.map(r=>noteProjection(r.data,r.id)),nextCursor:rows.length>50?page.at(-1).id:null};
  }
  const path=g.root+'/conversations/'+data.orderId,conversation=await tx.read(path);
  if(conversation&&(conversation.schema!==1||conversation.orderId!==data.orderId||conversation.clientUserId!==order.clientUserId||conversation.atelierId!==g.target))closed();
  if(!send){
   if(!conversation){if(data.afterId!==undefined)deny();return {orderId:data.orderId,messages:[],hasMore:false,nextCursor:null};}
   if(data.afterId!==undefined){
    const anchor=await tx.read(path+'/messages/'+data.afterId);
    if(!anchor||!date(anchor.updatedAt))deny();
   }
   const rows=await tx.queryCollection(path+'/messages',{orderBy:'updatedAt',limit:51,truncate:true,afterId:data.afterId});
   const page=rows.slice(0,50);
   return {orderId:data.orderId,messages:page.map(r=>projection(r.data,r.id)).reverse(),hasMore:rows.length>50,nextCursor:rows.length>50?page.at(-1).id:null};
  }
  const messageId=data.messageId.toLowerCase(),body=data.text.trim(),mp=path+'/messages/'+messageId;
  const prior=await tx.read(mp);
  if(prior){
   if(prior.senderId!==identity.uid||prior.senderRole!==role||prior.text!==body)fail('SUBMISSION_CONFLICT',409);
   return projection(prior,messageId);
  }
  if(!['waiting_deposit','confirmed','waiting_materials','scheduled','modeling','in_production','fitting','adjustments','finishing','waiting_final_payment','ready_to_ship','shipped','delivered','paused'].includes(order.status))closed();
  let recipient=order.clientUserId;
  if(client){
   const atelier=await tx.read(g.root);recipient=atelier?.ownerId;
   if(!id(recipient)||recipient===identity.uid)closed();
   const [profile,member]=await tx.readMany(['users/'+recipient,g.root+'/members/'+recipient]);
   if(profile?.active!==true||profile.atelierId!==g.target||profile.accountType!=='atelier_member'||member?.active!==true||member.role!=='owner')closed();
  }
  const now=new Date(clock());if(!date(now))closed();
  const day=now.toISOString().slice(0,10);
  const rate=g.root+'/conversationLimits/'+digest(identity.uid),np=g.root+'/notifications/'+digest(data.orderId,messageId);
  const globalPath='dogstarMessagingBudgets/global',tenantPath=g.root+'/conversationLimits/tenant';
  const [counter,notification,globalBudget,tenantBudget]=await tx.readMany([rate,np,globalPath,tenantPath]);if(notification)closed();
  // Conservative lab ceilings; not proof of available shared Spark quota. Each new message
  // reserves one message + one notification atomically. Replays return before reservation.
  const month=day.slice(0,7);
  const reserve=(row,dailyLimit,monthlyLimit)=>{
   if(row&&(!/^\d{4}-\d{2}-\d{2}$/.test(row.day)||row.month!==row.day.slice(0,7)||row.day>day||
     !Number.isSafeInteger(row.daily)||row.daily<0||!Number.isSafeInteger(row.monthly)||row.monthly<row.daily))closed();
   const daily=row?.day===day?row.daily:0,monthly=row?.month===month?row.monthly:0;
   if(daily>=dailyLimit||monthly>=monthlyLimit)fail('RATE_LIMITED',429);
   return {day,month,daily:daily+1,monthly:monthly+1};
  };
  const nextGlobal=reserve(globalBudget,100,1000),nextTenant=reserve(tenantBudget,60,600);
  if(counter&&(!Number.isInteger(counter.count)||counter.count<0||typeof counter.day!=='string'||counter.day>day))closed();
  const count=counter?.day===day?counter.count:0;if(count>=30)fail('RATE_LIMITED',429);
  const total=conversation?.messageCount??0;
  if(!Number.isInteger(total)||total<0||total>=2000)closed();
  const row={senderId:identity.uid,senderRole:role,text:body,createdAt:now,updatedAt:now};
  if(conversation)tx.update(path,{messageCount:total+1,updatedAt:now});
  else tx.create(path,{schema:1,atelierId:g.target,orderId:data.orderId,clientUserId:order.clientUserId,messageCount:1,createdAt:now,updatedAt:now});
  tx.create(mp,row);
  if(counter)tx.update(rate,{day,count:count+1});else tx.create(rate,{day,count:1});
  if(globalBudget)tx.update(globalPath,nextGlobal);else tx.create(globalPath,nextGlobal);
  if(tenantBudget)tx.update(tenantPath,nextTenant);else tx.create(tenantPath,nextTenant);
  tx.create(np,{userId:recipient,orderId:data.orderId,type:'order_message',title:'Nova mensagem no pedido',message:'Há uma nova mensagem na conversa do pedido.',read:false,createdAt:now});
  return projection(row,messageId);
 }})).result;
}
