'use client';

import { createContext, useCallback,useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { doc, getDoc, getDocFromServer } from 'firebase/firestore';
import {dogstarWorkflowEnabled} from '@/services/firebase/dogstar-workflow';
import { db } from '@/services/firebase/firebase.client';
import { hasAtelierPermission } from '@/lib/permissions/roles';
import { useAuth } from './auth-provider';
import type { AtelierRole } from '@/types/user';

interface TenantContextValue {
  atelierId: string | null;
  role: AtelierRole | null;
  permissions: string[];
  loading: boolean;
  membershipValid: boolean;
  refreshMembership:()=>void;
  hasPermission: (permission: string) => boolean;
}

const TenantContext = createContext<TenantContextValue | null>(null);

export function TenantProvider({ children }: { children: ReactNode }) {
  const { user, firebaseUser } = useAuth();
  type Membership={key:string;role:AtelierRole|null;permissions:string[];valid:boolean};
  const [record,setRecord]=useState<Membership|null>(null),[revision,setRevision]=useState(0);
  const uid=firebaseUser?.uid??null;
  const atelierId=user?.accountType==='atelier_member'&&user.active&&user.id===uid?user.atelierId??null:null;
  const privateMode=dogstarWorkflowEnabled(atelierId??'');
  const key=atelierId&&uid&&db?JSON.stringify([uid,atelierId,revision,privateMode]):null;
  const refreshMembership=useCallback(()=>setRevision(n=>n+1),[]);
  useEffect(()=>{
    if(!key||!atelierId||!uid||!db)return;
    let active=true;
    const memberRef=doc(db,'ateliers',atelierId,'members',uid);
    // Private Dogstar UI must not reuse an offline cached membership as proof.
    const read=privateMode?getDocFromServer:getDoc;
    void read(memberRef).then(snapshot=>{
      if(!active)return;
      const m=snapshot.data(),valid=snapshot.exists()&&m?.active===true;
      setRecord({key,valid,role:valid&&typeof m?.role==='string'?m.role as AtelierRole:null,permissions:valid&&Array.isArray(m?.permissions)?m.permissions.filter((x):x is string=>typeof x==='string'):[]});
    }).catch(()=>{if(active)setRecord({key,valid:false,role:null,permissions:[]});});
    return()=>{active=false;};
  },[key,atelierId,uid,privateMode]);
  const value=useMemo<TenantContextValue>(()=>{
    const current=key&&record?.key===key?record:null;
    const role=current?.role??null,permissions=current?.permissions??[],membershipValid=current?.valid===true;
    return {atelierId,role,permissions,loading:Boolean(key&&!current),membershipValid,refreshMembership,hasPermission:(permission)=>membershipValid&&hasAtelierPermission(role,permissions,permission as Parameters<typeof hasAtelierPermission>[2])};
  },[key,record,atelierId,refreshMembership]);
  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
}

export function useTenant() {
  const context = useContext(TenantContext);
  if (!context) throw new Error('useTenant precisa estar dentro de TenantProvider.');
  return context;
}
