import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../functions/package.json', import.meta.url));
const policy = require('./lib/public/cap-policy.js');
test('Dogstar rejects forged model and color while accepting Jeans', () => {
  assert.equal(typeof policy.validateDogstarSelection, 'function', 'server selection policy must exist');
  assert.doesNotThrow(() => policy.validateDogstarSelection({model:'Épica',capColor:'Jeans'}));
  assert.throws(() => policy.validateDogstarSelection({model:'Forged model',capColor:'Jeans'}));
  assert.throws(() => policy.validateDogstarSelection({model:'Épica',capColor:'Forged stock color'}));
});
