import { getFeatureDefinition, getLimitDefinition, getPlanDefinition, isPlanId, PRICING_TERMS } from './catalog';
import { validateCommercialState } from './entitlements';
import type { SubscriptionStatus, TenantCommercialState } from './types';
export class CommercialMutationFault extends Error { constructor(readonly code:string,message:string){super(message);} }
const assignableStatuses = new Set<SubscriptionStatus>(['active', 'past_due', 'suspended', 'cancelled']);

function requireExactKeys(data: Record<string, unknown>, allowed: string[]) {
  if (Object.keys(data).some((key) => !allowed.includes(key))) throw new CommercialMutationFault('invalid-argument', 'A solicitação contém campos não permitidos.');
}

function requireReason(value: unknown) {
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 500) {
    throw new CommercialMutationFault('invalid-argument', 'Informe um motivo entre 8 e 500 caracteres.');
  }
  return value.trim();
}

function requireAtelierId(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 150 || value.includes('/')) {
    throw new CommercialMutationFault('invalid-argument', 'Identificador do ateliê inválido.');
  }
  return value.trim();
}

function readStateOrPending(value: unknown, allowTestOnly: boolean): TenantCommercialState | null {
  if (value === undefined || value === null) return null;
  try { return validateCommercialState(value, allowTestOnly); }
  catch { throw new CommercialMutationFault('failed-precondition', 'O estado comercial existente é inválido e precisa ser revisado.'); }
}

function makeState(planId: TenantCommercialState['planId'], subscriptionStatus: SubscriptionStatus, previous?: TenantCommercialState | null, trialUntil?: string | null): TenantCommercialState {
  return {
    planId,
    subscriptionStatus,
    trialUntil: trialUntil === undefined ? previous?.trialUntil ?? null : trialUntil,
    entitlementOverrides: previous?.entitlementOverrides ?? {},
    limitOverrides: previous?.limitOverrides ?? {},
  };
}


export {readStateOrPending,requireAtelierId,requireReason};
export function calculateCommercialMutation(data:Record<string,unknown>,previous:TenantCommercialState|null,demoWorkspace:boolean,now:Date,allowTestOnly=false){
 const operation=typeof data.operation==='string'?data.operation:'';
  let nextState: TenantCommercialState;
  let action: string;

  if (operation === 'assign_plan') {
    requireExactKeys(data, ['operation', 'atelierId', 'planId', 'subscriptionStatus', 'reason']);
    if (!isPlanId(data.planId) || !getPlanDefinition(data.planId)) throw new CommercialMutationFault('invalid-argument', 'Escolha um plano do catálogo local.');
    if (typeof data.subscriptionStatus !== 'string' || !assignableStatuses.has(data.subscriptionStatus as SubscriptionStatus)) {
      throw new CommercialMutationFault('invalid-argument', 'Escolha um status comercial permitido. Trial e demo têm operações próprias.');
    }
    nextState = makeState(data.planId, data.subscriptionStatus as SubscriptionStatus, previous);
    action = 'platform.commercial.plan_assigned';
  } else if (operation === 'set_status') {
    requireExactKeys(data, ['operation', 'atelierId', 'subscriptionStatus', 'reason']);
    if (!previous) throw new CommercialMutationFault('failed-precondition', 'Atribua um plano antes de alterar o status comercial.');
    if (typeof data.subscriptionStatus !== 'string' || !assignableStatuses.has(data.subscriptionStatus as SubscriptionStatus)) {
      throw new CommercialMutationFault('invalid-argument', 'Trial e demo devem ser iniciados ou encerrados pelas ações próprias.');
    }
    nextState = makeState(previous.planId, data.subscriptionStatus as SubscriptionStatus, previous);
    action = 'platform.commercial.status_changed';
  } else if (operation === 'start_trial') {
    requireExactKeys(data, ['operation', 'atelierId', 'reason']);
    if (demoWorkspace) throw new CommercialMutationFault('failed-precondition', 'Demonstrações não são trials comerciais.');
    if (previous?.subscriptionStatus === 'trial' || previous?.trialUntil) throw new CommercialMutationFault('failed-precondition', 'O trial já foi concedido anteriormente.');
    const trialUntil = new Date(now.getTime() + PRICING_TERMS.trialDays * 24 * 60 * 60 * 1000).toISOString();
    nextState = makeState('premium', 'trial', previous, trialUntil);
    action = 'platform.commercial.trial_started';
  } else if (operation === 'set_entitlement_override' || operation === 'clear_entitlement_override') {
    requireExactKeys(data, operation === 'set_entitlement_override'
      ? ['operation', 'atelierId', 'featureKey', 'enabled', 'reason']
      : ['operation', 'atelierId', 'featureKey', 'reason']);
    if (!previous) throw new CommercialMutationFault('failed-precondition', 'Atribua um plano antes de gerenciar overrides.');
    const featureKey = typeof data.featureKey === 'string' ? data.featureKey : '';
    if (!featureKey || !getFeatureDefinition(featureKey, allowTestOnly)) throw new CommercialMutationFault('invalid-argument', 'A feature não possui política comercial aprovada.');
    const overrides = { ...(previous.entitlementOverrides ?? {}) };
    if (operation === 'set_entitlement_override') {
      if (typeof data.enabled !== 'boolean') throw new CommercialMutationFault('invalid-argument', 'Informe se o override libera ou bloqueia o recurso.');
      overrides[featureKey] = data.enabled;
    } else delete overrides[featureKey];
    nextState = { ...previous, entitlementOverrides: overrides };
    action = operation === 'set_entitlement_override' ? 'platform.commercial.entitlement_override_set' : 'platform.commercial.entitlement_override_cleared';
  } else if (operation === 'set_limit_override' || operation === 'clear_limit_override') {
    requireExactKeys(data, operation === 'set_limit_override'
      ? ['operation', 'atelierId', 'limitKey', 'limit', 'reason']
      : ['operation', 'atelierId', 'limitKey', 'reason']);
    if (!previous) throw new CommercialMutationFault('failed-precondition', 'Atribua um plano antes de gerenciar overrides.');
    const limitKey = typeof data.limitKey === 'string' ? data.limitKey : '';
    if (!limitKey || !getLimitDefinition(limitKey, allowTestOnly)) throw new CommercialMutationFault('invalid-argument', 'A cota não possui política aprovada.');
    const overrides = { ...(previous.limitOverrides ?? {}) };
    if (operation === 'set_limit_override') {
      const value = data.limit;
      if (value !== null && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)) {
        throw new CommercialMutationFault('invalid-argument', 'Use zero, um inteiro positivo ou null explícito.');
      }
      overrides[limitKey] = value as number | null;
    } else delete overrides[limitKey];
    nextState = { ...previous, limitOverrides: overrides };
    action = operation === 'set_limit_override' ? 'platform.commercial.limit_override_set' : 'platform.commercial.limit_override_cleared';
  } else {
    throw new CommercialMutationFault('invalid-argument', 'Operação de estado comercial desconhecida.');
  }

  try { nextState = validateCommercialState(nextState, allowTestOnly); }
  catch (error) { throw new CommercialMutationFault('invalid-argument', error instanceof Error ? error.message : 'Estado comercial inválido.'); }

 return {nextState,action};
}
