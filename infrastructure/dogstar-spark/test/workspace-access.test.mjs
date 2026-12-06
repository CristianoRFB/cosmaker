import {test} from 'node:test';
import assert from 'node:assert/strict';
import {requireWorkspaceAccess} from '../src/workspace-access.mjs';
const baseline={'users/user-a':{active:true,accountType:'atelier_member',atelierId:'atelier-a'},'ateliers/atelier-a':{active:true},'ateliers/atelier-a/members/user-a':{active:true,role:'staff',permissions:['quotes:read']}};
const run=(patch={},args={})=>requireWorkspaceAccess({identity:{uid:'user-a'},read:async p=>({...baseline,...patch})[p]??null,scope:'quotes:read',...args});
test('member scoped to current active workspace; role/permission comes from storage',async()=>{
  assert.deepEqual(await run(),{atelierId:'atelier-a',uid:'user-a',role:'staff',demoWorkspace:false});
  assert.equal((await run({'ateliers/atelier-a':{active:true,demoWorkspace:true}})).demoWorkspace,true);
  assert.equal((await run({'ateliers/atelier-a/members/user-a':{active:true,role:'owner'}})).role,'owner');
});
test('cross-tenant, missing membership, inactive workspace/profile, insufficient permissions and traversal denied',async()=>{
  for(const [patch,args] of [
    [{},{expectedAtelierId:'atelier-b'}],
    [{'ateliers/atelier-a/members/user-a':null},{}],
    [{'ateliers/atelier-a/members/user-a':{active:false,role:'owner'}},{}],
    [{'ateliers/atelier-a':{active:false}},{}],
    [{'users/user-a':{active:false,accountType:'atelier_member',atelierId:'atelier-a'}},{}],
    [{'users/user-a':{active:true,accountType:'client',atelierId:'atelier-a'}},{}],
    [{'users/user-a':{active:true,accountType:'atelier_member',atelierId:'../atelier-a'}},{}],
    [{},{scope:'quotes:write'}],
    [{},{identity:{uid:'user-b',role:'owner'}}]
  ])await assert.rejects(run(patch,args),{code:'PERMISSION_DENIED'});
});
test('rechecks permission each operation; no cached access decision',async()=>{
  const state=structuredClone(baseline),args={identity:{uid:'user-a'},scope:'quotes:read',read:async p=>state[p]};
  await requireWorkspaceAccess(args);
  state['ateliers/atelier-a/members/user-a'].active=false;
  await assert.rejects(requireWorkspaceAccess(args),{code:'PERMISSION_DENIED'});
});
