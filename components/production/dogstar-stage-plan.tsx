'use client';
import {useRef,useState} from 'react';
import {withDogstarWorkflow} from '@/services/firebase/dogstar-workflow';
import {Button} from '@/components/ui/button';
import {formatOrderDate} from '@/features/orders/order-format';
import type {ProductionStage} from '@/types/production';
type Person={id:string;name:string};
export function DogstarStagePlan({stage,reload,disabled}:{stage:ProductionStage;reload:()=>Promise<void>;disabled:boolean}){
 const [people,setPeople]=useState<Person[]|null>(null),[assigned,setAssigned]=useState(stage.assignedTo??''),[deadline,setDeadline]=useState(stage.deadline??''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const lock=useRef(false);
 const scope={atelierId:stage.atelierId,orderId:stage.orderId,stageId:stage.id};
 async function load(){
  if(lock.current||disabled)return;lock.current=true;setBusy(true);setError('');
  try{setPeople(await withDogstarWorkflow(stage.atelierId,g=>g.getProductionAssignees(stage.atelierId)));}
  catch{setError('Não foi possível consultar responsáveis autorizados.');}
  finally{lock.current=false;setBusy(false);}
 }
 async function save(){
  if(lock.current||disabled||!people)return;lock.current=true;setBusy(true);setError('');
  try{await withDogstarWorkflow(stage.atelierId,g=>g.planProductionStage({...scope,assignedTo:assigned||null,deadline:deadline||null,expectedAssignedTo:stage.assignedTo??null,expectedDeadline:stage.deadline??null}));await reload();}
  catch{setError('Planejamento não confirmado. Atualize a ficha antes de repetir; outro membro pode ter alterado a etapa.');setPeople(null);}
  finally{lock.current=false;setBusy(false);}
 }
 return <div className="mt-3 grid gap-2 rounded-xl border border-slate-200 p-3 text-sm">
  <p>Responsável: {stage.assignedTo?'Definido':'Não atribuído'} · Prazo interno: {formatOrderDate(stage.deadline??undefined)}</p>
  {!people?<Button variant="secondary" disabled={disabled||busy} onClick={()=>void load()}>Planejar etapa</Button>:<>
   <label className="grid gap-1">Responsável da etapa<select className="min-h-11 rounded-lg border bg-white px-2" disabled={disabled||busy} value={assigned} onChange={e=>setAssigned(e.target.value)}><option value="">Sem responsável</option>{assigned&&!people.some(p=>p.id===assigned)?<option value={assigned} disabled>Responsável anterior indisponível</option>:null}{people.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
   <label className="grid gap-1">Prazo interno da etapa<input type="date" className="min-h-11 rounded-lg border bg-white px-2" min="2000-01-01" max="2099-12-31" disabled={disabled||busy} value={deadline} onChange={e=>setDeadline(e.target.value)}/></label>
   <div className="flex flex-wrap gap-2"><Button disabled={disabled||busy||(Boolean(assigned)&&!people.some(p=>p.id===assigned))} onClick={()=>void save()}>Salvar planejamento</Button><Button variant="secondary" disabled={busy} onClick={()=>setPeople(null)}>Cancelar</Button></div>
  </>}
  {error?<p role="alert" className="text-rose-800">{error} <button className="min-h-11 underline" disabled={busy} onClick={()=>void reload()}>Atualizar ficha</button></p>:null}
 </div>;
}
