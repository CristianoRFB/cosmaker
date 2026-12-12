import test from 'node:test';
import assert from 'node:assert/strict';
import {fileJourneyCapacity,productionFileLimits,storageCost,trafficCost} from '../src/capacity-policy.mjs';
const size=10*1024*1024,count=10,empty={reservedBytes:0,objects:0,dailyBytes:0,monthlyBytes:0};
test('maximum-size journey uses existing reservation arithmetic and both candidate scopes',()=>{
 const tenant=fileJourneyCapacity({size,count,scope:'tenant',ledger:empty});
 const global=fileJourneyCapacity({size,count,scope:'global',ledger:empty});
 assert.deepEqual(tenant.cost,{storage:storageCost(size,count),objects:1,traffic:64000000});
 assert.equal(tenant.cost.traffic,trafficCost(2*count)+trafficCost(count)+trafficCost(count));
 assert.equal(tenant.maxJourneys,3);assert.equal(global.maxJourneys,8);
 assert.equal(tenant.status,'CANDIDATE_RESERVATION_BOUND_ONLY');
});
test('existing reservations and lowered quota cannot produce negative or inflated capacity',()=>{
 const ledger={...empty,reservedBytes:productionFileLimits.tenantBytes,objects:1};
 assert.equal(fileJourneyCapacity({size,count,scope:'tenant',ledger}).maxJourneys,0);
 assert.equal(fileJourneyCapacity({size,count,scope:'tenant',ledger:{...empty,dailyBytes:200000000,monthlyBytes:200000000}}).maxJourneys,0);
 assert.equal(fileJourneyCapacity({size,count,scope:'tenant',ledger:{...empty,monthlyBytes:productionFileLimits.tenantMonthlyBytes}}).maxJourneys,0);
});
test('malformed workloads and ledgers fail closed',()=>{
 for(const patch of [{size:0},{size:10*1024*1024+1},{count:9},{scope:'other'},{ledger:null},{ledger:{...empty,objects:-1}},{ledger:{...empty,dailyBytes:1}}])assert.throws(()=>fileJourneyCapacity({size,count,scope:'tenant',ledger:empty,...patch}));
});
