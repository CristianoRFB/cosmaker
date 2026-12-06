import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../cloudflare/dogstar-entry.mjs';
const active={DOGSTAR_RELEASE_ENABLED:'true',COSMAKER_ORIGIN:'https://cosmaker.on7.workers.dev'};
test('alias stays closed by default and never accepts submissions or redirects to an unverified origin',async()=>{
  assert.equal((await worker.fetch(new Request('https://dogstar-cap-oficial.on7.workers.dev'),{})).status,503);
  assert.equal((await worker.fetch(new Request('https://dogstar-cap-oficial.on7.workers.dev'),{...active,COSMAKER_ORIGIN:'https://example.invalid'})).status,503);
  assert.equal((await worker.fetch(new Request('https://dogstar-cap-oficial.on7.workers.dev',{method:'POST'}),active)).status,405);
});
test('public and team paths route to the shared tenant; unrelated tenants are rejected',async()=>{
  for(const [path,target] of [['/','/dogstar-cap'],['/orcamento','/dogstar-cap/orcamento'],['/equipe','/atelier/dogstar']]){
    const result=await worker.fetch(new Request('https://dogstar-cap-oficial.on7.workers.dev'+path+'?next=https://example.invalid'),active);
    assert.equal(result.status,302);
    const destination=new URL(result.headers.get('Location'));
    assert.equal(destination.origin,active.COSMAKER_ORIGIN);assert.equal(destination.pathname,target);
  }
  assert.equal((await worker.fetch(new Request('https://dogstar-cap-oficial.on7.workers.dev/another-tenant'),active)).status,404);
});
