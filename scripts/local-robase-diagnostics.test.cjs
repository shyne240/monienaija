'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { observedFetch, summarizeResponse } = require('./local-robase-diagnostics.cjs');

test('diagnostics expose closed categories, never vendor prose or secrets', () => {
  const summary = summarizeResponse({
    detail: [{ loc: ['body', 'phone_number'], msg: 'required secret-123 +2348000000000' }],
  });
  assert.deepEqual(summary.mentionedFields, ['phone_number']);
  assert.equal(summary.validationEnvelope, true);
  assert.ok(summary.categories.includes('request_validation'));
  assert.doesNotMatch(JSON.stringify(summary), /secret-123|2348000000000|required/);
});
test('transport sends exact UTF-8 byte length and preserves response for adapter', async () => {
  const events = [];
  const body = { detail: 'message required' };
  const fetch = observedFetch(
    async (_url, init) => {
      assert.equal(init.headers['Content-Length'], String(Buffer.byteLength(init.body)));
      return { ok: false, status: 422, json: async () => body };
    },
    (event) => events.push(event),
  );
  const response = await fetch('https://api.robase.dev/v1/sms/send', {
    body: '{"message":"₦"}',
    headers: { Authorization: 'secret' },
  });
  assert.equal(response.status, 422);
  assert.equal(await response.json(), body);
  assert.equal(events[1].phase, 'http_response');
  assert.doesNotMatch(JSON.stringify(events), /secret|message required/);
});
test('network failures are distinguished from HTTP responses', async () => {
  const events = [];
  await assert.rejects(
    observedFetch(
      async () => {
        throw new Error('secret');
      },
      (e) => events.push(e),
    )('', { body: '', headers: {} }),
    /LOCAL_ROBASE_TRANSPORT_FAILURE/,
  );
  assert.deepEqual(
    events.map((e) => e.phase),
    ['request_started', 'transport_failed'],
  );
});
