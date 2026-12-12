'use client';
import {useCallback,useRef,useState} from 'react';
import Link from 'next/link';
import {useParams} from 'next/navigation';
import {useTenant} from '@/providers/tenant-provider';
import {useDogstarManagementList} from '@/features/shared/use-dogstar-management-list';
import {withDogstarWorkflow} from '@/services/firebase/dogstar-workflow';
import {Card} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {formatTimestamp} from '@/features/quotes/quote-format';
import type {createDogstarGatewayClient} from '@/services/firebase/dogstar-gateway';
type Gateway=ReturnType<typeof createDogstarGatewayClient>;
type Row=Awaited<ReturnType<Gateway['getManagementClient']>>;
function Editor({row,atelierId,reload}:{row:Row;atelierId:string;reload:()=>Promise<void>}){
 const [name,setName]=useState(row.name),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const lock=useRef(false);
 async function save(){
  if(lock.current||!name.trim())return;lock.current=true;setBusy(true);setError('');
  try{await withDogstarWorkflow(atelierId,g=>g.updateManagementClientName(atelierId,row.id,row.name,name));await reload();}
  catch{setError('Alteração não confirmada. Atualize a ficha antes de repetir.');}
  finally{lock.current=false;setBusy(false);}
 }
 return <div className="grid gap-2"><label className="grid gap-1 text-sm font-semibold">Nome de atendimento<input className="min-h-11 rounded-lg border px-3" maxLength={120} value={name} disabled={busy||Boolean(error)} onChange={e=>setName(e.target.value)}/></label><Button disabled={busy||Boolean(error)||!name.trim()||name.trim()===row.name} onClick={()=>void save()}>Salvar nome de atendimento</Button>{error?<p role="alert">{error} <button className="min-h-11 underline" onClick={()=>void reload()}>Atualizar ficha</button></p>:null}</div>;
}
export default function ClienteDetalhe(){
 const {clienteId}=useParams<{clienteId:string}>(),{atelierId,hasPermission}=useTenant();
 const read=useCallback(async(g:Gateway,id:string)=>({rows:[await g.getManagementClient(id,clienteId)],nextCursor:null}),[clienteId]);
 const page=useDogstarManagementList('clients:read',read,clienteId);
 if(page.checking)return <p role="status">Consultando cadastro…</p>;
 if(!page.available)return <p>Cadastro individual ainda indisponível para este ateliê.</p>;
 if(!page.allowed)return <p role="alert">Acesso não permitido.</p>;
 const row=page.rows[0];
 return <section className="grid gap-4"><Link href="/atelier/clientes" className="text-sm font-semibold underline">Voltar aos clientes</Link>
 {page.loading?<p role="status">Consultando cadastro…</p>:page.error||!row?<Card className="p-4" role="alert">Não foi possível consultar este cadastro. <button className="min-h-11 underline" onClick={()=>void page.reload()}>Tentar novamente</button></Card>:<Card className="grid gap-4 p-5"><h2 className="break-words text-xl font-bold">{row.name||'Nome não informado'}</h2><p className="break-all">E-mail vinculado: {row.email}</p><p>Telefone registrado: {row.phone??'Não informado'}</p><p>Nome de origem: {row.originalName||'Não informado'}</p><p className="text-sm text-slate-600">Atualizado: {formatTimestamp(row.updatedAt)}. A edição não altera identidade, contatos verificados ou pedidos anteriores.</p>{hasPermission('clients:write')&&atelierId?<Editor key={JSON.stringify([row.id,row.name,atelierId])} row={row} atelierId={atelierId} reload={page.reload}/>:null}</Card>}
 </section>;
}
