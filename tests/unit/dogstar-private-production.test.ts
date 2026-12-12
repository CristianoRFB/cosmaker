import {describe,it,expect,vi} from 'vitest';
import {dogstarPrivateProductionEnabled,sendPrivateProductionPhotoWith} from '@/services/firebase/dogstar-private-production';
const uploadId='12345678-1234-4123-8123-123456789abc';
const input={atelierId:'tenant',orderId:'order',stageId:'stage',file:new File(['synthetic'],'photo.png',{type:'image/png'}),caption:'Synthetic',visibleToClient:false,uploadId};
describe('private production upload orchestration',()=>{
 it('enforces the explicit tenant flag',()=>{
  expect(dogstarPrivateProductionEnabled('tenant','true','tenant')).toBe(true);
  expect(dogstarPrivateProductionEnabled('other','true','tenant')).toBe(false);
  expect(dogstarPrivateProductionEnabled('tenant','false','tenant')).toBe(false);
 });
 it('uses identical reservation and rejects a lost upload response',async()=>{
  const reserve=vi.fn(async()=>({photoId:uploadId,storagePath:'ateliers/tenant/orders/order/production/'+uploadId}));
  const upload=vi.fn(async()=>{throw Error('lost response');});
  for(let i=0;i<2;i++)await expect(sendPrivateProductionPhotoWith({reserve,upload},input)).rejects.toThrow();
  expect(reserve.mock.calls[0]).toEqual(reserve.mock.calls[1]);expect(upload.mock.calls[0]).toEqual(upload.mock.calls[1]);
 });
 it('rejects a mismatched reservation before any byte transfer',async()=>{
  const reserve=vi.fn(async()=>({photoId:uploadId,storagePath:'ateliers/other/orders/order/production/'+uploadId})),upload=vi.fn(async()=>{throw Error('unexpected');});
  await expect(sendPrivateProductionPhotoWith({reserve,upload},input)).rejects.toThrow();expect(upload).not.toHaveBeenCalled();
 });
});
