'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  permittedCustomerJourney,
  permittedRequest,
  permittedSmsRequest,
} = require('./local-sms-config-policy.cjs');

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
test('provider transport permits only registration OTP, to any Nigerian mobile', () => {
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
  assert.equal(permittedSmsRequest('https://api.robase.dev/v1/otp/send', init), true);
  assert.equal(permittedSmsRequest('https://api.robase.dev/v1/sms/send', init), false);
  assert.equal(permittedSmsRequest('https://api.robase.dev.example.com/v1/sms/send', init), false);
  for (const phone_number of ['+447700900123', '08012345678', '+2341234567'])
    assert.equal(
      permittedSmsRequest('https://api.robase.dev/v1/otp/send', {
        ...init,
        body: JSON.stringify({ ...JSON.parse(init.body), phone_number }),
      }),
      false,
    );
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

const id = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const journeys = [
  ['POST', 'me/transfer-quotes'],
  ['POST', `me/transfer-quotes/${id}/confirm`],
  ['POST', 'me/banking/account-enquiry'],
  ['POST', 'me/banking/beneficiaries/bank-accounts'],
  ['PATCH', `me/banking/beneficiaries/${id}`],
  ['POST', 'me/withdrawal-commitments'],
  ['POST', 'me/beneficiaries'],
  ['PATCH', `me/beneficiaries/${id}`],
  ['POST', 'me/support/tickets'],
  ['POST', `me/support/tickets/${id}/messages`],
  ['POST', 'me/transaction-pin/change'],
  ['POST', 'me/password'],
  ['PATCH', 'me/profile'],
  ['POST', 'me/block'],
  ['POST', 'me/scheduled-transfers'],
  ['POST', `me/scheduled-transfers/${id}/cancel`],
  ['POST', 'me/sessions/revoke-others'],
  ['PATCH', `${id}/preferences`],
  ['POST', 'credential-recovery/challenges'],
  ['POST', 'credential-recovery/challenges/verify'],
  ['POST', 'credential-recovery/complete'],
];

test('server and phone relay open exactly the approved customer journeys', () => {
  for (const [method, path] of journeys) {
    const route = '/api/v1/customers/' + path;
    assert.equal(permittedCustomerJourney(method, route), true, path);
    assert.equal(permittedRequest(method, route), true, path);
    for (const variant of [route + '/', route + '/more', route + '/../x', route + '%2f'])
      assert.equal(permittedRequest(method, variant), false, variant);
    for (const other of ['POST', 'PUT', 'PATCH', 'DELETE'].filter((verb) => verb !== method))
      assert.equal(permittedCustomerJourney(other, route), false, other + ' ' + path);
  }
});

test('identity, eligibility, credential and funding writes stay blocked', () => {
  for (const path of [
    'customers/me/transfers',
    'customers/me/kyc/verification',
    'customers/me/kyc/consent',
    'customers/me/activation',
    'customers/me/banking/virtual-account',
    'customers/me/inbound-funding/commands',
    `customers/${id}/risk-profile`,
    `customers/${id}/eligibility`,
    `customers/${id}/kyc-assessment`,
    `customers/${id}/authentication-credentials/${id}/password-rotate`,
    `customers/me/support/tickets/not-a-ticket/messages`,
    'agents/me/transfer-quotes',
    'deposits',
    'withdrawals',
    'internal/customers/1/funding-requests',
  ])
    assert.equal(permittedRequest('POST', '/api/v1/' + path), false, path);
});

test('staff may only work support cases and change a customer status', () => {
  assert.equal(permittedRequest('PATCH', `/api/v1/customers/${id}`), true);
  assert.equal(permittedCustomerJourney('PATCH', `/api/v1/customers/${id}`), false);
  const ticket = `/api/v1/internal/support/tickets/${id}`;
  for (const action of ['assign', 'status', 'resolve', 'close', 'messages'])
    assert.equal(permittedRequest('POST', `${ticket}/${action}`), true);
  for (const path of [ticket, `${ticket}/delete`, '/api/v1/internal/support/tickets'])
    assert.equal(permittedRequest('POST', path), false, path);
});

test('recovery SMS is limited to its exact text and to Nigerian mobiles', () => {
  const phone = '+2348000000000';
  const url = 'https://api.robase.dev/v1/sms/send';
  const message =
    'MonieNaija: your recovery code to reset your login passcode is 123456. It expires in 10 minutes. If you did not request this, contact support immediately.';
  const send = (text, event = 'customer.credentials.recovery_otp') => ({
    method: 'POST',
    body: JSON.stringify({
      phone_number: phone,
      message: text,
      metadata: { event_type: event },
    }),
  });
  assert.equal(permittedSmsRequest(url, send(message)), true);
  assert.equal(permittedSmsRequest(url, send(message + ' Call me.')), false);
  assert.equal(permittedSmsRequest(url, send(message, 'payment.completed')), false);
});
