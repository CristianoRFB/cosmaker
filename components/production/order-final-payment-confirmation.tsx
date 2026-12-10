'use client';
import {useRef,useState} from 'react';
import {useTenant} from '@/providers/tenant-provider';
import {withDogstarWorkflow,dogstarWorkflowEnabled} from '@/services/firebase/dogstar-workflow';
import {formatOrderMoney} from '@/features/orders/order-format';
import {Card,CardContent,CardHeader,CardTitle} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {ConfirmDialog} from '@/components/ui/confirm-dialog';
import type {OrderRecord} from '@/types/order';
export function OrderFinalPaymentConfirmation({record,reload}:{record:OrderRecord;reload:()=>Promise<void>}){
 const {hasPermission}=useTenant(),order=record.order;
 const [method,setMethod]=useState<'pix'|'bank_transfer'|'cash'|'other'>('pix'),[reference,setReference]=useState(''),[confirming,setConfirming]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const lock=useRef(false),[uncertain,setUncertain]=useState(false);
 if(!dogstarWorkflowEnabled(order.atelierId)||record.paymentsRestricted||order.status!=='waiting_final_payment'||order.amountRemaining<=0)return null;
 const canConfirm=hasPermission('payments:write');
 async function confirm(){
  if(lock.current||!canConfirm||uncertain||reference.trim().length<4)return;
  lock.current=true;setBusy(true);setError('');
  try{await withDogstarWorkflow(order.atelierId,g=>g.confirmOrderFinalPayment(order.atelierId,order.id,method,reference,order.amountRemaining));setConfirming(false);await reload();}
  catch{setConfirming(false);setUncertain(true);setError('Recebimento não confirmado nesta sessão. Atualize a ficha e confira o registro antes de repetir.');}
  finally{lock.current=false;setBusy(false);}
 }
 return <Card className="border-amber-200 bg-amber-50/40"><CardHeader><CardTitle>Saldo final aguardando conferência</CardTitle><p className="text-sm text-slate-600">Saldo registrado: {formatOrderMoney(order.amountRemaining)}. Este controle não gera cobrança nem verifica transferência bancária.</p></CardHeader><CardContent className="grid gap-3">
  {canConfirm?<><div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-sm">Forma de recebimento final<select disabled={busy||uncertain} className="min-h-11 rounded-lg border bg-white px-3" value={method} onChange={e=>setMethod(e.target.value as typeof method)}><option value="pix">Pix</option><option value="bank_transfer">Transferência</option><option value="cash">Dinheiro</option><option value="other">Outro</option></select></label><label className="grid gap-1 text-sm">Referência da conferência<input className="min-h-11 rounded-lg border bg-white px-3" maxLength={120} value={reference} disabled={busy||uncertain} onChange={e=>setReference(e.target.value)}/></label></div><Button disabled={busy||uncertain||reference.trim().length<4} onClick={()=>setConfirming(true)}>Registrar saldo recebido</Button>
  <ConfirmDialog open={confirming} onClose={()=>{if(!lock.current)setConfirming(false);}} onConfirm={()=>void confirm()} confirmDisabled={busy} title="Confirmar recebimento final" confirmLabel="Confirmar saldo" description={'Confirme somente se verificou o recebimento integral de '+formatOrderMoney(order.amountRemaining)+'. O registro manual liberará a etapa de envio.'}/></>:<p className="text-sm">Sua conta não possui permissão para registrar recebimentos.</p>}
  {error?<p role="alert" className="text-sm text-rose-800">{error} <button className="min-h-11 underline" onClick={()=>void reload()}>Atualizar ficha</button></p>:null}
 </CardContent></Card>;
}
