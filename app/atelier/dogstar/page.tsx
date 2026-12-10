'use client';

import Link from 'next/link';
import { useCallback } from 'react';
import {useScopedPagedList} from '@/features/shared/use-scoped-paged-list';
import {PrivateListPagination} from '@/components/common/private-list-pagination';
import { DogstarOperationsBoard } from '@/components/atelier/dogstar-operations-board';
import { DogstarRetentionPanel } from '@/components/atelier/dogstar-retention-panel';
import { createDogstarBoard } from '@/lib/dogstar-operation-status';
import { listManagementOrderPage } from '@/repositories/orders.repository';
import { listManagementBriefingPage } from '@/repositories/quotes.repository';
import { useTenant } from '@/providers/tenant-provider';
import { useAuth } from '@/providers/auth-provider';
import {dogstarWorkflowEnabled} from '@/services/firebase/dogstar-workflow';

export default function DogstarOperationsPage() {
  const { atelierId, membershipValid, loading, hasPermission } = useTenant();
  const { firebaseUser } = useAuth();
  const configuredPrivateId=process.env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID??'';
  const expectedDogstarId = dogstarWorkflowEnabled(configuredPrivateId)?configuredPrivateId:process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS === 'true'
    ? 'atelier-dogstar-preview'
    : process.env.NEXT_PUBLIC_DOGSTAR_ATELIER_ID;
  const allowed = Boolean(!loading && atelierId && expectedDogstarId && atelierId === expectedDogstarId && membershipValid &&
    firebaseUser?.emailVerified && hasPermission('quotes:read') && hasPermission('orders:read'));
  const privateMode=dogstarWorkflowEnabled(atelierId??'');
  // Private detail separately authorizes financial subcollections. Legacy keeps
  // its existing finance permission requirement.
  const canOpenOrderDetails=privateMode||hasPermission('finance:read');
  const key=JSON.stringify([firebaseUser?.uid,atelierId,allowed,privateMode,canOpenOrderDetails]);
  const loadRequests=useCallback((cursor?:string)=>listManagementBriefingPage(atelierId??'',cursor),[atelierId]);
  const loadOrders=useCallback((cursor?:string)=>listManagementOrderPage(atelierId??'',cursor),[atelierId]);
  const requests=useScopedPagedList(key,allowed,loadRequests);
  const orders=useScopedPagedList(key,allowed,loadOrders);
  const busy=requests.loading||orders.loading;
  const reload=()=>{void requests.reload();void orders.reload();};
  if (loading) return <p role="status">Conferindo acesso à gestão…</p>;
  if (!allowed) return <section><h2 className="text-xl font-semibold">Área indisponível</h2><p>Este painel é restrito à equipe Dogstar autorizada.</p><Link className="underline" href="/atelier">Voltar ao painel</Link></section>;
  if (requests.error||orders.error) return <section role="alert"><h2 className="text-xl font-semibold">A fila não pôde ser carregada</h2><button type="button" className="min-h-11 underline" onClick={reload}>Tentar novamente</button></section>;
  const canReference=hasPermission('quotes:write'),canPhoto=hasPermission('orders:manage');
  const retention=atelierId&&firebaseUser&&dogstarWorkflowEnabled(atelierId)&&(canReference||canPhoto)
    ? <DogstarRetentionPanel key={[firebaseUser.uid,atelierId,canReference,canPhoto].join(':')} uid={firebaseUser.uid} atelierId={atelierId} canReference={canReference} canPhoto={canPhoto} />
    : null;
  return <DogstarOperationsBoard rows={createDogstarBoard(requests.rows,orders.rows,atelierId??'',canOpenOrderDetails,Boolean(orders.nextCursor)||privateMode)}
    loading={busy} onReload={reload} retention={retention} pagination={privateMode?<div className="grid gap-2">
      {requests.nextCursor?<section aria-label="Paginação das solicitações"><p>Solicitações</p><PrivateListPagination nextCursor={requests.nextCursor} loading={busy} loadMore={requests.loadMore}/></section>:null}
      {orders.nextCursor?<section aria-label="Paginação dos pedidos"><p>Pedidos</p><PrivateListPagination nextCursor={orders.nextCursor} loading={busy} loadMore={orders.loadMore}/></section>:null}
    </div>:null} privateMode={privateMode}/>;
}
