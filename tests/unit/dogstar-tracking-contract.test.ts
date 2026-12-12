import {describe,it,expect} from 'vitest';
import {parseDogstarTracking} from '@/services/firebase/dogstar-gateway';

const createdAt='2026-12-08T00:00:00.000Z';
const record=()=>({order:{id:'order-1',atelierId:'tenant-1',quoteId:'order-1',requestId:'request-1',character:'Boné',status:'confirmed',progress:20,createdAt,internalSecret:'not exposed'},stages:[{id:'stage-1',name:'Produção',order:1,status:'in_progress',progress:20,progressWeight:100,requiresClientApproval:true,updatedAt:createdAt,notes:'private'}],history:[{id:'history-1',status:'confirmed',source:'manual_deposit_confirmation',createdAt,actorId:'private'}],approvals:[]});
describe('Dogstar typed persistent tracking projection',()=>{
 it('accepts canonical identity and converts dates without internal fields',()=>{
  const parsed=parseDogstarTracking(record(),'tenant-1','order-1');
  expect(parsed.order.createdAt).toEqual(new Date(createdAt));expect(parsed.order).not.toHaveProperty('internalSecret');expect(parsed.stages[0]).not.toHaveProperty('notes');expect(parsed.history[0]).not.toHaveProperty('actorId');
 });
 it('rejects wrong tenant, wrong order and malformed state',()=>{
  expect(()=>parseDogstarTracking(record(),'tenant-2','order-1')).toThrow();
  expect(()=>parseDogstarTracking(record(),'tenant-1','order-2')).toThrow();
  const r=record();r.order.progress=101;expect(()=>parseDogstarTracking(r,'tenant-1','order-1')).toThrow();
 });
 it('rejects duplicate IDs and malformed dates',()=>{
  const r=record();r.history.push(r.history[0]);expect(()=>parseDogstarTracking(r,'tenant-1','order-1')).toThrow();
  const invalid=record();invalid.order.createdAt='invalid';expect(()=>parseDogstarTracking(invalid,'tenant-1','order-1')).toThrow();
 });
});
