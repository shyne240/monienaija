'use strict';
// Real PostgreSQL challenge lifecycle with a MOCKED Robase transport: never sends SMS.
require('ts-node').register({ transpileOnly: true });
require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { DataSource } = require('typeorm');
const {
  KycRegistrationSessions1785753600107,
} = require('../src/migrations/1785753600107-KycRegistrationSessions');
const {
  KycRegistrationSessionService,
} = require('../src/kyc-verification/kyc-registration-session.service');
const { RobaseNotificationProvider } = require('../src/notification/robase-notification-provider');
const state = path.join(process.env.LOCALAPPDATA, 'MonieNaija', 'sms-test');
const secrets = JSON.parse(fs.readFileSync(path.join(state, 'local-secrets.json'), 'utf8'));
const schema = 'otp_check_' + randomUUID().replace(/-/g, '');
const db = new DataSource({
  type: 'postgres',
  host: '127.0.0.1',
  port: 55432,
  username: 'monienaija_sms_test',
  password: secrets.databasePassword,
  database: 'monienaija_sms_test_utf8',
  extra: { options: '-c search_path=' + schema },
  logging: false,
});
(async () => {
  let created = false;
  try {
    await db.initialize();
    await db.query('CREATE SCHEMA ' + schema);
    created = true;
    const runner = db.createQueryRunner();
    try {
      await new KycRegistrationSessions1785753600107().up(runner);
    } finally {
      await runner.release();
    }
    const calls = [];
    const provider = new RobaseNotificationProvider(
      {
        baseUrl: 'https://api.robase.dev',
        apiKey: 'robe_' + 'a'.repeat(64),
        requestTimeoutMs: 5000,
      },
      async (url, init) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: randomUUID(), status: 'pending' }),
        };
      },
    );
    const limiter = { consume: async () => {} }; // Isolated test; shared limiter covered separately.
    const service = new KycRegistrationSessionService(db, provider, limiter);
    const s = await service.create('08000000001', '192.0.2.1');
    const requestId = randomUUID();
    await service.issueOtp(s.id, s.token, requestId, '192.0.2.1');
    await service.issueOtp(s.id, s.token, requestId, '192.0.2.1');
    assert.equal(calls.length, 1); // Same request never resends.
    assert.equal(calls[0].url, 'https://api.robase.dev/v1/otp/send');
    assert.equal(calls[0].body.ttl_seconds, 300);
    assert.equal(calls[0].body.sender_id, undefined);
    const code = calls[0].body.code;
    const wrong = code === '000000' ? '000001' : '000000';
    await assert.rejects(service.verifyOtp(s.id, s.token, wrong, '192.0.2.1'));
    const stored = await db.query(
      'SELECT code_hash,attempts FROM kyc_registration_otps WHERE session_id=$1',
      [s.id],
    );
    assert.equal(stored[0].attempts, 1);
    assert.notEqual(stored[0].code_hash, code);
    const restarted = new KycRegistrationSessionService(db, provider, limiter);
    assert.ok((await restarted.verifyOtp(s.id, s.token, code, '192.0.2.1')).authorization);
    await assert.rejects(restarted.verifyOtp(s.id, s.token, code, '192.0.2.1'));
    await assert.rejects(service.issueOtp(s.id, s.token, randomUUID(), '192.0.2.1'));
    const second = await service.create('08000000002', '192.0.2.2');
    await service.issueOtp(second.id, second.token, randomUUID(), '192.0.2.2');
    await db.query(
      "UPDATE kyc_registration_otps SET issued_at=clock_timestamp()-interval '10 minutes', expires_at=clock_timestamp()-interval '1 minute' WHERE session_id=$1",
      [second.id],
    );
    await assert.rejects(
      service.verifyOtp(second.id, second.token, calls[1].body.code, '192.0.2.2'),
    );
    console.log(
      'PASS: OTP endpoint, supplied code, 300s expiry, no sender ID, request replay, hashed storage, wrong-code count, restart, single-use and expiry refusal. Real PostgreSQL; mocked transport; zero live SMS.',
    );
  } finally {
    if (created) await db.query('DROP SCHEMA ' + schema + ' CASCADE');
    if (db.isInitialized) await db.destroy();
  }
})().catch(() => {
  console.error('Local OTP lifecycle check failed; no secrets printed.');
  process.exitCode = 1;
});
