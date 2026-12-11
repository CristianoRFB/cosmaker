'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {dogstarWorkflowEnabled} from '@/services/firebase/dogstar-workflow';
import {useScopedPagedList,useDogstarClientListScope} from '@/features/shared/use-scoped-paged-list';
import { getQuote, getQuoteRequest, listClientQuotePage, listManagementBriefingPage,listManagementQuotePage } from '@/repositories/quotes.repository';
import { useAuth } from '@/providers/auth-provider';
import { useTenant } from '@/providers/tenant-provider';
import type { Quote, QuoteItem, QuoteResponse } from '@/types/quote';
import type { QuoteRequest, QuoteRequestReference } from '@/types/quote-request';

export function useAtelierQuoteRequests(){
 const {atelierId,membershipValid}=useTenant(),{firebaseUser}=useAuth();
 const load=useCallback((cursor?:string)=>listManagementBriefingPage(atelierId??'',cursor),[atelierId]);
 const page=useScopedPagedList(JSON.stringify([firebaseUser?.uid,atelierId]),Boolean(atelierId&&membershipValid),load);
 return {...page,requests:page.rows};
}

type BriefingView={key:string;record:{request:QuoteRequest;references:QuoteRequestReference[]}|null;loading:boolean;error:string};
export function useAtelierQuoteRequest(requestId: string) {
  const {atelierId,membershipValid}=useTenant(),{firebaseUser}=useAuth();
  const privateMode=dogstarWorkflowEnabled(atelierId??'');
  const uid=firebaseUser?.uid??null,verified=firebaseUser?.emailVerified===true;
  const key=JSON.stringify([atelierId,requestId,membershipValid,uid,verified,privateMode]);
  const [view,setView]=useState<BriefingView|null>(null);
  const revision=useRef(0),activeKey=useRef<string|null>(null);
  const reload=useCallback(async()=>{
    if(activeKey.current!==key)return;
    const current=++revision.current;
    const valid=()=>current===revision.current&&activeKey.current===key;
    setView({key,record:null,loading:true,error:''});
    if(!atelierId||!membershipValid||!requestId){setView({key,record:null,loading:false,error:''});return;}
    if(privateMode&&(!uid||!verified)){setView({key,record:null,loading:false,error:'Não foi possível verificar seu acesso à solicitação.'});return;}
    try{
      const record=await getQuoteRequest(atelierId,requestId);
      if(valid())setView({key,record,loading:false,error:''});
    }catch(reason){
      if(valid())setView({key,record:null,loading:false,error:privateMode?'Não foi possível abrir esta solicitação. Verifique sua conexão e seu acesso.':reason instanceof Error?reason.message:'Não foi possível abrir a solicitação.'});
    }
  },[key,atelierId,membershipValid,requestId,uid,verified,privateMode]);
  useEffect(()=>{activeKey.current=key;void reload();return()=>{if(activeKey.current===key){activeKey.current=null;revision.current++;}};},[key,reload]);
  return {atelierId,record:view?.key===key?view.record:null,loading:view?.key!==key||view.loading,error:view?.key===key?view.error:'',reload};
}

export function useAtelierQuotes(){
 const {atelierId,membershipValid}=useTenant(),{firebaseUser}=useAuth();
 const load=useCallback((cursor?:string)=>listManagementQuotePage(atelierId??'',cursor),[atelierId]);
 const page=useScopedPagedList(JSON.stringify([firebaseUser?.uid,atelierId]),Boolean(atelierId&&membershipValid),load);
 return {...page,atelierId,quotes:page.rows};
}

export function useClientQuotes(){
 const {user,firebaseUser}=useAuth(),scope=useDogstarClientListScope();
 const load=useCallback((cursor?:string)=>listClientQuotePage(user?.email??'',scope.atelierId,cursor),[user?.email,scope.atelierId]);
 const page=useScopedPagedList(JSON.stringify([firebaseUser?.uid,user?.email,scope.atelierId,scope.ready]),Boolean(scope.ready&&user?.email&&firebaseUser?.emailVerified),load);
 return {...page,quotes:page.rows,loading:!scope.ready||page.loading,privateAtelierId:scope.atelierId,availablePrivateAtelierId:scope.available};
}

type QuoteDetailRecord = {quote:Quote;items:QuoteItem[];responses:QuoteResponse[]};
type QuoteDetailView = {key:string;record:QuoteDetailRecord|null;loading:boolean;error:string};
export function useQuoteDetail(atelierId: string, quoteId: string,viewer:'atelier'|'client'='atelier') {
  const {firebaseUser}=useAuth();
  const privateMode=dogstarWorkflowEnabled(atelierId);
  const uid=firebaseUser?.uid??null,verified=firebaseUser?.emailVerified===true;
  const key=JSON.stringify([atelierId,quoteId,viewer,uid,verified,privateMode]);
  const [view,setView]=useState<QuoteDetailView|null>(null);
  const revision=useRef(0),activeKey=useRef<string|null>(null);
  const reload=useCallback(async()=>{
    if(activeKey.current!==key)return;
    const current=++revision.current;
    const valid=()=>current===revision.current&&activeKey.current===key;
    setView({key,record:null,loading:true,error:''});
    if(!atelierId||!quoteId){setView({key,record:null,loading:false,error:'O ateliê deste orçamento não foi informado.'});return;}
    if(privateMode&&(!uid||!verified)){setView({key,record:null,loading:false,error:'Não foi possível verificar seu acesso ao orçamento.'});return;}
    try{
      const record=await getQuote(atelierId,quoteId,viewer);
      if(valid())setView({key,record,loading:false,error:''});
    }catch(reason){
      if(valid())setView({key,record:null,loading:false,error:privateMode?'Não foi possível abrir este orçamento. Verifique sua conexão e seu acesso.':reason instanceof Error?reason.message:'Não foi possível abrir o orçamento.'});
    }
  },[key,atelierId,quoteId,viewer,uid,verified,privateMode]);
  useEffect(()=>{activeKey.current=key;void reload();return()=>{if(activeKey.current===key){activeKey.current=null;revision.current++;}};},[key,reload]);
  return {record:view?.key===key?view.record:null,loading:view?.key!==key||view.loading,error:view?.key===key?view.error:'',reload};
}
