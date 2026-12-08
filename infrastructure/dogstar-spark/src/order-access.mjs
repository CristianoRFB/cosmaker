import {requireWorkspaceAccess} from './workspace-access.mjs';
import {IntakeFault} from './intake-guard.mjs';
export const id=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!/^__.*__$/.test(x);
export const fail=(code,status)=>{throw new IntakeFault(code,status);};
export const invalid=()=>fail('INVALID_INPUT',400),closed=()=>fail('QUOTE_PRECONDITION',400),deny=()=>fail('PERMISSION_DENIED',403);
export const exact=(data,keys)=>{if(Object.keys(data).some(k=>!keys.includes(k)))invalid();};
export const email=x=>typeof x==='string'?x.trim().toLowerCase():'';
export async function authorizeDogstarManager({read},identity,target,scope){
 if(!id(target))invalid();
 const mapping=await read('publicAtelierSlugs/dogstar-cap');
 if(mapping?.slug!=='dogstar-cap'||mapping.atelierId!==target)deny();
 const grant=await requireWorkspaceAccess({identity,read,scope,expectedAtelierId:target});
 const pub=await read('publicAteliers/'+target);
 if(grant.demoWorkspace||pub?.slug!=='dogstar-cap'||pub.businessType!=='caps'||pub.demoWorkspace===true)deny();
 return {...grant,root:'ateliers/'+target,target};
}
export async function authorizeDogstarClient({read},identity,target){
 if(!id(target)||!id(identity?.uid)||!identity.email)deny();
 const mapping=await read('publicAtelierSlugs/dogstar-cap');
 if(mapping?.slug!=='dogstar-cap'||mapping.atelierId!==target)deny();
 const [atelier,pub,profile]=await Promise.all([read('ateliers/'+target),read('publicAteliers/'+target),read('users/'+identity.uid)]);
 if(atelier?.active!==true||atelier.demoWorkspace===true||pub?.slug!=='dogstar-cap'||pub.businessType!=='caps'||pub.demoWorkspace===true||profile?.active===false)deny();
 return {root:'ateliers/'+target,target};
}
