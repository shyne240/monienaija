'use strict';
// Explicit local-test orchestration. This file is never imported by AppModule.
// Test identity evidence is confined to the named private workstation database.
const { createHash, randomUUID, randomBytes, pbkdf2Sync } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { assertPrivateTestDatabase, grantOpeningBalance } = require('./local-wallet-sandbox.cjs');

// Test identity evidence expires like the real thing. Enrolled accounts are re-attested while the
// server runs, so a tester is not locked out of transfers by a server left on for days.
const ELIGIBILITY = { assessmentValidForSeconds: 7 * 86400, assessedBy: 'LOCAL_PHONE_TEST_ONLY' };
const ELIGIBILITY_REFRESH_MS = 5 * 60 * 1000;

function passwordHash(value) {
  const salt = randomBytes(16);
  return [
    'PBKDF2',
    'sha256',
    '310000',
    salt.toString('base64url'),
    pbkdf2Sync(value, salt, 310000, 32, 'sha256').toString('base64url'),
  ].join('$');
}
async function installLocalPhoneRegistration(app, db, evidence) {
  assertPrivateTestDatabase(db);
  const { makeCustomerFinanciallyEligible } = require('../test/support/kyc-test-fixtures');
  const { WalletService } = require('../src/wallet/wallet.service');
  const wallets = app.get(WalletService);
  await db.query(
    'CREATE TABLE IF NOT EXISTS local_phone_test_accounts (session_id uuid PRIMARY KEY,customer_id uuid UNIQUE NOT NULL REFERENCES customers(id),ready boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now())',
  );
  const {
    CustomerTierDefaultClassService,
  } = require('../src/customer-class/customer-tier-default-class.service');
  const {
    CustomerClassAssignmentService,
  } = require('../src/customer-class/customer-class-assignment.service');
  const tierDefaults = app.get(CustomerTierDefaultClassService, { strict: false });
  const classes = app.get(CustomerClassAssignmentService, { strict: false });
  // The starting class for each KYC level ships waiting for approval, so in a fresh test copy
  // nobody would inherit one. This accepts them as shipped, once. A row staff have touched in
  // Admin Web (version above 1) is left alone.
  await db.query(
    `UPDATE customer_tier_default_classes
        SET status='APPROVED', approved_at=now(), approved_by='LOCAL_PHONE_TEST_ONLY',
            updated_by='LOCAL_PHONE_TEST_ONLY', version=version+1, updated_at=now()
      WHERE status='PENDING_APPROVAL' AND version=1 AND created_by LIKE 'MIGRATION_%'`,
  );
  // Test registration skips the real activation step, which is where a customer inherits the class
  // of their KYC level. This does the same thing with the same services. A class already given,
  // by staff or by an earlier start, is never replaced.
  const inheritClass = (customerId) =>
    db.transaction(async (manager) => {
      const [customer] = await manager.query(
        `SELECT c.kyc_level FROM customers c WHERE c.id=$1 AND NOT EXISTS (
           SELECT 1 FROM customer_class_assignments a
            WHERE a.customer_id=c.id AND a.is_active AND a.deleted_at IS NULL)`,
        [customerId],
      );
      const starting =
        customer && (await tierDefaults.getApprovedDefaultForTier(manager, customer.kyc_level));
      if (starting)
        await classes.assignInManager(manager, {
          customerId,
          classId: starting.classId,
          source: 'TIER_DEFAULT',
          reason: `Class for KYC ${customer.kyc_level.replace('_', ' ').toLowerCase()}`,
          actor: 'LOCAL_PHONE_TEST_ONLY',
        });
    });
  // Eligibility, class, wallet and opening balance are each idempotent, so this is safe to repeat.
  const prepareAccount = async (customerId) => {
    await makeCustomerFinanciallyEligible(db, customerId, evidence, ELIGIBILITY);
    await inheritClass(customerId);
    await wallets.createWallet({
      customerId,
      currency: 'NGN',
      idempotencyKey: 'local-phone-test-' + customerId,
    });
    await grantOpeningBalance(app, db, customerId);
  };
  const enrolled = () =>
    db.query(
      "SELECT a.customer_id FROM local_phone_test_accounts a JOIN customers c ON c.id=a.customer_id WHERE a.ready AND c.status='ACTIVE' AND c.deleted_at IS NULL",
    );
  // Ledger and funding services finish their own setup in onModuleInit, before the first request.
  const prepareEnrolledAccounts = async () => {
    for (const row of await enrolled()) await prepareAccount(row.customer_id);
  };

  const server = app.getHttpAdapter().getInstance();
  // The production authentication service accepts its ordinary identifiers. This
  // test adapter resolves only locally registered test phone numbers.
  server.addHook('preValidation', async (req) => {
    if (
      req.method !== 'POST' ||
      req.url.split('?')[0] !== '/api/v1/customers/sessions' ||
      !req.body ||
      typeof req.body.identifier !== 'string'
    )
      return;
    const { normalizeNigerianPhone } = require('../src/customer-registration/phone-normalization');
    let phone;
    try {
      phone = normalizeNigerianPhone(req.body.identifier).canonical;
    } catch {
      return;
    }
    const rows = await db.query(
      "SELECT a.customer_id FROM local_phone_test_accounts a JOIN customer_contact_methods c ON c.customer_id=a.customer_id WHERE a.ready AND c.type='PHONE' AND c.normalized_value=$1 AND c.deleted_at IS NULL",
      [phone],
    );
    if (rows.length === 1) req.body.identifier = rows[0].customer_id;
  });
  server.post('/api/v1/customers/registration-sessions/test-complete', async (req, reply) => {
    const b = req.body || {};
    if (
      !/^[a-f0-9-]{36}$/i.test(b.sessionId || '') ||
      !/^Bearer [A-Za-z0-9_-]{43}$/.test(req.headers.authorization || '') ||
      typeof b.firstName !== 'string' ||
      !b.firstName.trim() ||
      b.firstName.length > 100 ||
      typeof b.lastName !== 'string' ||
      !b.lastName.trim() ||
      b.lastName.length > 100 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(b.dateOfBirth || '') ||
      !/^\d{6}$/.test(b.passcode || '') ||
      b.passcode !== b.passcodeConfirmation ||
      !/^\d{4}$/.test(b.pin || '') ||
      b.pin !== b.pinConfirmation ||
      (b.email !== undefined &&
        (typeof b.email !== 'string' ||
          b.email.length > 254 ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email.trim())))
    )
      return reply.code(400).send({ message: 'Check the test registration details.' });
    const birthday = new Date(b.dateOfBirth + 'T00:00:00Z');
    if (
      !Number.isFinite(birthday.getTime()) ||
      birthday.toISOString().slice(0, 10) !== b.dateOfBirth ||
      birthday > new Date()
    )
      return reply.code(400).send({ message: 'Check the date of birth.' });
    const runner = db.createQueryRunner();
    await runner.connect();
    try {
      await runner.query('SELECT pg_advisory_lock(hashtext($1))', [
        'local-phone-complete:' + b.sessionId,
      ]);
      const token = req.headers.authorization.slice(7);
      const sessions = await runner.query(
        "SELECT phone FROM kyc_registration_sessions WHERE id=$1 AND authorization_hash=$2 AND status='VERIFIED' AND expires_at>clock_timestamp()",
        [b.sessionId, createHash('sha256').update(token).digest('hex')],
      );
      if (!sessions[0]) return reply.code(401).send({ message: 'Verified test phone required.' });
      let links = await runner.query(
        'SELECT customer_id,ready FROM local_phone_test_accounts WHERE session_id=$1',
        [b.sessionId],
      );
      if (!links[0]) {
        const bound = await runner.query(
          "SELECT id FROM customer_contact_methods WHERE type='PHONE' AND normalized_value=$1 AND deleted_at IS NULL",
          [sessions[0].phone],
        );
        if (bound.length)
          return reply
            .code(409)
            .send({ message: 'This test phone already has an account. Sign in instead.' });
        await runner.startTransaction();
        try {
          const customerId = randomUUID();
          await runner.query(
            "INSERT INTO customers(id,reference,customer_type,status,kyc_level,kyc_status,is_synthetic) VALUES($1,$2,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED',false)",
            [customerId, 'test-' + randomUUID().slice(0, 12)],
          );
          await runner.query(
            'INSERT INTO customer_profiles(customer_id,display_name,first_name,last_name,date_of_birth,is_active) VALUES($1,$2,$3,$4,$5,true)',
            [
              customerId,
              b.firstName.trim() + ' ' + b.lastName.trim(),
              b.firstName.trim(),
              b.lastName.trim(),
              b.dateOfBirth,
            ],
          );
          await runner.query(
            "INSERT INTO customer_contact_methods(customer_id,type,value,normalized_value,is_primary,verified_at) VALUES($1,'PHONE',$2,$2,true,now())",
            [customerId, sessions[0].phone],
          );
          // Kept as given and not yet confirmed. An address another account has is left out, so
          // joining never fails because of an optional field.
          if (b.email)
            await runner.query(
              `INSERT INTO customer_contact_methods(customer_id,type,value,normalized_value,is_primary)
               SELECT $1,'EMAIL',$2::varchar,$2::varchar,true
                WHERE NOT EXISTS (SELECT 1 FROM customer_contact_methods
                       WHERE type='EMAIL' AND normalized_value=$2::varchar AND deleted_at IS NULL)`,
              [customerId, b.email.trim().toLowerCase()],
            );
          await runner.query(
            "INSERT INTO customer_authentication_credentials(id,customer_id,password_hash,hash_algorithm,password_version,status,mobile_otp_required) VALUES($1,$2,$3,'PBKDF2',1,'ACTIVE',false)",
            [randomUUID(), customerId, passwordHash(b.passcode)],
          );
          await runner.query(
            "INSERT INTO customer_transaction_pins(id,customer_id,pin_hash,hash_algorithm,pin_version,last_changed_at) VALUES($1,$2,$3,'PBKDF2',1,now())",
            [randomUUID(), customerId, passwordHash(b.pin)],
          );
          await runner.query(
            'INSERT INTO local_phone_test_accounts(session_id,customer_id) VALUES($1,$2)',
            [b.sessionId, customerId],
          );
          await runner.commitTransaction();
          links = [{ customer_id: customerId, ready: false }];
        } catch (error) {
          await runner.rollbackTransaction();
          throw error;
        }
      }
      const customerId = links[0].customer_id;
      if (!links[0].ready) {
        await prepareAccount(customerId);
        await runner.query('UPDATE local_phone_test_accounts SET ready=true WHERE session_id=$1', [
          b.sessionId,
        ]);
      }
      return {
        customerId,
        testOnly: true,
        identityChecksPerformed: false,
        financialOperationsEnabled: true,
      };
    } catch (error) {
      const driver = error.driverError || error;
      const safeMeta = (value) =>
        typeof value === 'string' && /^[A-Za-z0-9_]{1,100}$/.test(value) ? value : 'unknown';
      fs.writeFileSync(
        path.join(
          process.env.LOCALAPPDATA,
          'MonieNaija',
          'sms-test',
          'registration-diagnostic.json',
        ),
        JSON.stringify({
          code: safeMeta(driver.code),
          constraint: safeMeta(driver.constraint),
          table: safeMeta(driver.table),
          column: safeMeta(driver.column),
        }),
      );
      return reply.code(503).send({
        message:
          'Test registration could not finish. Retry the same request; no live verification was performed.',
      });
    } finally {
      await runner
        .query('SELECT pg_advisory_unlock(hashtext($1))', ['local-phone-complete:' + b.sessionId])
        .catch(() => {});
      await runner.release();
    }
  });
  return {
    prepareEnrolledAccounts,
    startEligibilityRefresh() {
      const timer = setInterval(() => {
        enrolled()
          .then(async (rows) => {
            for (const row of rows)
              await makeCustomerFinanciallyEligible(db, row.customer_id, evidence, ELIGIBILITY);
          })
          .catch(() => console.error('Test eligibility refresh failed; it will be retried.'));
      }, ELIGIBILITY_REFRESH_MS);
      timer.unref();
      return timer;
    },
  };
}
module.exports = { installLocalPhoneRegistration };
