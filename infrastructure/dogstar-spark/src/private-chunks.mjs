/** Private RTDB transport candidate. The only configured provider is the isolated emulator.
 * Production requires an explicit separately validated instance/credential. Each request owns its store and bounded request/response budget. No generic paths.
 */
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {createGoogleRealtimeDatabaseTokenProvider} from './google-oauth.mjs';
import {fail,id} from './order-access.mjs';
export const CHUNK_BYTES=1024*1024,MAX_FILE_BYTES=10*CHUNK_BYTES;
export const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export const hashValid=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export const chunkSize=(size,index)=>Math.min(CHUNK_BYTES,size-index*CHUNK_BYTES);
const maxJson=1500000;
async function json(response){
 if(!response.body)fail('FILE_STORE_UNAVAILABLE',503);
 const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let size=0,text='';
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxJson){await reader.cancel();fail('FILE_STORE_UNAVAILABLE',503);}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();return {value:JSON.parse(text),size};}catch{fail('FILE_STORE_UNAVAILABLE',503);}finally{reader.releaseLock();}
}
export function createPrivateChunkStore({mode,project,origin,fetcher=fetch}={}){
 if(mode!=='emulator'||project!=='demo-cosmaker'||origin!=='http://127.0.0.1:19100'||typeof fetcher!=='function')fail('FILE_STORE_DISABLED',503);
 return internalStore({origin,query:'?ns=demo-cosmaker-default-rtdb',getToken:async()=> 'owner',fetcher});
}
/** Candidate only: operator must independently verify the actual instance and IAM before enable. */
export function createProductionPrivateChunkStoreFactory({enabled=false,instanceOrigin,serviceAccountJson,fetcher=fetch,clock}={}){
 if(enabled!==true||typeof instanceOrigin!=='string'||! /^https:\/\/cosmaker-7c53c-default-rtdb(?:\.firebaseio\.com|\.[a-z0-9-]{1,40}\.firebasedatabase\.app)$/.test(instanceOrigin))fail('FILE_STORE_DISABLED',503);
 // Validate configuration now; per-request provider avoids cross-request in-flight I/O.
 createGoogleRealtimeDatabaseTokenProvider({serviceAccountJson,fetcher,clock});
 return ()=>{const provider=createGoogleRealtimeDatabaseTokenProvider({serviceAccountJson,fetcher,clock});return internalStore({origin:instanceOrigin,query:'',getToken:()=>provider.getToken(),fetcher});};
}
function internalStore({origin,query,getToken,fetcher}){
 let requests=0,jsonBytes=0,token;
 const key=(scope,index)=>{
  if(!id(scope?.tenant)||!id(scope?.parent)||!id(scope?.file)||!['reference','photo'].includes(scope?.kind)||!Number.isSafeInteger(index)||index<0||index>=10)fail('INVALID_INPUT',400);
  return 'private-files-v1/'+scope.tenant+'/'+scope.kind+'/'+scope.parent+'/'+scope.file+'/'+index;
 };
 async function io(scope,index,method,body,conditional=false){
  if(++requests>20)fail('SUBREQUEST_BUDGET',429);
  const payload=body===undefined?undefined:JSON.stringify(body);if(payload&&payload.length>maxJson)fail('PAYLOAD_TOO_LARGE',413);
  jsonBytes+=payload?.length??0;
  let response;try{token??=await getToken();response=await fetcher(origin+'/'+key(scope,index)+'.json'+query,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(conditional?{'if-match':'null_etag'}:{})},...(payload===undefined?{}:{body:payload}),redirect:'manual',signal:AbortSignal.timeout(15000)});}catch{fail('FILE_STORE_UNAVAILABLE',503);}
  if(response.status===412&&conditional){const result=await json(response);jsonBytes+=result.size;return {conflict:true,value:result.value};}
  if(!response.ok){try{await response.body?.cancel();}catch{}fail('FILE_STORE_UNAVAILABLE',503);}
  const result=await json(response);jsonBytes+=result.size;return {conflict:false,value:result.value};
 }
 function decode(row,expected){
  if(!row||row.deleted===true||row.size!==expected||!hashValid(row.sha256)||typeof row.bytes!=='string'||row.bytes.length!==Math.ceil(expected/3)*4)fail('FILE_CHUNK_INVALID',409);
  const bytes=Buffer.from(row.bytes,'base64');
  if(bytes.length!==expected||bytes.toString('base64')!==row.bytes||digest(bytes)!==row.sha256)fail('FILE_CHUNK_INVALID',409);
  return bytes;
 }
 return Object.freeze({
  async put(scope,index,bytes){
   if(!(bytes instanceof Uint8Array)||bytes.length<1||bytes.length>CHUNK_BYTES)fail('INVALID_INPUT',400);
   const row={size:bytes.length,sha256:digest(bytes),bytes:Buffer.from(bytes).toString('base64')};
   const result=await io(scope,index,'PUT',row,true);
   if(result.conflict){
    if(result.value?.deleted===true)fail('FILE_STATE_CONFLICT',409);
    const saved=decode(result.value,bytes.length);
    if(digest(saved)!==row.sha256)fail('FILE_STATE_CONFLICT',409);
   }else if(!result.value||Object.keys(result.value).length!==3||result.value.size!==row.size||result.value.sha256!==row.sha256||result.value.bytes!==row.bytes){
    // A 2xx alone is not proof of the expected write. Retry through the existing CAS path.
    fail('FILE_STORE_UNAVAILABLE',503);
   }
   return {sha256:row.sha256,replayed:result.conflict};
  },
  async get(scope,index,expected){return decode((await io(scope,index,'GET')).value,expected);},
  // A permanent small tombstone fences in-flight null_etag writers. Never delete it
  // or reuse an object ID while stale writers could exist.
  async tombstone(scope,index){const r=await io(scope,index,'PUT',{deleted:true});if(r.value?.deleted!==true||Object.keys(r.value).length!==1)fail('FILE_STORE_UNAVAILABLE',503);},
  stats:()=>({subrequests:requests,jsonBytes})
 });
}
export async function readChunkBody(request,expected){
 if(request.method!=='PUT'||request.headers.get('content-type')!=='application/octet-stream'||(request.headers.has('content-encoding')&&request.headers.get('content-encoding')!=='identity'))fail('INVALID_INPUT',400);
 const length=request.headers.get('content-length');
 if(length!==null&&(!/^\d{1,10}$/.test(length)||Number(length)!==expected))fail(Number(length)>expected?'PAYLOAD_TOO_LARGE':'INVALID_INPUT',Number(length)>expected?413:400);
 if(!request.body)fail('INVALID_INPUT',400);
 const reader=request.body.getReader(),out=new Uint8Array(expected);let at=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;if(at+value.length>expected){await reader.cancel();fail('PAYLOAD_TOO_LARGE',413);}out.set(value,at);at+=value.length;}if(at!==expected)fail('INVALID_INPUT',400);return out;}finally{reader.releaseLock();}
}
export async function assemble(store,scope,manifest){
 const bytes=Buffer.alloc(manifest.size);let at=0;
 for(let index=0;index<manifest.count;index++){const part=await store.get(scope,index,chunkSize(manifest.size,index));bytes.set(part,at);at+=part.length;}
 if(at!==manifest.size||digest(bytes)!==manifest.sha256)fail('FILE_CONTENT_MISMATCH',409);
 return bytes;
}
