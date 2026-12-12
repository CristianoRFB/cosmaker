'use client';
import Link from 'next/link';
import {useTenant} from '@/providers/tenant-provider';
import {dogstarWorkflowEnabled} from '@/services/firebase/dogstar-workflow';
import {Card} from '@/components/ui/card';
import {Badge} from '@/components/ui/badge';
const scopes=[['quotes:read','Consultar solicitações e propostas'],['quotes:write','Elaborar e publicar propostas'],['clients:read','Consultar clientes'],['clients:write','Gerenciar clientes'],['orders:read','Consultar pedidos'],['orders:manage','Gerenciar produção e planejamento'],['finance:read','Consultar valores financeiros'],['payments:write','Confirmar recebimentos manuais'],['team:read','Consultar equipe'],['team:manage','Administrar equipe'],['atelier:settings','Configurar ateliê']] as const;
export default function Permissoes(){
 const {atelierId,role,membershipValid,loading,hasPermission,refreshMembership}=useTenant();
 if(!dogstarWorkflowEnabled(atelierId??''))return <main className="p-6"><h1 className="text-2xl font-semibold">Permissões</h1><p className="mt-2 text-sm text-muted-foreground">Tela estrutural inicial do Cosmaker OS.</p></main>;
 if(loading)return <p role="status">Consultando permissões…</p>;
 if(!membershipValid)return <p role="alert">Acesso ao ateliê indisponível.</p>;
 return <section className="grid gap-4">
  <Card className="p-5"><h2 className="text-xl font-bold">Permissões da minha conta</h2><p className="mt-2 text-sm text-slate-600">Perfil registrado: {role??'Não definido'}. Os controles abaixo refletem o vínculo atual; o servidor revalida as permissões em cada operação privada.</p><button type="button" className="mt-3 min-h-11 rounded-xl border px-4 text-sm font-semibold" onClick={refreshMembership}>Atualizar permissões</button></Card>
  <div className="grid gap-2">{scopes.map(([scope,label])=><Card className="flex flex-wrap items-center justify-between gap-2 p-4" key={scope}><span className="text-sm font-medium">{label}</span><Badge tone={hasPermission(scope)?'green':'neutral'}>{hasPermission(scope)?'Autorizado':'Não autorizado'}</Badge></Card>)}</div>
  <p className="text-sm text-slate-600">Esta tela é somente consulta. Permissões não habilitam funcionalidades ainda não implementadas e não podem ser elevadas aqui.</p><Link className="min-h-11 font-semibold text-violet-700 underline" href="/atelier">Voltar ao painel</Link>
 </section>;
}
