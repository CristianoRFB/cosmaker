import {test} from 'node:test';
import assert from 'node:assert/strict';
import {splitChunks} from '../src/chunks.mjs';
const stream=(parts)=>new ReadableStream({start(c){for(const p of parts)c.enqueue(Uint8Array.from(p));c.close();}});
const collect=async(s,max=10,size=3)=>{const a=[];for await(const c of splitChunks(s,max,size))a.push([...c]);return a;};
test('chunk boundaries preserve bytes with bounded output and arbitrary upstream fragments',async()=>{
  assert.deepEqual(await collect(stream([[1],[2,3,4,5],[6,7]])),[[1,2,3],[4,5,6],[7]]);
});
test('limit and interrupted streams fail without manufacturing completion',async()=>{
  await assert.rejects(collect(stream([[1,2,3,4]]),3),/limit/);
  await assert.rejects(collect(stream([])),/empty/);
  await assert.rejects(collect(new ReadableStream({start(c){c.error(Error('aborted'));}})),/aborted/);
  await assert.rejects(collect(stream([[1]]),10,0),/chunk/);
});
