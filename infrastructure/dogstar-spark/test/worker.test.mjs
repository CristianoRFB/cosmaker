import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
test('transport proof is unusable outside isolated loopback demo before any I/O',async()=>{
  for(const env of [{},{MODE:'emulator',PROJECT_ID:'cosmaker-7c53c'},{MODE:'emulator',PROJECT_ID:'demo-cosmaker',DATABASE_ORIGIN:'https://example.com'}])assert.equal((await worker.fetch(new Request('https://local/objects/test'),env)).status,503);
});
