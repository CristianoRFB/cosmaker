'use client';
import {useState} from 'react';
import Link from 'next/link';
import {useDogstarManagementList} from '@/features/shared/use-dogstar-management-list';
import {PrivateListPagination} from '@/components/common/private-list-pagination';
import {formatTimestamp} from '@/features/quotes/quote-format';
import {Card} from '@/components/ui/card';
import {Skeleton} from '@/components/ui/skeleton';
import type {createDogstarGatewayClient} from '@/services/firebase/dogstar-gateway';
const read=(g:ReturnType<typeof createDogstarGatewayClient>,id:string,cursor?:string)=>g.listManagementClients(id,cursor);
export default function Clientes(){
 const page=useDogstarManagementList('clients:read',read);
 const [search,setSearch]=useState('');
 if(page.checking)return <Skeleton className="h-32 rounded-2xl"/>;
 if(!page.available)return <main className="p-6"><h1 className="text-2xl font-semibold">Clientes</h1><p className="mt-2 text-sm text-muted-foreground">Tela estrutural inicial do Cosmaker OS.</p></main>;
 if(!page.allowed)return <p role="alert">Você não tem autorização para consultar os clientes Dogstar.</p>;
 const term=search.trim().toLocaleLowerCase('pt-BR');
 const rows=page.rows.filter(x=>[x.name,x.email,x.id].some(v=>v.toLocaleLowerCase('pt-BR').includes(term)));
 return <section className="grid gap-4">
  <div><h2 className="text-xl font-bold">Clientes Dogstar Cap</h2><p className="mt-1 text-sm text-slate-600">Cadastros vinculados ao atendimento. Solicitações ainda sem cadastro ficam na fila de solicitações.</p></div>
  <label className="grid gap-1 text-sm font-semibold">Pesquisar clientes<input type="search" className="min-h-11 rounded-xl border border-slate-200 bg-white px-3" value={search} onChange={e=>setSearch(e.target.value)}/></label>
  {page.loading?<Skeleton className="h-32 rounded-2xl"/>:page.error?<Card className="p-4" role="alert">Não foi possível consultar os clientes. <button className="min-h-11 underline" onClick={()=>void page.reload()}>Tentar novamente</button></Card>:<>
   <p role="status" className="text-sm text-slate-600">{rows.length} de {page.rows.length} cadastros carregados</p>
   {rows.length?rows.map(row=><Card key={row.id} className="grid gap-1 p-4"><h3 className="break-words font-semibold">{row.name||'Nome não informado'}</h3><p className="break-all text-sm">{row.email}</p><p className="text-xs text-slate-500">Atualizado: {formatTimestamp(row.updatedAt)}</p><Link className="inline-flex min-h-11 items-center text-sm font-semibold text-violet-700 underline" href={'/atelier/clientes/'+encodeURIComponent(row.id)}>Abrir cadastro</Link></Card>):<Card className="p-4">Nenhum cliente encontrado nos registros carregados.</Card>}
   <button type="button" className="min-h-11 justify-self-start rounded-xl border px-4" onClick={()=>void page.reload()}>Atualizar clientes</button>
   <PrivateListPagination nextCursor={page.nextCursor} loading={page.loading} loadMore={page.loadMore}/>
  </>}
 </section>;
}
