/** Candidate public-intake guard. No deployed route. All dependencies are server-owned. */
const SLUG='dogstar-cap',WINDOW=600000,LIMIT=5,MAX_BODY=65536;
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{10,150}$/.test(x);
function newRequestId(){const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';let value='';while(value.length<20){for(const b of crypto.getRandomValues(new Uint8Array(32))){if(b<248)value+=alphabet[b%62];if(value.length===20)break;}}return value;}
const tenantId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
export class IntakeFault extends Error{constructor(code,status){super(code);this.code=code;this.status=status;}}
const fail=(code,status)=>{throw new IntakeFault(code,status);};
const unavailable=()=>fail('INTAKE_UNAVAILABLE',503);
const invalid=()=>fail('INVALID_INPUT',400);
export const intakeLimits=Object.freeze({windowMs:WINDOW,maxNew:LIMIT,maxBodyBytes:MAX_BODY});
// Server-owned aggregate caps on new durable intake and pending-reference metadata.
// Replays never consume a second reservation. These are conservative candidate limits,
// not a claim about remaining project-wide Firebase quota.
export const defaultIntakeBudgets=Object.freeze({globalDailyRequests:100,tenantDailyRequests:60,globalMonthlyRequests:1000,tenantMonthlyRequests:600,globalDailyReferences:300,tenantDailyReferences:180,globalMonthlyReferences:3000,tenantMonthlyReferences:1800});
const budgetKeys=Object.keys(defaultIntakeBudgets);
function validBudgets(value){
 if(!obj(value)||Object.keys(value).length!==budgetKeys.length||budgetKeys.some(k=>!Number.isSafeInteger(value[k])||value[k]<1||value[k]>100000))unavailable();
 for(const dimension of ['Requests','References'])for(const period of ['Daily','Monthly'])if(value['tenant'+period+dimension]>value['global'+period+dimension])unavailable();
 for(const dimension of ['Requests','References'])for(const scope of ['global','tenant'])if(value[scope+'Daily'+dimension]>value[scope+'Monthly'+dimension])unavailable();
 return Object.freeze(Object.fromEntries(budgetKeys.map(k=>[k,value[k]])));
}
function intakeBudgetState(old,day,references,limits,prefix){
 const month=day.slice(0,7),counts=['dailyRequests','monthlyRequests','dailyReferences','monthlyReferences'];
 if(old!==null&&(!obj(old)||typeof old.day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(old.day)||old.day>day||old.month!==old.day.slice(0,7)||counts.some(k=>!Number.isSafeInteger(old[k])||old[k]<0)||old.monthlyRequests<old.dailyRequests||old.monthlyReferences<old.dailyReferences))unavailable();
 const next={day,month,dailyRequests:(old?.day===day?old.dailyRequests:0)+1,monthlyRequests:(old?.month===month?old.monthlyRequests:0)+1,dailyReferences:(old?.day===day?old.dailyReferences:0)+references,monthlyReferences:(old?.month===month?old.monthlyReferences:0)+references};
 for(const k of counts){const bound=limits[prefix+k[0].toUpperCase()+k.slice(1)];if(!Number.isSafeInteger(next[k])||next[k]>bound)fail('RATE_LIMITED',429);}
 return next;
}
function normalizedAddress(value){
 if(typeof value!=='string'||value.length>64||value!==value.trim()||!value)unavailable();
 const ipv4=value.split('.');
 if(ipv4.length===4&&ipv4.every(x=>/^(0|[1-9]\d{0,2})$/.test(x)&&Number(x)<=255))return value;
 if(!value.includes(':')||! /^[0-9a-fA-F:.]+$/.test(value))unavailable();
 try{
  const host=new URL('http://['+value+']/').hostname;
  const v=host.slice(1,-1);
  const mapped=v.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if(mapped){const a=parseInt(mapped[1],16),b=parseInt(mapped[2],16);return [a>>8,a&255,b>>8,b&255].join('.');}
  return v;
 }catch{unavailable();}
}
export async function readBody(request){
 if(request.method!=='POST')fail('METHOD_NOT_ALLOWED',405);
 if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))fail('UNSUPPORTED_MEDIA_TYPE',415);
 if(request.headers.has('content-encoding')&&request.headers.get('content-encoding')!=='identity')fail('UNSUPPORTED_MEDIA_TYPE',415);
 const length=request.headers.get('content-length');
 if(length!==null){if(!/^\d{1,10}$/.test(length))invalid();if(Number(length)>MAX_BODY)fail('PAYLOAD_TOO_LARGE',413);}
 if(!request.body)invalid();
 const reader=request.body.getReader();let total=0;const chunks=[];
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_BODY){try{await reader.cancel();}catch{}fail('PAYLOAD_TOO_LARGE',413);}chunks.push(value);}
  if(!total||(length!==null&&Number(length)!==total))invalid();
  const bytes=new Uint8Array(total);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.byteLength;}
  return bytes;
 }catch(e){if(e instanceof IntakeFault)throw e;invalid();}finally{reader.releaseLock();}
}
function checkTree(x,depth=0){
 if(depth>16)invalid();
 if(x===null||typeof x==='boolean'||typeof x==='string'||(typeof x==='number'&&Number.isFinite(x)))return;
 if(Array.isArray(x)){if(x.length>256)invalid();for(const v of x)checkTree(v,depth+1);return;}
 if(!obj(x)||Object.keys(x).length>128)invalid();
 for(const [k,v] of Object.entries(x)){if(['__proto__','constructor','prototype'].includes(k)||k.length>128)invalid();checkTree(v,depth+1);}
}
function parseBody(bytes){
 let x;try{x=JSON.parse(dec.decode(bytes));}catch{invalid();}
 checkTree(x);
 if(!obj(x)||Object.keys(x).some(k=>!['tenantSlug','submissionKey','input','references'].includes(k))||x.tenantSlug!==SLUG||!uuid(x.submissionKey)||!obj(x.input)||Object.hasOwn(x.input,'atelierId')||Object.hasOwn(x.input,'tenantId')||(x.references!==undefined&&(!Array.isArray(x.references)||x.references.length>5)))invalid();
 return x;
}
function resultShape(value,root){
 if(!obj(value)||!id(value.requestId)||!Array.isArray(value.references)||value.references.length>5)unavailable();
 const references=value.references.map(r=>{
  if(!obj(r)||!uuid(r.uploadId)||r.storagePath!==root+'/quoteRequests/'+value.requestId+'/references/'+r.uploadId)unavailable();
  return {uploadId:r.uploadId,storagePath:r.storagePath};
 });
 if(new Set(references.map(r=>r.uploadId)).size!==references.length)unavailable();
 return {requestId:value.requestId,references};
}
function rateState(prior,now){
 if(prior===null)return {startedAt:now,count:1};
 if(!obj(prior)||!Number.isSafeInteger(prior.startedAt)||prior.startedAt<0||prior.startedAt>now||!Number.isSafeInteger(prior.count)||prior.count<1||prior.count>LIMIT)unavailable();
 if(now-prior.startedAt>=WINDOW)return {startedAt:now,count:1};
 if(prior.count>=LIMIT)fail('RATE_LIMITED',429);
 return {startedAt:prior.startedAt,count:prior.count+1};
}
const response=(data,status)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
/** prepare: existing domain validation/normalization -> {input,descriptors}, excludes server timestamps.
 * stage: stage new quote and references using transaction only, no external side effects;
 * returns {requestId,references}; requestId is server generated and tx limited to creates for that quote/references. Both callbacks are trusted server code, never request-controlled.
 * The ingress adapter must supply a verified direct-edge address (never X-Forwarded-For or JSON).
 * No production binding or route is supplied by this module.
 */
export function createIntakeGuard({firestore,appCheck,rateSalt,readTrustedAddress,prepare,stage,budgets=defaultIntakeBudgets,clock=()=>Date.now()}={}){
 if(typeof firestore!=='function'||typeof appCheck?.verifyRequest!=='function'||typeof readTrustedAddress!=='function'||typeof prepare!=='function'||typeof stage!=='function'||typeof clock!=='function'||typeof rateSalt!=='string'||rateSalt.length<32||rateSalt.length>512)unavailable();
 budgets=validBudgets(budgets);
 async function handle(request){
  try{
   const bytes=await readBody(request);
   const attestation=await appCheck.verifyRequest(request);
   if(typeof attestation?.appId!=='string'||!attestation.appId)unavailable();
   const body=parseBody(bytes);
   const address=normalizedAddress(await readTrustedAddress(request));
   const key=await crypto.subtle.importKey('raw',enc.encode(rateSalt),{name:'HMAC',hash:'SHA-256'},false,['sign']);
   const bucket=hex(await crypto.subtle.sign('HMAC',key,enc.encode(address)));
   const submission=hex(await crypto.subtle.digest('SHA-256',enc.encode(body.submissionKey)));
   const outcome=await firestore().transaction({
    authorize:async({read})=>{
     const slug=await read('publicAtelierSlugs/'+SLUG);
     if(slug?.slug!==SLUG||!tenantId(slug?.atelierId))fail('INTAKE_CLOSED',403);
     const root='ateliers/'+slug.atelierId;
     const [atelier,tenant]=await Promise.all([read(root),read('publicAteliers/'+slug.atelierId)]);
     if(atelier?.active!==true||atelier?.demoWorkspace===true||tenant?.published!==true||tenant?.quoteRequestsEnabled!==true||tenant?.slug!==SLUG||tenant?.businessType!=='caps'||tenant?.demoWorkspace===true)fail('INTAKE_CLOSED',403);
     return {root,tenant};
    },
    execute:async(tx,{root,tenant})=>{
     const normalized=await prepare({input:structuredClone(body.input),references:structuredClone(body.references??[]),tenant:structuredClone(tenant)});
     if(!obj(normalized)||!obj(normalized.input)||!Array.isArray(normalized.descriptors)||normalized.descriptors.length>5||Object.hasOwn(normalized.input,'createdAt')||Object.hasOwn(normalized.input,'updatedAt'))unavailable();
     const serialized=JSON.stringify({input:normalized.input,descriptors:normalized.descriptors});
     if(enc.encode(serialized).byteLength>MAX_BODY)fail('PAYLOAD_TOO_LARGE',413);
     const payloadHash=hex(await crypto.subtle.digest('SHA-256',enc.encode(serialized)));
     const submissionPath=root+'/publicQuoteSubmissions/'+submission,ratePath=root+'/publicIntakeLimits/'+bucket;
     const prior=await tx.read(submissionPath);
     if(prior!==null){
      if(typeof prior.payloadHash!=='string'||! /^[a-f0-9]{64}$/.test(prior.payloadHash))unavailable();
      if(prior.payloadHash!==payloadHash)fail('SUBMISSION_CONFLICT',409);
      const saved=resultShape(prior,root);
      if(!await tx.read(root+'/quoteRequests/'+saved.requestId))unavailable();
      for(const ref of saved.references){const metadata=await tx.read(ref.storagePath);if(metadata?.storagePath!==ref.storagePath)unavailable();}
      return saved;
     }
     const rate=await tx.read(ratePath),now=clock();
     if(!Number.isSafeInteger(now)||now<0)unavailable();
     const next=rateState(rate,now);
     const day=new Date(now).toISOString().slice(0,10),budgetPaths=['dogstarPublicIntakeBudgets/global',root+'/publicIntakeBudgets/ledger'];
     const priorBudgets=await tx.readMany(budgetPaths);
     const nextBudgets=priorBudgets.map((old,i)=>intakeBudgetState(old,day,normalized.descriptors.length,budgets,i===0?'global':'tenant'));
     const requestId=newRequestId(),quotePath=root+'/quoteRequests/'+requestId;
     const created=new Set();
     const scopedPath=p=>{if(p!==quotePath&&!(typeof p==='string'&&p.startsWith(quotePath+'/references/')&&uuid(p.slice((quotePath+'/references/').length))))unavailable();return p;};
     const scoped=Object.freeze({
      read:p=>tx.read(scopedPath(p)),
      create:(p,value,timestamps)=>{const path=scopedPath(p);tx.create(path,value,timestamps);created.add(path);}
     });
     const staged=resultShape(await stage({tx:scoped,root,requestId,normalized,now}),root);
     if(staged.requestId!==requestId||staged.references.length!==normalized.descriptors.length||created.size!==staged.references.length+1||!created.has(quotePath)||staged.references.some(r=>!created.has(r.storagePath)))unavailable();
     // Business callback must stage the quote and references before these guard writes.
     // All reads precede writes; all effects share one commit.
     if(rate===null)tx.create(ratePath,next);else tx.update(ratePath,next);
     tx.create(submissionPath,{...staged,payloadHash},['createdAt']);
     budgetPaths.forEach((path,i)=>priorBudgets[i]===null?tx.create(path,nextBudgets[i]):tx.update(path,nextBudgets[i]));
     return staged;
    }
   });
   return response(outcome.result,200);
  }catch(e){
   const known={APP_CHECK_REQUIRED:401,APP_CHECK_INVALID:401,APP_CHECK_UNAVAILABLE:503,APP_CHECK_CONFIG_INVALID:503,INTAKE_UNAVAILABLE:503,INTAKE_CLOSED:403,INVALID_INPUT:400,UNSUPPORTED_MEDIA_TYPE:415,METHOD_NOT_ALLOWED:405,PAYLOAD_TOO_LARGE:413,RATE_LIMITED:429,SUBMISSION_CONFLICT:409,ABORTED:409,CONFLICT:409,COMMIT_UNKNOWN:503,SUBREQUEST_BUDGET:429};
   const status=Object.hasOwn(known,e?.code)?known[e.code]:503;
   return response({code:Object.hasOwn(known,e?.code)?e.code:'INTAKE_UNAVAILABLE'},status);
  }
 }
 return Object.freeze({handle});
}
