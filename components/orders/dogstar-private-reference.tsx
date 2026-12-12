'use client';
import {useEffect,useRef,useState} from 'react';
import {useAuth} from '@/providers/auth-provider';
import {auth,appCheck} from '@/services/firebase/firebase.client';
import {dogstarWorkflowEnabled} from '@/services/firebase/dogstar-workflow';
import {createDogstarPrivateFileClient} from '@/services/firebase/dogstar-private-files';
import type {QuoteRequestReference} from '@/types/quote-request';

export function DogstarPrivateReference({atelierId,requestId,reference}:{atelierId:string;requestId:string;reference:QuoteRequestReference}){
 const {firebaseUser}=useAuth(),uid=firebaseUser?.uid;
 const pending=useRef<AbortController|null>(null);
 const [busy,setBusy]=useState(false),[error,setError]=useState(false);
 useEffect(()=>{setBusy(false);setError(false);return()=>{pending.current?.abort();pending.current=null;};},[uid,atelierId,requestId,reference.id]);
 async function download(){
  if(pending.current||!uid||!auth||auth.currentUser?.uid!==uid||!appCheck||!reference.sha256||reference.uploadStatus!=='ready'||reference.storagePath!=='ateliers/'+atelierId+'/quoteRequests/'+requestId+'/references/'+reference.id)return;
  const controller=new AbortController();pending.current=controller;setBusy(true);setError(false);
  try{
   const file=await createDogstarPrivateFileClient(auth,appCheck,true).download({kind:'reference',atelierId,parentId:requestId,uploadId:reference.id},{expectedSha256:reference.sha256,signal:controller.signal});
   if(controller.signal.aborted||auth.currentUser?.uid!==uid)return;
   const url=URL.createObjectURL(file);
   try{const anchor=document.createElement('a');anchor.href=url;anchor.download=reference.originalName;anchor.rel='noopener';anchor.click();}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
  }catch{if(!controller.signal.aborted)setError(true);}finally{if(pending.current===controller){pending.current=null;setBusy(false);}}
 }
 if(!dogstarWorkflowEnabled(atelierId))return null;
 if(reference.uploadStatus!=='ready')return <p className="mt-2 text-xs text-amber-700">{reference.uploadStatus==='pending'?'Envio ainda não confirmado':reference.uploadStatus==='rejected'?'Arquivo descartado':'Arquivo indisponível para transporte privado'}</p>;
 return <><button type="button" disabled={busy||!uid||!appCheck} onClick={()=>void download()} className="mt-2 text-xs font-semibold text-violet-700 disabled:opacity-50">{busy?'Verificando…':'Baixar referência privada'}</button>{error?<p role="alert" className="mt-1 text-xs text-rose-700">Não foi possível confirmar o acesso.</p>:null}</>;
}
