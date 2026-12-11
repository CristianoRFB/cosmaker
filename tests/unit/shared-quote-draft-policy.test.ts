import { describe, expect, it } from 'vitest';
import { calculateQuoteDraft, QuoteDraftFault, type QuoteDraftInput } from '@/functions/src/quotes/draft-policy';
const now = new Date('2027-01-01T00:00:00Z');
const item = { description: 'Synthetic material', category: 'material' as const, quantity: 1.5, unitPrice: 20 };
const data = { items: [item], urgencyFee: 0, shipping: 5, discount: 2, depositPercentage: 20, validUntil: '2027-03-01' };
describe('shared quote draft policy', () => {
  it('rejects rollover dates in all three fields', () => {
    for (const key of ['validUntil', 'expectedStartDate', 'expectedCompletionDate']) expect(() => calculateQuoteDraft({...data,[key]:'2027-02-30'}, now)).toThrow(QuoteDraftFault);
  });
  it('rejects coercible non-string category', () => {
    expect(() => calculateQuoteDraft({...data,items:[{...item,category:['material']}]} as unknown as Partial<QuoteDraftInput>,now)).toThrow(QuoteDraftFault);
  });
  it('preserves fractional materials and canonical total', () => {
    const result=calculateQuoteDraft(data,now);
    expect(result.total).toBe(33);expect(result.depositAmount).toBe(6.6);expect(result.lineItems[0].quantity).toBe(1.5);
  });
  it('accepts leap day and rejects invalid non-leap year', () => {
    expect(calculateQuoteDraft({...data,validUntil:'2028-02-29'},now).validUntil).toBe('2028-02-29');
    expect(() => calculateQuoteDraft({...data,validUntil:'2027-02-29'},now)).toThrow(QuoteDraftFault);
  });
});
