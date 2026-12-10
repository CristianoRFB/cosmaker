/** Existing client records and team grants only. No authentication account creation or identity relinking. */
import {authorizeDogstarManager,id,invalid,deny,closed,exact,fail} from './order-access.mjs';
const stamp=clock=>{const now=new Date(clock());if(!Number.isFinite(now.getTime()))fail('UNAVAILABLE',503);return now;};
const validName=v=>typeof v==='string'&&v.trim().length>=1&&v.trim().length<=120&&!/[\u0000-\u001f\u007f]/.test(v);
export function directoryClient(rowId,c,detail=false){
 if(!id(rowId)||typeof c.name!=='string'||c.name.length>200||typeof c.email!=='string'||c.email.length>320||!c.email.includes('@')||!(c.updatedAt instanceof Date)||!Number.isFinite(c.updatedAt.getTime()))closed();
 if(c.managementName!==undefined&&!validName(c.managementName))closed();
 return {id:rowId,name:c.managementName??c.name,email:c.email,updatedAt:c.updatedAt,...(detail?{originalName:c.name,phone:typeof c.phone==='string'&&c.phone.length<=40?c.phone:null}:{})};
}
export async function getManagementClient({firestore,identity,data}){
 exact(data,['atelierId','clientId']);if(!id(data.clientId))invalid();
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'clients:read'),execute:async(tx,g)=>{
  const c=await tx.read(g.root+'/clients/'+data.clientId);if(!c)fail('NOT_FOUND',404);
  return {atelierId:g.target,client:directoryClient(data.clientId,c,true)};
 }})).result;
}
export async function updateManagementClientName({firestore,identity,data,clock}){
 exact(data,['atelierId','clientId','expectedName','name']);
 if(!id(data.clientId)||!validName(data.name)||typeof data.expectedName!=='string'||data.expectedName.length>200)invalid();
 const name=data.name.trim();
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'clients:write'),execute:async(tx,g)=>{
  const path=g.root+'/clients/'+data.clientId,c=await tx.read(path);if(!c)fail('NOT_FOUND',404);
  const current=directoryClient(data.clientId,c);if(!id(c.userId))closed();
  if(current.name===name)return {clientId:data.clientId,name,changed:false};
  if(current.name!==data.expectedName)fail('CONFLICT',409);
  const audit='auditLogs/'+crypto.randomUUID(),now=stamp(clock);await tx.read(audit);
  // The source name, contact/identity and immutable order snapshots are not rewritten.
  tx.update(path,{managementName:name,updatedAt:now});
  tx.create(audit,{actorId:identity.uid,atelierId:g.target,action:'client.management_name_updated',entity:'client',entityId:data.clientId,changedFields:['managementName']},['timestamp']);
  return {clientId:data.clientId,name,changed:true};
 }})).result;
}
const editable=new Set(['clients:read','clients:write','quotes:read','quotes:write','orders:read','orders:manage','finance:read','payments:write','team:read']);
const roles=new Set(['owner','admin','cosmaker','assistant','finance','member']);
const permissionArray=v=>Array.isArray(v)&&v.length<=40&&new Set(v).size===v.length&&v.every(x=>typeof x==='string'&&/^[a-z]+:[a-z]+$/.test(x));
const same=(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
const linked=(m,p,target)=>m?.active===true&&p?.active===true&&p.accountType==='atelier_member'&&p.atelierId===target;
const manageable=(m,uid,actor)=>uid!==actor&&!['owner','admin'].includes(m.role)&&!m.permissions.some(x=>['team:manage','atelier:settings'].includes(x));
export async function listManagementTeam({firestore,identity,data}){
 exact(data,['atelierId']);
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'team:read'),execute:async(tx,g)=>{
  const members=await tx.queryCollection(g.root+'/members',{filters:[{fieldPath:'active',value:true}],limit:51,truncate:true});
  if(members.length>50||members.some(x=>!id(x.id)))closed();
  const profiles=await tx.readMany(members.map(x=>'users/'+x.id));
  const rows=members.flatMap(({id:uid,data:m},i)=>{
   const p=profiles[i];if(!linked(m,p,g.target))return [];
   if(!roles.has(m.role)||!permissionArray(m.permissions))closed();
   return [{id:uid,name:typeof p.name==='string'&&p.name.trim()?p.name.trim().slice(0,120):uid,role:m.role,permissions:m.permissions,canEdit:g.role==='owner'&&manageable(m,uid,identity.uid)}];
  });
  return {atelierId:g.target,rows,excludedCount:members.length-rows.length};
 }})).result;
}
export async function updateManagementMemberPermissions({firestore,identity,data,clock}){
 exact(data,['atelierId','memberId','expectedPermissions','permissions']);
 if(!id(data.memberId)||!permissionArray(data.expectedPermissions)||!permissionArray(data.permissions)||data.permissions.some(x=>!editable.has(x)))invalid();
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'team:manage'),execute:async(tx,g)=>{
  if(g.role!=='owner'||data.memberId===identity.uid)deny();
  const path=g.root+'/members/'+data.memberId;
  const [m,p]=await tx.readMany([path,'users/'+data.memberId]);
  if(!linked(m,p,g.target)||!roles.has(m.role)||!permissionArray(m.permissions)||!manageable(m,data.memberId,identity.uid))deny();
  // Existing permissions outside the operational editor remain untouched.
  const next=[...new Set([...m.permissions.filter(x=>!editable.has(x)),...data.permissions])].sort();
  if(!permissionArray(next))closed();
  if(same(m.permissions,next))return {memberId:data.memberId,permissions:next,changed:false};
  if(!same(m.permissions,data.expectedPermissions))fail('CONFLICT',409);
  const audit='auditLogs/'+crypto.randomUUID(),now=stamp(clock);await tx.read(audit);
  tx.update(path,{permissions:next,updatedAt:now});
  tx.create(audit,{actorId:identity.uid,atelierId:g.target,action:'team.operational_permissions_updated',entity:'member',entityId:data.memberId,before:{permissions:m.permissions},after:{permissions:next}},['timestamp']);
  return {memberId:data.memberId,permissions:next,changed:true};
 }})).result;
}
