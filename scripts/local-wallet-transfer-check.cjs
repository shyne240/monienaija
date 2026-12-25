'use strict';
// End-to-end check of simulated wallet transfers against the running local test server.
//
// Enrols two synthetic testers (OTP delivery mocked, zero SMS sent), then uses only the public
// customer API for everything money related. Read-only SQL confirms what the ledger recorded.
// The testers it creates are ordinary local test accounts and are left in place.
require('ts-node').register({ transpileOnly: true });
require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomInt, randomUUID } = require('node:crypto');
const { DataSource } = require('typeorm');
const {
  KycRegistrationSessionService,
} = require('../src/kyc-verification/kyc-registration-session.service');
const { OPENING_BALANCE_MINOR, openingBalanceKey } = require('./local-wallet-sandbox.cjs');

const API = 'http://127.0.0.1:3100/api/v1/';
const state = path.join(process.env.LOCALAPPDATA, 'MonieNaija', 'sms-test');
const secret = JSON.parse(fs.readFileSync(path.join(state, 'local-secrets.json'), 'utf8'));
const listFile = path.join(state, 'otp-authorized-phones.json');
const diagnosticsFile = path.join(state, 'robase-diagnostics.jsonl');
const originalList = fs.readFileSync(listFile, 'utf8');
const providerCalls = () =>
  fs.existsSync(diagnosticsFile) ? fs.readFileSync(diagnosticsFile, 'utf8').length : 0;
const db = new DataSource({
  type: 'postgres',
  host: '127.0.0.1',
  port: 55432,
  username: 'monienaija_sms_test',
  password: secret.databasePassword,
  database: 'monienaija_sms_test_utf8',
  logging: false,
});
const OPENING = BigInt(OPENING_BALANCE_MINOR);
// A fresh documentation-range address per run, so repeat runs do not share the hourly OTP limit.
const SOURCE_IP = `2001:db8::${randomInt(1, 65535).toString(16)}:${randomInt(1, 65535).toString(16)}`;
const PASSCODE = '384729';
const PIN = '6825';

async function call(method, route, { body, token, key } = {}) {
  const response = await fetch(API + route, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    /* Non-JSON bodies are judged by status alone. */
  }
  return { status: response.status, body: parsed };
}
const pass = (message) => console.log('PASS  ' + message);

async function enrol(firstName) {
  const phone = '+234800' + String(randomInt(0, 10_000_000)).padStart(7, '0');
  fs.writeFileSync(
    listFile,
    JSON.stringify([...JSON.parse(fs.readFileSync(listFile, 'utf8')), phone]),
  );
  let code;
  const sessions = new KycRegistrationSessionService(
    db,
    {
      name: 'mocked-otp-transport',
      send: async (request) => {
        code = request.otp.code;
        return { success: true };
      },
    },
    { consume: async () => {} },
  );
  const session = await sessions.create(phone, SOURCE_IP);
  await sessions.issueOtp(session.id, session.token, randomUUID(), SOURCE_IP);
  const proof = await sessions.verifyOtp(session.id, session.token, code, SOURCE_IP);
  const details = {
    sessionId: session.id,
    firstName,
    lastName: 'Tester',
    dateOfBirth: '1991-01-01',
    passcode: PASSCODE,
    passcodeConfirmation: PASSCODE,
    pin: PIN,
    pinConfirmation: PIN,
  };
  const complete = () =>
    call('POST', 'customers/registration-sessions/test-complete', {
      body: details,
      token: proof.authorization,
    });
  const done = await complete();
  assert.equal(done.status, 200, 'registration completes');
  return { name: firstName, phone, customerId: done.body.customerId, complete };
}
async function signIn(tester) {
  const login = await call('POST', 'customers/sessions', {
    body: { identifier: tester.phone, password: PASSCODE },
  });
  assert.equal(login.status, 200, 'sign-in');
  tester.token = login.body.accessToken;
}
async function balance(tester) {
  const dashboard = await call('GET', 'customers/me/dashboard', { token: tester.token });
  assert.equal(dashboard.status, 200);
  tester.walletId = dashboard.body.balance.primary.id;
  tester.number = dashboard.body.receivingIdentity;
  return BigInt(dashboard.body.balance.primary.balanceMinor);
}
const quote = (from, destinationWalletId, amountMinor, key = randomUUID()) =>
  call('POST', 'customers/me/transfer-quotes', {
    token: from.token,
    key,
    body: {
      sourceWalletId: from.walletId,
      destinationWalletId,
      amountMinor: String(amountMinor),
      currency: 'NGN',
    },
  });
const confirm = (from, quoteId, pin = PIN, key = randomUUID()) =>
  call('POST', `customers/me/transfer-quotes/${quoteId}/confirm`, {
    token: from.token,
    key,
    body: { pin },
  });
const history = async (tester) =>
  (await call('GET', 'customers/me/transactions?limit=50', { token: tester.token })).body.items;

async function checkRecipients(a, b) {
  const saved = await call('POST', 'customers/me/beneficiaries', {
    token: a.token,
    body: { beneficiaryIdentifier: b.number, nickname: 'Bola' },
  });
  assert.equal(saved.status, 201);
  const list = async (tester) =>
    (await call('GET', 'customers/me/beneficiaries', { token: tester.token })).body.items;
  assert.ok((await list(a)).some((item) => item.id === saved.body.id));
  assert.ok(!(await list(b)).some((item) => item.id === saved.body.id));
  const foreign = await call('PATCH', 'customers/me/beneficiaries/' + saved.body.id, {
    token: b.token,
    body: { nickname: 'Not yours' },
  });
  assert.equal(foreign.status, 404);
  const renamed = await call('PATCH', 'customers/me/beneficiaries/' + saved.body.id, {
    token: a.token,
    body: { nickname: 'Bola T' },
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.nickname, 'Bola T');
  assert.equal(saved.body.saved, true, 'saving is recorded');
  pass('a recipient can be saved and renamed, and only its owner can see or change it');
}

async function checkBankTransfers(a, b) {
  const banks = await call('GET', 'customers/me/banking/banks', { token: a.token });
  assert.equal(banks.status, 200);
  const bank = (banks.body.items || banks.body).find((item) => item.bankCode === 'LTB001');
  assert.ok(bank, 'simulated bank listed');
  const enquire = (accountNumber) =>
    call('POST', 'customers/me/banking/account-enquiry', {
      token: a.token,
      body: { bankCode: bank.bankCode, accountNumber, walletId: a.walletId },
    });
  const found = await enquire('0123454321');
  assert.equal(found.body.outcome, 'RESOLVED', JSON.stringify(found.body));
  assert.equal((await enquire('0123450000')).body.outcome, 'NOT_FOUND');
  assert.equal((await enquire('0123450001')).body.outcome, 'UNAVAILABLE');
  pass('bank account enquiry tells found, not found and unavailable apart');

  const send = async (accountNumber, amountMinor, pin = PIN, key = randomUUID()) => {
    const recipient = await call('POST', 'customers/me/banking/beneficiaries/bank-accounts', {
      token: a.token,
      body: { bankCode: bank.bankCode, accountNumber, walletId: a.walletId },
    });
    assert.ok(recipient.status < 300, JSON.stringify(recipient.body));
    const commit = () =>
      call('POST', 'customers/me/withdrawal-commitments', {
        token: a.token,
        key,
        body: {
          walletAccountId: a.walletId,
          beneficiaryId: recipient.body.id,
          amountMinor: String(amountMinor),
          currency: 'NGN',
          pin,
        },
      });
    return { recipient: recipient.body, commit };
  };
  const status = async (tester, reference) =>
    call('GET', 'customers/me/banking/transfers/' + reference, { token: tester.token });
  const settled = async (reference) => {
    for (let attempt = 0; attempt < 30; attempt++) {
      const [row] = await db.query(
        `SELECT c.state FROM financial_commitments c
           JOIN banking_outbound_operations o ON o.external_operation_id=c.external_operation_id
          WHERE o.operation_reference=$1`,
        [reference],
      );
      if (row.state !== 'RESERVED') return row.state;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    return 'RESERVED';
  };
  const before = await balance(a);
  const wrong = await send('0123454321', 200_000, '0000');
  assert.equal((await wrong.commit()).status, 401);
  assert.equal(await balance(a), before);

  const good = await send('0123454322', 200_000);
  const first = await good.commit();
  assert.ok(first.status < 300, JSON.stringify(first.body));
  const again = await good.commit();
  assert.equal(again.body.operationReference, first.body.operationReference);
  assert.equal(await settled(first.body.operationReference), 'SETTLED');
  const afterGood = await balance(a);
  assert.ok(before - afterGood >= 200_000n && before - afterGood < 210_000n);
  const seen = await status(a, first.body.operationReference);
  assert.equal(seen.status, 200);
  assert.ok((await status(b, first.body.operationReference)).status >= 400);
  pass('a simulated bank transfer debits once, settles, and is visible only to its sender');

  const bad = await send('0123450002', 150_000);
  const refused = await bad.commit();
  assert.ok(refused.status < 300);
  assert.equal(await settled(refused.body.operationReference), 'RELEASED');
  assert.equal(await balance(a), afterGood);
  pass('a bank refusal returns the money in full');
}

async function checkSupport(a, b) {
  const empty = await call('POST', 'customers/me/support/tickets', {
    token: a.token,
    key: randomUUID(),
    body: { subject: '', category: 'OTHER', description: '' },
  });
  assert.equal(empty.status, 400);
  const key = randomUUID();
  const create = () =>
    call('POST', 'customers/me/support/tickets', {
      token: a.token,
      key,
      body: {
        subject: 'Check my transfer',
        category: 'TRANSFER',
        description: 'Please confirm my transfer to Bola arrived.',
      },
    });
  const created = await create();
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal((await create()).body.id, created.body.id);
  const ticket = 'customers/me/support/tickets/' + created.body.id;
  const mine = await call('GET', 'customers/me/support/tickets', { token: a.token });
  assert.ok(mine.body.items.some((item) => item.id === created.body.id));
  const reply = await call('POST', ticket + '/messages', {
    token: a.token,
    key: randomUUID(),
    body: { body: 'It was the first transfer today.' },
  });
  assert.equal(reply.status, 201);
  for (const [method, route, body] of [
    ['GET', ticket],
    ['GET', ticket + '/messages'],
    ['POST', ticket + '/messages', { body: 'Not my case' }],
  ])
    assert.ok([403, 404].includes((await call(method, route, { token: b.token, body })).status));
  pass('a support case is validated, created once, replied to, and closed to other customers');

  const staff = await staffToken();
  const internal = 'internal/support/tickets/' + created.body.id;
  const answer = await call('POST', internal + '/messages', {
    token: staff,
    key: randomUUID(),
    body: { body: 'We can see it arrived.' },
  });
  assert.equal(answer.status, 201, JSON.stringify(answer.body));
  const note = await call('POST', internal + '/messages', {
    token: staff,
    key: randomUUID(),
    body: { body: 'Staff only note', isInternal: true },
  });
  assert.equal(note.status, 201);
  const resolved = await call('POST', internal + '/resolve', { token: staff, body: {} });
  assert.ok(resolved.status < 300, JSON.stringify(resolved.body));
  await signIn(a);
  const thread = await call('GET', ticket + '/messages', { token: a.token });
  const text = JSON.stringify(thread.body);
  assert.ok(text.includes('We can see it arrived.') && text.includes('first transfer today'));
  assert.ok(!text.includes('Staff only note'));
  assert.equal((await call('GET', ticket, { token: a.token })).body.status, 'RESOLVED');
  pass('staff answer and resolve it; the customer sees the reply but never internal notes');
}

async function checkCredentials(a) {
  const change = (currentPin, newPin) =>
    call('POST', 'customers/me/transaction-pin/change', {
      token: a.token,
      body: { currentPin, newPin },
    });
  assert.ok((await change('0000', '9135')).status >= 400);
  const changed = await change(PIN, '9135');
  assert.ok(changed.status < 300, JSON.stringify(changed.body));
  const recovery = await call('GET', 'customers/credential-recovery/policy');
  assert.equal(recovery.status, 200);
  pass('the transaction PIN changes only with the current PIN');
}

async function staffToken() {
  const staff = fs.readFileSync(path.join(state, 'staff-access.txt'), 'utf8');
  const session = await call('POST', 'internal/a2/workforce/local-admin-sessions', {
    body: {
      email: /Setup login: (\S+)/.exec(staff)[1],
      password: /Password: (\S+)/.exec(staff)[1],
    },
  });
  assert.ok(session.status < 300, 'staff sign-in');
  return session.body.accessToken || session.body.token;
}

(async () => {
  try {
    await db.initialize();
    const providerCallsBefore = providerCalls();

    const a = await enrol('Ada');
    const b = await enrol('Bola');
    await signIn(a);
    await signIn(b);
    assert.equal(await balance(a), OPENING);
    assert.equal(await balance(b), OPENING);
    assert.ok(a.number && b.number && a.number !== b.number);
    pass('two testers register, sign in, and see their account numbers and opening balances');

    await a.complete();
    await signIn(a);
    assert.equal(await balance(a), OPENING);
    const grants = await db.query(
      'SELECT status FROM customer_funding_requests WHERE idempotency_key=$1',
      [openingBalanceKey(a.customerId)],
    );
    assert.deepEqual(grants, [{ status: 'APPROVED' }]);
    pass('repeating registration or sign-in never grants the opening balance again');

    const found = await call(
      'GET',
      `customers/me/transfer-recipient?identifier=${b.number}&currency=NGN`,
      { token: a.token },
    );
    assert.equal(found.status, 200);
    assert.equal(found.body.walletId, b.walletId);
    const unknown = await call(
      'GET',
      'customers/me/transfer-recipient?identifier=0000000000&currency=NGN',
      { token: a.token },
    );
    assert.ok(unknown.status >= 400 && unknown.status < 500);
    const strangerWallet = await quote(a, randomUUID(), 100_000);
    assert.ok(strangerWallet.status >= 400 && strangerWallet.status < 500);
    const toSelf = await quote(a, a.walletId, 100_000);
    assert.ok(toSelf.status >= 400 && toSelf.status < 500);
    pass('a valid recipient resolves; an unknown recipient, unknown wallet and own wallet refuse');

    const notMine = await call('POST', 'customers/me/transfer-quotes', {
      token: b.token,
      key: randomUUID(),
      body: {
        sourceWalletId: a.walletId,
        destinationWalletId: b.walletId,
        amountMinor: '100000',
        currency: 'NGN',
      },
    });
    assert.ok(notMine.status >= 400 && notMine.status < 500);
    assert.equal(await balance(a), OPENING);
    pass("one tester cannot price or move money from the other's wallet");

    const first = await quote(a, b.walletId, 1_500_000);
    assert.equal(first.status, 201);
    const foreignConfirm = await confirm(b, first.body.quoteId);
    assert.ok(foreignConfirm.status >= 400 && foreignConfirm.status < 500);
    const wrongPin = await confirm(a, first.body.quoteId, '0000');
    assert.equal(wrongPin.status, 401);
    assert.equal(await balance(a), OPENING);
    assert.equal(await balance(b), OPENING);
    pass("a wrong PIN, or another customer's confirmation, is refused and moves nothing");

    const key = randomUUID();
    const duplicate = await Promise.all(
      [1, 2, 3].map(() => confirm(a, first.body.quoteId, PIN, key)),
    );
    const repeated = await confirm(a, first.body.quoteId, PIN, key);
    const succeeded = [...duplicate, repeated].filter((result) => result.status === 201);
    assert.ok(succeeded.length >= 1);
    assert.equal(new Set(succeeded.map((result) => result.body.id)).size, 1);
    const reused = await confirm(a, first.body.quoteId, PIN, randomUUID());
    assert.ok(reused.status >= 400 && reused.status < 500);
    const charged = BigInt(first.body.totalDebitMinor);
    assert.equal(await balance(a), OPENING - charged);
    assert.equal(await balance(b), OPENING + 1_500_000n);
    pass('A sends 15,000.00 to B; confirming four times and reusing the quote moves it once');

    const back = await quote(b, a.walletId, 400_000);
    const backDone = await confirm(b, back.body.quoteId);
    assert.equal(backDone.status, 201);
    const finalA = OPENING - charged + 400_000n;
    const finalB = OPENING + 1_500_000n - BigInt(back.body.totalDebitMinor);
    assert.equal(await balance(a), finalA);
    assert.equal(await balance(b), finalB);
    pass('B sends 4,000.00 back to A');

    const tooMuch = await quote(a, b.walletId, finalA + 1n);
    let refusal = tooMuch;
    if (tooMuch.status === 201) refusal = await confirm(a, tooMuch.body.quoteId);
    assert.ok(refusal.status >= 400 && refusal.status < 500);
    assert.equal(await balance(a), finalA);
    assert.equal(await balance(b), finalB);
    pass('more than the available balance is refused and moves nothing');

    for (const tester of [a, b]) {
      await call('POST', 'customers/sessions/logout', { token: tester.token, body: {} });
      const revoked = await call('GET', 'customers/me/dashboard', { token: tester.token });
      assert.equal(revoked.status, 401);
      await signIn(tester);
    }
    assert.equal(await balance(a), finalA);
    assert.equal(await balance(b), finalB);
    const transferId = succeeded[0].body.id;
    const seenByA = (await history(a)).find((item) => item.id === transferId);
    const seenByB = (await history(b)).find((item) => item.id === transferId);
    assert.equal(seenByA.direction, 'SENT');
    assert.equal(seenByB.direction, 'RECEIVED');
    assert.equal(seenByA.amountMinor, '1500000');
    assert.equal(seenByB.amountMinor, '1500000');
    for (const tester of [a, b]) {
      const receipt = await call('GET', `customers/me/transactions/${transferId}`, {
        token: tester.token,
      });
      assert.equal(receipt.status, 200);
    }
    pass('balances, histories and receipts agree on both sides after signing out and in again');

    for (const [route, body] of [
      ['customers/me/transfers', {}],
      ['customers/me/kyc/verification', {}],
      ['deposits', {}],
      ['withdrawals', {}],
      [`internal/customers/${a.customerId}/funding-requests`, { amountMinor: '1' }],
    ]) {
      const blocked = await call('POST', route, { token: a.token, body });
      assert.equal(blocked.status, 403, route);
    }
    pass('identity, deposit, funding and direct money routes stay blocked');

    await checkRecipients(a, b);
    await checkBankTransfers(a, b);
    await checkSupport(a, b);
    await checkCredentials(a);

    const unbalanced = await db.query(
      `SELECT journal_id FROM ledger_lines GROUP BY journal_id
        HAVING sum(CASE direction WHEN 'DEBIT' THEN amount_minor ELSE -amount_minor END) <> 0`,
    );
    assert.equal(unbalanced.length, 0);
    const [{ count: otherBanks }] = await db.query(
      `SELECT count(*)::int AS count FROM banking_outbound_operations
        WHERE provider_key<>'LOCAL_SANDBOX_BANK'`,
    );
    assert.equal(otherBanks, 0);
    assert.equal(providerCalls(), providerCallsBefore);
    pass('every ledger journal balances; no real bank, payment or SMS provider was contacted');

    const staffHistory = await call('GET', 'internal/admin/transaction-history?limit=50', {
      token: await staffToken(),
    });
    assert.equal(staffHistory.status, 200, 'staff history');
    const rows = staffHistory.body.items || staffHistory.body.data;
    assert.ok(rows.some((row) => row.id === transferId && row.type === 'WALLET_TRANSFER'));
    assert.ok(rows.some((row) => row.type === 'CUSTOMER_FUNDING'));
    pass('staff see the transfers and opening balances in transaction history');
    console.log('\nAll simulated wallet-transfer checks passed.');
  } finally {
    fs.writeFileSync(listFile, originalList);
    if (db.isInitialized) await db.destroy();
  }
})().catch((error) => {
  console.error(
    'FAIL  ' +
      (process.env.DEBUG_CHECK
        ? error.stack
        : error.code === 'ERR_ASSERTION'
          ? error.message
          : error.name),
  );
  process.exitCode = 1;
});
