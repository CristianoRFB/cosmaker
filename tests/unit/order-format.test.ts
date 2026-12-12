import { describe, expect, it } from 'vitest';
import { formatOrderTimestamp } from '@/features/orders/order-format';

describe('order history timestamp',()=>{
  it('renders gateway Date and legacy Firestore Timestamp identically',()=>{
    const date=new Date('2026-12-09T14:00:00.000Z');
    const expected=new Intl.DateTimeFormat('pt-BR',{dateStyle:'medium',timeStyle:'short'}).format(date);
    expect(formatOrderTimestamp(date)).toBe(expected);
    expect(formatOrderTimestamp({toDate:()=>date})).toBe(expected);
  });
  it('fails closed for missing, invalid and throwing values',()=>{
    for(const value of [null,undefined,'2026-12-09',new Date(NaN),{toDate:()=>null},{toDate:()=>{throw Error('bad timestamp');}}]){
      expect(formatOrderTimestamp(value)).toBe('Data indisponível');
    }
  });
});
