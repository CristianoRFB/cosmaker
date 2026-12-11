import test from 'node:test';
import assert from 'node:assert/strict';
import {commercialCompletion} from '../lib/dogstar-replay-completion.mjs';
const fixture={replayIndex:1,nonce:'synthetic-nonce',orderId:'order',requestId:'request'};
test('round index survives message response promise and JSON round trip',()=>{
  const replayIndex=fixture.replayIndex;
  const result=(()=>{const replay=Promise.resolve({status:200});assert.ok(replay instanceof Promise);return commercialCompletion({...fixture,replayIndex});})();
  assert.equal(JSON.parse(JSON.stringify(result)).replay,1);
});
test('rejects shadowed promise, serialized object and invalid index',()=>{
  for(const replayIndex of [Promise.resolve(),{},0,4,'1',undefined])assert.throws(()=>commercialCompletion({...fixture,replayIndex}));
});
test('preserves single-run mode and all three numeric replay indices',()=>{
  for(const replayIndex of [null,1,2,3])assert.equal(commercialCompletion({...fixture,replayIndex}).replay,replayIndex);
});
test('rejects missing nonce or synthetic identifiers',()=>{
  for(const key of ['nonce','orderId','requestId'])assert.throws(()=>commercialCompletion({...fixture,[key]:''}));
});
