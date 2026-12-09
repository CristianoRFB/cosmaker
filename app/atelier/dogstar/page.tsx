'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { DogstarOperationsBoard } from '@/components/atelier/dogstar-operations-board';
import { DogstarRetentionPanel } from '@/components/atelier/dogstar-retention-panel';
import { createDogstarBoard, type DogstarBoardRow } from '@/lib/dogstar-operation-status';
import { listAtelierOrders } from '@/repositories/orders.repository';
import { listQuoteRequests } from '@/repositories/quotes.repository';
import { useTenant } from '@/providers/tenant-provider';
import { useAuth } from '@/providers/auth-provider';
import {dogstarWorkflowEnabled} from '@/services/firebase/dogstar-workflow';

type View = { key: string; state: 'loading' | 'ready' | 'error'; rows: DogstarBoardRow[] };

export default function DogstarOperationsPage() {
  const { atelierId, membershipValid, loading, hasPermission } = useTenant();
  const { firebaseUser } = useAuth();
  const [revision, setRevision] = useState(0);
  const [view, setView] = useState<View | null>(null);
  const configuredPrivateId=process.env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID??'';
  const expectedDogstarId = dogstarWorkflowEnabled(configuredPrivateId)?configuredPrivateId:process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS === 'true'
    ? 'atelier-dogstar-preview'
    : process.env.NEXT_PUBLIC_DOGSTAR_ATELIER_ID;
  const allowed = Boolean(!loading && atelierId && expectedDogstarId && atelierId === expectedDogstarId && membershipValid &&
    firebaseUser?.emailVerified && hasPermission('quotes:read') && hasPermission('orders:read'));
  // Existing detailed order page also reads payment subcollections; don't link team without that permission.
  const canOpenOrderDetails = hasPermission('finance:read');
  const key = allowed && firebaseUser ? [firebaseUser.uid, atelierId, revision, canOpenOrderDetails].join(':') : null;

  useEffect(() => {
    if (!atelierId || !key) return;
    let active = true;
    void Promise.all([listQuoteRequests(atelierId), listAtelierOrders(atelierId)])
      .then(([requests, orders]) => {
        if (active) setView({key,state:'ready',rows:createDogstarBoard(requests, orders, atelierId, canOpenOrderDetails)});
      }).catch(() => {
        if (active) setView({key,state:'error',rows:[]});
      });
    return () => { active = false; };
  }, [atelierId,key,canOpenOrderDetails]);

  if (loading) return <p role="status">Conferindo acesso à gestão…</p>;
  if (!allowed) return <section><h2 className="text-xl font-semibold">Área indisponível</h2><p>Este painel é restrito à equipe Dogstar autorizada.</p><Link className="underline" href="/atelier">Voltar ao painel</Link></section>;
  if (view?.key === key && view.state === 'error') return <section role="alert"><h2 className="text-xl font-semibold">A fila não pôde ser carregada</h2><button type="button" className="min-h-11 underline" onClick={() => setRevision(n => n + 1)}>Tentar novamente</button></section>;
  const canReference=hasPermission('quotes:write'),canPhoto=hasPermission('orders:manage');
  const retention=atelierId&&firebaseUser&&dogstarWorkflowEnabled(atelierId)&&(canReference||canPhoto)
    ? <DogstarRetentionPanel key={[firebaseUser.uid,atelierId,canReference,canPhoto].join(':')} uid={firebaseUser.uid} atelierId={atelierId} canReference={canReference} canPhoto={canPhoto} />
    : null;
  return <DogstarOperationsBoard rows={view?.key === key ? view?.rows ?? [] : []}
    loading={view?.key !== key} onReload={() => setRevision(n => n + 1)} retention={retention} />;
}
