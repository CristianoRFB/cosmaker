import assert from 'node:assert/strict';

export function verifyReplayEvidence(reports, nonces) {
 assert.equal(reports.length,3,'Exactly three completed replays required');
 assert.equal(nonces.length,3,'Exactly three expected nonces required');
 assert.equal(new Set(nonces).size,3,'Replay nonces must be unique');
 const orders=new Set(),requests=new Set();
 for(const [i,report] of reports.entries()){
  const result=report.commercialCompletion;
  assert.equal(report.environment,'NEXT_DEV_CHROMIUM_AUTH_FIRESTORE_EMULATORS_NODE_GATEWAY');
  assert.equal(report.provider,'NOT_PRODUCTION');
  assert.deepEqual(report.errors,[]);
  assert.equal(result?.replay,i+1);
  assert.equal(result.nonce,nonces[i]);
  assert.equal(result.status,'completed');
  assert.equal(result.freshClientSession,true);
  assert.equal(result.persistedOrderUnchanged,true);
  assert.equal(report.publicIntake?.source,'STUDIO_BROWSER_GATEWAY');
  assert.equal(report.publicIntake.status,'PASS');
  assert.equal(report.publicIntake.persisted,true);
  assert.equal(report.publicIntake.appCheck,'SYNTHETIC_SIGNED_SDK');
  assert.equal(report.publicIntake.requestId,result.requestId);
  assert.equal(result.linkedPublicRequestId,result.requestId);
  for(const [id,seen] of [[result.orderId,orders],[result.requestId,requests]]){
   assert.ok(typeof id==='string'&&id.length>0,'Missing synthetic record ID');
   assert.ok(!seen.has(id),'Synthetic record reused across replays');
   seen.add(id);
  }
  assert.ok(Array.isArray(report.pages)&&report.pages.length>0&&report.pages.every(p=>p.status==='PASS'));
  assert.ok(Array.isArray(report.calls)&&report.calls.length>0);
  assert.equal(report.performance?.length,7);
 }
 return {replays:3,distinctOrders:orders.size,distinctRequests:requests.size,linkedPublicJourneys:3,execution:'SAME_EXECUTOR_REPLAY',environment:'SYNTHETIC_EMULATORS'};
}
