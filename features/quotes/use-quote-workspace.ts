'use client';

import { useCallback, useEffect, useState } from 'react';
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

export function useAtelierQuoteRequest(requestId: string) {
  const { atelierId, membershipValid } = useTenant();
  const [record, setRecord] = useState<{ request: QuoteRequest; references: QuoteRequestReference[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    if (!atelierId || !membershipValid || !requestId) { setRecord(null); setLoading(false); return; }
    setLoading(true); setError('');
    getQuoteRequest(atelierId, requestId).then((result) => { if (active) setRecord(result); })
      .catch((loadError) => { if (active) setError(loadError instanceof Error ? loadError.message : 'Não foi possível abrir a solicitação.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [atelierId, membershipValid, requestId]);
  return { atelierId, record, loading, error };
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

export function useQuoteDetail(atelierId: string, quoteId: string,viewer:'atelier'|'client'='atelier') {
  const [record, setRecord] = useState<{ quote: Quote; items: QuoteItem[]; responses: QuoteResponse[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const {firebaseUser}=useAuth();
  const [revision,setRevision]=useState(0);
  useEffect(() => {
    let active = true;
    setRecord(null);
    if (!atelierId || !quoteId) { setRecord(null); setError('O ateliê deste orçamento não foi informado.'); setLoading(false); return; }
    setLoading(true); setError('');
    getQuote(atelierId, quoteId,viewer).then((result) => { if (active) setRecord(result); })
      .catch((loadError) => { if (active) setError(loadError instanceof Error ? loadError.message : 'Não foi possível abrir o orçamento.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [atelierId, quoteId,viewer,firebaseUser?.uid,revision]);
  return { record, loading, error,reload:()=>setRevision(n=>n+1) };
}
