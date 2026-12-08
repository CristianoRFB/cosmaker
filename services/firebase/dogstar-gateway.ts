'use client';

import { httpsCallableFromURL, type Functions } from 'firebase/functions';
import { z } from 'zod';
import type { CapQuotePayload } from '@/schemas/cap-request.schema';
import type { PublicTenantResolution } from '@/services/firebase/public-tenant';
import type { QuoteRequest } from '@/types/quote-request';
import type { TenantCommercialContext,TenantFeatureAccess } from '@/repositories/commercial.repository';
import { resolveCommercialState } from '@/lib/commercial/entitlements';

// Candidate SDK consumer only. Existing screens are deliberately not switched until
// the gateway route, real providers, quota and reference transport are homologated.
const protocol = /^[A-Za-z0-9_-]{10,128}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const invalid = () => new Error('Resposta do servidor inválida. Não confirme o envio; repita com a mesma chave.');
const submissionSchema = z.object({
  requestId: z.string().regex(protocol),
  references: z.array(z.object({ uploadId: z.string().regex(uuid), storagePath: z.string() })).max(5),
});
const briefingSchema = z.object({
  id: z.string().regex(protocol),
  clientId: z.string().nullable(),
  name: z.string(), email: z.string(), phone: z.string().optional(),
  character: z.string(), franchise: z.string(), category: z.literal('custom_cap'), description: z.string(),
  capCustomization: z.object({ model: z.string(), capColor: z.string(), frontArtwork: z.string(), backArtwork: z.string().optional(), quantity: z.number().int().min(1).max(50) }),
  eventDate: z.string().optional(), desiredDeliveryDate: z.string(),
  budgetMin: z.number().finite().nonnegative().optional(), budgetMax: z.number().finite().nonnegative().optional(),
  urgency: z.enum(['normal', 'urgent']), observations: z.string().optional(), activeQuoteId: z.string().optional(),
  status: z.enum(['new', 'under_review', 'quoted', 'adjustment_requested', 'approved', 'rejected', 'expired']),
  createdAt: z.string().refine(value => /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))),
});
const tenantSchema = z.discriminatedUnion('status', [
  z.object({status:z.literal('available'),tenant:z.object({
    slug:z.literal('dogstar-cap'), name:z.string().optional(),tagline:z.string().optional(),brandColor:z.string().optional(),
    published:z.literal(true),quoteRequestsEnabled:z.boolean(),businessType:z.enum(['caps','cosmaker']),demoWorkspace:z.boolean(),
  })}),
  z.object({status:z.enum(['unpublished','suspended','not_found','invalid_slug'])}),
]);
export interface DogstarReferenceDescriptor {name:string; contentType:string; size:number;}
export interface DogstarSubmission {requestId:string;references:Array<{uploadId:string;storagePath:string}>;}
export function parseDogstarSubmission(value:unknown, expectedReferences:number):DogstarSubmission {
  const parsed=submissionSchema.safeParse(value);
  if(!parsed.success||parsed.data.references.length!==expectedReferences)throw invalid();
  const {requestId,references}=parsed.data;
  const seen=new Set<string>();
  for(const ref of references){
    const parts=ref.storagePath.split('/');
    if(parts.length!==6||parts[0]!=='ateliers'||! /^[A-Za-z0-9_-]{1,128}$/.test(parts[1])||parts[2]!=='quoteRequests'||parts[3]!==requestId||parts[4]!=='references'||parts[5]!==ref.uploadId||seen.has(ref.uploadId))throw invalid();
    seen.add(ref.uploadId);
  }
  if(new Set(references.map(r=>r.storagePath.split('/')[1])).size>1)throw invalid();
  return parsed.data;
}
export function parseDogstarManagementBriefing(value:unknown, requestId:string):QuoteRequest {
  const parsed=briefingSchema.safeParse(value);
  if(!parsed.success||parsed.data.id!==requestId)throw invalid();
  return {...parsed.data,createdAt:new Date(parsed.data.createdAt)};
}
export function parseDogstarTenant(value:unknown):PublicTenantResolution {
  const parsed=tenantSchema.safeParse(value);
  if(!parsed.success)throw invalid();
  return parsed.data;
}
const commercialSchema=z.object({assignment:z.enum(['assigned','pending_assignment']),state:z.unknown(),demoWorkspace:z.boolean(),temporaryAccessExpired:z.boolean()});
const featureSchema=z.object({featureKey:z.string(),allowed:z.boolean(),available:z.boolean(),implemented:z.boolean(),configured:z.boolean(),reason:z.string()});
export function parseDogstarCommercialContext(value:unknown):TenantCommercialContext{
 const parsed=commercialSchema.safeParse(value);
 if(!parsed.success)throw invalid();
 const d=parsed.data;
 if(d.assignment==='pending_assignment'){
  if(d.state!==null||d.temporaryAccessExpired)throw invalid();
  return {assignment:'pending_assignment',state:null,demoWorkspace:d.demoWorkspace,temporaryAccessExpired:false};
 }
 const resolved=resolveCommercialState({commercialState:d.state});
 if(resolved.assignment!=='assigned')throw invalid();
 return {assignment:'assigned',state:resolved.state,demoWorkspace:d.demoWorkspace,temporaryAccessExpired:d.temporaryAccessExpired};
}
export function parseDogstarFeatureAccess(value:unknown,featureKey:string):TenantFeatureAccess{
 const parsed=featureSchema.safeParse(value);
 if(!parsed.success||parsed.data.featureKey!==featureKey)throw invalid();
 const d=parsed.data;
 if(d.available!==(d.allowed&&d.implemented&&d.configured)||(featureKey.startsWith('test_only.')&&(d.allowed||d.available)))throw invalid();
 return d;
}
/** Firebase SDK supplies Auth and App Check tokens. No generic operation selector or fallback. */
export function createDogstarGatewayClient(functions:Functions,enabled=false) {
  if(!enabled||typeof window==='undefined')throw new Error('Gateway Dogstar ainda não habilitado.');
  const base=window.location.origin+'/api/callable/';
  const resolve=httpsCallableFromURL<{tenantSlug:string},unknown>(functions,base+'resolvePublicTenant');
  const submit=httpsCallableFromURL<{tenantSlug:string;submissionKey:string;input:CapQuotePayload;references:DogstarReferenceDescriptor[]},unknown>(functions,base+'createPublicQuoteRequest');
  const detail=httpsCallableFromURL<{requestId:string},unknown>(functions,base+'getManagementBriefing');
  const commercial=httpsCallableFromURL<void,unknown>(functions,base+'getTenantCommercialContext');
  const feature=httpsCallableFromURL<{featureKey:string},unknown>(functions,base+'getTenantFeatureAccess');
  return Object.freeze({
    async getTenantCommercialContext():Promise<TenantCommercialContext>{return parseDogstarCommercialContext((await commercial()).data);},
    async getTenantFeatureAccess(featureKey:string):Promise<TenantFeatureAccess>{return parseDogstarFeatureAccess((await feature({featureKey})).data,featureKey);},
    async resolve():Promise<PublicTenantResolution>{return parseDogstarTenant((await resolve({tenantSlug:'dogstar-cap'})).data);},
    // This returns a durable protocol and PENDING metadata only, not upload completion.
    async submit(input:CapQuotePayload,submissionKey:string,references:DogstarReferenceDescriptor[]=[]):Promise<DogstarSubmission>{
      if(!uuid.test(submissionKey))throw invalid();
      return parseDogstarSubmission((await submit({tenantSlug:'dogstar-cap',submissionKey,input,references})).data,references.length);
    },
    async getManagementBriefing(requestId:string):Promise<QuoteRequest>{
      if(!protocol.test(requestId))throw invalid();
      return parseDogstarManagementBriefing((await detail({requestId})).data,requestId);
    },
  });
}
