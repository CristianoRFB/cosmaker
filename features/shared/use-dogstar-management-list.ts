'use client';
import {useCallback} from 'react';
import {useAuth} from '@/providers/auth-provider';
import {useTenant} from '@/providers/tenant-provider';
import {dogstarWorkflowEnabled,withDogstarWorkflow} from '@/services/firebase/dogstar-workflow';
import {useScopedPagedList,type PrivatePage} from './use-scoped-paged-list';
import type {createDogstarGatewayClient} from '@/services/firebase/dogstar-gateway';
type Gateway=ReturnType<typeof createDogstarGatewayClient>;
export function useDogstarManagementList<T extends {id:string}>(permission:string,read:(g:Gateway,atelierId:string,cursor?:string)=>Promise<PrivatePage<T>>,recordKey=''){
 const {firebaseUser}=useAuth(),{atelierId,membershipValid,loading,hasPermission}=useTenant();
 const available=dogstarWorkflowEnabled(atelierId??'');
 const allowed=Boolean(available&&!loading&&membershipValid&&firebaseUser?.emailVerified&&hasPermission(permission));
 const load=useCallback((cursor?:string)=>withDogstarWorkflow(atelierId??'',g=>read(g,atelierId??'',cursor)),[atelierId,read]);
 const page=useScopedPagedList(JSON.stringify([firebaseUser?.uid,atelierId,permission,allowed,recordKey]),allowed,load);
 return {...page,available,allowed,checking:loading,canOpenOrders:allowed&&hasPermission('orders:read')};
}
