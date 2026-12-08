import {calculateCommercialMutation,readStateOrPending,requireAtelierId,requireReason,CommercialMutationFault} from '../../../functions/src/commercial/mutation-policy.ts';
import {IntakeFault} from './intake-guard.mjs';
const fail=(code,status)=>{throw new IntakeFault(code,status);};
const deny=()=>fail('PERMISSION_DENIED',403);
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!/^__.*__$/.test(x);
export async function updateDogstarCommercialState({firestore,identity,data,clock}){
 if(identity?.platformAdmin!==true||!id(identity.uid))deny();
 try{
  const target=requireAtelierId(data.atelierId),reason=requireReason(data.reason);
  if(!id(target))fail('INVALID_INPUT',400);
  return (await firestore().transaction({
   authorize:async({read})=>{
    const profile=await read('users/'+identity.uid);
    if(profile?.active!==true||profile.accountType!=='platform_admin')deny();
    const mapping=await read('publicAtelierSlugs/dogstar-cap');
    if(mapping?.slug!=='dogstar-cap'||mapping.atelierId!==target)deny();
    const atelier=await read('ateliers/'+target),pub=await read('publicAteliers/'+target);
    if(!atelier||pub?.slug!=='dogstar-cap'||pub.businessType!=='caps'||atelier.demoWorkspace===true||pub.demoWorkspace===true)deny();
    return {target};
   },
   execute:async(tx,grant)=>{
    const path='ateliers/'+grant.target+'/commercial/state',audit='auditLogs/'+crypto.randomUUID();
    const stored=await tx.read(path),previous=readStateOrPending(stored,false);
    const now=new Date(clock());if(!Number.isFinite(now.getTime()))fail('UNAVAILABLE',503);
    const {nextState,action}=calculateCommercialMutation(data,previous,false,now,false);
    await tx.read(audit);
    if(stored===null)tx.create(path,nextState);else tx.replace(path,nextState);
    tx.create(audit,{actorId:identity.uid,atelierId:grant.target,action,entity:'tenant_commercial_state',entityId:grant.target,before:previous,after:nextState,reason},['timestamp']);
    return {atelierId:grant.target,state:nextState};
   }
  })).result;
 }catch(e){
  if(e instanceof CommercialMutationFault)fail(e.code==='invalid-argument'?'INVALID_INPUT':e.code==='failed-precondition'?'COMMERCIAL_INVALID_STATE':'UNAVAILABLE',e.code==='invalid-argument'||e.code==='failed-precondition'?400:503);
  throw e;
 }
}
