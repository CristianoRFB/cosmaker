/** Restricted Dogstar callable gateway candidate. Never deploy this module directly.
 * All dependencies, enable flags and origin are server-owned; no generic path/scope dispatch.
 */
import {lookupTenant,normalizeSlug,publicTenantResult} from '../../../functions/src/public/tenant-resolution.ts';
import {createDogstarIntake} from './dogstar-intake.mjs';
import {readBody,IntakeFault} from './intake-guard.mjs';
import {requireWorkspaceAccess,requireWorkspaceMembership} from './workspace-access.mjs';
import {CommercialContextFault,projectTenantCommercialContext,projectTenantFeatureAccess} from '../../../functions/src/commercial/context-policy.ts';
import {updateDogstarCommercialState} from './commercial-admin.mjs';
import {createDogstarQuoteDraft,publishDogstarQuote} from './quote-draft.mjs';
import {getDogstarClientQuote,getDogstarManagementQuote,respondDogstarQuote} from './quote-response.mjs';
import {recoverDogstarOrder,expireDogstarQuote} from './order-recovery.mjs';
import {transitionDogstarOrderLifecycle,confirmDogstarDeposit,confirmDogstarFinalPayment,updateDogstarProductionStage,getDogstarProductionAssignees,planDogstarProductionStage,prepareDogstarPrivateApproval,respondDogstarProductionApproval,getDogstarOrderTracking,getDogstarClientOrderRecord,getDogstarManagementOrderRecord} from './production.mjs';
import {createDogstarFileHandler,createDogstarProductionPhoto,listDogstarPendingFiles,listDogstarPrivateRetention} from './private-files.mjs';
import {dogstarMessaging} from './messaging.mjs';
import {dogstarList,listOperations,dogstarProductionBoard} from './private-lists.mjs';
import {getManagementClient,updateManagementClientName,listManagementTeam,updateManagementMemberPermissions} from './management-directory.mjs';
import {listLegacyClientPortal} from './legacy-client-portal.mjs';
const legacyPortalOperations=new Set(['listLegacyClientQuotes','listLegacyClientOrders']);
const messagingOperations=new Set(['getClientOrderConversation','sendClientOrderMessage','getManagementOrderConversation','sendManagementOrderMessage','getClientOrderNotifications','getManagementOrderNotifications','readClientOrderNotification','readManagementOrderNotification']);
const SLUG='dogstar-cap';
const BASE='/api/callable/';
const operations=new Set(['resolvePublicTenant','createPublicQuoteRequest','getManagementBriefing','getManagementBriefingRecord','getTenantCommercialContext','getTenantFeatureAccess','updatePlatformTenantCommercialState','createQuoteDraft','publishQuote','getManagementQuoteRecord','getClientQuote','getClientQuoteRecord','respondToQuote','recoverApprovedOrder','expireQuote','confirmOrderDeposit','confirmOrderFinalPayment','transitionOrderLifecycle','updateProductionStage','getProductionAssignees','planProductionStage','preparePrivateProductionApproval','respondToProductionApproval','getClientOrderTracking','getClientOrderRecord','getManagementOrderRecord','listProductionBoard','listPendingPrivateFiles','listPrivateRetentionCandidates','createProductionPhotoUpload','completeProductionPhotoUpload','completePublicQuoteReferenceUpload','discardPublicQuoteReferenceUpload']);
const privateOperations=new Set(['getManagementBriefing','getManagementBriefingRecord','getTenantCommercialContext','getTenantFeatureAccess','updatePlatformTenantCommercialState','createQuoteDraft','publishQuote','getManagementQuoteRecord','getClientQuote','getClientQuoteRecord','respondToQuote','recoverApprovedOrder','expireQuote','confirmOrderDeposit','confirmOrderFinalPayment','transitionOrderLifecycle','updateProductionStage','getProductionAssignees','planProductionStage','preparePrivateProductionApproval','respondToProductionApproval','getClientOrderTracking','getClientOrderRecord','getManagementOrderRecord','listProductionBoard','listPendingPrivateFiles','listPrivateRetentionCandidates','createProductionPhotoUpload','completeProductionPhotoUpload','completePublicQuoteReferenceUpload','discardPublicQuoteReferenceUpload']);
const directoryOperations=new Set(['getManagementClient','updateManagementClientName','listManagementTeam','updateManagementMemberPermissions']);
for(const op of [...messagingOperations,...listOperations,...legacyPortalOperations,...directoryOperations]){operations.add(op);privateOperations.add(op);}
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!/^__.*__$/.test(x);
const fail=(code,status)=>{throw new IntakeFault(code,status);};
const invalid=()=>fail('INVALID_INPUT',400);
const deny=()=>fail('PERMISSION_DENIED',403);
const internal=async()=>({publicProjection:true});
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const result=data=>Response.json({result:data},{headers});
const faults={
 INVALID_INPUT:[400,'INVALID_ARGUMENT','Dados inválidos.'],
 METHOD_NOT_ALLOWED:[405,'INVALID_ARGUMENT','Método não permitido.'],
 UNSUPPORTED_MEDIA_TYPE:[400,'INVALID_ARGUMENT','Formato inválido.'],
 PAYLOAD_TOO_LARGE:[413,'INVALID_ARGUMENT','Dados acima do limite.'],
 UNAUTHENTICATED:[401,'UNAUTHENTICATED','Autenticação necessária.'],
 APP_CHECK_REQUIRED:[401,'UNAUTHENTICATED','Verificação do aplicativo necessária.'],
 APP_CHECK_INVALID:[401,'UNAUTHENTICATED','Verificação do aplicativo inválida.'],
 EMAIL_NOT_VERIFIED:[403,'PERMISSION_DENIED','Acesso não autorizado.'],
 PERMISSION_DENIED:[403,'PERMISSION_DENIED','Acesso não autorizado.'],
 FILE_STATE_CONFLICT:[409,'FAILED_PRECONDITION','Estado do arquivo incompatível.'],
 FILE_CONTENT_MISMATCH:[409,'FAILED_PRECONDITION','Integridade do arquivo inválida.'],
 FILE_CHUNK_INVALID:[409,'FAILED_PRECONDITION','Fragmento ausente ou inválido.'],
 FILE_QUOTA_EXCEEDED:[429,'RESOURCE_EXHAUSTED','Limite de armazenamento ou tráfego atingido.'],
 INVALID_IMAGE:[400,'INVALID_ARGUMENT','Imagem inválida.'],
 QUOTE_PRECONDITION:[400,'FAILED_PRECONDITION','O orçamento não permite esta operação.'],
 COMMERCIAL_INVALID_STATE:[400,'FAILED_PRECONDITION','O estado comercial precisa ser revisado pela administração da plataforma.'],
 INTAKE_CLOSED:[400,'FAILED_PRECONDITION','O recebimento de solicitações está fechado.'],
 RATE_LIMITED:[429,'RESOURCE_EXHAUSTED','Limite de solicitações atingido.'],
 SUBMISSION_CONFLICT:[409,'ALREADY_EXISTS','Este envio já foi usado para outro conteúdo.'],
 ABORTED:[409,'ABORTED','Conflito temporário. Repita o mesmo envio.'],
 CONFLICT:[409,'ABORTED','Conflito temporário. Repita o mesmo envio.'],
 SUBREQUEST_BUDGET:[429,'RESOURCE_EXHAUSTED','Limite temporário atingido.'],
 NOT_FOUND:[404,'NOT_FOUND','Recurso indisponível.'],
};
function error(code){
 const [status,name,message]=Object.hasOwn(faults,code)?faults[code]:[503,'UNAVAILABLE','Serviço temporariamente indisponível.'];
 return Response.json({error:{status:name,message}},{status,headers});
}
function keys(data,allowed){if(!plain(data)||Object.keys(data).some(k=>!allowed.includes(k)))invalid();}
async function resolve(firestore,data,intakeEnabled){
 keys(data,['tenantSlug']);
 const slug=normalizeSlug(data.tenantSlug);
 if(!slug)return {status:'invalid_slug'};
 // This candidate is Dogstar-only, not a cross-tenant public directory.
 if(slug!==SLUG)return {status:'not_found'};
 const value=(await firestore().transaction({authorize:internal,execute:async tx=>publicTenantResult(await lookupTenant(slug,tx.read))})).result;
 if(value.tenant&&(intakeEnabled!==true||value.tenant.demoWorkspace||value.tenant.businessType!=='caps'))value.tenant.quoteRequestsEnabled=false;
 return value;
}
const projected=['clientId','name','email','phone','character','franchise','category','description','capCustomization','eventDate','desiredDeliveryDate','budgetMin','budgetMax','urgency','observations','activeQuoteId','status','createdAt','updatedAt','assignedTo','notes'];
function managementProjection(doc,requestId){
 if(!plain(doc)||doc.category!=='custom_cap'||!plain(doc.capCustomization))fail('NOT_FOUND',404);
 // Explicit top-level schema; do not return arbitrary new private document fields.
 const out={id:requestId};
 for(const k of projected)if(Object.hasOwn(doc,k)&&k!=='capCustomization'){
  const v=doc[k];if(v===null||typeof v==='string'||(typeof v==='number'&&Number.isFinite(v))||v instanceof Date)out[k]=v;
 }
 const cap={};for(const k of ['model','capColor','frontArtwork','backArtwork','quantity'])if(Object.hasOwn(doc.capCustomization,k)){
  const v=doc.capCustomization[k];if(typeof v==='string'||(typeof v==='number'&&Number.isFinite(v)))cap[k]=v;
 }
 out.capCustomization=cap;
 return out;
}
async function management(firestore,identity,data,record=false){
 keys(data,record?['atelierId','requestId']:['requestId']);
 if(!id(data.requestId)||(record&&!id(data.atelierId)))invalid();
 return (await firestore().transaction({
  authorize:async({read})=>{
   const mapping=await read('publicAtelierSlugs/'+SLUG);
   if(mapping?.slug!==SLUG||!id(mapping.atelierId))deny();
   if(record&&mapping.atelierId!==data.atelierId)deny();
   const grant=await requireWorkspaceAccess({identity,read,scope:'quotes:read',expectedAtelierId:mapping.atelierId});
   if(grant.demoWorkspace)deny();
   const pub=await read('publicAteliers/'+grant.atelierId);
   if(pub?.slug!==SLUG||pub.businessType!=='caps'||pub.demoWorkspace===true)deny();
   return grant;
  },
  execute:async(tx,grant)=>{
   const path='ateliers/'+grant.atelierId+'/quoteRequests/'+data.requestId;
   const doc=await tx.read(path),request=managementProjection(doc,data.requestId);
   if(!record)return request;
   const rows=await tx.queryCollection(path+'/references',{limit:5});
   const references=rows.map(({id:refId,data:r})=>{
    if(!id(refId)||r.storagePath!==path+'/references/'+refId||typeof r.originalName!=='string'||!r.originalName.trim()||r.originalName.length>160||!['image/png','image/jpeg','image/webp'].includes(r.contentType)||!Number.isSafeInteger(r.size)||r.size<1||r.size>10*1024*1024||!(r.createdAt instanceof Date)||!Number.isFinite(r.createdAt.getTime()))fail('QUOTE_PRECONDITION',400);
    const privateReady=r.uploadStatus==='ready'&&r.transport==='private-rtdb-v1'&&typeof r.sha256==='string'&&/^[a-f0-9]{64}$/.test(r.sha256)&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(refId);
    const uploadStatus=privateReady?'ready':r.uploadStatus==='pending'?'pending':r.uploadStatus==='rejected'?'rejected':'unavailable';
    return {id:refId,storagePath:r.storagePath,originalName:r.originalName,contentType:r.contentType,size:r.size,createdAt:r.createdAt,uploadStatus,...(privateReady?{sha256:r.sha256}:{})};
   }).sort((a,b)=>Number(a.createdAt)-Number(b.createdAt)||a.id.localeCompare(b.id));
   return {atelierId:grant.atelierId,request,references};
  }
 })).result;
}
async function commercial(firestore,identity,op,data,clock){
 const feature=op==='getTenantFeatureAccess';
 keys(data,feature?['featureKey']:[]);
 if(feature&&(typeof data.featureKey!=='string'||!data.featureKey||data.featureKey.length>128))invalid();
 return (await firestore().transaction({
  authorize:async({read})=>{
   const mapping=await read('publicAtelierSlugs/'+SLUG);
   if(mapping?.slug!==SLUG||!id(mapping.atelierId))deny();
   const member=await requireWorkspaceMembership({identity,read,expectedAtelierId:mapping.atelierId});
   const pub=await read('publicAteliers/'+member.atelierId);
   if(member.demoWorkspace||pub?.slug!==SLUG||pub.businessType!=='caps'||pub.demoWorkspace===true)deny();
   // Contract: active member may read own context; feature check is owner/admin/settings only.
   if(feature&&!['owner','admin'].includes(member.role)&&!member.permissions.includes('atelier:settings'))deny();
   return member;
  },
  execute:async(tx,grant)=>{
   const root='ateliers/'+grant.atelierId+'/commercial/';
   const [state,config]=await Promise.all([tx.read(root+'state'),tx.read(root+'config')]);
   const docs={commercialState:state??undefined,featureConfig:config?.featureConfig};
   const now=new Date(clock());
   if(!Number.isFinite(now.getTime()))fail('UNAVAILABLE',503);
   try{
    // No caller or environment switch can enable TEST_ONLY in this Worker.
    return feature?projectTenantFeatureAccess(docs,data.featureKey,now,false):projectTenantCommercialContext(docs,grant.demoWorkspace,now);
   }catch(e){if(e instanceof CommercialContextFault)fail('COMMERCIAL_INVALID_STATE',400);throw e;}
  }
 })).result;
}
export function createDogstarGateway({enabled=false,intakeEnabled=false,adminEnabled=false,quotesEnabled=false,approvalEnabled=false,recoveryEnabled=false,productionEnabled=false,filesEnabled=false,messagingEnabled=false,legacyPortalEnabled=false,privateApprovalRequired=false,chunkStore,fileLimits,fileClock,intakeBudgets,origin,firestore,identity,appCheck,rateSalt,readTrustedAddress,clock=()=>Date.now()}={}){
 if(enabled!==true)return Object.freeze({fetch:async()=>error('UNAVAILABLE')});
 if(privateApprovalRequired===true&&(!filesEnabled||!productionEnabled||!Number.isSafeInteger(fileLimits?.receiptMaxAgeMs)||fileLimits.receiptMaxAgeMs<1||fileLimits.receiptMaxAgeMs>604800000))throw Error('Invalid private approval configuration');
 if(typeof origin!=='string'||new URL(origin).origin!==origin||typeof firestore!=='function'||typeof identity?.authenticate!=='function'||typeof appCheck?.verifyRequest!=='function')throw Error('Invalid gateway configuration');
 return Object.freeze({async fetch(request){
  try{
   const url=new URL(request.url),callerOrigin=request.headers.get('origin');
   if(url.origin!==origin||(callerOrigin!==null&&callerOrigin!==origin))deny();
   if(url.pathname.startsWith('/api/files/')){
    if(filesEnabled!==true)fail('NOT_FOUND',404);
    return await createDogstarFileHandler({firestore,identity,appCheck,chunkStore,limits:fileLimits,privateApprovalRequired,clock:fileClock??clock}).fetch(request);
   }
   const op=url.pathname.startsWith(BASE)?url.pathname.slice(BASE.length):'';
   if(url.search||!operations.has(op))fail('NOT_FOUND',404);
   if(directoryOperations.has(op)&&quotesEnabled!==true)fail('NOT_FOUND',404);
   if(legacyPortalOperations.has(op)&&legacyPortalEnabled!==true)fail('NOT_FOUND',404);
   if(messagingOperations.has(op)&&messagingEnabled!==true)fail('NOT_FOUND',404);
   if(op==='preparePrivateProductionApproval'&&privateApprovalRequired!==true)fail('NOT_FOUND',404);
   if(listOperations.has(op)&&((['listClientQuotes','listClientBriefings'].includes(op)&&approvalEnabled!==true)||(['listManagementQuotes','listManagementClients'].includes(op)&&quotesEnabled!==true)||(/Orders$/.test(op)&&productionEnabled!==true)))fail('NOT_FOUND',404);
   if(['listPendingPrivateFiles','listPrivateRetentionCandidates','createProductionPhotoUpload','completeProductionPhotoUpload','completePublicQuoteReferenceUpload','discardPublicQuoteReferenceUpload'].includes(op)&&filesEnabled!==true)fail('NOT_FOUND',404);
   if(['confirmOrderDeposit','confirmOrderFinalPayment','transitionOrderLifecycle','updateProductionStage','getProductionAssignees','planProductionStage','preparePrivateProductionApproval','respondToProductionApproval','getClientOrderTracking','getClientOrderRecord','getManagementOrderRecord','listProductionBoard'].includes(op)&&productionEnabled!==true)fail('NOT_FOUND',404);
   if(['recoverApprovedOrder','expireQuote'].includes(op)&&recoveryEnabled!==true)fail('NOT_FOUND',404);
   if(['getClientQuote','getClientQuoteRecord','respondToQuote'].includes(op)&&approvalEnabled!==true)fail('NOT_FOUND',404);
   if(['createQuoteDraft','publishQuote','getManagementQuoteRecord'].includes(op)&&quotesEnabled!==true)fail('NOT_FOUND',404);
   if(op==='updatePlatformTenantCommercialState'&&adminEnabled!==true)fail('NOT_FOUND',404);
   if(op==='createPublicQuoteRequest'&&intakeEnabled!==true)fail('INTAKE_CLOSED',400);
   const bytes=await readBody(request);
   let envelope;try{envelope=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{invalid();}
   keys(envelope,['data']);if(!Object.hasOwn(envelope,'data'))invalid();
   // Firebase httpsCallable<void> encodes undefined as null. Only this no-argument operation accepts it.
   const data=op==='getTenantCommercialContext'&&envelope.data===null?{}:envelope.data;
   if(!plain(data))invalid();
   if(['completeProductionPhotoUpload','completePublicQuoteReferenceUpload','discardPublicQuoteReferenceUpload'].includes(op)){
    const photo=op==='completeProductionPhotoUpload',discard=op==='discardPublicQuoteReferenceUpload';
    keys(data,photo?['atelierId','orderId','photoId']:['tenantSlug','requestId','uploadId']);
    let target,parent,file;
    if(photo){target=data.atelierId;parent=data.orderId;file=data.photoId;}
    else{
     if(data.tenantSlug!==SLUG||!id(data.requestId)||!id(data.uploadId))invalid();
     // Resolve from canonical slug, then recheck inside every file transaction.
     // App Check and receipt required before even reading the slug mapping.
     const attestation=await appCheck.verifyRequest(request);
     if(typeof attestation?.appId!=='string'||!attestation.appId||!request.headers.has('x-submission-key'))deny();
     const mapping=(await firestore().transaction({requestLimit:5,authorize:internal,execute:tx=>tx.read('publicAtelierSlugs/'+SLUG)})).result;
     if(mapping?.slug!==SLUG||!id(mapping.atelierId))deny();
     target=mapping.atelierId;parent=data.requestId;file=data.uploadId;
    }
    if(!id(target)||!id(parent)||!id(file))invalid();
    const h=new Headers();
    for(const k of ['authorization','x-firebase-appcheck','x-submission-key'])if(request.headers.has(k))h.set(k,request.headers.get(k));
    const r=await createDogstarFileHandler({firestore,identity,appCheck,chunkStore,limits:fileLimits,privateApprovalRequired,clock:fileClock??clock}).fetch(new Request(origin+'/api/files/'+(photo?'photo':'reference')+'/'+target+'/'+parent+'/'+file+'/'+(discard?'discard':'complete'),{method:'POST',headers:h}));
    const saved=await r.json();
    if(discard){if(saved.status!=='discarded')fail('FILE_STATE_CONFLICT',409);return result({discarded:true});}
    if(saved.status!=='ready')fail('FILE_STATE_CONFLICT',409);
    return result(photo?{photoId:file,status:'ready'}:{uploadId:file,ready:true});
   }
   // Optional Firebase auth, when sent, must be verified; never ignore an invalid credential.
   const user=legacyPortalOperations.has(op)||(listOperations.has(op)&&op.startsWith('listClient'))||(messagingOperations.has(op)&&/^(get|send|read)Client/.test(op))||['getClientQuote','getClientQuoteRecord','respondToQuote','respondToProductionApproval','getClientOrderTracking','getClientOrderRecord'].includes(op)?await identity.authenticateQuoteClient(request):op==='updatePlatformTenantCommercialState'?await identity.authenticatePlatformAdmin(request):privateOperations.has(op)||request.headers.has('authorization')?await identity.authenticate(request):null;
   if(op==='resolvePublicTenant')return result(await resolve(firestore,envelope.data,intakeEnabled));
   if(privateOperations.has(op)){
    const attestation=await appCheck.verifyRequest(request);if(typeof attestation?.appId!=='string'||!attestation.appId)deny();
    if(legacyPortalOperations.has(op))return result(await listLegacyClientPortal({firestore,identity:user,data,kind:op==='listLegacyClientQuotes'?'quotes':'orders'}));
    if(op==='listProductionBoard')return result(await dogstarProductionBoard({firestore,identity:user,data}));
    if(op==='getManagementClient')return result(await getManagementClient({firestore,identity:user,data}));
    if(op==='updateManagementClientName')return result(await updateManagementClientName({firestore,identity:user,data,clock}));
    if(op==='listManagementTeam')return result(await listManagementTeam({firestore,identity:user,data}));
    if(op==='updateManagementMemberPermissions')return result(await updateManagementMemberPermissions({firestore,identity:user,data,clock}));
    if(listOperations.has(op))return result(await dogstarList({firestore,identity:user,data,op,briefingProjection:managementProjection}));
    if(messagingOperations.has(op))return result(await dogstarMessaging({firestore,identity:user,data,op,clock}));
    if(op==='listPendingPrivateFiles')return result(await listDogstarPendingFiles({firestore,identity:user,data,limits:fileLimits,clock:fileClock??clock}));
    if(op==='listPrivateRetentionCandidates')return result(await listDogstarPrivateRetention({firestore,identity:user,data,limits:fileLimits,clock:fileClock??clock}));
    if(op==='createProductionPhotoUpload')return result(await createDogstarProductionPhoto({firestore,identity:user,data,limits:fileLimits,clock:fileClock??clock}));
    if(op==='transitionOrderLifecycle')return result(await transitionDogstarOrderLifecycle({firestore,identity:user,data,clock}));
    if(op==='confirmOrderDeposit')return result(await confirmDogstarDeposit({firestore,identity:user,data,clock}));
    if(op==='confirmOrderFinalPayment')return result(await confirmDogstarFinalPayment({firestore,identity:user,data,clock}));
    if(op==='getProductionAssignees')return result(await getDogstarProductionAssignees({firestore,identity:user,data}));
    if(op==='planProductionStage')return result(await planDogstarProductionStage({firestore,identity:user,data,clock}));
    if(op==='updateProductionStage')return result(await updateDogstarProductionStage({firestore,identity:user,data,clock,privateApprovalRequired}));
    if(op==='preparePrivateProductionApproval')return result(await prepareDogstarPrivateApproval({firestore,identity:user,data,clock}));
    if(op==='respondToProductionApproval')return result(await respondDogstarProductionApproval({firestore,identity:user,data,clock,privateApprovalRequired,reviewClock:fileClock??clock,reviewMaxAgeMs:fileLimits?.receiptMaxAgeMs}));
    if(op==='getManagementOrderRecord')return result(await getDogstarManagementOrderRecord({firestore,identity:user,data,clock}));
    if(op==='getClientOrderRecord')return result(await getDogstarClientOrderRecord({firestore,identity:user,data,clock}));
    if(op==='getClientOrderTracking')return result(await getDogstarOrderTracking({firestore,identity:user,data,clock}));
    if(op==='recoverApprovedOrder'||op==='expireQuote')return result(await (op==='recoverApprovedOrder'?recoverDogstarOrder:expireDogstarQuote)({firestore,identity:user,data,clock}));
    if(op==='getManagementQuoteRecord')return result(await getDogstarManagementQuote({firestore,identity:user,data,clock}));
    if(op==='getClientQuote'||op==='getClientQuoteRecord'||op==='respondToQuote')return result(await (op==='respondToQuote'?respondDogstarQuote:getDogstarClientQuote)({firestore,identity:user,data,clock,safeRecord:op==='getClientQuoteRecord'}));
    if(op==='createQuoteDraft'||op==='publishQuote')return result(await (op==='createQuoteDraft'?createDogstarQuoteDraft:publishDogstarQuote)({firestore,identity:user,data,clock}));
    if(op==='updatePlatformTenantCommercialState')return result(await updateDogstarCommercialState({firestore,identity:user,data,clock}));
    return result(['getManagementBriefing','getManagementBriefingRecord'].includes(op)?await management(firestore,user,data,op==='getManagementBriefingRecord'):await commercial(firestore,user,op,data,clock));
   }
   // The guard verifies App Check and parses the normalized envelope data. Preserve trusted
   // address provenance from the original ingress request, not a reconstructed header.
   const inputRequest=new Request(request.url,{method:'POST',headers:{'Content-Type':'application/json',...(request.headers.has('X-Firebase-AppCheck')?{'X-Firebase-AppCheck':request.headers.get('X-Firebase-AppCheck')}:{})},body:JSON.stringify(envelope.data)});
   const intake=createDogstarIntake({firestore,appCheck,rateSalt,readTrustedAddress:()=>readTrustedAddress(request),budgets:intakeBudgets,clock});
   const response=await intake.handle(inputRequest),body=await response.json();
   return response.ok?result(body):error(body.code);
  }catch(e){return error(e?.code);}
 }});
}
