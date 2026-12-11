/** Only scalar decimal input is meaningful for a public budget. */
export function normalizeOptionalBudget(value: unknown): number | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'number' && typeof value !== 'string') throw new RangeError('Invalid budget');
  if (typeof value === 'string' && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) throw new RangeError('Invalid budget');
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) throw new RangeError('Invalid budget');
  return amount;
}

/** Inputs must already be canonical YYYY-MM-DD calendar dates. */
export function requireDeliveryBeforeEvent(delivery: string, event?: string): void {
  if (event !== undefined && event < delivery) throw new RangeError('Event precedes delivery');
}
