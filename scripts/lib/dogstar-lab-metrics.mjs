/** Laboratory QA only. Never use these process measurements as billed Worker CPU. */
export const WARM_SAMPLES=30;
export function summarizeLabSamples(samples){
 if(!Array.isArray(samples)||samples.length!==WARM_SAMPLES||samples.some(x=>!x||typeof x.wallMs!=='number'||!Number.isFinite(x.wallMs)||x.wallMs<0||!Number.isSafeInteger(x.firestoreRpcs)||x.firestoreRpcs<0))throw Error('Invalid controlled sample set');
 const values=samples.map(x=>x.wallMs).sort((a,b)=>a-b);
 const rank=p=>Number(values[Math.ceil(p*values.length)-1].toFixed(3));
 return {samples:values.length,p50Ms:rank(.5),p95Ms:rank(.95),p99Ms:rank(.99),minFirestoreRpcs:Math.min(...samples.map(x=>x.firestoreRpcs)),maxFirestoreRpcs:Math.max(...samples.map(x=>x.firestoreRpcs))};
}
