import assert from 'node:assert/strict';

export function commercialCompletion({replayIndex,nonce,orderId,requestId}) {
  assert.ok(replayIndex===null||[1,2,3].includes(replayIndex),'Invalid replay index');
  assert.ok(typeof nonce==='string'&&nonce.length>0,'Missing replay nonce');
  for(const id of [orderId,requestId])assert.ok(typeof id==='string'&&id.length>0,'Missing synthetic ID');
  return {replay:replayIndex,nonce,orderId,requestId,status:'completed',freshClientSession:true,persistedOrderUnchanged:true};
}
