'use client';
import {useRef,useState} from 'react';
import {useTenant} from '@/providers/tenant-provider';
import {useDogstarManagementList} from '@/features/shared/use-dogstar-management-list';
import {withDogstarWorkflow} from '@/services/firebase/dogstar-workflow';
import {Card} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import type {createDogstarGatewayClient} from '@/services/firebase/dogstar-gateway';
type Gateway=ReturnType<typeof createDogstarGatewayClient>;
type Member=Awaited<ReturnType<Gateway['listManagementTeam']>>['rows'][number];
const scopes=[['clients:read','Consultar clientes'],['clients:write','Editar nome de atendimento'],['quotes:read','Consultar propostas'],['quotes:write','Elaborar propostas'],['orders:read','Consultar pedidos'],['orders:manage','Gerenciar produção'],['finance:read','Consultar financeiro'],['payments:write','Registrar recebimentos'],['team:read','Consultar equipe']] as const;
const editable=new Set<string>(scopes.map(x=>x[0]));
const read=async(g:Gateway,id:string)=>{const r=await g.listManagementTeam(id);return {rows:r.rows,nextCursor:null};};
function Grant({row,atelierId,reload}:{row:Member;atelierId:string;reload:()=>Promise<void>}){
 const [selected,setSelected]=useState(row.permissions.filter(p=>editable.has(p))),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const lock=useRef(false);
 async function save(){
  if(lock.current||error)return;lock.current=true;setBusy(true);
  try{await withDogstarWorkflow(atelierId,g=>g.updateManagementMemberPermissions(atelierId,row.id,row.permissions,selected));await reload();}
  catch{setError('Alteração não confirmada. Atualize a equipe antes de repetir.');}finally{lock.current=false;setBusy(false);}
 }
 return <details><summary className="min-h-11 cursor-pointer font-semibold text-violet-700">Editar permissões operacionais</summary><div className="grid gap-2">{scopes.map(([scope,label])=><label className="flex min-h-11 items-center gap-2 text-sm" key={scope}><input type="checkbox" checked={selected.includes(scope)} disabled={busy||Boolean(error)} onChange={e=>setSelected(s=>e.target.checked?[...s,scope]:s.filter(x=>x!==scope))}/>{label}</label>)}<p className="text-xs text-slate-600">Permissões fora deste editor são preservadas. Não altera perfil, vínculo ou identidade.</p><Button disabled={busy||Boolean(error)||JSON.stringify([...selected].sort())===JSON.stringify(row.permissions.filter(p=>editable.has(p)).sort())} onClick={()=>void save()}>Salvar permissões</Button>{error?<p role="alert">{error} <button className="min-h-11 underline" onClick={()=>void reload()}>Atualizar equipe</button></p>:null}</div></details>;
}
export default function Equipe(){
 const {atelierId,role}=useTenant();
 const page=useDogstarManagementList('team:read',read);
 if(page.checking)return <p role="status">Consultando equipe…</p>;
 if(!page.available)return <main className="p-6"><h1 className="text-2xl font-semibold">Equipe</h1><p className="mt-2 text-sm text-muted-foreground">Tela estrutural inicial do Cosmaker OS.</p></main>;
 if(!page.allowed)return <p role="alert">Sua conta não pode consultar a equipe.</p>;
 return <section className="grid gap-4"><h2 className="text-xl font-bold">Equipe Dogstar Cap</h2><p className="text-sm text-slate-600">Membros ativos com vínculo confirmado. Somente o proprietário pode alterar permissões operacionais de membros não administrativos. Convites e alterações de perfil não estão disponíveis aqui.</p>
 {page.loading?<p role="status">Consultando equipe…</p>:page.error?<Card className="p-4" role="alert">Não foi possível consultar a equipe. <button className="min-h-11 underline" onClick={()=>void page.reload()}>Tentar novamente</button></Card>:<>{page.rows.length?page.rows.map(row=><Card key={row.id} className="grid gap-2 p-4"><h3 className="break-words font-semibold">{row.name}</h3><p className="text-sm">Perfil: {row.role}</p><p className="break-words text-sm text-slate-600">Permissões registradas: {row.permissions.join(', ')||'Nenhuma específica'}</p>{role==='owner'&&row.canEdit&&atelierId?<Grant key={JSON.stringify([atelierId,row.id,row.permissions])} row={row} atelierId={atelierId} reload={page.reload}/>:null}</Card>):<Card className="p-4">Nenhum membro ativo vinculado.</Card>}<Button variant="secondary" onClick={()=>void page.reload()}>Atualizar equipe</Button></>}
 </section>;
}
