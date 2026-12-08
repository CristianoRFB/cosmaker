'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {dogstarWorkflowEnabled} from '@/services/firebase/dogstar-workflow';
export type PrivatePage<T>={rows:T[];nextCursor:string|null};
const rowKey=(row:{id:string})=>JSON.stringify(['atelierId' in row?row.atelierId:null,row.id]);
/** One authorized list/session at a time. Never show a stale response for another identity or tenant. */
export function useScopedPagedList<T extends {id:string}>(scopeKey:string,enabled:boolean,fetchPage:(cursor?:string)=>Promise<PrivatePage<T>>){
 const generation=useRef(0),busy=useRef(false);
 const [state,setState]=useState<{scopeKey:string;rows:T[];nextCursor:string|null;loading:boolean;error:string}>({scopeKey:'',rows:[],nextCursor:null,loading:true,error:''});
 const current=enabled&&state.scopeKey===scopeKey?state:{scopeKey,rows:[] as T[],nextCursor:null,loading:enabled,error:''};
 const reload=useCallback(async()=>{
  const ticket=++generation.current;busy.current=true;
  setState({scopeKey,rows:[],nextCursor:null,loading:enabled,error:''});
  if(!enabled){busy.current=false;return;}
  try{const page=await fetchPage();if(ticket===generation.current)setState({scopeKey,...page,loading:false,error:''});}
  catch(e){if(ticket===generation.current)setState({scopeKey,rows:[],nextCursor:null,loading:false,error:e instanceof Error?e.message:'Não foi possível consultar os registros.'});}
  finally{if(ticket===generation.current)busy.current=false;}
 },[scopeKey,enabled,fetchPage]);
 useEffect(()=>{void reload();return()=>{generation.current++;busy.current=false;};},[reload]);
 const loadMore=useCallback(async()=>{
  if(!enabled||busy.current||state.scopeKey!==scopeKey||!state.nextCursor)return;
  const ticket=++generation.current;busy.current=true;
  setState(s=>({...s,loading:true,error:''}));
  try{
   const page=await fetchPage(state.nextCursor);
   if(ticket!==generation.current)return;
   const seen=new Set(state.rows.map(rowKey));
   // An updated record can move in the keyset between reads. Do not silently show duplicates.
   if(page.rows.some(x=>seen.has(rowKey(x)))||page.nextCursor===state.nextCursor)throw Error('A lista mudou durante a consulta. Atualize para continuar.');
   setState({scopeKey,rows:[...state.rows,...page.rows],nextCursor:page.nextCursor,loading:false,error:''});
  }catch(e){if(ticket===generation.current)setState({scopeKey,rows:[],nextCursor:null,loading:false,error:e instanceof Error?e.message:'Não foi possível continuar a consulta.'});}
  finally{if(ticket===generation.current)busy.current=false;}
 },[enabled,scopeKey,state,fetchPage]);
 return {...current,reload,loadMore};
}
/** Explicit tenant selection, never silently changes the shared client portal. */
export function useDogstarClientListScope(){
 const configured=process.env.NEXT_PUBLIC_DOGSTAR_ORDER_PANEL_ATELIER_ID??'';
 const available=dogstarWorkflowEnabled(configured)?configured:'';
 const [requested,setRequested]=useState<string|undefined>(undefined);
 useEffect(()=>{setRequested(new URLSearchParams(window.location.search).get('atelierId')??'');},[]);
 return {ready:requested!==undefined,atelierId:requested===configured&&configured?configured:'',available};
}
