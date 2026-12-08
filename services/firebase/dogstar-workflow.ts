'use client';
import {auth,functions} from './firebase.client';
import {createDogstarGatewayClient} from './dogstar-gateway';

/** Explicit tenant allowlist. A selected operation never falls back to legacy Functions. */
export function dogstarWorkflowEnabled(atelierId:string,enabled=process.env.NEXT_PUBLIC_DOGSTAR_WORKFLOW,configured=process.env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID){
 return enabled==='true'&&Boolean(configured)&&configured===atelierId;
}
export async function withDogstarWorkflow<T>(atelierId:string,run:(gateway:ReturnType<typeof createDogstarGatewayClient>)=>Promise<T>):Promise<T>{
 if(!dogstarWorkflowEnabled(atelierId)||!functions||!auth?.currentUser?.emailVerified)throw Error('Operação privada indisponível. Verifique sua sessão.');
 const user=auth.currentUser;
 const result=await run(createDogstarGatewayClient(functions,true));
 if(auth.currentUser!==user)throw Error('Sessão alterada. Consulte o estado antes de repetir.');
 return result;
}

/** Explicit staged switch for shared legacy list queries. No legacy fallback on error. */
export function legacyPortalRequested(enabled=process.env.NEXT_PUBLIC_COSMAKER_LEGACY_PORTAL_GATEWAY){return enabled==='true';}
export async function withLegacyPortal<T>(run:(gateway:ReturnType<typeof createDogstarGatewayClient>,verifiedEmail:string)=>Promise<T>):Promise<T>{
 const configured=process.env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID??'';
 const user=auth?.currentUser;
 if(!legacyPortalRequested()||!dogstarWorkflowEnabled(configured)||!functions||!user?.emailVerified||!user.email)throw Error('Consulta compartilhada privada indisponível. Verifique a sessão.');
 const result=await run(createDogstarGatewayClient(functions,true),user.email);
 if(auth?.currentUser!==user)throw Error('Sessão alterada. Atualize a consulta.');
 return result;
}
