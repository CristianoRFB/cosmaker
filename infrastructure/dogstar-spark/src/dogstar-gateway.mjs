/** Restricted Dogstar callable gateway candidate. Never deploy this module directly.
 * All dependencies, enable flags and origin are server-owned; no generic path/scope dispatch.
 */
import {lookupTenant,normalizeSlug,publicTenantResult} from '../../../functions/src/public/tenant-resolution.ts';
import {createDogstarIntake} from './dogstar-intake.mjs';
import {readBody,IntakeFault} from './intake-guard.mjs';
import {requireWorkspaceAccess} from './workspace-access.mjs';
const SLUG='dogstar-cap';
const BASE='/api/callable/';
const operations=new Set(['resolvePublicTenant','createPublicQuoteRequest','getManagementBriefing']);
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
async function management(firestore,identity,data){
 keys(data,['requestId']);
 if(!id(data.requestId))invalid();
 return (await firestore().transaction({
  authorize:async({read})=>{
   const mapping=await read('publicAtelierSlugs/'+SLUG);
   if(mapping?.slug!==SLUG||!id(mapping.atelierId))deny();
   const grant=await requireWorkspaceAccess({identity,read,scope:'quotes:read',expectedAtelierId:mapping.atelierId});
   if(grant.demoWorkspace)deny();
   const pub=await read('publicAteliers/'+grant.atelierId);
   if(pub?.slug!==SLUG||pub.businessType!=='caps'||pub.demoWorkspace===true)deny();
   return grant;
  },
  execute:async(tx,grant)=>{
   const doc=await tx.read('ateliers/'+grant.atelierId+'/quoteRequests/'+data.requestId);
   return managementProjection(doc,data.requestId);
  }
 })).result;
}
export function createDogstarGateway({enabled=false,intakeEnabled=false,origin,firestore,identity,appCheck,rateSalt,readTrustedAddress,clock}={}){
 if(enabled!==true)return Object.freeze({fetch:async()=>error('UNAVAILABLE')});
 if(typeof origin!=='string'||new URL(origin).origin!==origin||typeof firestore!=='function'||typeof identity?.authenticate!=='function'||typeof appCheck?.verifyRequest!=='function')throw Error('Invalid gateway configuration');
 return Object.freeze({async fetch(request){
  try{
   const url=new URL(request.url),callerOrigin=request.headers.get('origin');
   if(url.origin!==origin||(callerOrigin!==null&&callerOrigin!==origin))deny();
   const op=url.pathname.startsWith(BASE)?url.pathname.slice(BASE.length):'';
   if(url.search||!operations.has(op))fail('NOT_FOUND',404);
   if(op==='createPublicQuoteRequest'&&intakeEnabled!==true)fail('INTAKE_CLOSED',400);
   const bytes=await readBody(request);
   let envelope;try{envelope=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{invalid();}
   keys(envelope,['data']);if(!Object.hasOwn(envelope,'data')||!plain(envelope.data))invalid();
   // Optional Firebase auth, when sent, must be verified; never ignore an invalid credential.
   const user=op==='getManagementBriefing'||request.headers.has('authorization')?await identity.authenticate(request):null;
   if(op==='resolvePublicTenant')return result(await resolve(firestore,envelope.data,intakeEnabled));
   if(op==='getManagementBriefing'){
    const attestation=await appCheck.verifyRequest(request);if(typeof attestation?.appId!=='string'||!attestation.appId)deny();
    return result(await management(firestore,user,envelope.data));
   }
   // The guard verifies App Check and parses the normalized envelope data. Preserve trusted
   // address provenance from the original ingress request, not a reconstructed header.
   const inputRequest=new Request(request.url,{method:'POST',headers:{'Content-Type':'application/json',...(request.headers.has('X-Firebase-AppCheck')?{'X-Firebase-AppCheck':request.headers.get('X-Firebase-AppCheck')}:{})},body:JSON.stringify(envelope.data)});
   const intake=createDogstarIntake({firestore,appCheck,rateSalt,readTrustedAddress:()=>readTrustedAddress(request),clock});
   const response=await intake.handle(inputRequest),body=await response.json();
   return response.ok?result(body):error(body.code);
  }catch(e){return error(e?.code);}
 }});
}
