'use client';
import {useRef,useState} from 'react';
import {useTenant} from '@/providers/tenant-provider';
import {dogstarWorkflowEnabled,withDogstarWorkflow} from '@/services/firebase/dogstar-workflow';
import {Card,CardContent,CardHeader,CardTitle} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {ConfirmDialog} from '@/components/ui/confirm-dialog';
import type {OrderRecord} from '@/types/order';
export function OrderLifecycleControls({record,reload}:{record:OrderRecord;reload:()=>Promise<void>}){
 const {hasPermission}=useTenant(),order=record.order;
 const [reference,setReference]=useState(''),[open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const lock=useRef(false);
 if(!dogstarWorkflowEnabled(order.atelierId)||!hasPermission('orders:manage'))return null;
 const status=order.status;
 if(status!=='waiting_deposit'&&status!=='confirmed'&&status!=='shipped'&&status!=='delivered')return null;
 const expectedStatus=status;
 const cancel=expectedStatus==='waiting_deposit'||expectedStatus==='confirmed';
 if(cancel&&(!hasPermission('payments:write')||record.paymentsRestricted||order.amountPaid!==0||order.progress!==0||record.productionStages.some(s=>s.status!=='pending'||s.progress!==0)))return null;
 const action=cancel?'cancel_unpaid':status==='shipped'?'confirm_delivery':'complete';
 const label=cancel?'Cancelar pedido sem recebimento':status==='shipped'?'Registrar entrega confirmada':'Concluir pedido';
 const description=cancel?'Somente pedidos sem pagamento e sem início de produção podem ser cancelados. O histórico e orçamento aprovado serão preservados. Nenhum estorno será realizado.':status==='shipped'?'Confirme somente após verificar a entrega ao cliente. O sistema não consulta transportadoras.':'Confirme o encerramento após a entrega registrada. Os registros anteriores serão preservados.';
 async function submit(){
  if(lock.current||reference.trim().length<4||error)return;lock.current=true;setBusy(true);
  try{await withDogstarWorkflow(order.atelierId,g=>g.transitionOrderLifecycle(order.atelierId,order.id,action,expectedStatus,reference));setOpen(false);await reload();}
  catch{setOpen(false);setError('Alteração não confirmada. Atualize o pedido e confira o estado registrado antes de repetir.');}
  finally{lock.current=false;setBusy(false);}
 }
 return <Card><CardHeader><CardTitle>{label}</CardTitle><p className="text-sm text-slate-600">{description}</p></CardHeader><CardContent className="grid gap-3"><label className="grid gap-1 text-sm font-semibold">{cancel?'Motivo interno do cancelamento':'Referência interna da conferência'}<input className="min-h-11 rounded-lg border px-3" maxLength={200} value={reference} disabled={busy||Boolean(error)} onChange={e=>setReference(e.target.value)}/></label><Button variant={cancel?'danger':'secondary'} disabled={busy||Boolean(error)||reference.trim().length<4} onClick={()=>setOpen(true)}>{label}</Button><ConfirmDialog open={open} title={label} description={description} confirmLabel="Confirmar registro" confirmDisabled={busy} onClose={()=>{if(!lock.current)setOpen(false);}} onConfirm={()=>void submit()}/>{error?<div><p role="alert">{error}</p><button type="button" className="min-h-11 underline" onClick={()=>void reload()}>Atualizar pedido</button></div>:null}</CardContent></Card>;
}
