/** Candidate limits and reservation arithmetic; not provider billing measurements. */
const MiB=1024*1024;
export const productionFileLimits=Object.freeze({globalBytes:256*MiB,tenantBytes:48*MiB,globalObjects:1000,tenantObjects:50,globalDailyBytes:512*MiB,tenantDailyBytes:192*MiB,globalMonthlyBytes:1024*MiB,tenantMonthlyBytes:384*MiB,pendingTtlMs:86400000,receiptMaxAgeMs:86400000});
export const storageCost=(size,count)=>Math.ceil(size/3)*4+count*1024;
export const trafficCost=count=>count*1600000;

/** Upper bound for new identical files, each uploaded, completed and downloaded
 * once. No retries, existing reservations, shared-provider traffic or retention
 * credit assumed beyond the explicitly supplied ledger. Not a release gate. */
export function fileJourneyCapacity({size,count,scope,ledger}) {
  if(!Number.isSafeInteger(size)||size<1||size>10*MiB||count!==Math.ceil(size/MiB)||!['global','tenant'].includes(scope))throw Error('Invalid file workload');
  const limits=productionFileLimits;
  const cost={storage:storageCost(size,count),objects:1,traffic:trafficCost(4*count)};
  const keys=['reservedBytes','objects','dailyBytes','monthlyBytes'];
  if(!ledger||keys.some(k=>!Number.isSafeInteger(ledger[k])||ledger[k]<0)||ledger.monthlyBytes<ledger.dailyBytes)throw Error('Invalid ledger');
  const remaining={storage:Math.max(0,limits[scope+'Bytes']-ledger.reservedBytes),objects:Math.max(0,limits[scope+'Objects']-ledger.objects),dailyTraffic:Math.max(0,limits[scope+'DailyBytes']-ledger.dailyBytes),monthlyTraffic:Math.max(0,limits[scope+'MonthlyBytes']-ledger.monthlyBytes)};
  const ceilings={storage:Math.floor(remaining.storage/cost.storage),objects:remaining.objects,dailyTraffic:Math.floor(remaining.dailyTraffic/cost.traffic),monthlyTraffic:Math.floor(remaining.monthlyTraffic/cost.traffic)};
  return {cost,remaining,ceilings,maxJourneys:Math.min(...Object.values(ceilings)),status:'CANDIDATE_RESERVATION_BOUND_ONLY'};
}
