import {describe,it,expect} from 'vitest';
import {parseDogstarSubmission,parseDogstarManagementBriefing,parseDogstarTenant} from '@/services/firebase/dogstar-gateway';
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
