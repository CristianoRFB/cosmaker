'use client';
import Link from 'next/link';
import {useDogstarManagementList} from '@/features/shared/use-dogstar-management-list';
import {PrivateListPagination} from '@/components/common/private-list-pagination';
import {formatMoney,formatTimestamp} from '@/features/quotes/quote-format';
import {orderStatusLabel} from '@/features/orders/order-format';
import {Card} from '@/components/ui/card';
import {Skeleton} from '@/components/ui/skeleton';
import type {createDogstarGatewayClient} from '@/services/firebase/dogstar-gateway';
const read=(g:ReturnType<typeof createDogstarGatewayClient>,id:string,cursor?:string)=>g.listManagementFinanceOrders(id,cursor);
export default function Financeiro(){
 const page=useDogstarManagementList('finance:read',read);
 if(page.checking)return <Skeleton className="h-32 rounded-2xl"/>;
 if(!page.available)return <main className="p-6"><h1 className="text-2xl font-semibold">Financeiro</h1><p className="mt-2 text-sm text-muted-foreground">Tela estrutural inicial do Cosmaker OS.</p></main>;
 if(!page.allowed)return <p role="alert">Você não tem autorização para consultar o financeiro Dogstar.</p>;
 const active=page.rows.filter(r=>!['cancelled','refunded'].includes(r.status));
 const sum=(field:'total'|'amountPaid'|'amountRemaining')=>active.reduce((n,r)=>n+r[field],0);
 return <section className="grid gap-4">
  <div><h2 className="text-xl font-bold">Financeiro Dogstar Cap</h2><p className="mt-1 text-sm text-slate-600">Valores registrados nos pedidos carregados. Não representam saldo bancário, fluxo de caixa ou faturamento fiscal.</p></div>
  {page.loading?<Skeleton className="h-32 rounded-2xl"/>:page.error?<Card className="p-4" role="alert">Não foi possível consultar o financeiro. <button className="min-h-11 underline" onClick={()=>void page.reload()}>Tentar novamente</button></Card>:<>
   <div className="grid gap-3 sm:grid-cols-3">{([['Total das propostas','total'],['Recebimentos registrados','amountPaid'],['Saldo a receber registrado','amountRemaining']] as const).map(([label,field])=><Card className="p-4" key={field}><p className="text-sm text-slate-600">{label}</p><p className="mt-2 break-all text-xl font-bold">{formatMoney(sum(field))}</p></Card>)}</div>
   <p role="status" className="text-xs text-slate-600">{page.rows.length} pedidos carregados. Cancelados e reembolsados não entram nos totais acima.</p>
   {page.rows.length?page.rows.map(row=><Card key={row.id} className="grid gap-2 p-4 sm:grid-cols-[1fr_auto]"><div><h3 className="break-words font-semibold">{row.character}</h3><p className="text-sm">{orderStatusLabel[row.status]}</p><p className="text-xs text-slate-500">Atualizado: {formatTimestamp(row.updatedAt)}</p></div><div className="text-sm"><p>Total: {formatMoney(row.total)}</p><p>Recebido: {formatMoney(row.amountPaid)}</p><p>A receber: {formatMoney(row.amountRemaining)}</p>{page.canOpenOrders?<Link className="inline-flex min-h-11 items-center font-semibold text-violet-700 underline" href={'/atelier/pedidos/'+encodeURIComponent(row.id)}>Abrir pedido</Link>:null}</div></Card>):<Card className="p-4">Nenhum pedido financeiro disponível.</Card>}
   <button type="button" className="min-h-11 justify-self-start rounded-xl border px-4" onClick={()=>void page.reload()}>Atualizar financeiro</button>
   <PrivateListPagination nextCursor={page.nextCursor} loading={page.loading} loadMore={page.loadMore}/>
  </>}
 </section>;
}
