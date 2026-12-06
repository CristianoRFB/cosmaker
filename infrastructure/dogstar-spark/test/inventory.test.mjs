import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {buildInventory} from '../inventory.mjs';
test('current source inventory covers every productive callable and excludes the unrelated 101-function baseline',async()=>{
  const result=await buildInventory(fileURLToPath(new URL('../../../',import.meta.url)));
  assert.equal(result.functions.length,27);
  const names=new Set(result.functions.map(f=>f.name));
  assert.ok(names.has('createPublicQuoteRequest'));assert.ok(names.has('createOrderFromApprovedQuote'));
  for(const call of result.callers)assert.ok(names.has(call.operation),'Unmapped callable '+call.operation);
  assert.ok(result.callers.length>=20);
  assert.equal(result.limits.referenceBytes,10*1024*1024);assert.equal(result.limits.productionPhotoBytes,10*1024*1024);
  assert.ok(result.routes.some(r=>r.includes('[tenantSlug]')));
  for(const f of result.functions)assert.match(f.sha256,/^[a-f0-9]{64}$/);
});
