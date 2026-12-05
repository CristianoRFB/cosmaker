/** Transport feasibility only. No production auth, image decoder, quota ledger or product integration. */
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {splitChunks} from './chunks.mjs';
const MAX=20*1024*1024,CHUNK=1024*1024;
const sha=b=>createHash('sha256').update(b).digest('hex');
class Fault extends Error{constructor(message,status=400){super(message);this.status=status;}}
function config(env){
  if(env.MODE!=='emulator'||env.PROJECT_ID!=='demo-cosmaker')throw new Fault('EMULATOR_ONLY',503);
  let url;try{url=new URL(env.DATABASE_ORIGIN);}catch{throw new Fault('LOOPBACK_ONLY',503);}
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.pathname!=='/'||url.username||url.password||url.search||url.hash)throw new Fault('LOOPBACK_ONLY',503);
  return url.origin;
}
function context(env){
  const origin=config(env);let count=0,wire=0;
  const io=async(path,method='GET',body,headers={})=>{
    if(++count>46)throw new Fault('SUBREQUEST_BUDGET',429);
    const payload=body===undefined?undefined:JSON.stringify(body);wire+=payload?.length||0;
    const response=await fetch(origin+'/transport-proof/'+path+'.json?ns=demo-cosmaker-default-rtdb',{method,headers:{Authorization:'Bearer owner','Content-Type':'application/json',...headers},...(payload===undefined?{}:{body:payload}),redirect:'manual',signal:AbortSignal.timeout(15000)});
    if(response.status===412)throw new Fault('IMMUTABLE_CONFLICT',409);
    if(!response.ok)throw new Fault('DATABASE_UNAVAILABLE',503);
    // All values are bounded by the known chunk protocol. Never fetch a whole object subtree.
    const text=await response.text();if(text.length>1500000)throw new Fault('METADATA_LIMIT',503);
    wire+=text.length;return JSON.parse(text);
  };
  return {io,stats:()=>({subrequests:count,jsonBytes:wire})};
}
async function chunk(io,id,index){
  const item=await io('chunks/'+id+'/'+index);
  if(!item||typeof item.bytes!=='string'||item.bytes.length>Math.ceil(CHUNK/3)*4||!Number.isInteger(item.size)||item.size<1||item.size>CHUNK)throw new Fault('CHUNK_MISSING',503);
  const bytes=Buffer.from(item.bytes,'base64');if(bytes.length!==item.size||sha(bytes)!==item.sha256)throw new Fault('CHUNK_CORRUPTED',503);
  return bytes;
}
function manifest(value){
  if(!value||value.status!=='ready'||!Number.isInteger(value.size)||value.size<1||value.size>MAX||value.count!==Math.ceil(value.size/CHUNK)||!(/^[a-f0-9]{64}$/).test(value.sha256))throw new Fault('OBJECT_NOT_READY',409);
  return value;
}
const worker={
  async fetch(request,env){
    try{
      const {io,stats}=context(env);const route=new URL(request.url).pathname.match(/^\/objects\/([a-z0-9-]{1,80})$/);
      if(!route)throw new Fault('NOT_FOUND',404);const id=route[1];
      if(request.method==='PUT'){
        const expected=request.headers.get('x-content-sha256'),size=Number(request.headers.get('x-file-size'));
        if(!(/^[a-f0-9]{64}$/).test(expected||'')||!Number.isSafeInteger(size)||size<1||size>MAX)throw new Fault('INVALID_MANIFEST');
        const existing=await io('manifests/'+id);
        if(existing){if(existing.status==='ready'&&existing.sha256===expected&&existing.size===size)return Response.json({id,...stats(),replayed:true});throw new Fault('IMMUTABLE_CONFLICT',409);}
        await io('manifests/'+id,'PUT',{status:'pending',sha256:expected,size},{'if-match':'null_etag'});
        const global=createHash('sha256');let count=0,total=0;
        for await(const bytes of splitChunks(request.body,MAX,CHUNK)){
          total+=bytes.length;global.update(bytes);
          await io('chunks/'+id+'/'+count++,'PUT',{bytes:Buffer.from(bytes).toString('base64'),sha256:sha(bytes),size:bytes.length},{'if-match':'null_etag'});
        }
        if(total!==size||global.digest('hex')!==expected)throw new Fault('CONTENT_MISMATCH');
        // Only this reservation's writer can reach this path. No mutable overwrite API exists.
        await io('manifests/'+id,'PUT',{status:'ready',size:total,count,sha256:expected});
        return Response.json({id,count,...stats(),replayed:false}, {status:201});
      }
      if(request.method==='GET'){
        const m=manifest(await io('manifests/'+id));const global=createHash('sha256');let size=0;
        // Verify the complete immutable object before returning any bytes. Second pass streams it.
        for(let n=0;n<m.count;n++){const bytes=await chunk(io,id,n);global.update(bytes);size+=bytes.length;}
        if(size!==m.size||global.digest('hex')!==m.sha256)throw new Fault('CONTENT_MISMATCH',503);
        let at=0;
        const stream=new ReadableStream({async pull(controller){try{if(at===m.count){controller.close();return;}controller.enqueue(await chunk(io,id,at++));}catch(e){controller.error(e);}}});
        return new Response(stream,{headers:{'Content-Type':'application/octet-stream','Content-Length':String(m.size),'Cache-Control':'private, no-store','X-Proof-Only':'EMULATOR_TRANSPORT_NOT_PRODUCT','X-Preflight-Subrequests':String(stats().subrequests),'X-Expected-Total-Subrequests':String(1+2*m.count)}});
      }
      throw new Fault('METHOD_NOT_ALLOWED',405);
    }catch(e){return Response.json({error:e instanceof Fault?e.message:'TRANSPORT_FAILED',proofOnly:true},{status:e instanceof Fault?e.status:400});}
  },
};
export default worker;
