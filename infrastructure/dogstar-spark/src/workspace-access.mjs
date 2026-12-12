import { IdentityFault } from './firebase-identity.mjs';
const id = x => typeof x === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(x);
const deny = () => { throw new IdentityFault('PERMISSION_DENIED',403); };
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
/** The caller supplies a trusted, transaction-scoped reader returning document data or null.
 * Never pass a client-supplied profile, member, scope or identity as authority.
 */
export async function requireWorkspaceMembership({identity,read,expectedAtelierId}) {
  if (!id(identity?.uid) || typeof read !== 'function') deny();
  const profile = await read('users/'+identity.uid);
  if (!record(profile) || profile.active !== true || profile.accountType !== 'atelier_member' || !id(profile.atelierId)) deny();
  const atelierId = profile.atelierId;
  if (expectedAtelierId !== undefined && expectedAtelierId !== atelierId) deny();
  const [atelier,member] = await Promise.all([read('ateliers/'+atelierId),read('ateliers/'+atelierId+'/members/'+identity.uid)]);
  if (!record(atelier) || atelier.active !== true || !record(member) || member.active !== true) deny();
  return Object.freeze({atelierId,uid:identity.uid,role:typeof member.role==='string'?member.role:null,demoWorkspace:atelier.demoWorkspace===true,permissions:Object.freeze(Array.isArray(member.permissions)?member.permissions.filter(x=>typeof x==='string'):[])});
}
export async function requireWorkspaceAccess({identity,read,scope,expectedAtelierId}) {
  if(typeof scope!=='string'||! /^[a-z]+:[a-z]+$/.test(scope))deny();
  const membership=await requireWorkspaceMembership({identity,read,expectedAtelierId});
  const {permissions,...grant}=membership;
  if(!['owner','admin'].includes(grant.role)&&!permissions.includes(scope)&&!(scope==='quotes:read'&&permissions.includes('quotes:write'))&&!(scope==='orders:read'&&permissions.includes('orders:manage'))&&!(scope==='payments:write'&&permissions.includes('finance:write')))deny();
  return Object.freeze(grant);
}
