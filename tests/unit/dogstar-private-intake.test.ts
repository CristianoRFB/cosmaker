import {describe,it,expect,vi} from 'vitest';
import {dogstarPrivateIntakeEnabled,submitPrivateBriefingWith} from '@/services/firebase/dogstar-private-intake';
import type {CapQuotePayload} from '@/schemas/cap-request.schema';
const uploadId='12345678-1234-4123-8123-123456789abc',key='87654321-4321-4123-8123-abcdef123456';
const input:CapQuotePayload={name:'Synthetic',email:'test@example.invalid',category:'custom_cap',capCustomization:{model:'Épica',capColor:'Jeans',frontArtwork:'Synthetic',quantity:1},desiredDeliveryDate:'2027-12-15',urgency:'normal'};
const result={requestId:'request-123',references:[{uploadId,storagePath:'ateliers/synthetic/quoteRequests/request-123/references/'+uploadId}]};
const file=new File(['synthetic'],'synthetic.png',{type:'image/png'});
describe('Dogstar private briefing orchestration',()=>{
 it('does not enable demo, other tenant or missing flag',()=>{
  expect(dogstarPrivateIntakeEnabled('dogstar-cap',false,'true')).toBe(true);expect(dogstarPrivateIntakeEnabled('dogstar-cap',true,'true')).toBe(false);expect(dogstarPrivateIntakeEnabled('other',false,'true')).toBe(false);expect(dogstarPrivateIntakeEnabled('dogstar-cap',false,'false')).toBe(false);
 });
 it('reports registered protocol but never claims ambiguous upload ready',async()=>{
  const submit=vi.fn(async()=>result),upload=vi.fn(async()=>{throw Error('lost response');}),registered=vi.fn();
  const first=await submitPrivateBriefingWith({submit,upload},input,[file],key,registered);
  expect(first).toEqual({requestId:result.requestId,failedFiles:[file.name]});expect(registered).toHaveBeenCalledWith(result.requestId);expect(submit).toHaveBeenCalledWith(input,key,[{name:file.name,contentType:file.type,size:file.size}]);
  expect(upload.mock.calls).toHaveLength(1);
 });
 it('rejects wrong scope before upload or registered callback',async()=>{
  const submit=vi.fn(async()=>({...result,references:[{uploadId,storagePath:'ateliers/synthetic/quoteRequests/other/references/'+uploadId}]})),upload=vi.fn(async()=>{throw Error('unexpected');}),registered=vi.fn();
  await expect(submitPrivateBriefingWith({submit,upload},input,[file],key,registered)).rejects.toThrow();expect(upload).not.toHaveBeenCalled();expect(registered).not.toHaveBeenCalled();
 });
});
