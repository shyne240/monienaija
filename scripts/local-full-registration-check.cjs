'use strict';
require('ts-node').register({ transpileOnly: true });
require('reflect-metadata');
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { DataSource } = require('typeorm');
const {
  KycRegistrationSessionService,
} = require('../src/kyc-verification/kyc-registration-session.service');
const state = path.join(process.env.LOCALAPPDATA, 'MonieNaija', 'sms-test');
const secret = JSON.parse(fs.readFileSync(path.join(state, 'local-secrets.json'), 'utf8'));
const listFile = path.join(state, 'otp-authorized-phones.json');
const original = fs.readFileSync(listFile, 'utf8');
const phone = '+234800' + String(Math.floor(Math.random() * 10000000)).padStart(7, '0');
const db = new DataSource({
  type: 'postgres',
  host: '127.0.0.1',
  port: 55432,
  username: 'monienaija_sms_test',
  password: secret.databasePassword,
  database: 'monienaija_sms_test_utf8',
  logging: false,
});
async function post(route, body, token) {
  const r = await fetch('http://127.0.0.1:3100/api/v1/' + route, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
(async () => {
  try {
    await db.initialize();
    fs.writeFileSync(listFile, JSON.stringify([...JSON.parse(original), phone]));
    let code;
    const service = new KycRegistrationSessionService(
      db,
      {
        name: 'mocked-otp-transport',
        send: async (r) => {
          code = r.otp.code;
          return { success: true };
        },
      },
      { consume: async () => {} },
    );
    const s = await service.create(phone, '192.0.2.44');
    await service.issueOtp(s.id, s.token, randomUUID(), '192.0.2.44');
    const proof = await service.verifyOtp(s.id, s.token, code, '192.0.2.44');
    if (process.argv.includes('--prepare-browser')) {
      fs.writeFileSync(
        path.join(state, 'registration-browser-fixture.json'),
        JSON.stringify({
          phone,
          session: s,
          authorization: proof.authorization,
          code,
          originalAllowlist: original,
        }),
        { mode: 0o600 },
      );
      console.log('Private browser fixture prepared; mocked OTP transport only.');
      return;
    }
    const body = {
      sessionId: s.id,
      firstName: 'Synthetic',
      lastName: 'Registration',
      dateOfBirth: '1991-01-01',
      passcode: '384729',
      passcodeConfirmation: '384729',
      pin: '6825',
      pinConfirmation: '6825',
    };
    const invalid = await post('customers/registration-sessions/test-complete', body, s.token);
    assert.equal(invalid.status, 401);
    const complete = await post(
      'customers/registration-sessions/test-complete',
      body,
      proof.authorization,
    );
    console.log('Test completion HTTP:', complete.status);
    assert.equal(complete.status, 200);
    const wrong = await post('customers/sessions', { identifier: phone, password: '000000' });
    assert.equal(wrong.status, 401);
    const login = await post('customers/sessions', { identifier: phone, password: body.passcode });
    console.log('Test sign-in HTTP:', login.status);
    assert.equal(login.status, 200);
    assert.ok(login.body.accessToken);
    const headers = { Authorization: 'Bearer ' + login.body.accessToken };
    for (const endpoint of ['customers/me', 'customers/me/dashboard']) {
      const r = await fetch('http://127.0.0.1:3100/api/v1/' + endpoint, { headers });
      console.log(endpoint + ':', r.status);
      assert.equal(r.status, 200);
    }
    const denied = await post('customers/me/transfers', {}, login.body.accessToken);
    assert.equal(denied.status, 403);
    const logout = await post('customers/sessions/logout', {}, login.body.accessToken);
    assert.equal(logout.status, 200);
    const after = await fetch('http://127.0.0.1:3100/api/v1/customers/me', { headers });
    assert.equal(after.status, 401);
    const again = await post('customers/sessions', { identifier: phone, password: body.passcode });
    assert.equal(again.status, 200);
    await post('customers/sessions/logout', {}, again.body.accessToken);
    const repeat = await post(
      'customers/registration-sessions/test-complete',
      body,
      proof.authorization,
    );
    assert.equal(repeat.body.customerId, complete.body.customerId);
    console.log(
      'PASS: verified-phone registration, no passcode bypass, normal sign-in, real profile/Home, logout revocation, re-login persistence, idempotent completion, financial refusal. OTP transport mocked; zero live SMS.',
    );
  } finally {
    if (!process.argv.includes('--prepare-browser')) fs.writeFileSync(listFile, original);
    if (db.isInitialized) await db.destroy();
  }
})().catch((error) => {
  console.error(
    error.name,
    error.code || '',
    'Local full-registration check failed; no secrets printed.',
  );
  process.exitCode = 1;
});
