import { describe, expect, it, vi } from 'vitest';
import {
  createDogstarFileTransport, dogstarReferenceTarget, parseDogstarFileManifest,
  DOGSTAR_CHUNK_BYTES, DOGSTAR_MAX_FILE_BYTES,
} from '@/services/firebase/dogstar-private-files';

const id = '12345678-1234-4123-8123-123456789abc';
const key = '87654321-4321-4123-8123-abcdef123456';
const scope = {kind:'reference' as const, atelierId:'synthetic', parentId:'request1', uploadId:id};
const target = {...scope, submissionKey:key};
const photo = {...scope, kind:'photo' as const};
const base = '/api/files/reference/synthetic/request1/' + id + '/';
const hash = async (blob: Blob) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), x => x.toString(16).padStart(2,'0')).join('');
const manifest = (size:number, sha256:string, status='pending') => ({
  status, size, sha256, count:Math.ceil(size/DOGSTAR_CHUNK_BYTES), chunkBytes:DOGSTAR_CHUNK_BYTES, expiresMs:123456789,
});
const json = (value:unknown) => Response.json(value);
const session = async (authenticated:boolean) => ({uid:authenticated?'user1':null,idToken:authenticated?'synthetic-token':null,appCheckToken:'synthetic-attestation'});
function setup(handler:(path:string, init:RequestInit)=>Promise<Response>|Response, currentUid=()=> 'user1') {
  const fetcher=vi.fn(async (path:RequestInfo|URL, init?:RequestInit)=>handler(String(path),init!));
  return {fetcher, client:createDogstarFileTransport({enabled:true,fetcher,getSession:session,currentUid})};
}

describe('Dogstar binary file consumer (synthetic transport contract)',()=>{
  it('is default-off and rejects paths/capabilities before egress', async()=>{
    const fetcher=vi.fn<typeof fetch>();
    expect(()=>createDogstarFileTransport({fetcher,getSession:session,currentUid:()=>null})).toThrow();
    const {client}=createDogstarFileTransportForTest(fetcher);
    await expect(client.status({...target,atelierId:'../other'})).rejects.toThrow();
    await expect(client.status({...target,submissionKey:'bad'})).rejects.toThrow();
    await expect(client.download({...scope,uploadId:'https://example.invalid'})).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    expect(()=>dogstarReferenceTarget('request1',{uploadId:id,storagePath:'ateliers/synthetic/quoteRequests/other/references/'+id},key)).toThrow();
  });
  it('uses exact receipt scope, hashes, 1MiB chunks and only confirms ready after complete', async()=>{
    const bytes=new Uint8Array(DOGSTAR_CHUNK_BYTES+17);bytes[0]=9;bytes[bytes.length-1]=7;
    const file=new Blob([bytes],{type:'image/png'}), digest=await hash(file), progress:number[]=[];
    const {client,fetcher}=setup(async(path,init)=>{
      const h=new Headers(init.headers);
      expect(h.get('x-firebase-appcheck')).toBe('synthetic-attestation');
      expect(h.get('x-submission-key')).toBe(key);
      expect(h.has('authorization')).toBe(false);
      expect(init.redirect).toBe('error');expect(init.mode).toBe('same-origin');
      if(path===base+'begin'){
        expect(h.get('x-file-size')).toBe(String(file.size));expect(h.get('x-file-sha256')).toBe(digest);
        return json(manifest(file.size,digest));
      }
      if(path.startsWith(base+'chunk/')){
        const index=Number(path.at(-1)), chunk=init.body as Blob;
        expect(chunk.size).toBe(index===0?DOGSTAR_CHUNK_BYTES:17);
        expect(init.method).toBe('PUT');expect(h.get('content-type')).toBe('application/octet-stream');
        return json({index,sha256:await hash(chunk),replayed:index===0});
      }
      expect(path).toBe(base+'complete');
      return json(manifest(file.size,digest,'ready'));
    });
    const bound=dogstarReferenceTarget('request1',{uploadId:id,storagePath:'ateliers/synthetic/quoteRequests/request1/references/'+id},key);
    expect(await client.upload(bound,file,{onProgress:n=>progress.push(n)})).toEqual(manifest(file.size,digest,'ready'));
    expect(progress).toEqual([DOGSTAR_CHUNK_BYTES,file.size]);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it('resumes an already completed upload without resending bytes',async()=>{
    const file=new Blob(['bytes'],{type:'image/webp'}),digest=await hash(file);
    const {client,fetcher}=setup(()=>json(manifest(file.size,digest,'ready')));
    expect((await client.upload(target,file)).status).toBe('ready');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('refuses oversized input and malformed manifests or chunk receipts without complete',async()=>{
    const file=new Blob(['bytes'],{type:'image/jpeg'}),digest=await hash(file);
    const {client,fetcher}=setup((path)=>path.endsWith('/begin')?json(manifest(file.size,digest)):json({index:0,sha256:'0'.repeat(64),replayed:false}));
    await expect(client.upload(target,new Blob([new Uint8Array(DOGSTAR_MAX_FILE_BYTES+1)],{type:'image/png'}))).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    await expect(client.upload(target,file)).rejects.toThrow();
    expect(fetcher.mock.calls.map(x=>String(x[0]))).toEqual([base+'begin',base+'chunk/0']);
    expect(()=>parseDogstarFileManifest({...manifest(file.size,digest),count:2})).toThrow();
    expect(()=>parseDogstarFileManifest(manifest(file.size,digest),{size:file.size+1,sha256:digest})).toThrow();
  });
  it('does not mark pending completion or server quota denial as success',async()=>{
    const file=new Blob(['bytes'],{type:'image/png'}),digest=await hash(file);
    const {client}=setup(async(path,init)=>{
      if(path.endsWith('/chunk/0'))return json({index:0,sha256:await hash(init.body as Blob),replayed:false});
      return json(manifest(file.size,digest));
    });
    await expect(client.upload(target,file)).rejects.toThrow();
    const denied=setup(()=>new Response('private provider data',{status:429})).client;
    await expect(denied.upload(target,file)).rejects.toMatchObject({status:429,code:'HTTP'});
  });
  it('downloads only authenticated bytes with matching type, length and digest, never a receipt',async()=>{
    const file=new Blob(['bytes'],{type:'image/webp'}),digest=await hash(file);
    const {client}=setup((path,init)=>{
      expect(path).toBe(base+'client-download');
      const headers=new Headers(init.headers);
      expect(headers.get('authorization')).toBe('Bearer synthetic-token');expect(headers.has('x-submission-key')).toBe(false);
      return new Response(file,{headers:{'Content-Type':file.type,'Content-Length':String(file.size),'X-Content-SHA256':digest}});
    });
    const downloaded=await client.download(target,{asClient:true,expectedSha256:digest});
    expect(await hash(downloaded)).toBe(digest);
    const bad=setup(()=>new Response('other',{headers:{'Content-Type':file.type,'Content-Length':String(file.size),'X-Content-SHA256':digest}})).client;
    await expect(bad.download(scope)).rejects.toThrow();
    const tooLarge=setup(()=>new Response(file,{headers:{'Content-Type':file.type,'Content-Length':String(DOGSTAR_MAX_FILE_BYTES+1),'X-Content-SHA256':digest}})).client;
    await expect(tooLarge.download(scope)).rejects.toThrow();
  });
  it('fails closed if the active identity changes during a photo operation',async()=>{
    let uid='user1';
    const file=new Blob(['bytes'],{type:'image/png'}),digest=await hash(file);
    const {client,fetcher}=setup((_path,init)=>{
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer synthetic-token');
      uid='user2';return json(manifest(file.size,digest));
    },()=>uid);
    await expect(client.upload(photo,file)).rejects.toMatchObject({code:'SESSION'});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('accepts a confirmed discard before begin; rejects an unconfirmed discard or cancelled request',async()=>{
    const {client,fetcher}=setup(()=>json({status:'discarded',count:0}));
    await expect(client.discard(target)).resolves.toBeUndefined();
    const pending=setup(()=>json({status:'discarding',count:0})).client;
    await expect(pending.discard(target)).rejects.toThrow();
    const controller=new AbortController();controller.abort();
    await expect(client.status(target,controller.signal)).rejects.toMatchObject({code:'ABORTED'});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
function createDogstarFileTransportForTest(fetcher:typeof fetch) {
  return {client:createDogstarFileTransport({enabled:true,fetcher,getSession:session,currentUid:()=> 'user1'})};
}

describe('Authenticated retention cleanup',()=>{
 it('uses the manager route without a submission capability and confirms only discarded state',async()=>{
  const {client,fetcher}=setup((path,init)=>{
   expect(path).toBe(base+'cleanup');expect(init.method).toBe('POST');
   const headers=new Headers(init.headers);expect(headers.get('authorization')).toBe('Bearer synthetic-token');
   expect(headers.has('x-submission-key')).toBe(false);
   return json({status:'discarded',count:0});
  });
  await expect(client.cleanup(target)).resolves.toBeUndefined();
  await expect(client.cleanup({...scope,atelierId:'../foreign'})).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
  await expect(setup(()=>json({status:'discarding',count:0})).client.cleanup(scope)).rejects.toThrow();
  await expect(setup(()=>new Response('',{status:409})).client.cleanup(scope)).rejects.toMatchObject({status:409});
 });
});
