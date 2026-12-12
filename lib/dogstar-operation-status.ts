import type { Order, OrderStatus } from '@/types/order';
import type { QuoteRequest, QuoteRequestStatus } from '@/types/quote-request';
import { DOGSTAR_CAP_COLORS } from './dogstar-cap-colors';

export const DOGSTAR_STAGES = [
  { id: 'received', label: 'Recebido' },
  { id: 'art', label: 'Criação da arte' },
  { id: 'approval', label: 'Aprovação' },
  { id: 'production', label: 'Produção' },
  { id: 'ready', label: 'Pronto' },
] as const;
type Stage = typeof DOGSTAR_STAGES[number]['id'] | 'exception';
export type DogstarBoardRow = {
  id: string;
  title: string;
  stage: Stage;
  statusText: string;
  href?: string;
  color?: string;
  colorHex?: string;
};
type State = Pick<DogstarBoardRow, 'stage' | 'statusText'>;
const requestStatus: Record<QuoteRequestStatus, State> = {
  new: {stage: 'received',statusText: 'Solicitação recebida'},
  under_review: {stage: 'art',statusText: 'Briefing em análise'},
  adjustment_requested: {stage: 'approval',statusText: 'Ajustes solicitados'},
  quoted: {stage: 'approval',statusText: 'Proposta em negociação'},
  approved: {stage: 'approval',statusText: 'Proposta aprovada · aguardando pedido'},
  rejected: {stage: 'exception',statusText: 'Proposta recusada'},
  expired: {stage: 'exception',statusText: 'Proposta expirada'},
};
const orderStatus: Record<OrderStatus, State> = {
  requested: {stage: 'received',statusText: 'Pedido registrado'},
  quoted: {stage: 'approval',statusText: 'Proposta em negociação'},
  waiting_deposit: {stage: 'exception',statusText: 'Aguardando condição da proposta'},
  confirmed: {stage: 'approval',statusText: 'Pedido confirmado · ainda não iniciado'},
  waiting_materials: {stage: 'approval',statusText: 'Aguardando materiais'},
  scheduled: {stage: 'approval',statusText: 'Produção agendada'},
  modeling: {stage: 'production',statusText: 'Modelagem em andamento'},
  in_production: {stage: 'production',statusText: 'Produção em andamento'},
  fitting: {stage: 'production',statusText: 'Prova e ajustes'},
  adjustments: {stage: 'production',statusText: 'Ajustes de produção'},
  finishing: {stage: 'production',statusText: 'Em finalização'},
  waiting_final_payment: {stage: 'exception',statusText: 'Liberação comercial pendente'},
  ready_to_ship: {stage: 'ready',statusText: 'Pronto para envio'},
  shipped: {stage: 'ready',statusText: 'Enviado'},
  delivered: {stage: 'ready',statusText: 'Entregue'},
  completed: {stage: 'ready',statusText: 'Concluído'},
  paused: {stage: 'exception',statusText: 'Produção pausada'},
  cancelled: {stage: 'exception',statusText: 'Pedido cancelado'},
  refunded: {stage: 'exception',statusText: 'Pedido reembolsado'},
};
const unknown: State = {stage: 'exception',statusText: 'Etapa não reconhecida'};

export function createDogstarBoard(requests: readonly QuoteRequest[], orders: readonly Order[], atelierId: string, canOpenOrderDetails = false, partialOrders=false): DogstarBoardRow[] {
  const capRequests = requests.filter(r => r.category === 'custom_cap');
  const requestById = new Map(capRequests.map(r => [r.id, r]));
  const selectedOrders = orders.filter(o => o.atelierId === atelierId && o.category === 'custom_cap');
  // Orders come in updatedAt-descending order. Only one card per request.
  const used = new Set<string>();
  const orderRows = selectedOrders.flatMap(o => {
    const key = o.requestId ? 'request:' + o.requestId : 'order:' + o.id;
    if (used.has(key)) return [];
    used.add(key);
    return [{
      id: 'order:' + o.id,
      title: o.character || 'Boné personalizado',
      ...stateFor(orderStatus, o.status),
      href: canOpenOrderDetails ? '/atelier/pedidos/' + encodeURIComponent(o.id) : undefined,
      ...colorFor(requestById.get(o.requestId)),
    }];
  });
  const requestRows = capRequests.filter(r => !used.has('request:' + r.id)).map(r => ({
    id: 'request:' + r.id,
    title: r.character || 'Boné personalizado',
    ...stateFor(requestStatus, r.status),
    ...(partialOrders&&r.status==='approved'?{statusText:'Proposta aprovada · consulte os pedidos'}:{}),
    href: '/atelier/solicitacoes/' + encodeURIComponent(r.id),
    ...colorFor(r),
  }));
  return [...requestRows, ...orderRows];
}

function stateFor<T extends string>(states: Record<T, State>, status: T): State {
  return Object.hasOwn(states, status) ? states[status] : unknown;
}

function colorFor(request: QuoteRequest | undefined) {
  const color = request?.capCustomization?.capColor;
  if (typeof color !== 'string' || !color.trim()) return {};
  const canonical = DOGSTAR_CAP_COLORS.find(([, name]) => name === color);
  return {color, colorHex: canonical?.[0]};
}
