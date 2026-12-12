'use client';
import type {CapQuotePayload} from '@/schemas/cap-request.schema';
import {createDogstarGatewayClient} from './dogstar-gateway';
import {createDogstarPrivateFileClient,dogstarReferenceTarget} from './dogstar-private-files';
import {auth,appCheck,functions} from './firebase.client';

export function dogstarPrivateIntakeEnabled(tenantSlug:string, demoWorkspace=false, configured=process.env.NEXT_PUBLIC_DOGSTAR_PRIVATE_INTAKE){
 return configured==='true'&&tenantSlug==='dogstar-cap'&&!demoWorkspace;
}

type Submit=ReturnType<typeof createDogstarGatewayClient>['submit'];
type Upload=ReturnType<typeof createDogstarPrivateFileClient>['upload'];
export async function dogstarFileFingerprint(file:File){
 const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
 return {name:file.name,size:file.size,type:file.type,sha256:Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')};
}
/** Receipt stays in the current component only. Retry identical input, never discard ambiguous commits. */
export async function submitPrivateBriefingWith({submit,upload}:{submit:Submit;upload:Upload},input:CapQuotePayload,files:File[],submissionKey:string,onRegistered?:(requestId:string)=>void){
 const result=await submit(input,submissionKey,files.map(file=>({name:file.name,contentType:file.type,size:file.size})));
 if(result.references.length!==files.length)throw Error('Anexos não confirmados.');
 const targets=result.references.map(ref=>dogstarReferenceTarget(result.requestId,ref,submissionKey));
 onRegistered?.(result.requestId);
 const failedFiles:string[]=[];
 for(let index=0;index<files.length;index++){
  try{const manifest=await upload(targets[index],files[index]);if(manifest.status!=='ready')throw Error('Pendente');}
  catch{failedFiles.push(files[index].name);}
 }
 return {requestId:result.requestId,failedFiles};
}
export async function submitDogstarPrivateBriefing(input:CapQuotePayload,files:File[],submissionKey:string,onRegistered?:(requestId:string)=>void){
 if(!dogstarPrivateIntakeEnabled('dogstar-cap')||!auth||!appCheck||!functions)throw Error('Envio privado indisponível. Não foi iniciada uma nova solicitação.');
 const gateway=createDogstarGatewayClient(functions,true),transport=createDogstarPrivateFileClient(auth,appCheck,true);
 return submitPrivateBriefingWith({submit:gateway.submit,upload:transport.upload},input,files,submissionKey,onRegistered);
}
