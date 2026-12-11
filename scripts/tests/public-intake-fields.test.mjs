import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeOptionalBudget,requireDeliveryBeforeEvent} from '../../functions/src/public/intake-fields.ts';
test('omitted budgets stay omitted and scalar decimal input stays compatible',()=>{
  for(const [input,expected] of [[undefined,undefined],['',undefined],[0,0],['0',0],[12.5,12.5],[' 12.50 ',12.5],['1e2',100]])assert.equal(normalizeOptionalBudget(input),expected);
});
test('non-scalar and ambiguous coercion cannot turn into a budget',()=>{
  for(const input of [null,false,true,[],[1],{},' ','0x10','NaN','Infinity',Infinity,NaN,-1,'-0.1'])assert.throws(()=>normalizeOptionalBudget(input),RangeError);
});
test('delivery must precede or equal the optional event',()=>{
  for(const event of [undefined,'2027-12-15','2027-12-16'])assert.doesNotThrow(()=>requireDeliveryBeforeEvent('2027-12-15',event));
  assert.throws(()=>requireDeliveryBeforeEvent('2027-12-15','2027-12-14'),RangeError);
});
