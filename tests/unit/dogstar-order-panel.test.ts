import {describe,it,expect} from 'vitest';
import {dogstarOrderPanelEnabled} from '@/components/orders/dogstar-order-panel';
describe('Dogstar order panel activation',()=>{
 it('is disabled without both explicit matching flags',()=>{
  for(const flag of [undefined,'false','1','TRUE'])expect(dogstarOrderPanelEnabled('tenant-a',flag,'tenant-a')).toBe(false);
  for(const tenant of [undefined,'','tenant-b'])expect(dogstarOrderPanelEnabled('tenant-a','true',tenant)).toBe(false);
 });
 it('only selects the configured tenant, never another tenant',()=>{
  expect(dogstarOrderPanelEnabled('tenant-a','true','tenant-a')).toBe(true);
  expect(dogstarOrderPanelEnabled('tenant-b','true','tenant-a')).toBe(false);
 });
});
