import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {feasibilityConfig} from '../hosting/next-webpack.mjs';
test('hosting alias is opt-in and local config never adds paid bindings or public routes',async()=>{
  const previous=process.env.COSMAKER_SPARK_FEASIBILITY;try{delete process.env.COSMAKER_SPARK_FEASIBILITY;assert.deepEqual(feasibilityConfig(),{});process.env.COSMAKER_SPARK_FEASIBILITY='true';assert.equal(typeof feasibilityConfig().webpack,'function');}finally{if(previous===undefined)delete process.env.COSMAKER_SPARK_FEASIBILITY;else process.env.COSMAKER_SPARK_FEASIBILITY=previous;}
  const c=JSON.parse(await readFile(new URL('../hosting/wrangler.jsonc',import.meta.url),'utf8'));assert.equal(c.compatibility_date,'2026-10-26','Pinned workerd compatibility date; update only after validating both local runtimes');assert.equal(c.workers_dev,false);assert.equal(c.preview_urls,false);for(const key of ['r2_buckets','d1_databases','durable_objects','queues','routes'])assert.equal(c[key],undefined);
});
