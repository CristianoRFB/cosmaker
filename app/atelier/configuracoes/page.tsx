'use client';
import Link from 'next/link';
import {useTenant} from '@/providers/tenant-provider';
import {dogstarWorkflowEnabled} from '@/services/firebase/dogstar-workflow';
export default function Configuracoes(){
 const {atelierId,hasPermission}=useTenant();
 if(!dogstarWorkflowEnabled(atelierId??''))return <main className="p-6"><h1 className="text-2xl font-semibold">Configurações</h1><p className="mt-2 text-sm text-muted-foreground">Tela estrutural inicial do Cosmaker OS.</p></main>;
 return <section className="grid gap-3"><h2 className="text-xl font-bold">Configurações Dogstar Cap</h2><Link className="rounded-2xl border bg-white p-5 font-semibold text-violet-700" href="/atelier/configuracoes/permissoes">Consultar permissões da minha conta</Link>{hasPermission('atelier:settings')?<p className="rounded-xl border bg-white p-4 text-sm">Configurações de integração e liberação dependem de homologação dos provedores; não são alteradas por esta tela.</p>:null}</section>;
}
