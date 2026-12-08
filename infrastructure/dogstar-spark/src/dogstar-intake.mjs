/** Dogstar-specific domain operation. Server-owned dependencies only; no deployment entrypoint. */
import {validateQuoteInput,validateReferenceDescriptors,PublicIntakeValidationError} from '../../../functions/src/public/intake-policy.ts';
import {validateDogstarSelection} from '../../../functions/src/public/dogstar-policy.ts';
import {createIntakeGuard,IntakeFault} from './intake-guard.mjs';
export function prepareDogstarBriefing({input,references,tenant}){
 if(tenant?.slug!=='dogstar-cap'||tenant.businessType!=='caps')throw new IntakeFault('INTAKE_CLOSED',403);
 const name=typeof tenant.name==='string'&&tenant.name.trim()?tenant.name.trim().slice(0,100):undefined;
 let quote,descriptors;
 try{
  quote=validateQuoteInput(input,'caps',name);
  descriptors=validateReferenceDescriptors(references);
 }catch(e){
  if(e instanceof PublicIntakeValidationError)throw new IntakeFault('INVALID_INPUT',400);
  throw e;
 }
 try{validateDogstarSelection(quote.capCustomization);}catch{throw new IntakeFault('INVALID_INPUT',400);}
 // Shared validator preserves original normalized property order. No server timestamps in digest.
 return {input:quote,descriptors};
}
export async function stageDogstarBriefing({tx,root,requestId,normalized,now}){
 const quotePath=root+'/quoteRequests/'+requestId;
 const references=normalized.descriptors.map(descriptor=>{
  const uploadId=crypto.randomUUID();
  return {uploadId,storagePath:quotePath+'/references/'+uploadId,descriptor};
 });
 // All reads must precede writes. REST adapter requires create preconditions.
 await tx.read(quotePath);
 await Promise.all(references.map(r=>tx.read(r.storagePath)));
 // Candidate Worker clock; DB REQUEST_TIME transform equivalence remains a release gate.
 const stamp=new Date(now);
 tx.create(quotePath,{...normalized.input,createdAt:stamp,updatedAt:stamp});
 for(const {storagePath,descriptor} of references)tx.create(storagePath,{storagePath,originalName:descriptor.name,contentType:descriptor.contentType,size:descriptor.size,uploadStatus:'pending',createdAt:stamp});
 return {requestId,references:references.map(({uploadId,storagePath})=>({uploadId,storagePath}))};
}
export function createDogstarIntake(options){
 return createIntakeGuard({...options,prepare:prepareDogstarBriefing,stage:stageDogstarBriefing});
}
