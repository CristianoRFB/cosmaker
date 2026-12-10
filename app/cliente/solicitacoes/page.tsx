'use client';
import Link from 'next/link';
import {useCallback} from 'react';
import {useAuth} from '@/providers/auth-provider';
import {useScopedPagedList} from '@/features/shared/use-scoped-paged-list';
import {dogstarWorkflowEnabled,withDogstarWorkflow} from '@/services/firebase/dogstar-workflow';
import {formatDate,formatTimestamp,requestStatusLabel} from '@/features/quotes/quote-format';
import {Card} from '@/components/ui/card';
import {Skeleton} from '@/components/ui/skeleton';
import {PrivateListPagination} from '@/components/common/private-list-pagination';

export default function ClientDogstarRequests(){
 const {firebaseUser}=useAuth();
 const atelierId=process.env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID??'';
 const available=dogstarWorkflowEnabled(atelierId),verified=firebaseUser?.emailVerified===true;
 const load=useCallback((cursor?:string)=>withDogstarWorkflow(atelierId,g=>g.listClientBriefings(atelierId,cursor)),[atelierId]);
 const page=useScopedPagedList(JSON.stringify([firebaseUser?.uid,verified,atelierId,available]),available&&verified&&Boolean(firebaseUser?.uid),load);
 return <section className="grid gap-4">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-bold text-slate-950">Minhas solicitações Dogstar Cap</h2><p className="mt-1 text-sm text-slate-600">Acompanhe os protocolos vinculados ao e-mail verificado da sua conta, inclusive antes de receber uma proposta.</p></div><Link className="inline-flex min-h-11 items-center font-semibold text-violet-700 underline" href={available?'/cliente/orcamentos?atelierId='+encodeURIComponent(atelierId):'/cliente/orcamentos'}>Ver orçamentos</Link></div>
  {!available?<Card className="p-5 text-sm">Consulta Dogstar indisponível neste ambiente.</Card>:!verified?<Card className="p-5 text-sm">Confirme seu e-mail para consultar solicitações. <Link className="font-semibold underline" href="/verificar-email">Verificar e-mail</Link></Card>:page.loading?<Skeleton className="h-32 rounded-2xl"/>:page.error?<Card className="p-5 text-sm text-rose-800" role="alert">Não foi possível consultar as solicitações. <button type="button" className="min-h-11 font-semibold underline" onClick={()=>void page.reload()}>Tentar consultar novamente</button></Card>:<>
   {page.rows.length===0?<Card className="p-5 text-sm">Nenhuma solicitação encontrada para este e-mail.</Card>:<div className="grid gap-3">{page.rows.map(row=><Card key={row.id} className="grid gap-2 p-4 sm:grid-cols-[1fr_auto] sm:items-center"><div><p className="text-xs text-slate-500">Protocolo</p><p className="break-all font-mono text-sm font-semibold">{row.id}</p><p className="mt-2 text-xs text-slate-600">Recebido: {formatTimestamp(row.createdAt)} · Data desejada: {formatDate(row.desiredDeliveryDate)}</p></div><span className="text-sm font-semibold text-violet-800">{requestStatusLabel[row.status]}</span></Card>)}</div>}
   <button type="button" className="justify-self-start min-h-11 rounded-xl border border-violet-200 bg-white px-4 text-sm font-semibold text-violet-700" onClick={()=>void page.reload()}>Atualizar solicitações</button>
   <PrivateListPagination nextCursor={page.nextCursor} loading={page.loading} loadMore={page.loadMore}/>
  </>}
 </section>;
}
