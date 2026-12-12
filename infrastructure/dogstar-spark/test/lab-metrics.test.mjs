import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WARM_SAMPLES,summarizeLabSamples} from '../../../scripts/lib/dogstar-lab-metrics.mjs';
const samples=Array.from({length:WARM_SAMPLES},(_,i)=>({wallMs:30-i,firestoreRpcs:2+i%4}));
test('controlled samples use nearest-rank percentiles and bounded RPC range without mutation',()=>{
 const before=structuredClone(samples);
 assert.deepEqual(summarizeLabSamples(samples),{samples:30,p50Ms:15,p95Ms:29,p99Ms:30,minFirestoreRpcs:2,maxFirestoreRpcs:5});
 assert.deepEqual(samples,before);
});
test('incomplete or invalid samples cannot manufacture performance evidence',()=>{
 for(const sample of [samples.slice(1),[...samples,samples[0]],...[-1,Infinity,NaN,'2'].map(wallMs=>[{...samples[0],wallMs},...samples.slice(1)]),...[-1,1.5,Infinity].map(firestoreRpcs=>[{...samples[0],firestoreRpcs},...samples.slice(1)])])assert.throws(()=>summarizeLabSamples(sample));
});
