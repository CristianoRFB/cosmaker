'use client';

import { httpsCallableFromURL, type Functions } from 'firebase/functions';
import { z } from 'zod';
import type {ProductionBoardRow} from '@/types/production';
import type {Order,OrderRecord} from '@/types/order';
import type {Quote,QuoteItem,QuoteResponse} from '@/types/quote';
import type {QuoteDraftInput} from '@/schemas/quote.schema';
import type { CapQuotePayload } from '@/schemas/cap-request.schema';
import type { PublicTenantResolution } from '@/services/firebase/public-tenant';
import type { QuoteRequest,QuoteRequestReference } from '@/types/quote-request';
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
const trackingId=z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).refine(x=>!/^__.*__$/.test(x));
const trackingDate=z.string().refine(x=>/^\d{4}-\d{2}-\d{2}T/.test(x)&&Number.isFinite(Date.parse(x))).transform(x=>new Date(x));
const orderStatus=z.enum(['requested','quoted','waiting_deposit','confirmed','waiting_materials','scheduled','modeling','in_production','fitting','adjustments','finishing','waiting_final_payment','ready_to_ship','shipped','delivered','completed','paused','cancelled','refunded']);
const percent=z.number().finite().min(0).max(100);
const trackingSchema=z.object({
 order:z.object({id:trackingId,atelierId:trackingId,quoteId:trackingId,requestId:trackingId,character:z.string(),status:orderStatus,progress:percent,expectedDeliveryDate:z.string().nullish(),createdAt:trackingDate,updatedAt:trackingDate.optional()}),
 stages:z.array(z.object({id:trackingId,name:z.string(),order:z.number().int().nonnegative(),status:z.enum(['pending','in_progress','waiting_approval','approved','completed','blocked']),progress:percent,progressWeight:percent,requiresClientApproval:z.boolean(),pendingApprovalId:trackingId.nullish(),updatedAt:trackingDate.optional()})).max(100),
 history:z.array(z.object({id:trackingId,status:orderStatus,source:z.string(),createdAt:trackingDate})).max(100),
 approvals:z.array(z.object({id:trackingId,stageId:trackingId,stageName:z.string(),status:z.enum(['pending','approved','changes_requested']),requestedAt:trackingDate,respondedAt:trackingDate.nullish(),responseComment:z.string().nullish()})).max(100),
});
export function parseDogstarTracking(value:unknown,atelierId:string,orderId:string){
 const result=trackingSchema.safeParse(value);
 if(!result.success||result.data.order.atelierId!==atelierId||result.data.order.id!==orderId||result.data.order.quoteId!==orderId)throw invalid();
 const d=result.data;for(const rows of [d.stages,d.history,d.approvals])if(new Set(rows.map(x=>x.id)).size!==rows.length)throw invalid();
 return d;
}
const messageSchema=z.object({id:trackingId,senderRole:z.enum(['client','management']),text:z.string().min(1).max(2000),createdAt:trackingDate});
const conversationSchema=z.object({orderId:trackingId,messages:z.array(messageSchema).max(50),hasMore:z.boolean(),nextCursor:trackingId.nullable()});
const notificationsSchema=z.object({notifications:z.array(z.object({id:trackingId,type:z.string(),title:z.string(),message:z.string(),read:z.boolean(),createdAt:trackingDate})).max(50),nextCursor:trackingId.nullable()});
const readSchema=z.object({id:trackingId,read:z.literal(true)});
const quotaCount=z.number().int().nonnegative().safe(), quotaLimit=quotaCount.min(1).max(1073741824);
const tenantFileQuota=z.object({reservedBytes:quotaCount,maxBytes:quotaLimit,objects:quotaCount,maxObjects:quotaLimit,dailyBytes:quotaCount,maxDailyBytes:quotaLimit,monthlyBytes:quotaCount,maxMonthlyBytes:quotaLimit}).refine(q=>q.monthlyBytes>=q.dailyBytes);
function parseCandidate<S extends z.ZodTypeAny>(schema:S,value:unknown):z.infer<S>{const r=schema.safeParse(value);if(!r.success)throw invalid();return r.data;}

/** Firebase SDK supplies Auth and App Check tokens. No generic operation selector or fallback. */
export function createDogstarGatewayClient(functions:Functions,enabled=false) {
  if(!enabled||typeof window==='undefined')throw new Error('Gateway Dogstar ainda não habilitado.');
  const base=window.location.origin+'/api/callable/';
  return createDogstarGatewayConsumer(<Input>(operation:string)=>httpsCallableFromURL<Input,unknown>(functions,base+operation));
}

// Shared named-operation consumer, injectable only as a client dependency. The live
// adapter above always uses Firebase's official credential-bearing callable SDK.
export type DogstarCallFactory=<Input>(operation:string)=>(data:Input)=>Promise<{data:unknown}>;
export function createDogstarGatewayConsumer(call:DogstarCallFactory){
  const resolve=call<{tenantSlug:string}>('resolvePublicTenant');
  const submit=call<{tenantSlug:string;submissionKey:string;input:CapQuotePayload;references:DogstarReferenceDescriptor[]}>('createPublicQuoteRequest');
  const detail=call<{requestId:string}>('getManagementBriefing');
  const briefingRecord=call<{atelierId:string;requestId:string}>('getManagementBriefingRecord');
  const commercial=call<void>('getTenantCommercialContext');
  const feature=call<{featureKey:string}>('getTenantFeatureAccess');
  type OrderScope={atelierId:string;orderId:string};
  const orderScope=(atelierId:string,orderId:string):OrderScope=>({atelierId:trackingId.parse(atelierId),orderId:trackingId.parse(orderId)});
  const createPhoto=call<OrderScope&{stageId:string;uploadId:string;originalName:string;contentType:string;caption:string;visibleToClient:boolean}>('createProductionPhotoUpload');
  const tracking=call<OrderScope>('getClientOrderTracking');
  const clientOrderRecord=call<OrderScope>('getClientOrderRecord');
  const managementOrderRecord=call<OrderScope>('getManagementOrderRecord');
  type ListScope={atelierId:string;afterId?:string};
  const productionBoard=call<ListScope>('listProductionBoard');
  const directoryClient=call<{atelierId:string;clientId:string}>('getManagementClient');
  const clientNameUpdate=call<{atelierId:string;clientId:string;expectedName:string;name:string}>('updateManagementClientName');
  const teamList=call<{atelierId:string}>('listManagementTeam');
  const teamUpdate=call<{atelierId:string;memberId:string;expectedPermissions:string[];permissions:string[]}>('updateManagementMemberPermissions');
  const managementBriefings=call<ListScope>('listManagementBriefings'),managementQuotes=call<ListScope>('listManagementQuotes'),managementOrders=call<ListScope>('listManagementOrders'),clientQuotes=call<ListScope>('listClientQuotes'),clientOrders=call<ListScope>('listClientOrders'),clientBriefings=call<ListScope>('listClientBriefings'),managementClients=call<ListScope>('listManagementClients'),financeOrders=call<ListScope>('listManagementFinanceOrders');
  async function listPage<T>(atelierId:string,afterId:string|undefined,fetchPage:(data:ListScope)=>Promise<{data:unknown}>,parse:(value:unknown)=>T&{id:string}){
   const scope={atelierId:trackingId.parse(atelierId),...(afterId?{afterId:trackingId.parse(afterId)}:{})};
   const r=parseCandidate(z.object({atelierId:trackingId,rows:z.array(z.unknown()).max(25),nextCursor:trackingId.nullable()}),(await fetchPage(scope)).data);
   const rows=r.rows.map(parse);
   if(r.atelierId!==atelierId||new Set(rows.map(x=>x.id)).size!==rows.length||rows.some(x=>x.id===afterId)||(r.nextCursor!==null&&(rows.length!==25||r.nextCursor!==rows.at(-1)?.id)))throw invalid();
   return {rows,nextCursor:r.nextCursor};
  }
  const legacyQuotes=call<{afterCursor?:string}>('listLegacyClientQuotes'),legacyOrders=call<{afterCursor?:string}>('listLegacyClientOrders');
  const legacyCursor=z.string().refine(v=>{const p=v.split('/');return p.length===2&&p.every(x=>trackingId.safeParse(x).success);});
  async function legacyPage<T extends {id:string;atelierId:string;email:string}>(email:string,afterCursor:string|undefined,fetchPage:(data:{afterCursor?:string})=>Promise<{data:unknown}>,parse:(value:unknown)=>T){
   const input=afterCursor===undefined?{}:{afterCursor:legacyCursor.parse(afterCursor)};
   const r=parseCandidate(z.object({rows:z.array(z.unknown()).max(25),nextCursor:legacyCursor.nullable()}),(await fetchPage(input)).data);
   const rows=r.rows.map(parse),keys=rows.map(x=>x.atelierId+'/'+x.id),configured=process.env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID;
   if(new Set(keys).size!==keys.length||keys.includes(afterCursor??'')||rows.some(x=>x.email!==email.trim().toLowerCase()||x.atelierId===configured)||(r.nextCursor!==null&&(rows.length!==25||r.nextCursor!==keys.at(-1))))throw invalid();
   return {rows,nextCursor:r.nextCursor};
  }
  const managementQuote=call<{atelierId:string;quoteId:string}>('getManagementQuoteRecord');
  const clientQuote=call<{atelierId:string;quoteId:string}>('getClientQuoteRecord');
  const createDraft=call<QuoteDraftInput&{atelierId:string;attemptId:string;expectedPreviousQuoteId:string|null}>('createQuoteDraft');
  const publish=call<{atelierId:string;quoteId:string}>('publishQuote');
  const quoteResponse=call<{atelierId:string;quoteId:string;decision:'approved'|'rejected'|'request_changes';comment:string}>('respondToQuote');
  const deposit=call<OrderScope&{method:'pix'|'bank_transfer'|'cash'|'other';reference:string}>('confirmOrderDeposit');
  const finalPayment=call<OrderScope&{method:'pix'|'bank_transfer'|'cash'|'other';reference:string;expectedAmount:number}>('confirmOrderFinalPayment');
  const lifecycle=call<OrderScope&{action:'cancel_unpaid'|'confirm_delivery'|'complete';expectedStatus:'waiting_deposit'|'confirmed'|'shipped'|'delivered';reference:string}>('transitionOrderLifecycle');
  const stage=call<OrderScope&{stageId:string;action:'start'|'progress'|'complete'|'block';progress?:number;note?:string}>('updateProductionStage');
  const assignees=call<{atelierId:string}>('getProductionAssignees');
  type StagePlan=OrderScope&{stageId:string;assignedTo:string|null;deadline:string|null;expectedAssignedTo:string|null;expectedDeadline:string|null};
  const planStage=call<StagePlan>('planProductionStage');
  const pendingFiles=call<{atelierId:string;kind:'reference'|'photo';parentId:string;afterId?:string}>('listPendingPrivateFiles');
  const retention=call<{atelierId:string;kind:'reference'|'photo';status:'pending'|'discarding'|'ready'|'discarded';afterId?:string}>('listPrivateRetentionCandidates');
  const prepareApproval=call<OrderScope&{approvalId:string}>('preparePrivateProductionApproval');
  const approval=call<OrderScope&{approvalId:string;decision:'approved'|'changes_requested';comment:string;photoId?:string;photoSha256?:string}>('respondToProductionApproval');
  const messaging=(role:'Client'|'Management')=>{
   const getChat=call<OrderScope&{afterId?:string}>('get'+role+'OrderConversation');
   const send=call<OrderScope&{messageId:string;text:string}>('send'+role+'OrderMessage');
   const notes=call<OrderScope&{afterId?:string}>('get'+role+'OrderNotifications');
   const mark=call<OrderScope&{notificationId:string}>('read'+role+'OrderNotification');
   return Object.freeze({
    async conversation(atelierId:string,orderId:string,afterId?:string){const r=parseCandidate(conversationSchema,(await getChat({...orderScope(atelierId,orderId),...(afterId?{afterId:trackingId.parse(afterId)}:{})})).data);if(r.orderId!==orderId||new Set(r.messages.map(x=>x.id)).size!==r.messages.length||r.hasMore!==Boolean(r.nextCursor)||(r.nextCursor!==null&&(r.messages.length!==50||r.messages[0]?.id!==r.nextCursor||r.nextCursor===afterId)))throw invalid();return r;},
    async send(atelierId:string,orderId:string,messageId:string,text:string){if(!uuid.test(messageId)||!text.trim()||text.trim().length>2000)throw invalid();const r=parseCandidate(messageSchema,(await send({...orderScope(atelierId,orderId),messageId,text})).data);if(r.id!==messageId.toLowerCase()||r.text!==text.trim()||r.senderRole!==role.toLowerCase())throw invalid();return r;},
    async notifications(atelierId:string,orderId:string,afterId?:string){const r=parseCandidate(notificationsSchema,(await notes({...orderScope(atelierId,orderId),...(afterId?{afterId:trackingId.parse(afterId)}:{})})).data);if(new Set(r.notifications.map(x=>x.id)).size!==r.notifications.length||(r.nextCursor!==null&&(r.notifications.length!==50||r.notifications.at(-1)?.id!==r.nextCursor||r.nextCursor===afterId)))throw invalid();return r;},
    async markRead(atelierId:string,orderId:string,notificationId:string){const r=parseCandidate(readSchema,(await mark({...orderScope(atelierId,orderId),notificationId:trackingId.parse(notificationId)})).data);if(r.id!==notificationId)throw invalid();return r;},
   });
  };
  return Object.freeze({
    async createProductionPhoto(input:OrderScope&{stageId:string;uploadId:string;originalName:string;contentType:string;caption:string;visibleToClient:boolean}){
      if(!uuid.test(input.uploadId))throw invalid();
      const scope=orderScope(input.atelierId,input.orderId);
      const r=parseCandidate(z.object({photoId:z.string().regex(uuid),storagePath:z.string()}),(await createPhoto({...input,...scope,stageId:trackingId.parse(input.stageId)})).data);
      if(r.photoId!==input.uploadId.toLowerCase()||r.storagePath!=='ateliers/'+scope.atelierId+'/orders/'+scope.orderId+'/production/'+r.photoId)throw invalid();return r;
    },
    async getQuoteRecord(atelierId:string,quoteId:string,viewer:'atelier'|'client'):Promise<{quote:Quote;items:QuoteItem[];responses:QuoteResponse[]}>{
      const scope={atelierId:trackingId.parse(atelierId),quoteId:trackingId.parse(quoteId)};
      const money=z.number().finite().nonnegative();
      const optionalDate=z.string().nullish().transform(v=>v??undefined);
      const schema=z.object({quote:z.object({id:trackingId,atelierId:trackingId,requestId:trackingId,clientId:trackingId.nullable(),email:z.string().email(),status:z.enum(['draft','sent','approved','rejected','expired','superseded']),materialsCost:money,laborCost:money,otherCost:money.optional().default(0),urgencyFee:money,shipping:money,discount:money,subtotal:money,total:money,depositPercentage:percent,depositAmount:money,validUntil:z.string(),expectedStartDate:optionalDate,expectedCompletionDate:optionalDate,createdAt:trackingDate,updatedAt:trackingDate}),
       items:z.array(z.object({id:trackingId,description:z.string(),category:z.enum(['material','labor','other']),quantity:z.number().finite().positive(),unitPrice:money,total:money})).max(100),
       responses:z.array(z.object({id:trackingId,decision:z.enum(['approved','rejected','request_changes']),comment:z.string(),actorId:trackingId.optional(),email:z.string().optional(),createdAt:trackingDate})).max(100)});
      const r=parseCandidate(schema,(await (viewer==='client'?clientQuote:managementQuote)(scope)).data);
      if(r.quote.id!==quoteId||r.quote.atelierId!==atelierId||r.quote.total>r.quote.subtotal||r.quote.depositAmount>r.quote.total||new Set(r.items.map(x=>x.id)).size!==r.items.length||new Set(r.responses.map(x=>x.id)).size!==r.responses.length)throw invalid();
      if(viewer==='client'&&(!['sent','approved','rejected','expired'].includes(r.quote.status)||r.responses.some(x=>x.actorId!==undefined||x.email!==undefined)))throw invalid();
      return r;
    },
    async createQuoteDraft(atelierId:string,input:QuoteDraftInput,attemptId:string,expectedPreviousQuoteId:string|null){
      if(!uuid.test(attemptId))throw invalid();
      const data={...input,atelierId:trackingId.parse(atelierId),requestId:trackingId.parse(input.requestId),attemptId,expectedPreviousQuoteId:expectedPreviousQuoteId===null?null:trackingId.parse(expectedPreviousQuoteId)};
      const r=parseCandidate(z.object({quoteId:trackingId,subtotal:z.number().finite().nonnegative(),total:z.number().finite().nonnegative(),depositAmount:z.number().finite().nonnegative()}),(await createDraft(data)).data);
      if(r.total>r.subtotal||r.depositAmount>r.total)throw invalid();return r;
    },
    async publishQuote(atelierId:string,quoteId:string){
      const scope={atelierId:trackingId.parse(atelierId),quoteId:trackingId.parse(quoteId)};
      const r=parseCandidate(z.object({quoteId:trackingId,status:z.literal('sent')}),(await publish(scope)).data);
      if(r.quoteId!==quoteId)throw invalid();return r;
    },
    async respondToQuote(atelierId:string,quoteId:string,decision:'approved'|'rejected'|'request_changes',comment:string){
      const r=parseCandidate(z.object({quoteId:trackingId,decision:z.enum(['approved','rejected','request_changes'])}),(await quoteResponse({atelierId:trackingId.parse(atelierId),quoteId:trackingId.parse(quoteId),decision,comment})).data);
      if(r.quoteId!==quoteId||r.decision!==decision)throw invalid();return r;
    },
    async transitionOrderLifecycle(atelierId:string,orderId:string,action:'cancel_unpaid'|'confirm_delivery'|'complete',expectedStatus:'waiting_deposit'|'confirmed'|'shipped'|'delivered',reference:string){
      const r=parseCandidate(z.object({orderId:trackingId,status:z.enum(['cancelled','delivered','completed']),alreadyApplied:z.boolean()}).strict(),(await lifecycle({...orderScope(atelierId,orderId),action,expectedStatus,reference:reference.trim()})).data);
      if(r.orderId!==orderId||!(action==='cancel_unpaid'?r.status==='cancelled':action==='complete'?r.status==='completed':r.status==='delivered'||(r.alreadyApplied&&r.status==='completed')))throw invalid();return r;
    },
    async confirmOrderDeposit(atelierId:string,orderId:string,method:'pix'|'bank_transfer'|'cash'|'other',reference:string){
      const r=parseCandidate(z.object({orderId:trackingId,status:z.literal('confirmed'),alreadyConfirmed:z.boolean()}),(await deposit({...orderScope(atelierId,orderId),method,reference})).data);
      if(r.orderId!==orderId)throw invalid();return r;
    },
    async confirmOrderFinalPayment(atelierId:string,orderId:string,method:'pix'|'bank_transfer'|'cash'|'other',reference:string,expectedAmount:number){
      const r=parseCandidate(z.object({orderId:trackingId,status:z.enum(['ready_to_ship','shipped','delivered','completed']),alreadyConfirmed:z.boolean()}).strict(),(await finalPayment({...orderScope(atelierId,orderId),method,reference,expectedAmount})).data);
      if(r.orderId!==orderId)throw invalid();return r;
    },
    async getProductionAssignees(atelierId:string){
      const r=parseCandidate(z.object({atelierId:trackingId,assignees:z.array(z.object({id:trackingId,name:z.string().min(1).max(120)}).strict()).max(50)}),(await assignees({atelierId:trackingId.parse(atelierId)})).data);
      if(r.atelierId!==atelierId||new Set(r.assignees.map(x=>x.id)).size!==r.assignees.length)throw invalid();return r.assignees;
    },
    async planProductionStage(input:StagePlan){
      const date=z.string().regex(/^20\d\d-\d\d-\d\d$/).nullable();
      const data={...orderScope(input.atelierId,input.orderId),stageId:trackingId.parse(input.stageId),assignedTo:trackingId.nullable().parse(input.assignedTo),deadline:date.parse(input.deadline),expectedAssignedTo:trackingId.nullable().parse(input.expectedAssignedTo),expectedDeadline:date.parse(input.expectedDeadline)};
      const r=parseCandidate(z.object({orderId:trackingId,stageId:trackingId,assignedTo:trackingId.nullable(),deadline:date,changed:z.boolean()}).strict(),(await planStage(data)).data);
      if(r.orderId!==input.orderId||r.stageId!==input.stageId||r.assignedTo!==input.assignedTo||r.deadline!==input.deadline)throw invalid();return r;
    },
    async updateProductionStage(input:OrderScope&{stageId:string;action:'start'|'progress'|'complete'|'block';progress?:number;note?:string}){
      const data={...orderScope(input.atelierId,input.orderId),stageId:trackingId.parse(input.stageId),action:input.action,...(input.progress!==undefined?{progress:input.progress}:{}),...(input.note!==undefined?{note:input.note}:{})};
      const r=parseCandidate(z.object({orderId:trackingId,stageId:trackingId,status:orderStatus,progress:percent}),(await stage(data)).data);
      if(r.orderId!==input.orderId||r.stageId!==input.stageId)throw invalid();return r;
    },
    async listPendingPrivateFiles(atelierId:string,kind:'reference'|'photo',parentId:string,afterId?:string){
      const scope={atelierId:trackingId.parse(atelierId),kind,parentId:trackingId.parse(parentId),...(afterId?{afterId:trackingId.parse(afterId)}:{})};
      const n=z.number().int().nonnegative().safe();
      const r=parseCandidate(z.object({atelierId:trackingId,kind:z.enum(['reference','photo']),parentId:trackingId,files:z.array(z.object({id:trackingId,state:z.enum(['blocked','pending','cleanup_eligible']),expiresMs:n.nullable()})).max(10),nextCursor:trackingId.nullable(),asOfMs:n,quota:tenantFileQuota}),(await pendingFiles(scope)).data);
      if(r.atelierId!==atelierId||r.parentId!==parentId||r.kind!==kind||new Set(r.files.map(f=>f.id)).size!==r.files.length||r.files.some(f=>f.id===afterId||(f.state==='blocked'?f.expiresMs!==null:!uuid.test(f.id)||f.expiresMs===null||(f.state==='cleanup_eligible')!==(f.expiresMs<=r.asOfMs)))||(r.nextCursor!==null&&(r.files.length!==10||r.nextCursor!==r.files.at(-1)?.id)))throw invalid();return r;
    },
    async listPrivateRetentionCandidates(atelierId:string,kind:'reference'|'photo',status:'pending'|'discarding'|'ready'|'discarded',afterId?:string){
      const kindSchema=z.enum(['reference','photo']),statusSchema=z.enum(['pending','discarding','ready','discarded']);
      const scope={atelierId:trackingId.parse(atelierId),kind:kindSchema.parse(kind),status:statusSchema.parse(status),...(afterId!==undefined?{afterId:trackingId.parse(afterId)}:{})};
      const n=z.number().int().nonnegative().safe();
      const r=parseCandidate(z.object({atelierId:trackingId,kind:kindSchema,status:statusSchema,files:z.array(z.object({id:trackingId,parentId:trackingId.nullable(),state:z.enum(['blocked','pending','cleanup_eligible','protected','discarded']),expiresMs:n.nullable()})).max(10),nextCursor:trackingId.nullable(),asOfMs:n,quota:tenantFileQuota}),(await retention(scope)).data);
      if(r.atelierId!==atelierId||r.kind!==kind||r.status!==status||new Set(r.files.map(f=>f.id)).size!==r.files.length||
        r.files.some(f=>f.id===afterId||(f.state==='blocked'?f.parentId!==null||f.expiresMs!==null:!uuid.test(f.id)||f.parentId===null||
          (status==='ready'?f.state!=='protected'||f.expiresMs!==null:status==='discarded'?f.state!=='discarded'||f.expiresMs!==null:['protected','discarded'].includes(f.state)||f.expiresMs===null||(f.state==='cleanup_eligible')!==(f.expiresMs<=r.asOfMs))))||
        (r.nextCursor!==null&&(r.files.length!==10||r.nextCursor!==r.files.at(-1)?.id)))throw invalid();
      return r;
    },
    async preparePrivateProductionApproval(input:OrderScope&{approvalId:string}){
      const r=parseCandidate(z.object({orderId:trackingId,approvalId:trackingId,status:z.literal('pending'),photoCount:z.number().int().min(1).max(50),alreadyPrepared:z.boolean()}),(await prepareApproval({...orderScope(input.atelierId,input.orderId),approvalId:trackingId.parse(input.approvalId)})).data);
      if(r.orderId!==input.orderId||r.approvalId!==input.approvalId)throw invalid();return r;
    },
    async respondToProductionApproval(input:OrderScope&{approvalId:string;decision:'approved'|'changes_requested';comment:string;photoId?:string;photoSha256?:string}){
      const r=parseCandidate(z.object({orderId:trackingId,approvalId:trackingId,status:z.enum(['approved','changes_requested']),progress:percent}),(await approval({...orderScope(input.atelierId,input.orderId),approvalId:trackingId.parse(input.approvalId),decision:input.decision,comment:input.comment,...(input.photoId!==undefined?{photoId:trackingId.parse(input.photoId),photoSha256:z.string().regex(/^[a-f0-9]{64}$/).parse(input.photoSha256)}:{})})).data);
      if(r.orderId!==input.orderId||r.approvalId!==input.approvalId||r.status!==input.decision)throw invalid();return r;
    },
    clientMessaging:messaging('Client'),
    managementMessaging:messaging('Management'),
    async getClientOrderRecord(atelierId:string,orderId:string,viewer:'client'|'atelier'='client'):Promise<OrderRecord>{
      const management=viewer==='atelier';
      const scope=orderScope(atelierId,orderId),money=z.number().finite().nonnegative(),plainDate=z.string().nullish().transform(v=>v??undefined),stamp=trackingDate.nullish().transform(v=>v??undefined);
      const scoped={atelierId:trackingId,orderId:trackingId};
      const schema=z.object({
        paymentsRestricted:z.boolean().optional(),
        order:z.object({id:trackingId,atelierId:trackingId,quoteId:trackingId,requestId:trackingId,clientId:trackingId,clientName:z.string(),email:z.string().email(),character:z.string(),franchise:z.string(),category:z.string(),description:z.string(),status:orderStatus,priority:z.enum(['low','normal','high','urgent']),progress:percent,amountPaid:money,amountRemaining:money,expectedDeliveryDate:z.string(),approvedQuoteSnapshot:z.object({total:money,depositAmount:money,depositPercentage:percent,expectedStartDate:plainDate,expectedCompletionDate:plainDate}),createdAt:trackingDate,updatedAt:trackingDate}),
        items:z.array(z.object({id:trackingId,description:z.string(),category:z.enum(['material','labor','other']),quantity:z.number().finite().positive(),unitPrice:money,total:money})).max(100),
        files:z.array(z.object({id:trackingId,storagePath:z.string(),originalName:z.string(),contentType:z.string(),size:z.number().int().nonnegative(),source:z.literal('quote_request'),createdAt:trackingDate})).max(100),
        history:z.array(z.object({id:trackingId,status:orderStatus,source:z.string(),createdAt:trackingDate,actorId:management?trackingId.optional():z.never().optional()})).max(100),
        measurements:z.array(z.object({id:trackingId,type:z.string(),label:z.string(),value:z.number().finite(),unit:z.string(),capturedAt:stamp,notes:management?z.string().optional():z.never().optional(),profileName:management?z.string().nullish():z.never().optional(),sourceProfileId:management?trackingId.optional():z.never().optional(),sourceMeasurementId:management?trackingId.optional():z.never().optional()})).max(100),
        productionStages:z.array(z.object({...scoped,id:trackingId,name:z.string(),order:z.number().int().nonnegative(),status:z.enum(['pending','in_progress','waiting_approval','approved','completed','blocked']),progress:percent,progressWeight:percent,requiresClientApproval:z.boolean(),pendingApprovalId:trackingId.nullish(),updatedAt:stamp,notes:management?z.string().nullish().transform(v=>v??undefined):z.never().optional(),assignedTo:management?trackingId.nullish():z.never().optional(),deadline:management?z.string().nullish():z.never().optional()})).max(100),
        productionPhotos:z.array(z.object({...scoped,id:trackingId,stageId:trackingId,storagePath:z.string(),caption:z.string(),originalName:z.string(),contentType:z.enum(['image/png','image/jpeg','image/webp']),size:z.number().int().min(0).max(10*1024*1024),visibleToClient:z.boolean(),uploadStatus:z.enum(['pending','ready','rejected']),createdAt:trackingDate,transport:z.enum(['private-rtdb-v1','unavailable']).optional(),uploadedBy:management?trackingId.optional():z.never().optional(),sha256:z.string().regex(/^[a-f0-9]{64}$/).optional()})).max(100),
        approvals:z.array(z.object({...scoped,id:trackingId,stageId:trackingId,stageName:z.string(),clientId:trackingId,status:z.enum(['pending','approved','changes_requested']),requestedAt:trackingDate,respondedAt:stamp,responseComment:z.string().nullish().transform(v=>v??undefined),respondedBy:management?trackingId.optional():z.never().optional(),reviewPhotos:z.array(z.object({photoId:trackingId,sha256:z.string().regex(/^[a-f0-9]{64}$/)})).min(1).max(50).optional()})).max(100),
        payments:z.array(z.object({id:trackingId,type:z.enum(['deposit','installment','final','refund']),amount:money,status:z.enum(['pending','generated','paid','overdue','cancelled','refunded']),dueDate:plainDate,paidAt:stamp,createdAt:trackingDate,method:management?z.enum(['pix','bank_transfer','cash','card','other']).nullish():z.never().optional(),reference:management?z.string().nullish():z.never().optional()})).max(100)
      });
      const r=parseCandidate(schema,(await (management?managementOrderRecord:clientOrderRecord)(scope)).data);
      if((management&&typeof r.paymentsRestricted!=='boolean')||(!management&&r.paymentsRestricted!==undefined)||(r.paymentsRestricted&&r.payments.length))throw invalid();
      if(r.productionPhotos.some(p=>(!management&&(!p.visibleToClient||p.uploadStatus!=='ready'))||(p.uploadStatus==='ready'&&(p.size<1||!p.transport))||(p.uploadStatus!=='ready'&&p.transport!==undefined)))throw invalid();
      if(r.order.id!==orderId||r.order.quoteId!==orderId||r.order.atelierId!==atelierId||r.order.approvedQuoteSnapshot.depositAmount>r.order.approvedQuoteSnapshot.total)throw invalid();
      for(const rows of [r.items,r.files,r.history,r.measurements,r.productionStages,r.productionPhotos,r.approvals,r.payments])if(new Set(rows.map(x=>x.id)).size!==rows.length)throw invalid();
      for(const row of [...r.productionStages,...r.productionPhotos,...r.approvals])if(row.atelierId!==atelierId||row.orderId!==orderId)throw invalid();
      const stageIds=new Set(r.productionStages.map(x=>x.id));
      for(const photo of r.productionPhotos)if(!stageIds.has(photo.stageId)||photo.storagePath!=='ateliers/'+atelierId+'/orders/'+orderId+'/production/'+photo.id||(photo.transport==='private-rtdb-v1'?(!uuid.test(photo.id)||!photo.sha256):photo.sha256!==undefined))throw invalid();
      for(const approval of r.approvals)if(!stageIds.has(approval.stageId)||approval.clientId!==r.order.clientId)throw invalid();
      for(const file of r.files)if(file.storagePath!=='ateliers/'+atelierId+'/quoteRequests/'+r.order.requestId+'/references/'+file.id)throw invalid();
      return {...r,productionPhotos:r.productionPhotos.map(photo=>({...photo,downloadUrl:null}))};
    },
    async listLegacyClientQuotes(email:string,afterCursor?:string){
      const money=z.number().finite().nonnegative(),plainDate=z.string().nullish().transform(v=>v??undefined);
      const schema=z.object({id:trackingId,atelierId:trackingId,requestId:trackingId,clientId:trackingId.nullish().transform(v=>v??null),email:z.string().email(),status:z.enum(['sent','approved','rejected','expired']),materialsCost:money,laborCost:money,otherCost:money.optional().default(0),urgencyFee:money,shipping:money,discount:money,subtotal:money,total:money,depositPercentage:percent,depositAmount:money,validUntil:z.string(),expectedStartDate:plainDate,expectedCompletionDate:plainDate,createdAt:trackingDate,updatedAt:trackingDate});
      return legacyPage<Quote>(email,afterCursor,legacyQuotes,value=>{const r=parseCandidate(schema,value);if(r.depositAmount>r.total)throw invalid();return r;});
    },
    async listLegacyClientOrders(email:string,afterCursor?:string){
      const money=z.number().finite().nonnegative(),plainDate=z.string().nullish().transform(v=>v??undefined);
      const schema=z.object({id:trackingId,atelierId:trackingId,quoteId:trackingId,requestId:trackingId,clientId:trackingId.nullish().transform(v=>v??null),clientName:z.string(),email:z.string().email(),character:z.string(),franchise:z.string(),category:z.string(),description:z.string(),status:orderStatus,priority:z.enum(['low','normal','high','urgent']),progress:percent,amountPaid:money,amountRemaining:money,expectedDeliveryDate:z.string(),approvedQuoteSnapshot:z.object({total:money,depositAmount:money,depositPercentage:percent,expectedStartDate:plainDate,expectedCompletionDate:plainDate}),createdAt:trackingDate,updatedAt:trackingDate});
      return legacyPage<Order>(email,afterCursor,legacyOrders,value=>{const r=parseCandidate(schema,value);if(r.approvedQuoteSnapshot.depositAmount>r.approvedQuoteSnapshot.total)throw invalid();return r;});
    },
    async getManagementClient(atelierId:string,clientId:string){
      const schema=z.object({atelierId:trackingId,client:z.object({id:trackingId,name:z.string().max(200),originalName:z.string().max(200),email:z.string().email().max(320),phone:z.string().max(40).nullable(),updatedAt:trackingDate}).strict()}).strict();
      const r=parseCandidate(schema,(await directoryClient({atelierId:trackingId.parse(atelierId),clientId:trackingId.parse(clientId)})).data);
      if(r.atelierId!==atelierId||r.client.id!==clientId)throw invalid();return r.client;
    },
    async updateManagementClientName(atelierId:string,clientId:string,expectedName:string,name:string){
      const r=parseCandidate(z.object({clientId:trackingId,name:z.string().min(1).max(120),changed:z.boolean()}).strict(),(await clientNameUpdate({atelierId:trackingId.parse(atelierId),clientId:trackingId.parse(clientId),expectedName,name:name.trim()})).data);
      if(r.clientId!==clientId||r.name!==name.trim())throw invalid();return r;
    },
    async listManagementTeam(atelierId:string){
      const permissions=z.array(z.string().regex(/^[a-z]+:[a-z]+$/)).max(40);
      const schema=z.object({atelierId:trackingId,rows:z.array(z.object({id:trackingId,name:z.string().min(1).max(120),role:z.enum(['owner','admin','cosmaker','assistant','finance','member']),permissions,canEdit:z.boolean()}).strict()).max(50),excludedCount:z.number().int().min(0).max(50)}).strict();
      const r=parseCandidate(schema,(await teamList({atelierId:trackingId.parse(atelierId)})).data);
      if(r.atelierId!==atelierId||r.rows.length+r.excludedCount>50||new Set(r.rows.map(x=>x.id)).size!==r.rows.length||r.rows.some(x=>new Set(x.permissions).size!==x.permissions.length||x.canEdit&&['owner','admin'].includes(x.role)))throw invalid();return r;
    },
    async updateManagementMemberPermissions(atelierId:string,memberId:string,expectedPermissions:string[],permissions:string[]){
      const r=parseCandidate(z.object({memberId:trackingId,permissions:z.array(z.string().regex(/^[a-z]+:[a-z]+$/)).max(40),changed:z.boolean()}).strict(),(await teamUpdate({atelierId:trackingId.parse(atelierId),memberId:trackingId.parse(memberId),expectedPermissions,permissions})).data);
      if(r.memberId!==memberId||new Set(r.permissions).size!==r.permissions.length||permissions.some(x=>!r.permissions.includes(x)))throw invalid();return r;
    },
    async listManagementClients(atelierId:string,afterId?:string){
      const schema=z.object({id:trackingId,name:z.string().max(200),email:z.string().email().max(320),updatedAt:trackingDate}).strict();
      return listPage<z.infer<typeof schema>>(atelierId,afterId,managementClients,value=>parseCandidate(schema,value));
    },
    async listManagementFinanceOrders(atelierId:string,afterId?:string){
      const money=z.number().finite().nonnegative().max(Number.MAX_SAFE_INTEGER/100);
      const schema=z.object({id:trackingId,character:z.string(),status:orderStatus,total:money,amountPaid:money,amountRemaining:money,updatedAt:trackingDate}).strict();
      return listPage<z.infer<typeof schema>>(atelierId,afterId,financeOrders,value=>parseCandidate(schema,value));
    },
    async listClientBriefings(atelierId:string,afterId?:string){
      const schema=z.object({id:trackingId,status:z.enum(['new','under_review','quoted','adjustment_requested','approved','rejected','expired']),createdAt:trackingDate,desiredDeliveryDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/)}).strict();
      return listPage<z.infer<typeof schema>>(atelierId,afterId,clientBriefings,value=>parseCandidate(schema,value));
    },
    async listManagementBriefings(atelierId:string,afterId?:string){
      return listPage<QuoteRequest>(atelierId,afterId,managementBriefings,value=>{
       const r=parseCandidate(briefingSchema,value);return parseDogstarManagementBriefing(r,r.id);
      });
    },
    async listQuotes(atelierId:string,viewer:'atelier'|'client',afterId?:string){
      const money=z.number().finite().nonnegative(),plainDate=z.string().nullish().transform(v=>v??undefined);
      const schema=z.object({id:trackingId,atelierId:trackingId,requestId:trackingId,clientId:trackingId.nullable(),email:z.string().email(),status:z.enum(['draft','sent','approved','rejected','expired','superseded']),materialsCost:money,laborCost:money,otherCost:money.optional().default(0),urgencyFee:money,shipping:money,discount:money,subtotal:money,total:money,depositPercentage:percent,depositAmount:money,validUntil:z.string(),expectedStartDate:plainDate,expectedCompletionDate:plainDate,createdAt:trackingDate,updatedAt:trackingDate});
      return listPage<Quote>(atelierId,afterId,viewer==='client'?clientQuotes:managementQuotes,value=>{
       const r=parseCandidate(schema,value);if(r.atelierId!==atelierId||r.total>r.subtotal||r.depositAmount>r.total||(viewer==='client'&&!['sent','approved','rejected','expired'].includes(r.status)))throw invalid();return r;
      });
    },
    async listOrders(atelierId:string,viewer:'atelier'|'client',afterId?:string){
      const money=z.number().finite().nonnegative(),plainDate=z.string().nullish().transform(v=>v??undefined);
      const schema=z.object({id:trackingId,atelierId:trackingId,quoteId:trackingId,requestId:trackingId,clientId:trackingId,clientName:z.string(),email:z.string().email(),character:z.string(),franchise:z.string(),category:z.string(),description:z.string(),status:orderStatus,priority:z.enum(['low','normal','high','urgent']),progress:percent,amountPaid:money,amountRemaining:money,expectedDeliveryDate:z.string(),approvedQuoteSnapshot:z.object({total:money,depositAmount:money,depositPercentage:percent,expectedStartDate:plainDate,expectedCompletionDate:plainDate}),createdAt:trackingDate,updatedAt:trackingDate});
      return listPage<Order>(atelierId,afterId,viewer==='client'?clientOrders:managementOrders,value=>{
       const r=parseCandidate(schema,value);if(r.atelierId!==atelierId||r.quoteId!==r.id||r.approvedQuoteSnapshot.depositAmount>r.approvedQuoteSnapshot.total)throw invalid();return r;
      });
    },
    async listProductionBoard(atelierId:string,afterId?:string):Promise<{rows:ProductionBoardRow[];nextCursor:string|null}>{
      const money=z.number().finite().nonnegative(),plainDate=z.string().nullish().transform(v=>v??undefined);
      const priority=z.enum(['low','normal','high','urgent']);
      const order=z.object({id:trackingId,atelierId:trackingId,quoteId:trackingId,requestId:trackingId,clientId:trackingId,clientName:z.string(),email:z.string().email(),character:z.string(),franchise:z.string(),category:z.string(),description:z.string(),status:orderStatus,priority,progress:percent,amountPaid:money,amountRemaining:money,expectedDeliveryDate:z.string(),approvedQuoteSnapshot:z.object({total:money,depositAmount:money,depositPercentage:percent,expectedStartDate:plainDate,expectedCompletionDate:plainDate}),createdAt:trackingDate,updatedAt:trackingDate});
      const stage=z.object({id:trackingId,atelierId:trackingId,orderId:trackingId,name:z.string(),order:z.number().int().nonnegative(),status:z.enum(['pending','in_progress','waiting_approval','approved','completed','blocked']),progress:percent,progressWeight:percent,requiresClientApproval:z.boolean(),pendingApprovalId:trackingId.nullable(),notes:z.string().nullable(),assignedTo:trackingId.nullish(),deadline:z.string().nullish(),character:z.string(),clientName:z.string(),expectedDeliveryDate:z.string(),priority,orderStatus,orderProgress:percent});
      const scope={atelierId:trackingId.parse(atelierId),...(afterId?{afterId:trackingId.parse(afterId)}:{})};
      const schema=z.object({atelierId:trackingId,rows:z.array(z.object({id:trackingId,order,stages:z.array(stage).max(20)})).max(10),nextCursor:trackingId.nullable()});
      const r=parseCandidate(schema,(await productionBoard(scope)).data);
      if(r.atelierId!==atelierId||new Set(r.rows.map(x=>x.id)).size!==r.rows.length||r.rows.some(x=>x.id===afterId)||(r.nextCursor!==null&&(r.rows.length!==10||r.nextCursor!==r.rows.at(-1)?.id)))throw invalid();
      for(const row of r.rows){
       if(row.order.id!==row.id||row.order.quoteId!==row.id||row.order.atelierId!==atelierId||row.order.approvedQuoteSnapshot.depositAmount>row.order.approvedQuoteSnapshot.total||new Set(row.stages.map(s=>s.id)).size!==row.stages.length||new Set(row.stages.map(s=>s.order)).size!==row.stages.length)throw invalid();
       if(row.stages.some(s=>s.atelierId!==atelierId||s.orderId!==row.id||s.orderStatus!==row.order.status||s.orderProgress!==row.order.progress||s.clientName!==row.order.clientName||s.character!==row.order.character||s.priority!==row.order.priority||s.expectedDeliveryDate!==row.order.expectedDeliveryDate))throw invalid();
      }
      return {rows:r.rows,nextCursor:r.nextCursor};
    },
    async getClientOrderTracking(atelierId:string,orderId:string){return parseDogstarTracking((await tracking(orderScope(atelierId,orderId))).data,atelierId,orderId);},
    async getTenantCommercialContext():Promise<TenantCommercialContext>{return parseDogstarCommercialContext((await commercial()).data);},
    async getTenantFeatureAccess(featureKey:string):Promise<TenantFeatureAccess>{return parseDogstarFeatureAccess((await feature({featureKey})).data,featureKey);},
    async resolve():Promise<PublicTenantResolution>{return parseDogstarTenant((await resolve({tenantSlug:'dogstar-cap'})).data);},
    // This returns a durable protocol and PENDING metadata only, not upload completion.
    async submit(input:CapQuotePayload,submissionKey:string,references:DogstarReferenceDescriptor[]=[]):Promise<DogstarSubmission>{
      if(!uuid.test(submissionKey))throw invalid();
      return parseDogstarSubmission((await submit({tenantSlug:'dogstar-cap',submissionKey,input,references})).data,references.length);
    },
    async getManagementBriefingRecord(atelierId:string,requestId:string):Promise<{request:QuoteRequest;references:QuoteRequestReference[]}>{
      const scope={atelierId:trackingId.parse(atelierId),requestId:trackingId.parse(requestId)};
      const schema=z.object({atelierId:trackingId,request:z.unknown(),references:z.array(z.object({id:trackingId,storagePath:z.string(),originalName:z.string().min(1).max(160),contentType:z.enum(['image/png','image/jpeg','image/webp']),size:z.number().int().min(1).max(10*1024*1024),createdAt:trackingDate,uploadStatus:z.enum(['pending','ready','rejected','unavailable']),sha256:z.string().regex(/^[a-f0-9]{64}$/).optional()})).max(5)});
      const r=parseCandidate(schema,(await briefingRecord(scope)).data);
      if(r.atelierId!==atelierId||new Set(r.references.map(x=>x.id)).size!==r.references.length)throw invalid();
      for(const ref of r.references){
        if(ref.storagePath!=='ateliers/'+atelierId+'/quoteRequests/'+requestId+'/references/'+ref.id||(ref.uploadStatus==='ready'?(!uuid.test(ref.id)||!ref.sha256):ref.sha256!==undefined))throw invalid();
      }
      return {request:parseDogstarManagementBriefing(r.request,requestId),references:r.references.map(ref=>({...ref,downloadUrl:null}))};
    },
    async getManagementBriefing(requestId:string):Promise<QuoteRequest>{
      if(!protocol.test(requestId))throw invalid();
      return parseDogstarManagementBriefing((await detail({requestId})).data,requestId);
    },
  });
}
