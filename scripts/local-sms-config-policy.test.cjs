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
test('local provider configuration refuses unlisted financial and customer mutations', () => {
  for (const path of [
    '/api/v1/customers/me/transfers',
    '/api/v1/customers/registration/start',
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
    'deposits',
    'withdrawals',
    'internal/kyc/providers/proposals',
    'internal/banking/credential-profiles/proposals',
    'internal/a2/workforce/super-admin/recovery',
    'internal/a2/workforce/bootstrap',
    'internal/banking/governance/x/proposals',
    'internal/maintenance/execute',
    'internal/partner-callbacks/nibss-nip',
  ])
    assert.equal(permittedRequest('POST', '/api/v1/' + path), false, path);
});

test('staff can do their work on this computer, and none of it reaches the phone relay', () => {
  for (const [method, path] of [
    ['PATCH', `customers/${id}`],
    ['POST', 'customers'],
    ['POST', `customers/${id}/address`],
    ['POST', 'internal/support/tickets'],
    ['POST', `internal/support/tickets/${id}/assign`],
    ['POST', 'internal/agents/applications'],
    ['POST', 'internal/agents/classes'],
    ['POST', 'internal/institutions'],
    ['POST', 'internal/limit-assignments'],
    ['POST', 'internal/a2/workforce/role-definitions/proposals'],
    ['POST', 'internal/a2/workforce/staff-logins'],
    ['PATCH', 'internal/a2/workforce/staff-logins/me'],
    ['POST', 'internal/staff-names'],
    ['POST', 'internal/customer-messages'],
    ['PUT', `internal/customer-messages/templates/${id}`],
    ['POST', `internal/outlets/${id}/suspend`],
    ['POST', `internal/customer-funding-requests/${id}/approve`],
    ['POST', `ledger/journals/${id}/reversal-request`],
    ['POST', `customers/${id}/compliance-cases/${id}/comment`],
    ['POST', `customers/${id}/wallets`],
  ]) {
    assert.equal(permittedRequest(method, '/api/v1/' + path), true, path);
    assert.equal(permittedCustomerJourney(method, '/api/v1/' + path), false, path);
  }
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

test('Brevo may be checked and may send one email to one address; staff code texts are exact', () => {
  const url = 'https://api.brevo.com/v3/smtp/email';
  const mail = (body) => ({ method: 'POST', body: JSON.stringify(body) });
  const one = { to: [{ email: 'ada@example.com' }], subject: 'Hello' };
  assert.equal(permittedSmsRequest(url, mail(one)), true);
  assert.equal(permittedSmsRequest(url, mail({ ...one, to: [...one.to, ...one.to] })), false);
  assert.equal(permittedSmsRequest(url, mail({ ...one, bcc: one.to })), false);
  assert.equal(permittedSmsRequest('https://api.brevo.com/v3/senders', { method: 'GET' }), true);
  assert.equal(permittedSmsRequest('https://api.brevo.com/v3/contacts', mail(one)), false);
  const text = (message) =>
    mail({
      phone_number: '+2348000000000',
      message,
      metadata: { event_type: 'staff.sign_in_code' },
    });
  const sms = 'https://api.robase.dev/v1/sms/send';
  const code =
    'MonieNaija: your Admin Web sign-in code is 123456. It expires in 10 minutes. Do not share it.';
  assert.equal(permittedSmsRequest(sms, text(code)), true);
  assert.equal(permittedSmsRequest(sms, text('Anything else 123456')), false);
});
test('an agent can do the whole day in the Agent app, and staff can register agents', () => {
  const id = '10234567-89ab-4def-8333-123456789abc';
  for (const path of [
    'sessions',
    'credentials/rotate',
    'cash-in',
    'cash-out',
    'cash-out/recover',
    'cash-to-cash',
    'cash-to-cash/claim-by-number',
    'me/transaction-pin',
    'me/mfa-challenges',
    'me/support/tickets',
    `me/support/tickets/${id}/messages`,
    'me/banking/bank-transfers',
    'applications',
    `applications/${id}/submit`,
  ])
    assert.equal(permittedRequest('POST', '/api/v1/agents/' + path), true, path);
  for (const path of ['cash-in/x', `${id}`, 'me/limits', '../internal'])
    assert.equal(permittedRequest('POST', '/api/v1/agents/' + path), false, path);
});
