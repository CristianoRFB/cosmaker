/** Default-off Dogstar attachment gateway. No caller-supplied storage paths or IAM authority.
 * This module is a candidate, not a deployed route. Only isolated RTDB factory is wired.
 */
import {authorizeDogstarManager,authorizeDogstarClient,id,fail,invalid,deny,email,exact} from './order-access.mjs';
import {CHUNK_BYTES,MAX_FILE_BYTES,chunkSize,digest,hashValid,readChunkBody,assemble} from './private-chunks.mjs';
import {imageType,validateImageEnvelope} from './image-envelope.mjs';
const conflict=()=>fail('FILE_STATE_CONFLICT',409);
const quota=()=>fail('FILE_QUOTA_EXCEEDED',429);
const unavailable=()=>fail('FILE_STORE_UNAVAILABLE',503);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const storageCost=(size,count)=>Math.ceil(size/3)*4+count*1024;
// Worst-case bounded RTDB JSON (1.5 MB) plus headroom for protocol/TLS per request.
const trafficCost=(count)=>count*1600000;
const same=(a,b)=>a&&b&&['kind','parent','file','size','sha256','contentType','count','owner','createdMs','expiresMs','reservedBytes'].every(k=>a[k]===b[k]);
const limitFields=['globalBytes','tenantBytes','globalObjects','tenantObjects','globalDailyBytes','tenantDailyBytes','globalMonthlyBytes','tenantMonthlyBytes','pendingTtlMs','receiptMaxAgeMs'];
function validateLimits(l){
 if(!l||limitFields.some(k=>!integer(l[k],1,1073741824))||l.tenantBytes>l.globalBytes||l.tenantObjects>l.globalObjects||l.tenantDailyBytes>l.globalDailyBytes||l.tenantMonthlyBytes>l.globalMonthlyBytes||l.globalBytes>256*1024*1024||l.globalDailyBytes>512*1024*1024||l.pendingTtlMs>604800000||l.receiptMaxAgeMs>604800000)unavailable();
 return Object.freeze(Object.fromEntries(limitFields.map(k=>[k,l[k]])));
}
function manifest(m,scope,metadata){
 if(!m||m.kind!==scope.kind||m.parent!==scope.parent||m.file!==scope.file||!integer(m.size,1,MAX_FILE_BYTES)||m.count!==Math.ceil(m.size/CHUNK_BYTES)||!hashValid(m.sha256)||!imageType(m.contentType)||m.contentType!==metadata.contentType||!integer(m.createdMs,0,Number.MAX_SAFE_INTEGER)||!integer(m.expiresMs,m.createdMs+1,Number.MAX_SAFE_INTEGER)||m.reservedBytes!==storageCost(m.size,m.count)||typeof m.owner!=='string'||!['pending','ready','discarding','discarded'].includes(m.status))conflict();
 return m;
}
/** Transaction-scoped readiness: no legacy metadata-only photo is eligible. */
export function privateApprovalPhoto(metadata,m,{tenant,orderId,stageId,photoId}){
 if(!uuid(photoId)||!metadata||metadata.atelierId!==tenant||metadata.orderId!==orderId||metadata.stageId!==stageId||metadata.visibleToClient!==true||metadata.uploadStatus!=='ready'||metadata.transport!=='private-rtdb-v1'||metadata.storagePath!=='ateliers/'+tenant+'/orders/'+orderId+'/production/'+photoId||!id(metadata.uploadedBy))return null;
 try{manifest(m,{kind:'photo',parent:orderId,file:photoId},metadata);}catch(e){if(e?.code==='FILE_STATE_CONFLICT')return null;throw e;}
 if(m.status!=='ready'||m.owner!==metadata.uploadedBy||m.size!==metadata.size||m.sha256!==metadata.sha256)return null;
 return {photoId,sha256:m.sha256};
}
function ledger(old,day){
 const month=day.slice(0,7);
 if(old===null)return {day,month,reservedBytes:0,objects:0,trafficBytes:0,monthTrafficBytes:0};
 if(!integer(old.reservedBytes,0,Number.MAX_SAFE_INTEGER)||!integer(old.objects,0,Number.MAX_SAFE_INTEGER)||!integer(old.trafficBytes,0,Number.MAX_SAFE_INTEGER)||!integer(old.monthTrafficBytes,old.trafficBytes,Number.MAX_SAFE_INTEGER)||typeof old.day!=='string'||! /^\d{4}-\d{2}-\d{2}$/.test(old.day)||old.day>day||old.month!==old.day.slice(0,7))unavailable();
 return {reservedBytes:old.reservedBytes,objects:old.objects,day,month,trafficBytes:old.day===day?old.trafficBytes:0,monthTrafficBytes:old.month===month?old.monthTrafficBytes:0};
}
async function tenantQuotaSnapshot(tx,root,limits,now){
 const q=ledger(await tx.read(root+'/privateFileQuotas/ledger'),new Date(now).toISOString().slice(0,10));
 return {reservedBytes:q.reservedBytes,maxBytes:limits.tenantBytes,objects:q.objects,maxObjects:limits.tenantObjects,dailyBytes:q.trafficBytes,maxDailyBytes:limits.tenantDailyBytes,monthlyBytes:q.monthTrafficBytes,maxMonthlyBytes:limits.tenantMonthlyBytes};
}
async function prepareQuota(tx,scope,limits,now,{storage=0,objects=0,traffic=0}={}){
 const day=new Date(now).toISOString().slice(0,10),paths=['privateFileQuotas/global','ateliers/'+scope.tenant+'/privateFileQuotas/ledger'];
 const records=await tx.readMany(paths);
 const results=records.map((old,i)=>{
  const next=ledger(old,day);
  next.reservedBytes+=storage;next.objects+=objects;next.trafficBytes+=traffic;next.monthTrafficBytes+=traffic;
  if(!integer(next.reservedBytes,0,Number.MAX_SAFE_INTEGER)||!integer(next.objects,0,Number.MAX_SAFE_INTEGER)||!integer(next.trafficBytes,0,Number.MAX_SAFE_INTEGER)||!integer(next.monthTrafficBytes,0,Number.MAX_SAFE_INTEGER))unavailable();
  const prefix=i===0?'global':'tenant';
  // Cleanup must still work when a budget was lowered. No increase bypass.
  if((storage>0&&next.reservedBytes>limits[prefix+'Bytes'])||(objects>0&&next.objects>limits[prefix+'Objects'])||(traffic>0&&(next.trafficBytes>limits[prefix+'DailyBytes']||next.monthTrafficBytes>limits[prefix+'MonthlyBytes'])))quota();
  return next;
 });
 return ()=>results.forEach((next,i)=>records[i]===null?tx.create(paths[i],next):tx.update(paths[i],next));
}
function route(request){
 const m=new URL(request.url).pathname.match(/^\/api\/files\/(reference|photo)\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})\/(begin|status|chunk|complete|discard|cleanup|download|client-download)(?:\/([0-9]))?$/);
 if(!m||new URL(request.url).search||![m[2],m[3],m[4]].every(id)||!uuid(m[4])||(m[5]==='chunk')!==(m[6]!==undefined))fail('NOT_FOUND',404);
 const method=m[5]==='chunk'?'PUT':['status','download','client-download'].includes(m[5])?'GET':'POST';
 if(request.method!==method)fail('METHOD_NOT_ALLOWED',405);

 return {kind:m[1],tenant:m[2],parent:m[3],file:m[4],action:m[5],index:m[6]===undefined?null:Number(m[6])};
}
async function requireEmptyBody(request){
 const length=request.headers.get('content-length');if(length!==null&&length!=='0')invalid();
 if(!request.body)return;
 const reader=request.body.getReader();try{for(let n=0;n<2;n++){const {done,value}=await reader.read();if(done)return;if(value?.byteLength){await reader.cancel();invalid();}}await reader.cancel();invalid();}finally{reader.releaseLock();}
}
const paths=s=>{
 const root='ateliers/'+s.tenant,parent=root+(s.kind==='reference'?'/quoteRequests/':'/orders/')+s.parent;
 const metadata=parent+(s.kind==='reference'?'/references/':'/photos/')+s.file;
 return {root,parent,metadata,manifest:root+'/privateFileManifests/'+s.file,storagePath:s.kind==='reference'?metadata:parent+'/production/'+s.file};
};
async function access({read,readMany},s,p,user,capability,now,limits){
 if(s.kind==='reference'&&capability&&!['download','client-download','cleanup'].includes(s.action)){
  const mapping=await read('publicAtelierSlugs/dogstar-cap');
  if(mapping?.slug!=='dogstar-cap'||mapping.atelierId!==s.tenant)deny();
  const [atelier,pub,receipt]=await readMany([p.root,'publicAteliers/'+s.tenant,p.root+'/publicQuoteSubmissions/'+capability]);
  if(atelier?.active!==true||atelier.demoWorkspace===true||(['begin','chunk','complete'].includes(s.action)&&(pub?.published!==true||pub?.quoteRequestsEnabled!==true))||pub?.slug!=='dogstar-cap'||pub.businessType!=='caps'||pub.demoWorkspace===true||receipt?.requestId!==s.parent||!Array.isArray(receipt.references)||!receipt.references.some(x=>x.uploadId===s.file&&x.storagePath===p.metadata)||!(receipt.createdAt instanceof Date)||now<receipt.createdAt.getTime()||now-receipt.createdAt.getTime()>limits.receiptMaxAgeMs)deny();
  return {owner:'receipt:'+capability,mode:'capability'};
 }
 if(capability)deny();
 if(s.action==='client-download'){
  await authorizeDogstarClient({read},user,s.tenant);
  return {owner:user.uid,mode:'client'};
 }
 const scope=s.kind==='reference'?(s.action==='cleanup'?'quotes:write':'quotes:read'):(s.action==='download'?'orders:read':'orders:manage');
 if(s.kind==='reference'&&!['download','cleanup'].includes(s.action))deny();
 await authorizeDogstarManager({read},user,s.tenant,scope);
 return {owner:user.uid,mode:'manager'};
}
async function load(tx,s,p,g,user){
 const [parent,metadata,m]=await tx.readMany([p.parent,p.metadata,p.manifest]);
 if(!parent||!metadata||metadata.storagePath!==p.storagePath||!imageType(metadata.contentType))fail('NOT_FOUND',404);
 if(s.kind==='reference'){
  if(parent.category!=='custom_cap'||!integer(metadata.size,1,MAX_FILE_BYTES))conflict();
  if(['begin','chunk','complete'].includes(s.action)&&metadata.uploadStatus==='pending'&&parent.status!=='new')conflict();
 }else{
  if(metadata.atelierId!==s.tenant||metadata.orderId!==s.parent||!id(metadata.stageId)||!id(metadata.uploadedBy))conflict();
  // Recheck within every transaction, including the final commit after bytes
  // have been read. Never finish a pending upload after a terminal transition.
  if(metadata.uploadStatus==='pending'&&['begin','chunk','complete'].includes(s.action)&&['shipped','delivered','completed','cancelled','refunded'].includes(parent.status))conflict();
  if(!['download','client-download','cleanup'].includes(s.action)&&metadata.uploadedBy!==user?.uid)deny();
 }
 if(g.mode==='client'){
  if(!id(parent.clientId)||email(parent.email)!==user.email||(s.kind==='photo'&&(parent.clientUserId!==user.uid||metadata.visibleToClient!==true)))deny();
  const client=await tx.read(p.root+'/clients/'+parent.clientId);
  if(client?.userId!==user.uid||email(client.email)!==user.email)deny();
 }
 if(m){manifest(m,s,metadata);if(s.kind==='reference'&&metadata.size!==m.size)conflict();if(g.mode==='capability'&&m.owner!==g.owner)deny();if(s.kind==='photo'&&m.owner!==metadata.uploadedBy)conflict();}
 return {parent,metadata,m};
}
/** Read-only discovery. Cleanup still goes through the existing reauthorizing, expiry-checked route.
 * No global ledger, byte content, filenames, actor identifiers or unapproved ready deletion.
 */
export async function listDogstarPendingFiles({firestore,identity,data,limits,clock}){
 limits=validateLimits(limits);exact(data,['atelierId','kind','parentId','afterId']);
 const {atelierId,kind,parentId,afterId}=data;
 if(!id(atelierId)||!id(parentId)||!['reference','photo'].includes(kind)||(afterId!==undefined&&!id(afterId)))invalid();
 const now=clock();if(!integer(now,0,Number.MAX_SAFE_INTEGER-604800000))unavailable();
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,atelierId,kind==='reference'?'quotes:write':'orders:manage'),execute:async(tx,g)=>{
  const parent=g.root+(kind==='reference'?'/quoteRequests/':'/orders/')+parentId,collection=parent+(kind==='reference'?'/references':'/photos');
  const record=await tx.read(parent);if(!record)fail('NOT_FOUND',404);
  if(kind==='reference'&&record.category!=='custom_cap')conflict();
  if(afterId!==undefined){
   const anchor=await tx.read(collection+'/'+afterId);
   if(!anchor||anchor.uploadStatus!=='pending'||!(anchor.createdAt instanceof Date))conflict();
  }
  const rows=await tx.queryCollection(collection,{filters:[{fieldPath:'uploadStatus',value:'pending'}],orderBy:'createdAt',limit:11,truncate:true,...(afterId?{afterId}:{})});
  const page=rows.slice(0,10);
  const validIds=page.filter(row=>uuid(row.id)).map(row=>g.root+'/privateFileManifests/'+row.id);
  if(validIds.length)await tx.readMany(validIds);
  const files=await Promise.all(page.map(async row=>{
   const blocked={id:row.id,state:'blocked',expiresMs:null};
   if(!uuid(row.id)||!(row.data.createdAt instanceof Date))return blocked;
   const s={kind,tenant:atelierId,parent:parentId,file:row.id,action:'cleanup'},p=paths(s);
   try{
    const {metadata,m}=await load(tx,s,p,{mode:'manager',owner:identity.uid},identity);
    if(metadata.uploadStatus!=='pending')return blocked;
    if(m&&!['pending','discarding'].includes(m.status))return blocked;
    const expiresMs=m?m.expiresMs:metadata.createdAt.getTime()+limits.pendingTtlMs;
    if(!integer(expiresMs,0,Number.MAX_SAFE_INTEGER))return blocked;
    return {id:row.id,state:now>=expiresMs?'cleanup_eligible':'pending',expiresMs};
   }catch(e){if(['NOT_FOUND','FILE_STATE_CONFLICT'].includes(e?.code))return blocked;throw e;}
  }));
  const quota=await tenantQuotaSnapshot(tx,g.root,limits,now);
  return {atelierId,kind,parentId,files,nextCursor:rows.length>10?page.at(-1).id:null,asOfMs:now,quota};
 }})).result;
}
/** Bounded tenant-wide manifest inventory. Never deletes ready or orphaned files.
 * Unstarted descriptors remain discoverable by the existing parent-scoped endpoint.
 */
export async function listDogstarPrivateRetention({firestore,identity,data,limits,clock}){
 limits=validateLimits(limits);exact(data,['atelierId','kind','status','afterId']);
 const {atelierId,kind,status,afterId}=data;
 if(!id(atelierId)||!['reference','photo'].includes(kind)||!['pending','discarding','ready','discarded'].includes(status)||(afterId!==undefined&&!id(afterId)))invalid();
 const now=clock();if(!integer(now,0,Number.MAX_SAFE_INTEGER-604800000))unavailable();
 return (await firestore().transaction({authorize:tx=>authorizeDogstarManager(tx,identity,atelierId,kind==='reference'?'quotes:write':'orders:manage'),execute:async(tx,g)=>{
  const collection=g.root+'/privateFileManifests';
  if(afterId!==undefined){
   const anchor=await tx.read(collection+'/'+afterId);
   if(!anchor||anchor.kind!==kind||anchor.status!==status||!(anchor.createdAt instanceof Date))conflict();
  }
  const rows=await tx.queryCollection(collection,{filters:[{fieldPath:'kind',value:kind},{fieldPath:'status',value:status}],orderBy:'createdAt',limit:11,truncate:true,...(afterId?{afterId}:{})});
  const page=rows.slice(0,10),valid=row=>uuid(row.id)&&id(row.data.parent)&&row.data.file===row.id&&row.data.createdAt instanceof Date;
  const scopes=page.filter(valid).map(row=>paths({kind,tenant:atelierId,parent:row.data.parent,file:row.id}));
  const reads=[...new Set(scopes.flatMap(p=>[p.parent,p.metadata]))];if(reads.length)await tx.readMany(reads);
  const files=await Promise.all(page.map(async row=>{
   const blocked={id:row.id,parentId:null,state:'blocked',expiresMs:null};
   if(!valid(row))return blocked;
   const s={kind,tenant:atelierId,parent:row.data.parent,file:row.id,action:'cleanup'};
   try{
    const {metadata,m}=await load(tx,s,paths(s),{mode:'manager',owner:identity.uid},identity);
    if(!m||m.status!==status)return blocked;
    if(status==='ready'){
     if(metadata.uploadStatus!=='ready'||metadata.transport!=='private-rtdb-v1'||metadata.sha256!==m.sha256||metadata.size!==m.size)return blocked;
     return {id:row.id,parentId:s.parent,state:'protected',expiresMs:null};
    }
    if(status==='discarded'){
     if(metadata.uploadStatus!=='rejected')return blocked;
     return {id:row.id,parentId:s.parent,state:'discarded',expiresMs:null};
    }
    if(metadata.uploadStatus!=='pending')return blocked;
    return {id:row.id,parentId:s.parent,state:now>=m.expiresMs?'cleanup_eligible':'pending',expiresMs:m.expiresMs};
   }catch(e){if(['NOT_FOUND','FILE_STATE_CONFLICT'].includes(e?.code))return blocked;throw e;}
  }));
  const quota=await tenantQuotaSnapshot(tx,g.root,limits,now);
  return {atelierId,kind,status,files,nextCursor:rows.length>10?page.at(-1).id:null,asOfMs:now,quota};
 }})).result;
}
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
const publicManifest=m=>({status:m.status,size:m.size,sha256:m.sha256,count:m.count,chunkBytes:CHUNK_BYTES,expiresMs:m.expiresMs});
export function createDogstarFileHandler({firestore,chunkStore,identity,appCheck,limits,privateApprovalRequired=false,clock=()=>Date.now()}){
 limits=validateLimits(limits);
 if(typeof firestore!=='function'||typeof chunkStore!=='function'||typeof identity?.authenticate!=='function'||typeof appCheck?.verifyRequest!=='function')unavailable();
 return Object.freeze({async fetch(request){
  const s=route(request);if(s.action!=='chunk')await requireEmptyBody(request);
  const p=paths(s),now=clock();if(!integer(now,0,Number.MAX_SAFE_INTEGER-604800000))unavailable();
  const secret=request.headers.get('x-submission-key');
  if(secret!==null&&!uuid(secret))deny();
  const attested=await appCheck.verifyRequest(request);if(typeof attested?.appId!=='string'||!attested.appId)deny();
  const capability=secret===null?null:digest(new TextEncoder().encode(secret));
  const user=s.action==='client-download'?await identity.authenticateQuoteClient(request):request.headers.has('authorization')||!capability?await identity.authenticate(request):null;
  const authorize=tx=>access(tx,s,p,user,capability,clock(),limits);
  const transact=execute=>firestore().transaction({authorize,execute,requestLimit:14});
  const beginHash=request.headers.get('x-file-sha256'),beginSize=request.headers.get('x-file-size');
  if(s.action==='begin'&&(!hashValid(beginHash)||!beginSize||! /^\d{1,8}$/.test(beginSize)))invalid();
  if(s.action==='begin'&&Number(beginSize)>MAX_FILE_BYTES)fail('PAYLOAD_TOO_LARGE',413);
  const first=await transact(async(tx,g)=>{
   const {parent,metadata,m}=await load(tx,s,p,g,user);
   const action=s.action;
   if(action==='begin'){
    const size=Number(beginSize);
    if(!integer(size,1,MAX_FILE_BYTES)||(s.kind==='reference'&&size!==metadata.size)||(s.kind==='photo'&&metadata.size!==null&&metadata.size!==size))invalid();
    if(m){if(m.size!==size||m.sha256!==beginHash||m.owner!==g.owner||!['pending','ready'].includes(m.status))conflict();if(m.status==='pending'&&now>=m.expiresMs)conflict();return {m,done:true};}
    if(metadata.uploadStatus!=='pending')conflict();
    if(s.kind==='photo'){
     const stage=await tx.read(p.parent+'/productionStages/'+metadata.stageId);
     if(!['confirmed','scheduled','modeling','in_production','fitting','adjustments','finishing','paused'].includes(parent.status)||!['in_progress','waiting_approval','completed','blocked'].includes(stage?.status)||stage.atelierId!==s.tenant||stage.orderId!==s.parent)conflict();
    }
    const count=Math.ceil(size/CHUNK_BYTES),next={kind:s.kind,parent:s.parent,file:s.file,size,sha256:beginHash,contentType:metadata.contentType,count,owner:g.owner,createdMs:now,expiresMs:now+limits.pendingTtlMs,reservedBytes:storageCost(size,count),status:'pending'};
    const writeQuota=await prepareQuota(tx,s,limits,now,{storage:next.reservedBytes,objects:s.kind==='photo'&&metadata.privateReservationCounted===true?0:1});writeQuota();
    tx.create(p.manifest,next,['createdAt','updatedAt']);return {m:next,done:true};
   }
   if(!m&&['discard','cleanup'].includes(action)){
    if(metadata.uploadStatus==='rejected')return {done:true,response:{status:'discarded',count:0}};
    if(metadata.uploadStatus!=='pending'||(action==='cleanup'&&(!(metadata.createdAt instanceof Date)||now<metadata.createdAt.getTime()+limits.pendingTtlMs)))conflict();
    const audit='auditLogs/'+crypto.randomUUID();await tx.read(audit);
    tx.update(p.metadata,{uploadStatus:'rejected',rejectedAt:new Date(clock())});
    tx.create(audit,{actorId:g.mode==='capability'?'public_intake':g.owner,atelierId:s.tenant,action:'private_file.discarded',entity:s.kind,entityId:s.file,before:{status:'pending'},after:{status:'discarded',reserved:false}},['timestamp']);
    return {done:true,response:{status:'discarded',count:0}};
   }
   if(!m)fail('NOT_FOUND',404);
   if(action==='status')return {m,done:true};
   if(action==='download'||action==='client-download'){
    if(m.status!=='ready'||metadata.uploadStatus!=='ready'||metadata.sha256!==m.sha256||metadata.size!==m.size)conflict();
    const writeQuota=await prepareQuota(tx,s,limits,now,{traffic:trafficCost(m.count)});writeQuota();return {m};
   }
   if(action==='complete'&&m.status==='ready'&&metadata.uploadStatus==='ready'&&metadata.sha256===m.sha256)return {m,done:true};
   if(action==='discard'||action==='cleanup'){
    if(m.status==='discarded')return {m,done:true};
    if(!['pending','discarding'].includes(m.status)||metadata.uploadStatus!=='pending'||(action==='cleanup'&&now<m.expiresMs))conflict();
    // No traffic charge on tombstones: bounded tiny writes only, cleanup may not be blocked by exhausted traffic.
    if(m.status==='pending')tx.update(p.manifest,{status:'discarding'},['updatedAt']);
    return {m};
   }
   if(m.status!=='pending'||metadata.uploadStatus!=='pending'||now>=m.expiresMs)conflict();
   if(action==='chunk'&&(s.index>=m.count||s.index<0))invalid();
   const writeQuota=await prepareQuota(tx,s,limits,now,{traffic:trafficCost(action==='chunk'?2:m.count)});writeQuota();return {m};
  });
  const m=first.result.m,action=s.action;
  if(first.result.done)return reply(first.result.response??publicManifest(m));
  const store=chunkStore();
  if(action==='chunk'){
   const bytes=await readChunkBody(request,chunkSize(m.size,s.index)),saved=await store.put(s,s.index,bytes);
   return reply({index:s.index,...saved,...store.stats()});
  }
  if(action==='discard'||action==='cleanup'){
   for(let n=0;n<m.count;n++)await store.tombstone(s,n);
   const result=await transact(async(tx,g)=>{
    const {metadata,m:current}=await load(tx,s,p,g,user);
    if(!same(m,current))conflict();if(current.status==='discarded')return current;
    if(current.status!=='discarding'||metadata.uploadStatus!=='pending')conflict();
    const writeQuota=await prepareQuota(tx,s,limits,clock(),{storage:-(current.reservedBytes-current.count*1024)});
    const audit='auditLogs/'+crypto.randomUUID();await tx.read(audit);writeQuota();
    tx.update(p.manifest,{status:'discarded'},['updatedAt']);tx.update(p.metadata,{uploadStatus:'rejected',rejectedAt:new Date(clock())});
    tx.create(audit,{actorId:g.mode==='capability'?'public_intake':g.owner,atelierId:s.tenant,action:'private_file.discarded',entity:s.kind,entityId:s.file,before:{status:'pending'},after:{status:'discarded'}},['timestamp']);
    return {...current,status:'discarded'};
   });
   return reply(publicManifest(result.result));
  }
  const bytes=await assemble(store,s,m);
  if(action==='complete'){
   await validateImageEnvelope(bytes,m.contentType);
   const result=await transact(async(tx,g)=>{
    const {metadata,m:current}=await load(tx,s,p,g,user);
    if(!same(m,current))conflict();
    if(current.status==='ready'&&metadata.uploadStatus==='ready'&&metadata.sha256===m.sha256)return current;
    if(current.status!=='pending'||metadata.uploadStatus!=='pending'||clock()>=current.expiresMs)conflict();
    const audit='auditLogs/'+crypto.randomUUID();await tx.read(audit);
    tx.update(p.manifest,{status:'ready'},['updatedAt']);
    tx.update(p.metadata,{uploadStatus:'ready',size:m.size,sha256:m.sha256,transport:'private-rtdb-v1',...(s.kind==='reference'?{validatedAt:new Date(clock())}:{uploadedAt:new Date(clock())})});
    tx.create(audit,{actorId:g.mode==='capability'?'public_intake':g.owner,atelierId:s.tenant,action:s.kind==='photo'?'production.photo_uploaded':'private_file.reference_uploaded',entity:s.kind,entityId:s.file,before:{status:'pending'},after:{status:'ready',size:m.size,sha256:m.sha256}},['timestamp']);
    return {...current,status:'ready'};
   });
   return reply({...publicManifest(result.result),...store.stats()});
  }
  // Reauthorize after reading bytes; no content is returned before entire hash and current access check.
  const last=await transact(async(tx,g)=>{
   const {parent,metadata,m:current}=await load(tx,s,p,g,user);
   if(!same(m,current)||current.status!=='ready'||metadata.uploadStatus!=='ready'||metadata.sha256!==m.sha256||metadata.size!==m.size)conflict();
   // A private review receipt is issued only after full byte/hash verification and current authorization.
   // One deterministic document per approval/photo; no new object per repeated download.
   if(privateApprovalRequired===true&&action==='client-download'&&s.kind==='photo'){
    const stage=await tx.read(p.parent+'/productionStages/'+metadata.stageId);
    if(stage?.status==='waiting_approval'&&stage.atelierId===s.tenant&&stage.orderId===s.parent&&id(stage.pendingApprovalId)){
     const ap=p.parent+'/approvals/'+stage.pendingApprovalId,approval=await tx.read(ap);
     if(approval?.status==='pending'&&approval.atelierId===s.tenant&&approval.orderId===s.parent&&approval.stageId===metadata.stageId&&approval.clientId===parent.clientId&&Array.isArray(approval.reviewPhotos)&&approval.reviewPhotos.some(x=>x.photoId===s.file&&x.sha256===m.sha256)){
      const receipt=ap+'/reviewReceipts/'+s.file,prior=await tx.read(receipt),value={actorId:user.uid,photoId:s.file,sha256:m.sha256,approvalId:stage.pendingApprovalId,reviewedMs:clock()};
      if(!integer(value.reviewedMs,0,Number.MAX_SAFE_INTEGER))unavailable();
      if(prior)tx.update(receipt,value);else tx.create(receipt,value);
     }
    }
   }
   return true;
  });
  return new Response(bytes,{headers:{'Content-Type':m.contentType,'Content-Length':String(m.size),'Content-Disposition':'attachment','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox",'X-Content-SHA256':m.sha256,'X-Transport-Subrequests':String(first.subrequests+last.subrequests+store.stats().subrequests),'X-Transport-JSON-Bytes':String(store.stats().jsonBytes)}});
 }});
}

/** Original callable metadata contract; byte reservation follows begin. Quota counts
 * metadata-only attempts as well, so unstarted uploads cannot grow without bound. */
export async function createDogstarProductionPhoto({firestore,identity,data,limits,clock}){
 limits=validateLimits(limits);
 exact(data,['atelierId','orderId','stageId','originalName','contentType','caption','visibleToClient','uploadId']);
 if(data.uploadId!==undefined&&!uuid(data.uploadId))invalid();
 if(!id(data.atelierId)||!id(data.orderId)||!id(data.stageId)||typeof data.originalName!=='string'||!data.originalName.trim()||data.originalName.length>160||!imageType(data.contentType)||typeof data.visibleToClient!=='boolean')invalid();
 const caption=typeof data.caption==='string'?data.caption.trim():'';if(caption.length>500)invalid();
 return (await firestore().transaction({requestLimit:14,authorize:tx=>authorizeDogstarManager(tx,identity,data.atelierId,'orders:manage'),execute:async(tx,g)=>{
  const root=g.root+'/orders/'+data.orderId,photoId=data.uploadId?.toLowerCase()??crypto.randomUUID(),path=root+'/photos/'+photoId,storagePath=root+'/production/'+photoId;
  const [order,stage,prior]=await tx.readMany([root,root+'/productionStages/'+data.stageId,path]);
  if(!order||!stage)fail('NOT_FOUND',404);
  if(stage.atelierId!==g.target||stage.orderId!==data.orderId)conflict();
  if(prior){
   if(data.uploadId===undefined||prior.privateReservationCounted!==true||prior.atelierId!==g.target||prior.orderId!==data.orderId||prior.stageId!==data.stageId||prior.storagePath!==storagePath||prior.uploadedBy!==identity.uid||prior.originalName!==data.originalName.trim()||prior.contentType!==data.contentType||prior.caption!==caption||prior.visibleToClient!==data.visibleToClient||!['pending','ready'].includes(prior.uploadStatus))conflict();
   return {photoId,storagePath};
  }
  if(!['confirmed','scheduled','modeling','in_production','fitting','adjustments','finishing','paused'].includes(order.status)||!['in_progress','waiting_approval','completed','blocked'].includes(stage.status))conflict();
  const now=clock();if(!integer(now,0,Number.MAX_SAFE_INTEGER-604800000))unavailable();
  const writeQuota=await prepareQuota(tx,{tenant:g.target},limits,now,{storage:1024,objects:1});writeQuota();
  tx.create(path,{atelierId:g.target,orderId:data.orderId,stageId:data.stageId,storagePath,caption,originalName:data.originalName.trim(),contentType:data.contentType,size:null,visibleToClient:data.visibleToClient,uploadStatus:'pending',uploadedBy:identity.uid,privateReservationCounted:true},['createdAt']);
  return {photoId,storagePath};
 }})).result;
}
