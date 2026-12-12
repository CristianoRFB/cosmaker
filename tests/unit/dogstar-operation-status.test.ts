import { describe, expect, it } from 'vitest';
import { createDogstarBoard } from '@/lib/dogstar-operation-status';
import type { QuoteRequest } from '@/types/quote-request';
import type { Order } from '@/types/order';

const request = (id:string,status:QuoteRequest['status'],category='custom_cap'):QuoteRequest =>
  ({id,status,character:'Modelo '+id,category,description:'',capCustomization:{model:'Épica',capColor:'Jeans',frontArtwork:'Frente',quantity:1}} as QuoteRequest);
const order = (id:string,requestId:string,status:Order['status'],atelierId='dogstar',category='custom_cap'):Order =>
  ({id,requestId,atelierId,status,category,character:'Ordem '+id} as Order);

describe('Dogstar: as etapas mostram apenas estados comprovados',()=>{
  it('separa recebidas, arte, aprovação, produção, prontas e exceções',()=>{
    const rows=createDogstarBoard(
      [request('new','new'),request('art','under_review'),request('quoted','quoted'),request('approved','approved'),
       request('revise','adjustment_requested'),request('expired','expired'),request('rejected','rejected')],
      [order('scheduled','none','scheduled'),order('running','old','in_production'),order('complete','older','delivered'),
       order('closed','oldest','cancelled'),order('pending','wait','waiting_final_payment')],
      'dogstar');
    expect(Object.fromEntries(rows.map(r=>[r.id,r.stage]))).toEqual({
      'request:new':'received','request:art':'art','request:quoted':'approval','request:approved':'approval',
      'request:revise':'approval','request:expired':'exception','request:rejected':'exception',
      'order:scheduled':'approval','order:running':'production','order:complete':'ready','order:closed':'exception','order:pending':'exception',
    });
  });
  it('liga pedido à solicitação pelo ID, preserva Jeans e não duplica',()=>{
    const rows=createDogstarBoard([request('lead','approved')],
      [order('next','lead','in_production'),order('older','lead','confirmed')],'dogstar',true);
    expect(rows).toEqual([expect.objectContaining({
      id:'order:next',stage:'production',href:'/atelier/pedidos/next',color:'Jeans',colorHex:'#56779A',
    })]);
  });
  it('omite link para ficha ampla sem permissão financeira',()=>{
    const rows=createDogstarBoard([], [order('done','lead','completed')],'dogstar');
    expect(rows[0]).toMatchObject({stage:'ready',href:undefined});
  });
  it('ignora pedidos de outro ateliê e categorias incompatíveis',()=>{
    const rows=createDogstarBoard([request('lead','approved'),request('costume','quoted','full_cosplay')],
      [order('other','lead','shipped','outro'),order('costume','lead','shipped','dogstar','full_cosplay')],'dogstar');
    expect(rows.map(r=>r.id)).toEqual(['request:lead']);
  });
});
