'use client';

import {useCallback,useEffect,useMemo,useRef,useState,type FormEvent} from 'react';
import {Card,CardContent,CardHeader,CardTitle} from '@/components/ui/card';
import {useAuth} from '@/providers/auth-provider';
import {auth,functions} from '@/services/firebase/firebase.client';
import {createDogstarGatewayClient} from '@/services/firebase/dogstar-gateway';
import {orderStatusLabel} from '@/features/orders/order-format';
import {hasAtelierPermission} from '@/lib/permissions/roles';

type Gateway=ReturnType<typeof createDogstarGatewayClient>;
type Chat=Awaited<ReturnType<Gateway['clientMessaging']['conversation']>>;
type Notifications=Awaited<ReturnType<Gateway['clientMessaging']['notifications']>>;
type Tracking=Awaited<ReturnType<Gateway['getClientOrderTracking']>>;
type Snapshot={chat:Chat;notifications:Notifications;tracking:Tracking|null};
const when=(date:Date)=>new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short'}).format(date);
const btn='min-h-11 rounded-xl border border-violet-200 px-3 py-2 text-sm font-semibold text-violet-800 disabled:opacity-50';
const errorText='Não foi possível confirmar a operação. Verifique a conexão e tente novamente.';

export function dogstarOrderPanelEnabled(atelierId:string,enabled:string|undefined,configuredAtelierId:string|undefined){
 return enabled==='true'&&typeof configuredAtelierId==='string'&&configuredAtelierId.length>0&&configuredAtelierId===atelierId;
}

export function DogstarOrderPanel({atelierId,orderId,clientView}:{atelierId:string;orderId:string;clientView:boolean}){
 const {user,firebaseUser,loading}=useAuth();
 const role=user?.role==='client'||user?.role==='platform_admin'?undefined:user?.role;
 if(!dogstarOrderPanelEnabled(atelierId,process.env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL,process.env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID))return null;
 if(loading)return <p role="status" className="text-sm text-slate-600">Verificando acesso à conversa…</p>;
 if(!functions||!firebaseUser?.emailVerified||!user?.active||user.id!==firebaseUser.uid||
   (clientView?user.accountType!=='client':user.accountType!=='atelier_member'||user.atelierId!==atelierId||!hasAtelierPermission(role,user.permissions,'orders:read')))return null;
 const uid=firebaseUser.uid;
 return <PrivatePanel key={JSON.stringify([uid,atelierId,orderId,clientView])} atelierId={atelierId} orderId={orderId} uid={uid} clientView={clientView} canSend={clientView||hasAtelierPermission(role,user.permissions,'orders:manage')}/>;
}

function PrivatePanel({atelierId,orderId,uid,clientView,canSend}:{atelierId:string;orderId:string;uid:string;clientView:boolean;canSend:boolean}){
 const gateway=useMemo(()=>createDogstarGatewayClient(functions!,true),[]);
 const api=clientView?gateway.clientMessaging:gateway.managementMessaging;
 const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
 const [loading,setLoading]=useState(true);
 const [error,setError]=useState('');
 const [draft,setDraft]=useState('');
 const [pending,setPending]=useState<{id:string;text:string}|null>(null);
 const [busy,setBusy]=useState(false);
 const locked=useRef(false),revision=useRef(0),mounted=useRef(false);
 const current=useCallback(()=>mounted.current&&auth?.currentUser?.uid===uid,[uid]);
 const reload=useCallback(async()=>{
  if(!current())return;
  const n=++revision.current;
  setLoading(true);setError('');
  try{
   const [chat,notifications,tracking]=await Promise.all([api.conversation(atelierId,orderId),api.notifications(atelierId,orderId),clientView?gateway.getClientOrderTracking(atelierId,orderId):Promise.resolve(null)]);
   if(current()&&n===revision.current)setSnapshot({chat,notifications,tracking});
  }catch{
   if(current()&&n===revision.current){setSnapshot(null);setError(errorText);}
  }finally{if(current()&&n===revision.current)setLoading(false);}
 },[api,atelierId,orderId,clientView,gateway,current]);
 useEffect(()=>{mounted.current=true;void reload();return()=>{mounted.current=false;revision.current++;};},[reload]);
 async function send(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!canSend||locked.current||!current())return;
  const text=draft.trim();
  if(!pending&&(!text||text.length>2000))return;
  const attempt=pending??{id:crypto.randomUUID(),text};
  locked.current=true;setBusy(true);setPending(attempt);setError('');
  try{
   await api.send(atelierId,orderId,attempt.id,attempt.text);
   if(!current())return;
   setPending(null);setDraft('');await reload();
  }catch{if(current()){setSnapshot(null);setError('Envio não confirmado. Tente novamente com a mesma mensagem.');}}
  finally{locked.current=false;if(current())setBusy(false);}
 }
 async function older(kind:'chat'|'notifications'){
  if(locked.current||!current()||!snapshot)return;
  const cursor=kind==='chat'?snapshot.chat.nextCursor:snapshot.notifications.nextCursor;
  if(!cursor)return;
  const n=revision.current;
  locked.current=true;setBusy(true);setError('');
  try{
   if(kind==='chat'){
    const page=await api.conversation(atelierId,orderId,cursor);
    if(current()&&n===revision.current)setSnapshot(prev=>prev?{...prev,chat:{...page,messages:[...page.messages.filter(m=>!prev.chat.messages.some(old=>old.id===m.id)),...prev.chat.messages]}}:null);
   }else{
    const page=await api.notifications(atelierId,orderId,cursor);
    if(current()&&n===revision.current)setSnapshot(prev=>prev?{...prev,notifications:{...page,notifications:[...prev.notifications.notifications,...page.notifications.filter(note=>!prev.notifications.notifications.some(old=>old.id===note.id))]}}:null);
   }
  }catch{if(current()){setSnapshot(null);setError(errorText);}}
  finally{locked.current=false;if(current())setBusy(false);}
 }
 async function markRead(notificationId:string){
  if(locked.current||!current())return;
  locked.current=true;setBusy(true);setError('');
  try{await api.markRead(atelierId,orderId,notificationId);if(current())await reload();}
  catch{if(current()){setSnapshot(null);setError(errorText);}}
  finally{locked.current=false;if(current())setBusy(false);}
 }
 return <Card><CardHeader><CardTitle>Conversa e acompanhamento</CardTitle></CardHeader><CardContent className="grid gap-4">
  <div><button className={btn} type="button" disabled={loading||busy} onClick={()=>void reload()}>Atualizar</button></div>
  {loading?<p role="status" className="text-sm text-slate-600">Carregando dados do pedido…</p>:null}
  {error?<p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>:null}
  {snapshot?.tracking?<section aria-label="Andamento do pedido" className="rounded-xl bg-violet-50 p-3"><p className="text-sm font-semibold text-slate-900">{orderStatusLabel[snapshot.tracking.order.status]} · {snapshot.tracking.order.progress}%</p><progress className="mt-2 w-full" max={100} value={snapshot.tracking.order.progress} aria-label="Progresso confirmado"/>{snapshot.tracking.stages.length?<ul className="mt-2 grid gap-1 text-sm text-slate-700">{snapshot.tracking.stages.map(stage=><li key={stage.id}>{stage.name} · {stage.progress}%</li>)}</ul>:null}</section>:null}
  {snapshot?<><section aria-label="Mensagens" className="grid gap-2">
    {snapshot.chat.nextCursor?<button type="button" className={btn+' justify-self-start'} disabled={busy||loading} onClick={()=>void older('chat')}>Carregar mensagens anteriores</button>:null}
    {snapshot.chat.messages.length?<ul className="grid gap-2">{snapshot.chat.messages.map(message=><li key={message.id} className="rounded-xl border border-slate-200 p-3"><p className="text-xs font-medium text-slate-600">{message.senderRole==='client'?'Cliente':'Equipe'} · {when(message.createdAt)}</p><p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-900">{message.text}</p></li>)}</ul>:<p className="text-sm text-slate-600">Nenhuma mensagem registrada neste pedido.</p>}
   </section>
   <section aria-label="Notificações" className="grid gap-2"><h3 className="font-semibold text-slate-900">Notificações do pedido</h3>
    {snapshot.notifications.notifications.length?<ul className="grid gap-2">{snapshot.notifications.notifications.map(note=><li key={note.id} className="grid gap-2 rounded-xl border border-slate-200 p-3"><div><p className="text-sm font-semibold text-slate-900">{note.title}{note.read?' · Lida':''}</p><p className="break-words text-sm text-slate-600">{note.message}</p></div>{!note.read?<button type="button" className={btn+' justify-self-start'} disabled={busy||loading} onClick={()=>void markRead(note.id)}>Marcar como lida</button>:null}</li>)}</ul>:<p className="text-sm text-slate-600">Nenhuma notificação registrada.</p>}
    {snapshot.notifications.nextCursor?<button type="button" className={btn+' justify-self-start'} disabled={busy||loading} onClick={()=>void older('notifications')}>Carregar mais notificações</button>:null}
   </section></>:null}
  {canSend&&(snapshot||pending)?<form onSubmit={send} className="grid gap-2"><label htmlFor="dogstar-order-message" className="text-sm font-semibold text-slate-900">Mensagem</label><textarea id="dogstar-order-message" value={draft} maxLength={2000} rows={3} readOnly={Boolean(pending)} onChange={event=>setDraft(event.target.value)} className="w-full rounded-xl border border-slate-300 p-3 text-sm" disabled={busy}/>{pending?<p className="text-xs text-slate-600">Confirmação pendente. A nova tentativa usa a mesma identificação e não cria outra mensagem.</p>:null}<button type="submit" className={btn+' justify-self-start'} disabled={busy||loading||(!pending&&!draft.trim())}>{pending?'Repetir envio':'Enviar mensagem'}</button></form>:null}
 </CardContent></Card>;
}
