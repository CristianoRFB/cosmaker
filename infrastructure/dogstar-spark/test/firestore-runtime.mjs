import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createFirestoreRest} from '../src/firestore-rest.mjs';
import {requireWorkspaceAccess} from '../src/workspace-access.mjs';
if(process.env.GCLOUD_PROJECT!=='demo-cosmaker'||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18085')throw Error('Synthetic Firestore emulator only');
const config={mode:'emulator',project:'demo-cosmaker',origin:'http://127.0.0.1:18085'};
const internal=async()=>({synthetic:true});
const run=(execute,authorize=internal)=>createFirestoreRest(config).transaction({authorize,execute});
test('real emulator: create, read, update, atomic rollback and reread',async()=>{
  const id=randomUUID(), a='rfbProof/'+id+'-a', b='rfbProof/'+id+'-b';
  await run(async tx=>{assert.equal(await tx.read(a),null);assert.equal(await tx.read(b),null);tx.create(a,{count:1,color:'Jeans',keep:'yes'});tx.create(b,{count:1});});
  await run(async tx=>{assert.equal((await tx.read(a)).color,'Jeans');tx.update(a,{count:2});});
  await assert.rejects(run(async tx=>{await tx.read(a);await tx.read(b);tx.update(a,{count:99});tx.update(b,{count:99});throw Error('synthetic rollback');}),/synthetic rollback/);
  await run(async tx=>{assert.deepEqual(await tx.read(a),{count:2,color:'Jeans',keep:'yes'});assert.equal((await tx.read(b)).count,1);});
});
test('real emulator: concurrent idempotent operation creates one logical record',async()=>{
  const path='rfbProof/'+randomUUID();
  const operation=()=>run(async tx=>{const prior=await tx.read(path);if(prior)return prior.protocol;tx.create(path,{protocol:'synthetic-protocol'});return 'synthetic-protocol';});
  const attempts=await Promise.allSettled([operation(),operation()]);
  assert.ok(attempts.some(x=>x.status==='fulfilled'));
  for(const x of attempts)if(x.status==='rejected')assert.ok(['ABORTED','CONFLICT'].includes(x.reason?.code));
  assert.equal((await operation()).result,'synthetic-protocol');
  assert.deepEqual((await run(tx=>tx.read(path))).result,{protocol:'synthetic-protocol'});
});
test('real emulator: authorization checked inside transaction, revocation denies next operation',async()=>{
  const uid='rfb-'+randomUUID(), tenant='rfb-'+randomUUID(), user='users/'+uid, atelier='ateliers/'+tenant, member=atelier+'/members/'+uid, target=atelier+'/rfbProof/item';
  await run(async tx=>{for(const p of [user,atelier,member])await tx.read(p);tx.create(user,{active:true,accountType:'atelier_member',atelierId:tenant});tx.create(atelier,{active:true});tx.create(member,{active:true,role:'owner'});});
  const auth=expectedAtelierId=>({read})=>requireWorkspaceAccess({identity:{uid},scope:'quotes:write',expectedAtelierId,read});
  await run(async(tx,grant)=>{assert.equal(grant.atelierId,tenant);await tx.read(target);tx.create(target,{count:1});},auth(tenant));
  await assert.rejects(run(async()=>assert.fail('cross tenant callback executed'),auth('other-tenant')),{code:'PERMISSION_DENIED'});
  await run(async tx=>{await tx.read(member);tx.update(member,{active:false});});
  await assert.rejects(run(async()=>assert.fail('revoked callback executed'),auth(tenant)),{code:'PERMISSION_DENIED'});
  assert.equal((await run(tx=>tx.read(target))).result.count,1);
});
test('real emulator denies unauthenticated direct access',async()=>{
  const r=await fetch(config.origin+'/v1/projects/demo-cosmaker/databases/(default)/documents/rfbProof/no-access');
  assert.equal(r.status,403);
});
