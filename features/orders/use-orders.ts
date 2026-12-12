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

type OrderDetailView = {key:string;record:OrderRecord|null;loading:boolean;error:string};

export function useOrderDetail(atelierId: string, orderId: string, viewer: 'atelier' | 'client' = 'atelier') {
  const {firebaseUser}=useAuth();
  const privateMode=dogstarWorkflowEnabled(atelierId);
  const verified=firebaseUser?.emailVerified===true;
  const uid=firebaseUser?.uid??null;
  const key=JSON.stringify([atelierId,orderId,viewer,uid,verified,privateMode]);
  const [view,setView]=useState<OrderDetailView|null>(null);
  const revision=useRef(0),activeKey=useRef<string|null>(null);
  const reload=useCallback(async()=>{
    // A callback retained by an old detail component must not replace the new scope.
    if(activeKey.current!==key)return;
    const current=++revision.current;
    const valid=()=>current===revision.current&&activeKey.current===key;
    setView({key,record:null,loading:true,error:''});
    if(!atelierId||!orderId){setView({key,record:null,loading:false,error:''});return;}
    if(privateMode&&(!uid||!verified)){
      setView({key,record:null,loading:false,error:'Não foi possível verificar seu acesso ao pedido.'});return;
    }
    try{
      const value=await getOrder(atelierId,orderId,viewer);
      if(valid())setView({key,record:value,loading:false,error:''});
    }catch(reason){
      if(valid())setView({key,record:null,loading:false,error:privateMode?'Não foi possível abrir este pedido. Verifique sua conexão e seu acesso.':reason instanceof Error?reason.message:'Não foi possível abrir o pedido.'});
    }
  },[key,atelierId,orderId,viewer,uid,verified,privateMode]);
  useEffect(()=>{
    activeKey.current=key;
    void reload();
    return()=>{if(activeKey.current===key){activeKey.current=null;revision.current++;}};
  },[key,reload]);
  // Hide the old record synchronously on scope change, not only after useEffect.
  return {record:view?.key===key?view.record:null,loading:view?.key!==key||view.loading,error:view?.key===key?view.error:'',reload};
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
