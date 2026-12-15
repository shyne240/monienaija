'use strict';

// Never executes the capture harness; evaluate only its isolated configuration function.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { randomInt } = require('node:crypto');

const source = fs.readFileSync(path.join(__dirname, 'arena20-round4-capture.cjs'), 'utf8');
const match = source.match(/function requiredFixtureCredential\(name\) \{[\s\S]*?\n\}/);
assert.ok(match, 'capture credential validation must exist');
function read(env, name) {
  const context = vm.createContext({ process: { env }, name });
  return vm.runInContext(`${match[0]}\nrequiredFixtureCredential(name);`, context);
}

test('capture fixture secrets come from validated environment without executing capture', () => {
  for (const name of ['ARENA20_ROUND4_PASSCODE', 'ARENA20_ROUND4_PIN']) {
    assert.throws(() => read({}, name), /required for the disposable Round 4 capture fixture/);
    assert.throws(() => read({ [name]: 'invalid' }, name), /must contain exactly six digits/);
    const synthetic = String(randomInt(100000, 1000000));
    assert.equal(read({ [name]: synthetic }, name), synthetic);
    assert.ok(source.includes(`requiredFixtureCredential('${name}')`));
  }
  assert.doesNotMatch(source, /const\s+(?:PASSCODE|PIN)\s*=\s*['"]/);
});
