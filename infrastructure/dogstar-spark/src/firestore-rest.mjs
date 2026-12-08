/** Internal server-side adapter; no generic route or client authority. */
import {createGoogleDatastoreTokenProvider} from './google-oauth.mjs';
const PROJECT='demo-cosmaker';
const ORIGIN='http://127.0.0.1:18085';
const REAL_PROJECT='cosmaker-7c53c';
const REAL_ORIGIN='https://firestore.googleapis.com';
const MAX_BYTES=512*1024, MAX_WRITES=330, MAX_DEPTH=16;
export class FirestoreFault extends Error {
  constructor(code,status=503){super(code);this.code=code;this.status=status;}
}
const fail=(code,status)=>{throw new FirestoreFault(code,status);};
const plain=v=>v!==null&&typeof v==='object'&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
const field=k=>typeof k==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(k)&&!/^__.*__$/.test(k)&&!['constructor','prototype'].includes(k);
const fields=(obj,depth)=>{if(!plain(obj)||depth>MAX_DEPTH)fail('INVALID_VALUE',400);return Object.fromEntries(Object.entries(obj).map(([k,v])=>{if(!field(k))fail('INVALID_FIELD',400);return [k,encodeValue(v,depth+1)];}));};
export function encodeValue(v,depth=0){
  if(depth>MAX_DEPTH)fail('INVALID_VALUE',400);
  if(v===null)return {nullValue:null};
  if(typeof v==='boolean')return {booleanValue:v};
  if(typeof v==='string')return {stringValue:v};
  if(typeof v==='number'&&Number.isFinite(v)){
    if(Number.isInteger(v)&&!Number.isSafeInteger(v))fail('INVALID_INTEGER',400);
    return Number.isSafeInteger(v)?{integerValue:String(v)}:{doubleValue:v};
  }
  if(v instanceof Date&&Number.isFinite(v.getTime()))return {timestampValue:v.toISOString()};
  if(Array.isArray(v)){if(v.some(Array.isArray))fail('NESTED_ARRAY',400);return {arrayValue:{values:v.map(x=>encodeValue(x,depth+1))}};}
  if(plain(v))return {mapValue:{fields:fields(v,depth)}};
  fail('INVALID_VALUE',400);
}
function decodeFields(obj,depth=0){
  if(!plain(obj)||depth>MAX_DEPTH)fail('INVALID_RESPONSE');
  return Object.fromEntries(Object.entries(obj).map(([k,v])=>{if(!field(k)&&!(depth>0&&typeof k==='string'&&k.length<=128&&/^[a-z][a-z0-9_]*(?:[.:][a-z][a-z0-9_-]*)+$/.test(k)&&!k.split(/[.:]/).some(p=>['constructor','prototype','__proto__'].includes(p)||/^__.*__$/.test(p))))fail('UNSUPPORTED_FIELD');return [k,decodeValue(v,depth+1)];}));
}
export function decodeValue(v,depth=0){
  if(!plain(v)||Object.keys(v).length!==1||depth>MAX_DEPTH)fail('INVALID_RESPONSE');
  const [key]=Object.keys(v),val=v[key];
  switch(key){
    case 'nullValue': if(val===null)return null;break;
    case 'booleanValue': if(typeof val==='boolean')return val;break;
    case 'stringValue': if(typeof val==='string')return val;break;
    case 'integerValue': if(typeof val==='string'&&/^-?\d+$/.test(val)&&Number.isSafeInteger(Number(val)))return Number(val);break;
    case 'doubleValue': if(typeof val==='number'&&Number.isFinite(val))return val;break;
    case 'timestampValue': if(typeof val==='string'&&Number.isFinite(Date.parse(val)))return new Date(val);break;
    case 'mapValue': if(plain(val))return decodeFields(val.fields??{},depth);break;
    case 'arrayValue': if(plain(val)&&Array.isArray(val.values??[]))return (val.values??[]).map(x=>decodeValue(x,depth+1));break;
  }
  fail('UNSUPPORTED_FIRESTORE_VALUE');
}
function documentName(path,root){
  if(typeof path!=='string'||path.length>1024)fail('INVALID_PATH',400);
  const parts=path.split('/');
  if(parts.length<2||parts.length>20||parts.length%2||parts.some(x=>! /^[A-Za-z0-9_-]{1,128}$/.test(x)||/^__.*__$/.test(x)))fail('INVALID_PATH',400);
  return root+'/'+path;
}
async function boundedJson(response){
  if(!response.body)fail('INVALID_RESPONSE');
  const reader=response.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
  let bytes=0, body='';
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;
      bytes+=value.byteLength;if(bytes>MAX_BYTES){await reader.cancel();fail('RESPONSE_LIMIT');}
      body+=decoder.decode(value,{stream:true});
    }
    body+=decoder.decode();
    return JSON.parse(body);
  }catch(e){if(e instanceof FirestoreFault)throw e;fail('INVALID_RESPONSE');}
  finally{reader.releaseLock();}
}
export function createFirestoreRest({mode,project,origin,fetcher=fetch,maxRequests=40,maxAttempts=3}={}){
  if(mode!=='emulator'||project!==PROJECT||origin!==ORIGIN)fail('EMULATOR_ONLY');
  return createInternalRest({project:PROJECT,origin:ORIGIN,fetcher,maxRequests,maxAttempts,getToken:async()=> 'owner'});
}
/** Explicitly opt-in candidate factory. No route is wired and no real key is stored here.
 * IAM bypasses Firestore Rules; only server-owned domain callbacks may use this.
 * Each operation obtains one cached OAuth token; no retry on HTTP 401/403.
 */
export function createProductionFirestoreFactory({enabled,serviceAccountJson,fetcher=fetch,clock}={}){
  if(enabled!==true)fail('PRODUCTION_DISABLED');
  const provider=createGoogleDatastoreTokenProvider({serviceAccountJson,fetcher,clock});
  return ()=>createInternalRest({project:REAL_PROJECT,origin:REAL_ORIGIN,fetcher,maxRequests:40,maxAttempts:3,getToken:()=>provider.getToken()});
}
function createInternalRest({project,origin,fetcher,maxRequests,maxAttempts,getToken}){
  const root='projects/'+project+'/databases/(default)/documents';
  if(typeof fetcher!=='function'||!Number.isInteger(maxRequests)||maxRequests<4||maxRequests>40||!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>3)fail('INVALID_CONFIG',400);
  // One instance per operation; counts include all attempts and rollback calls.
  let used=false,requests=0,accessToken,budget=maxRequests;
  async function rpc(suffix,payload,rollback=false){
    if(requests>=budget-(rollback?0:1))fail('SUBREQUEST_BUDGET',429);
    const body=JSON.stringify(payload);
    if(new TextEncoder().encode(body).byteLength>MAX_BYTES)fail('REQUEST_LIMIT',413);
    requests++;
    let r;
    try{r=await fetcher(origin+'/v1/'+root+suffix,{method:'POST',headers:{Authorization:'Bearer '+accessToken,'Content-Type':'application/json'},body,redirect:'manual',signal:AbortSignal.timeout(8000)});}
    catch{fail(suffix===':commit'?'COMMIT_UNKNOWN':'FIRESTORE_UNAVAILABLE');}
    // Pinned workerd predates redirect:error. Never follow or parse redirects.
    if(r.status>=300&&r.status<400){try{await r.body?.cancel();}catch{/* ignore cancellation failure */}fail(suffix===':commit'?'COMMIT_UNKNOWN':'FIRESTORE_REJECTED');}
    let j;
    try{j=await boundedJson(r);}
    catch(e){if(suffix===':commit')fail('COMMIT_UNKNOWN');throw e;}
    if(!r.ok){
      if(r.status===409&&j?.error?.status==='ABORTED')fail('ABORTED',409);
      if(suffix===':commit'&&r.status>=500)fail('COMMIT_UNKNOWN');
      if(['ALREADY_EXISTS','FAILED_PRECONDITION'].includes(j?.error?.status))fail('CONFLICT',409);
      fail('FIRESTORE_REJECTED',503);
    }
    return j;
  }
  async function transaction({authorize,execute,writeLimit=16,requestLimit=maxRequests}={}){
    if(used)fail('OPERATION_ALREADY_USED',400);
    used=true;
    if(!Number.isSafeInteger(requestLimit)||requestLimit<4||requestLimit>maxRequests)fail('INVALID_CONFIG',400);
    budget=requestLimit;
    if(!Number.isSafeInteger(writeLimit)||writeLimit<1||writeLimit>MAX_WRITES)fail('INVALID_CONFIG',400);
    if(typeof authorize!=='function'||typeof execute!=='function')fail('AUTHORIZATION_REQUIRED',403);
    accessToken=await getToken();
    for(let attempt=1;attempt<=maxAttempts;attempt++){
      let token,closed=false,writePhase=false,pending=0;
      const seen=new Map(),writes=new Map();
      async function readMany(paths){
        if(closed||writePhase)fail('READ_AFTER_WRITE',400);
        if(!Array.isArray(paths)||!paths.length||paths.length>110||new Set(paths).size!==paths.length)fail('INVALID_PATH',400);
        const missing=paths.filter(p=>!seen.has(p));
        for(const path of paths)documentName(path,root);
        if(missing.length){
          const byName=new Map(missing.map(path=>[documentName(path,root),path]));
          pending++;
          try{
            const rows=await rpc(':batchGet',{documents:[...byName.keys()],transaction:token});
            if(!Array.isArray(rows)||rows.length!==missing.length)fail('INVALID_RESPONSE');
            const received=new Set();
            for(const row of rows){
              const name=row?.found?.name??row?.missing,path=byName.get(name);
              if(!path||received.has(name)||Boolean(row.found)===Boolean(row.missing))fail('INVALID_RESPONSE');
              received.add(name);
              if(row.missing){seen.set(path,null);continue;}
              if(typeof row.found.updateTime!=='string'||!Number.isFinite(Date.parse(row.found.updateTime)))fail('INVALID_RESPONSE');
              seen.set(path,{version:row.found.updateTime,data:decodeFields(row.found.fields??{}),rawFields:row.found.fields??{}});
            }
          }finally{pending--;}
        }
        return paths.map(path=>structuredClone(seen.get(path)?.data??null));
      }
      async function read(path){return (await readMany([path]))[0];}
      // Server-owned domain queries only. No generic HTTP query route.
      async function queryCollection(path,{filters=[],orderBy,limit=100,truncate=false,afterId}={}){
        if(closed||writePhase)fail('READ_AFTER_WRITE',400);
        const parts=typeof path==='string'?path.split('/'):[];
        const collection=parts.pop(),parent=parts.join('/');
        if(!parent||!field(collection)||!Number.isSafeInteger(limit)||limit<1||limit>100||!Array.isArray(filters)||filters.length>3)fail('INVALID_QUERY',400);
        documentName(parent,root);
        const visibleQuoteStatuses=['sent','approved','rejected','expired'];
        const matches=(data,f)=>f.op==='IN'?f.value.includes(data[f.fieldPath]):data[f.fieldPath]===f.value;
        const clauses=filters.map(({fieldPath,value,op='EQUAL'})=>{
          if(op==='IN'){
            if(collection!=='quotes'||fieldPath!=='status'||!Array.isArray(value)||value.length!==4||new Set(value).size!==4||value.some(v=>!visibleQuoteStatuses.includes(v)))fail('INVALID_QUERY',400);
          }else if(op!=='EQUAL'||!['email','clientId','clientUserId','active','stageId','visibleToClient','uploadStatus','userId','orderId'].includes(fieldPath)||!['string','boolean'].includes(typeof value))fail('INVALID_QUERY',400);
          return {fieldFilter:{field:{fieldPath},op,value:encodeValue(value)}};
        });
        if(orderBy!==undefined&&!['updatedAt','createdAt'].includes(orderBy))fail('INVALID_QUERY',400);
        if(afterId!==undefined&&(!orderBy||typeof afterId!=='string'||! /^[A-Za-z0-9_-]{1,128}$/.test(afterId)||/^__.*__$/.test(afterId)))fail('INVALID_QUERY',400);
        let cursor;
        if(afterId!==undefined){
          const key=path+'/'+afterId,anchor=seen.get(key);
          const stamp=anchor?.rawFields?.[orderBy]?.timestampValue;
          if(!anchor||typeof stamp!=='string'||!Number.isFinite(Date.parse(stamp))||filters.some(f=>!matches(anchor.data,f)))fail('INVALID_QUERY',400);
          cursor={values:[{timestampValue:stamp},{referenceValue:documentName(key,root)}],before:false};
        }
        const structuredQuery={from:[{collectionId:collection}],limit:limit+(truncate?0:1),...(clauses.length?{where:clauses.length===1?clauses[0]:{compositeFilter:{op:'AND',filters:clauses}}}:{}),...(orderBy?{orderBy:[{field:{fieldPath:orderBy},direction:'DESCENDING'},{field:{fieldPath:'__name__'},direction:'DESCENDING'}]}:{}),...(cursor?{startAt:cursor}:{})};
        pending++;
        try{
          const rows=await rpc('/'+parent+':runQuery',{structuredQuery,transaction:token});
          if(!Array.isArray(rows)||rows.length>limit+2)fail('INVALID_RESPONSE');
          const prefix=root+'/'+path+'/',out=[],ids=new Set();
          for(const row of rows){
            if(!row?.document){if(typeof row?.readTime!=='string'||row.skippedResults)fail('INVALID_RESPONSE');continue;}
            const d=row.document;
            if(typeof d.name!=='string'||!d.name.startsWith(prefix)||typeof d.updateTime!=='string'||!Number.isFinite(Date.parse(d.updateTime)))fail('INVALID_RESPONSE');
            const id=d.name.slice(prefix.length),key=path+'/'+id;
            if(documentName(key,root)!==d.name||id.includes('/')||ids.has(id))fail('INVALID_RESPONSE');
            ids.add(id);const data=decodeFields(d.fields??{});
            seen.set(key,{version:d.updateTime,data,rawFields:d.fields??{}});out.push({id,data:structuredClone(data)});
          }
          if(out.length>limit)fail('QUERY_LIMIT',503);
          return out;
        }finally{pending--;}
      }
      // Dedicated shared legacy portal scan. Only the two historical email queries,
      // fixed selected fields and fixed upper bound; no arbitrary collection group.
      async function queryLegacyClientRows(kind,email,afterPath){
        if(closed||writePhase)fail('READ_AFTER_WRITE',400);
        if(!['quotes','orders'].includes(kind)||typeof email!=='string'||email.length>254||!email.includes('@'))fail('INVALID_QUERY',400);
        const visible=['sent','approved','rejected','expired'],pathPattern=new RegExp('^ateliers/([A-Za-z0-9_-]{1,128})/'+kind+'/([A-Za-z0-9_-]{1,128})
        if(closed||pending||!seen.has(path)||writes.has(path)||writes.size>=writeLimit)fail('INVALID_WRITE_SEQUENCE',400);
        const name=documentName(path,root), prior=seen.get(path);
        if(create?prior!==null:prior===null)fail('CONFLICT',409);
        const encoded=fields(value,0),keys=Object.keys(encoded);
        if(!keys.length)fail('EMPTY_WRITE',400);
        // Only these server-owned top-level timestamps are supported. No arbitrary transforms.
        if(!Array.isArray(serverTimestamps)||serverTimestamps.length>2||new Set(serverTimestamps).size!==serverTimestamps.length||serverTimestamps.some(k=>!['createdAt','updatedAt','timestamp','supersededAt','capturedAt'].includes(k)||Object.hasOwn(encoded,k))||(!create&&serverTimestamps.some(k=>!['updatedAt','supersededAt'].includes(k))))fail('INVALID_TRANSFORM',400);
        const transforms=serverTimestamps.map(fieldPath=>({fieldPath,setToServerValue:'REQUEST_TIME'}));
        writePhase=true;
        writes.set(path,{update:{name,fields:encoded},currentDocument:create?{exists:false}:{updateTime:prior.version},...(create||replace?{}:{updateMask:{fieldPaths:keys}}),...(transforms.length?{updateTransforms:transforms}:{})});
      }
      try{
        const started=await rpc(':beginTransaction',{options:{readWrite:{}}});
        token=started?.transaction;
        if(typeof token!=='string'||! /^[A-Za-z0-9+/=_-]{1,4096}$/.test(token))fail('INVALID_TRANSACTION');
        // Authorization is reevaluated inside every transaction attempt, before exposing writes.
        const grant=await authorize(Object.freeze({read,readMany}));
        if(!grant||typeof grant!=='object')fail('PERMISSION_DENIED',403);
        const result=await execute(Object.freeze({read,readMany,queryCollection,queryLegacyClientRows,create:(p,v,t)=>write(p,v,true,t),update:(p,v,t)=>write(p,v,false,t),replace:(p,v)=>write(p,v,false,[],true)}),grant);
        closed=true;
        if(pending)fail('UNAWAITED_READ',400);
        // A transaction that made only reads has no durable write to confirm. Close it
        // with rollback instead of requiring write metadata on an empty commit.
        if(!writes.size){
          const readToken=token;token=undefined;
          await rpc(':rollback',{transaction:readToken},true);
          return {result,attempts:attempt,subrequests:requests};
        }
        const commit=await rpc(':commit',{transaction:token,writes:[...writes.values()]});
        if(!plain(commit)||!Array.isArray(commit.writeResults)||commit.writeResults.length!==writes.size||typeof commit.commitTime!=='string'||!Number.isFinite(Date.parse(commit.commitTime)))fail('COMMIT_UNKNOWN');
        for(const [i,w] of [...writes.values()].entries()){
          if(w.updateTransforms?.length){
            const values=commit.writeResults[i]?.transformResults;
            if(!Array.isArray(values)||values.length!==w.updateTransforms.length||values.some(v=>typeof v?.timestampValue!=='string'||!Number.isFinite(Date.parse(v.timestampValue))))fail('COMMIT_UNKNOWN');
          }
        }
        return {result,attempts:attempt,subrequests:requests};
      }catch(e){
        closed=true;
        // An ambiguous commit must not be replayed automatically. Caller must reconcile
        // the domain idempotency record before reporting success or retrying the request.
        if(token){try{await rpc(':rollback',{transaction:token},true);}catch{/* server transaction expires */}}
        if(e?.code!=='ABORTED'||attempt===maxAttempts||requests>=budget-3)throw e;
        // Explicit ABORTED only: bounded randomized backoff avoids synchronized retry storms.
        // No retry for ambiguous commits, permission denial or failed preconditions.
        const jitter=crypto.getRandomValues(new Uint32Array(1))[0]/4294967296;
        const backoff=(100+Math.floor(jitter*400))*2**(attempt-1);
        await new Promise(resolve=>setTimeout(resolve,backoff));
      }
    }
    fail('ABORTED',409);
  }
  return Object.freeze({transaction});
}
);
        const common=['email','status','createdAt','updatedAt','requestId','clientId'];
        const selected=kind==='quotes'?[...common,'materialsCost','laborCost','otherCost','urgencyFee','shipping','discount','subtotal','total','depositPercentage','depositAmount','validUntil','expectedStartDate','expectedCompletionDate']:[...common,'quoteId','clientName','character','franchise','category','description','priority','progress','amountPaid','amountRemaining','expectedDeliveryDate','approvedQuoteSnapshot.total','approvedQuoteSnapshot.depositAmount','approvedQuoteSnapshot.depositPercentage','approvedQuoteSnapshot.expectedStartDate','approvedQuoteSnapshot.expectedCompletionDate'];
        const clauses=[{fieldFilter:{field:{fieldPath:'email'},op:'EQUAL',value:encodeValue(email)}}];
        if(kind==='quotes')clauses.push({fieldFilter:{field:{fieldPath:'status'},op:'IN',value:encodeValue(visible)}});
        let cursor;
        if(afterPath!==undefined){
          const a=seen.get(afterPath),stamp=a?.rawFields?.createdAt?.timestampValue;
          if(!pathPattern.test(afterPath)||!a||a.data.email!==email||(kind==='quotes'&&!visible.includes(a.data.status))||typeof stamp!=='string'||!Number.isFinite(Date.parse(stamp)))fail('INVALID_QUERY',400);
          cursor={values:[{timestampValue:stamp},{referenceValue:documentName(afterPath,root)}],before:false};
        }
        const structuredQuery={from:[{collectionId:kind,allDescendants:true}],select:{fields:selected.map(fieldPath=>({fieldPath}))},where:clauses.length===1?clauses[0]:{compositeFilter:{op:'AND',filters:clauses}},orderBy:[{field:{fieldPath:'createdAt'},direction:'DESCENDING'},{field:{fieldPath:'__name__'},direction:'DESCENDING'}],limit:60,...(cursor?{startAt:cursor}:{})};
        pending++;
        try{
          const rows=await rpc(':runQuery',{structuredQuery,transaction:token});
          if(!Array.isArray(rows)||rows.length>62)fail('INVALID_RESPONSE');
          const prefix=root+'/',out=[],ids=new Set();let scanned=0;
          for(const row of rows){
            if(!row?.document){if(typeof row?.readTime!=='string'||row.skippedResults)fail('INVALID_RESPONSE');continue;}
            scanned++;const d=row.document;
            if(typeof d.name!=='string'||!d.name.startsWith(prefix)||ids.has(d.name)||typeof d.updateTime!=='string'||!Number.isFinite(Date.parse(d.updateTime)))fail('INVALID_RESPONSE');
            ids.add(d.name);const path=d.name.slice(prefix.length),match=path.match(pathPattern);
            // Never project noncanonical collection-group locations.
            if(!match)continue;
            if(documentName(path,root)!==d.name)fail('INVALID_RESPONSE');
            const data=decodeFields(d.fields??{});
            if(data.email!==email||!(data.createdAt instanceof Date)||(kind==='quotes'&&!visible.includes(data.status)))fail('INVALID_RESPONSE');
            out.push({id:match[2],atelierId:match[1],data});
          }
          if(scanned>60)fail('INVALID_RESPONSE');
          return {rows:out,scanned};
        }finally{pending--;}
      }
      function write(path,value,create,serverTimestamps=[],replace=false){
        if(closed||pending||!seen.has(path)||writes.has(path)||writes.size>=writeLimit)fail('INVALID_WRITE_SEQUENCE',400);
        const name=documentName(path,root), prior=seen.get(path);
        if(create?prior!==null:prior===null)fail('CONFLICT',409);
        const encoded=fields(value,0),keys=Object.keys(encoded);
        if(!keys.length)fail('EMPTY_WRITE',400);
        // Only these server-owned top-level timestamps are supported. No arbitrary transforms.
        if(!Array.isArray(serverTimestamps)||serverTimestamps.length>2||new Set(serverTimestamps).size!==serverTimestamps.length||serverTimestamps.some(k=>!['createdAt','updatedAt','timestamp','supersededAt','capturedAt'].includes(k)||Object.hasOwn(encoded,k))||(!create&&serverTimestamps.some(k=>!['updatedAt','supersededAt'].includes(k))))fail('INVALID_TRANSFORM',400);
        const transforms=serverTimestamps.map(fieldPath=>({fieldPath,setToServerValue:'REQUEST_TIME'}));
        writePhase=true;
        writes.set(path,{update:{name,fields:encoded},currentDocument:create?{exists:false}:{updateTime:prior.version},...(create||replace?{}:{updateMask:{fieldPaths:keys}}),...(transforms.length?{updateTransforms:transforms}:{})});
      }
      try{
        const started=await rpc(':beginTransaction',{options:{readWrite:{}}});
        token=started?.transaction;
        if(typeof token!=='string'||! /^[A-Za-z0-9+/=_-]{1,4096}$/.test(token))fail('INVALID_TRANSACTION');
        // Authorization is reevaluated inside every transaction attempt, before exposing writes.
        const grant=await authorize(Object.freeze({read,readMany}));
        if(!grant||typeof grant!=='object')fail('PERMISSION_DENIED',403);
        const result=await execute(Object.freeze({read,readMany,queryCollection,create:(p,v,t)=>write(p,v,true,t),update:(p,v,t)=>write(p,v,false,t),replace:(p,v)=>write(p,v,false,[],true)}),grant);
        closed=true;
        if(pending)fail('UNAWAITED_READ',400);
        // A transaction that made only reads has no durable write to confirm. Close it
        // with rollback instead of requiring write metadata on an empty commit.
        if(!writes.size){
          const readToken=token;token=undefined;
          await rpc(':rollback',{transaction:readToken},true);
          return {result,attempts:attempt,subrequests:requests};
        }
        const commit=await rpc(':commit',{transaction:token,writes:[...writes.values()]});
        if(!plain(commit)||!Array.isArray(commit.writeResults)||commit.writeResults.length!==writes.size||typeof commit.commitTime!=='string'||!Number.isFinite(Date.parse(commit.commitTime)))fail('COMMIT_UNKNOWN');
        for(const [i,w] of [...writes.values()].entries()){
          if(w.updateTransforms?.length){
            const values=commit.writeResults[i]?.transformResults;
            if(!Array.isArray(values)||values.length!==w.updateTransforms.length||values.some(v=>typeof v?.timestampValue!=='string'||!Number.isFinite(Date.parse(v.timestampValue))))fail('COMMIT_UNKNOWN');
          }
        }
        return {result,attempts:attempt,subrequests:requests};
      }catch(e){
        closed=true;
        // An ambiguous commit must not be replayed automatically. Caller must reconcile
        // the domain idempotency record before reporting success or retrying the request.
        if(token){try{await rpc(':rollback',{transaction:token},true);}catch{/* server transaction expires */}}
        if(e?.code!=='ABORTED'||attempt===maxAttempts||requests>=budget-3)throw e;
        // Explicit ABORTED only: bounded randomized backoff avoids synchronized retry storms.
        // No retry for ambiguous commits, permission denial or failed preconditions.
        const jitter=crypto.getRandomValues(new Uint32Array(1))[0]/4294967296;
        const backoff=(100+Math.floor(jitter*400))*2**(attempt-1);
        await new Promise(resolve=>setTimeout(resolve,backoff));
      }
    }
    fail('ABORTED',409);
  }
  return Object.freeze({transaction});
}
