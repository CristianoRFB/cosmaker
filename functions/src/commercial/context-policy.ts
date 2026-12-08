/** Shared callable projections: no I/O, billing or assignment side effects. */
import {resolveCommercialState,resolveFeatureAvailability} from './entitlements';
import type {CommercialTenantSnapshot} from './types';
export class CommercialContextFault extends Error {}
export function projectTenantCommercialContext(documents:CommercialTenantSnapshot,demoWorkspace:boolean,now:Date) {
  const resolution=resolveCommercialState(documents);
  if(resolution.assignment==='invalid_state')throw new CommercialContextFault('O estado comercial precisa ser revisado pela administração da plataforma.');
  return {
    assignment:resolution.assignment,
    state:resolution.assignment==='assigned'?resolution.state:null,
    demoWorkspace,
    temporaryAccessExpired:resolution.assignment==='assigned'
      && ['trial','demo'].includes(resolution.state.subscriptionStatus)
      && Boolean(resolution.state.trialUntil)
      && Date.parse(resolution.state.trialUntil!)<=now.getTime(),
  };
}
export function projectTenantFeatureAccess(documents:CommercialTenantSnapshot,featureKey:string,now:Date,allowTestOnly=false) {
  const availability=resolveFeatureAvailability(documents,featureKey,{now,allowTestOnly});
  return {featureKey,allowed:availability.allowed,available:availability.available,implemented:availability.implemented,configured:availability.configured,reason:availability.reason};
}
