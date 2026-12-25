'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { permittedRequest, permittedSmsRequest } = require('./local-sms-config-policy.cjs');

test('local provider configuration permits governed notification actions', () => {
  assert.equal(
    permittedRequest('POST', '/api/v1/internal/notifications/provider-config/proposals'),
    true,
  );
  assert.equal(permittedRequest('POST', '/api/v1/internal/notifications/test-send'), true);
  assert.equal(
    permittedRequest('POST', '/api/v1/internal/a2/workforce/local-admin-sessions'),
    true,
  );
  assert.equal(permittedRequest('GET', '/api/v1/internal/notifications/provider-config'), true);
});
test('local provider configuration refuses financial and customer mutations', () => {
  for (const path of [
    '/api/v1/customers/me/transfers',
    '/api/v1/customers/registration/start',
    '/api/v1/internal/agents/fund',
    '/api/v1/internal/notifications/../finance/apply',
    '/api/v1/internal/notifications/%2e%2e/finance',
  ]) {
    assert.equal(permittedRequest('POST', path), false);
  }
});
test('provider transport permits only registration OTP to explicitly authorized phones', () => {
  const init = {
    method: 'POST',
    body: JSON.stringify({
      phone_number: '+2348000000000',
      code: '123456',
      code_length: 6,
      ttl_seconds: 300,
      metadata: { event_type: 'customer.registration.phone_verification' },
    }),
  };
  assert.equal(
    permittedSmsRequest('https://api.robase.dev/v1/otp/send', init, ['+2348000000000']),
    true,
  );
  assert.equal(
    permittedSmsRequest('https://api.robase.dev/v1/sms/send', init, ['+2348000000000']),
    false,
  );
  assert.equal(permittedSmsRequest('https://api.robase.dev.example.com/v1/sms/send', init), false);
  assert.equal(permittedSmsRequest('https://api.robase.dev/v1/otp/send', init), false);
  assert.equal(
    permittedSmsRequest('https://api.robase.dev/v1/sms/send', {
      ...init,
      body: JSON.stringify({
        phone_number: '+2348000000000',
        metadata: { event_type: 'payment.completed' },
      }),
    }),
    false,
  );
});

test('only phone challenge routes are opened; completion and financial writes stay blocked', () => {
  for (const suffix of ['start', 'otp', 'otp/verify']) {
    assert.equal(
      permittedRequest('POST', '/api/v1/customers/registration-sessions/' + suffix),
      true,
    );
  }
  for (const suffix of ['complete', 'synthetic-profile', 'customer-kyc/verify']) {
    assert.equal(
      permittedRequest('POST', '/api/v1/customers/registration-sessions/' + suffix),
      false,
    );
  }
});
