'use client';
import {Button} from '@/components/ui/button';
export function PrivateListPagination({nextCursor,loading,loadMore}:{nextCursor:string|null;loading:boolean;loadMore:()=>Promise<void>}){
 if(!nextCursor)return null;
 return <div className="grid gap-2 rounded-xl border border-violet-100 bg-white p-3 sm:flex sm:items-center sm:justify-between"><p className="text-xs text-slate-600">Há mais registros. Os totais e filtros desta tela consideram somente os registros carregados.</p><Button type="button" variant="secondary" disabled={loading} onClick={()=>void loadMore()}>{loading?'Carregando…':'Carregar mais'}</Button></div>;
}
