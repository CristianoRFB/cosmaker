import {describe,it,expect} from 'vitest';
import {createDogstarGatewayConsumer, type DogstarCallFactory, parseDogstarSubmission,parseDogstarManagementBriefing,parseDogstarTenant,parseDogstarCommercialContext,parseDogstarFeatureAccess} from '@/services/firebase/dogstar-gateway';
const id='abcdefghijklmnopqrst',uploadId='12345678-1234-4123-8123-123456789abc';
const storagePath='ateliers/synthetic/quoteRequests/'+id+'/references/'+uploadId;
describe('Dogstar Worker client contract',()=>{
 it('accepts persisted protocol/pending metadata and rejects a malformed or mismatched response',()=>{
  const valid={requestId:id,references:[{uploadId,storagePath}]};
  expect(parseDogstarSubmission(valid,1)).toEqual(valid);
  expect(()=>parseDogstarSubmission(valid,0)).toThrow();
  expect(()=>parseDogstarSubmission({...valid,references:[{uploadId,storagePath:storagePath.replace(id,'wrong')}]},1)).toThrow();
  expect(()=>parseDogstarSubmission({requestId:id,references:[...valid.references,...valid.references]},2)).toThrow();
  expect(()=>parseDogstarSubmission({requestId:'',references:[]},0)).toThrow();
 });
 it('decodes management timestamps into the existing UI Date contract, refuses mismatched protocol',()=>{
  const q={id,clientId:null,name:'Synthetic',email:'test@example.invalid',character:'Épica',franchise:'Synthetic Dogstar',category:'custom_cap',description:'Briefing',capCustomization:{model:'Épica',capColor:'Jeans',frontArtwork:'Synthetic',quantity:1},desiredDeliveryDate:'2027-12-15',urgency:'normal',status:'new',createdAt:'2026-12-08T03:00:00.000Z'};
  expect(parseDogstarManagementBriefing(q,id).createdAt).toEqual(new Date(q.createdAt));
  expect(parseDogstarManagementBriefing(q,id).capCustomization?.capColor).toBe('Jeans');
  expect(()=>parseDogstarManagementBriefing(q,'other-request-id')).toThrow();
  expect(()=>parseDogstarManagementBriefing({...q,createdAt:'bad'},id)).toThrow();
 });
 it('preserves public states and refuses wrong tenant',()=>{
  expect(parseDogstarTenant({status:'suspended'})).toEqual({status:'suspended'});
  const tenant={slug:'dogstar-cap',published:true,quoteRequestsEnabled:false,businessType:'caps',demoWorkspace:false};
  expect(parseDogstarTenant({status:'available',tenant}).tenant).toEqual(tenant);
  expect(()=>parseDogstarTenant({status:'available',tenant:{...tenant,slug:'other'}})).toThrow();
 });
});

describe('Dogstar commercial callable client contract',()=>{
 it('preserves pending assignment and rejects an inconsistent or forged state',()=>{
  const pending={assignment:'pending_assignment',state:null,demoWorkspace:false,temporaryAccessExpired:false};
  expect(parseDogstarCommercialContext(pending)).toEqual(pending);
  const assigned={assignment:'assigned',state:{planId:'premium',subscriptionStatus:'suspended'},demoWorkspace:false,temporaryAccessExpired:false};
  expect(parseDogstarCommercialContext(assigned)).toEqual(assigned);
  expect(()=>parseDogstarCommercialContext({...assigned,state:{planId:'forged',subscriptionStatus:'active'}})).toThrow();
  expect(()=>parseDogstarCommercialContext({...pending,state:assigned.state})).toThrow();
 });
 it('rejects mismatched, inconsistent and enabled TEST_ONLY availability',()=>{
  const featureKey='test_only.operation_probe',denied={featureKey,allowed:false,available:false,implemented:false,configured:false,reason:'unknown_feature'};
  expect(parseDogstarFeatureAccess(denied,featureKey)).toEqual(denied);
  expect(()=>parseDogstarFeatureAccess(denied,'other')).toThrow();
  expect(()=>parseDogstarFeatureAccess({...denied,available:true},featureKey)).toThrow();
  expect(()=>parseDogstarFeatureAccess({...denied,allowed:true,available:true,implemented:true,configured:true},featureKey)).toThrow();
 });
});

describe('Dogstar tenant retention inventory contract',()=>{
 const base={atelierId:'synthetic',kind:'reference',status:'pending',files:[{id:uploadId,parentId:id,state:'cleanup_eligible',expiresMs:10}],nextCursor:null,asOfMs:20,quota:{reservedBytes:1024,maxBytes:2048,objects:1,maxObjects:10,dailyBytes:500,maxDailyBytes:1000,monthlyBytes:500,maxMonthlyBytes:2000}};
 function consumer(value:unknown){
  const call:DogstarCallFactory=<Input>(operation:string)=>async (data:Input)=>{
   expect(operation).toBe('listPrivateRetentionCandidates');expect(data).toEqual({atelierId:'synthetic',kind:'reference',status:'pending'});return {data:value};
  };
  return createDogstarGatewayConsumer(call);
 }
 it('accepts only the exact requested tenant, kind and status',async()=>{
  await expect(consumer(base).listPrivateRetentionCandidates('synthetic','reference','pending')).resolves.toEqual(base);
  const lowered={...base,quota:{...base.quota,maxBytes:1}};
  await expect(consumer(lowered).listPrivateRetentionCandidates('synthetic','reference','pending')).resolves.toEqual(lowered);
  for(const row of [{...base,quota:undefined},{...base,quota:{...base.quota,maxBytes:0}},{...base,quota:{...base.quota,monthlyBytes:499}},{...base,atelierId:'other'},{...base,kind:'photo'},{...base,status:'ready'},{...base,nextCursor:uploadId},{...base,files:[...base.files,...base.files]},{...base,files:[{...base.files[0],expiresMs:21}]},{...base,files:[{...base.files[0],parentId:null}]},{...base,files:[{...base.files[0],state:'protected',expiresMs:null}]}]){
   await expect(consumer(row).listPrivateRetentionCandidates('synthetic','reference','pending')).rejects.toThrow();
  }
 });
});

describe('Dogstar client intake status projection',()=>{
 it('accepts only minimal client receipt fields and exact tenant',async()=>{
  const base={atelierId:'synthetic',rows:[{id,status:'new',createdAt:'2026-12-08T03:00:00.000Z',desiredDeliveryDate:'2027-12-15'}],nextCursor:null};
  const consumer=(value:unknown)=>createDogstarGatewayConsumer(<Input>(operation:string)=>async(data:Input)=>{expect(operation).toBe('listClientBriefings');expect(data).toEqual({atelierId:'synthetic'});return {data:value};});
  expect((await consumer(base).listClientBriefings('synthetic')).rows[0].createdAt).toEqual(new Date(base.rows[0].createdAt));
  for(const bad of [{...base,atelierId:'foreign'},{...base,rows:[{...base.rows[0],notes:'private'}]},{...base,rows:[{...base.rows[0],status:'unknown'}]},{...base,rows:[...base.rows,...base.rows]}])await expect(consumer(bad).listClientBriefings('synthetic')).rejects.toThrow();
 });
});

describe('Dogstar management directory and financial projections',()=>{
 const updatedAt='2026-12-08T03:00:00.000Z';
 const make=(op:string,row:unknown)=>createDogstarGatewayConsumer(<Input>(operation:string)=>async(data:Input)=>{expect(operation).toBe(op);expect(data).toEqual({atelierId:'synthetic'});return {data:{atelierId:'synthetic',rows:[row],nextCursor:null}};});
 it('accepts minimal directory data and rejects internal fields',async()=>{
  const row={id,name:'Synthetic',email:'test@example.invalid',updatedAt};
  expect((await make('listManagementClients',row).listManagementClients('synthetic')).rows[0].email).toBe(row.email);
  await expect(make('listManagementClients',{...row,userId:'internal'}).listManagementClients('synthetic')).rejects.toThrow();
 });
 it('accepts recorded order values only and rejects private contact and negative money',async()=>{
  const row={id,character:'Épica',status:'confirmed',total:200,amountPaid:0,amountRemaining:200,updatedAt};
  expect((await make('listManagementFinanceOrders',row).listManagementFinanceOrders('synthetic')).rows[0].total).toBe(200);
  for(const bad of [{...row,email:'private@example.invalid'},{...row,amountPaid:-1}])await expect(make('listManagementFinanceOrders',bad).listManagementFinanceOrders('synthetic')).rejects.toThrow();
 });
});
