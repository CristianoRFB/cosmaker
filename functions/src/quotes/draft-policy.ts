/** Existing quote normalization and monetary rounding, shared across runtimes. */
export class QuoteDraftFault extends Error {}
type ItemInput = { description: string; category: 'material' | 'labor' | 'other'; quantity: number; unitPrice: number };
export type QuoteDraftInput = {
  atelierId: string;
  requestId: string;
  items: ItemInput[];
  urgencyFee: number;
  shipping: number;
  discount: number;
  validUntil: string;
  expectedStartDate?: string;
  expectedCompletionDate?: string;
  depositPercentage: number;
};

function fail(message: string): never { throw new QuoteDraftFault(message); }
function money(value: number) { return Math.round((value + Number.EPSILON) * 100) / 100; }
function amount(value: unknown, label: string) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100_000_000) fail(`${label} precisa ser um valor válido.`);
  return value;
}
function isoDate(value: unknown, label: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(`${label} precisa ser uma data válida.`);
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) fail(`${label} precisa ser uma data válida.`);
  return value;
}
function parseItems(value: unknown): ItemInput[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) fail('Adicione de 1 a 100 itens ao orçamento.');
  return value.map((item) => {
    if (!item || typeof item !== 'object') fail('Um item do orçamento é inválido.');
    const row = item as Record<string, unknown>;
    if (typeof row.description !== 'string' || row.description.trim().length < 2 || row.description.trim().length > 160) fail('A descrição de cada item precisa ter entre 2 e 160 caracteres.');
    if (typeof row.category !== 'string' || !['material', 'labor', 'other'].includes(row.category)) fail('A categoria de um item é inválida.');
    const quantity = amount(row.quantity, 'Quantidade');
    if (quantity <= 0) fail('A quantidade precisa ser maior que zero.');
    return { description: row.description.trim(), category: row.category as ItemInput['category'], quantity, unitPrice: amount(row.unitPrice, 'Preço unitário') };
  });
}


export function calculateQuoteDraft(data:Partial<QuoteDraftInput>,now:Date){
  const items = parseItems(data.items);
  const urgencyFee = amount(data.urgencyFee, 'Taxa de urgência');
  const shipping = amount(data.shipping, 'Frete');
  const discount = amount(data.discount, 'Desconto');
  const depositPercentage = amount(data.depositPercentage, 'Percentual de entrada');
  if (depositPercentage > 100) fail('A entrada não pode ultrapassar 100%.');
  const validUntil = isoDate(data.validUntil, 'Validade');
  const today = now.toISOString().slice(0, 10);
  if (validUntil < today) fail('A validade do orçamento precisa ser hoje ou uma data futura.');
  const expectedStartDate = data.expectedStartDate ? isoDate(data.expectedStartDate, 'Previsão de início') : undefined;
  const expectedCompletionDate = data.expectedCompletionDate ? isoDate(data.expectedCompletionDate, 'Previsão de conclusão') : undefined;
  if (expectedStartDate && expectedCompletionDate && expectedCompletionDate < expectedStartDate) fail('A conclusão precisa ser posterior ao início.');

  const lineItems = items.map((item) => ({ ...item, total: money(item.quantity * item.unitPrice) }));
  const costs = lineItems.reduce((sum, item) => ({ ...sum, [item.category]: sum[item.category] + item.total }), { material: 0, labor: 0, other: 0 });
  const materialsCost = money(costs.material);
  const laborCost = money(costs.labor);
  const otherCost = money(costs.other);
  const subtotal = money(materialsCost + laborCost + otherCost + urgencyFee + shipping);
  if (discount > subtotal) fail('O desconto não pode ser maior que o subtotal.');
  const total = money(subtotal - discount);
  const depositAmount = money(total * depositPercentage / 100);
 return {lineItems,materialsCost,laborCost,otherCost,urgencyFee,shipping,discount,subtotal,total,depositPercentage,depositAmount,validUntil,expectedStartDate,expectedCompletionDate};
}
