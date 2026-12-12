import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publicFieldErrorProps,focusFirstPublicFieldError} from '../../lib/public-field-errors.ts';
test('invalid fields point to the rendered error ID',()=>{
  for(const name of ['email','quantity','budgetMax'])assert.deepEqual(publicFieldErrorProps(name,'Invalid'),{'aria-invalid':true,'aria-describedby':name+'-error'});
});
test('valid fields do not advertise stale error IDs',()=>{
  assert.deepEqual(publicFieldErrorProps('email'),{});assert.deepEqual(publicFieldErrorProps('email',''),{});
});
test('focus is scoped to the first invalid control and is safe with no form',()=>{
  let focused=0;
  const form={querySelector:selector=>{assert.match(selector,/input\[aria-invalid="true"\]/);return {focus:()=>focused++};}};
  assert.equal(focusFirstPublicFieldError(form),true);assert.equal(focused,1);
  assert.equal(focusFirstPublicFieldError(null),false);
  assert.equal(focusFirstPublicFieldError({querySelector:()=>null}),false);
});
