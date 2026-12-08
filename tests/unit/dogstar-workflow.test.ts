import {describe,it,expect,vi} from 'vitest';
import {createDogstarGatewayConsumer,type DogstarCallFactory} from '@/services/firebase/dogstar-gateway';
import {dogstarWorkflowEnabled} from '@/services/firebase/dogstar-workflow';
const scope={atelierId:'tenant',orderId:'order'},quoteId='quote';
const factory=(value:unknown)=>{const calls=vi.fn(async(_op:string,_data:unknown)=>({data:value}));const call:DogstarCallFactory=op=>data=>calls(op,data);return {gateway:createDogstarGatewayConsumer(call),calls};};
describe('Dogstar workflow receipts and routing',()=>{
 it('is disabled by default and restricted to the configured tenant',()=>{
  expect(dogstarWorkflowEnabled('tenant','true','tenant')).toBe(true);
  expect(dogstarWorkflowEnabled('other','true','tenant')).toBe(false);
  expect(dogstarWorkflowEnabled('tenant','false','tenant')).toBe(false);
  expect(dogstarWorkflowEnabled('tenant','true','')).toBe(false);
 });
 it('accepts only matching quote publication and response receipts',async()=>{
  const p=factory({quoteId,status:'sent'});await expect(p.gateway.publishQuote('tenant',quoteId)).resolves.toEqual({quoteId,status:'sent'});expect(p.calls).toHaveBeenCalledWith('publishQuote',{atelierId:'tenant',quoteId});
  await expect(factory({quoteId:'other',status:'sent'}).gateway.publishQuote('tenant',quoteId)).rejects.toThrow();
  await expect(factory({quoteId,decision:'rejected'}).gateway.respondToQuote('tenant',quoteId,'approved','')).rejects.toThrow();
 });
 it('rejects wrong order, stage or malformed progress',async()=>{
  const p=factory({orderId:'order',stageId:'stage',status:'in_production',progress:20});
  await expect(p.gateway.updateProductionStage({...scope,stageId:'stage',action:'start'})).resolves.toMatchObject({progress:20});
  expect(p.calls).toHaveBeenCalledWith('updateProductionStage',{...scope,stageId:'stage',action:'start'});
  await expect(factory({orderId:'other',stageId:'stage',status:'in_production',progress:20}).gateway.updateProductionStage({...scope,stageId:'stage',action:'start'})).rejects.toThrow();
  await expect(factory({orderId:'order',stageId:'stage',status:'in_production',progress:101}).gateway.updateProductionStage({...scope,stageId:'stage',action:'start'})).rejects.toThrow();
 });
 it('validates deposit and approval before reporting success',async()=>{
  await expect(factory({orderId:'order',status:'confirmed',alreadyConfirmed:true}).gateway.confirmOrderDeposit('tenant','order','pix','')).resolves.toMatchObject({alreadyConfirmed:true});
  await expect(factory({orderId:'order',status:'confirmed'}).gateway.confirmOrderDeposit('tenant','order','pix','')).rejects.toThrow();
  await expect(factory({orderId:'order',approvalId:'approval',status:'changes_requested',progress:50}).gateway.respondToProductionApproval({...scope,approvalId:'approval',decision:'approved',comment:''})).rejects.toThrow();
 });
});
