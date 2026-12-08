'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {useScopedPagedList,useDogstarClientListScope} from '@/features/shared/use-scoped-paged-list';
import {dogstarWorkflowEnabled} from '@/services/firebase/dogstar-workflow';
import { getOrder, getProductionBoard,getProductionBoardPage,listAtelierOrders, listManagementOrderPage,listClientOrderPage } from '@/repositories/orders.repository';
import { useAuth } from '@/providers/auth-provider';
import { useTenant } from '@/providers/tenant-provider';
import type { Order, OrderRecord } from '@/types/order';

export function useAtelierOrders(){
 const {atelierId,membershipValid}=useTenant(),{firebaseUser}=useAuth();
 const load=useCallback((cursor?:string)=>listManagementOrderPage(atelierId??'',cursor),[atelierId]);
 const page=useScopedPagedList(JSON.stringify([firebaseUser?.uid,atelierId]),Boolean(atelierId&&membershipValid),load);
 return {...page,atelierId,orders:page.rows};
}

export function useClientOrders(){
 const {user,firebaseUser}=useAuth(),scope=useDogstarClientListScope();
 const load=useCallback((cursor?:string)=>listClientOrderPage(user?.email??'',scope.atelierId,cursor),[user?.email,scope.atelierId]);
 const page=useScopedPagedList(JSON.stringify([firebaseUser?.uid,user?.email,scope.atelierId,scope.ready]),Boolean(scope.ready&&user?.email&&firebaseUser?.emailVerified),load);
 return {...page,orders:page.rows,loading:!scope.ready||page.loading,privateAtelierId:scope.atelierId,availablePrivateAtelierId:scope.available};
}

export function useOrderDetail(atelierId: string, orderId: string, viewer: 'atelier' | 'client' = 'atelier') {
  const [record, setRecord] = useState<OrderRecord | null>(null);
  const {firebaseUser}=useAuth();
  const revision=useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    const current=++revision.current;
    setRecord(null);
    if (!atelierId || !orderId) { setLoading(false); return; }
    setLoading(true); setError('');
    try { const value=await getOrder(atelierId, orderId, viewer);if(current===revision.current)setRecord(value); }
    catch (reason) { if(current===revision.current)setError(reason instanceof Error ? reason.message : 'Não foi possível abrir o pedido.'); }
    finally { if(current===revision.current)setLoading(false); }
  }, [atelierId, orderId, viewer,firebaseUser?.uid]);
  useEffect(() => { void reload();return()=>{revision.current++;}; }, [reload]);
  return { record, loading, error, reload };
}

export function useProductionBoard(){
 const {atelierId,membershipValid}=useTenant(),{firebaseUser}=useAuth();
 const privateMode=dogstarWorkflowEnabled(atelierId??'');
 const load=useCallback(async(cursor?:string)=>{
  if(privateMode){
   const page=await getProductionBoardPage(atelierId??'',cursor);
   return {rows:page.rows.map(row=>({id:row.id,orders:[row.order],stages:row.stages})),nextCursor:page.nextCursor};
  }
  if(cursor)throw Error('Paginação indisponível.');
  const [orders,stages]=await Promise.all([listAtelierOrders(atelierId??''),getProductionBoard(atelierId??'')]);
  return {rows:[{id:'legacy',orders,stages}],nextCursor:null};
 },[atelierId,privateMode]);
 const page=useScopedPagedList(JSON.stringify([firebaseUser?.uid,atelierId,privateMode]),Boolean(atelierId&&membershipValid),load);
 return {...page,atelierId,orders:page.rows.flatMap(row=>row.orders),stages:page.rows.flatMap(row=>row.stages)};
}
