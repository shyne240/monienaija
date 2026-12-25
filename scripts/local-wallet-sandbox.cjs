'use strict';
// Local test profile only: opening balance for enrolled test accounts.
//
// Every enrolled account gets NGN 50,000.00 of simulated naira, exactly once. It is posted by the
// ordinary customer funding service: a funding request by one service identity, approved by a
// second one, which debits PAYMENT-SETTLEMENT_ASSET-NGN and credits the customer's own wallet in
// one balanced journal. Nothing here writes to a wallet, a balance or a ledger table.
//
// "Exactly once" rests on the request's idempotency key, which is derived from the customer id:
// a restart, another sign-in or a repeated registration finds the same request and stops.

const OPENING_BALANCE_MINOR = '5000000';
const OPENING_BALANCE_VERSION = 'v1';

const servicePrincipal = (principalId) => ({
  type: 'SERVICE',
  principalId,
  roles: [],
  scopes: [],
  customerAccess: 'NONE',
});
const REQUESTED_BY = servicePrincipal('local-test-opening-balance-request');
const APPROVED_BY = servicePrincipal('local-test-opening-balance-approval');

function assertPrivateTestDatabase(db) {
  if (
    process.env.NODE_ENV !== 'test' ||
    db.options.host !== '127.0.0.1' ||
    db.options.port !== 55432 ||
    db.options.database !== 'monienaija_sms_test_utf8'
  )
    throw new Error('The wallet sandbox requires the private test database');
}

const openingBalanceKey = (customerId) =>
  `local-test-opening-balance:${OPENING_BALANCE_VERSION}:${customerId}`;

async function grantOpeningBalance(app, db, customerId) {
  assertPrivateTestDatabase(db);
  const enrolled = await db.query('SELECT 1 FROM local_phone_test_accounts WHERE customer_id=$1', [
    customerId,
  ]);
  if (enrolled.length !== 1) throw new Error('Opening balance is for enrolled test accounts only');
  const { CustomerFundingService } = require('../src/customer-funding/customer-funding.service');
  const funding = app.get(CustomerFundingService, { strict: false });
  const request = await funding.createRequest({
    customerId,
    amountMinor: OPENING_BALANCE_MINOR,
    currency: 'NGN',
    channel: 'LOCAL_TEST',
    description: 'Opening balance',
    idempotencyKey: openingBalanceKey(customerId),
    principal: REQUESTED_BY,
  });
  if (request.status === 'APPROVED') return { granted: false };
  if (request.status !== 'PENDING') throw new Error('Opening balance request is not approvable');
  try {
    await funding.approve({ fundingRequestId: request.id, principal: APPROVED_BY });
    return { granted: true };
  } catch (error) {
    // A concurrent caller may have approved the same request first.
    if ((await funding.getById(request.id)).status === 'APPROVED') return { granted: false };
    throw error;
  }
}

module.exports = {
  OPENING_BALANCE_MINOR,
  assertPrivateTestDatabase,
  grantOpeningBalance,
  openingBalanceKey,
};
