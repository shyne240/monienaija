'use strict';
// Retire ONE enrolled test account so its phone can register again from the beginning.
//
//   node scripts/local-reset-test-account.cjs --phone 08012345678
//       Preview only. Shows what would change and the exact command that would do it.
//   node scripts/local-reset-test-account.cjs --phone 08012345678 --confirm RESET-5678
//       Performs the reset.
//
// The ledger is permanent, so nothing is deleted. The old customer is closed, signed out, and
// detached from the phone number; its transfers, receipts and journals stay exactly as posted, and
// whatever simulated balance it held stays with it. The next registration on that phone is a new
// customer, with a new OTP, account number, passcode, PIN and opening balance.
//
// Never touched: other testers, staff accounts, provider configuration, keys, or any balance.
require('ts-node').register({ transpileOnly: true });
require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const { DataSource } = require('typeorm');
const { normalizeNigerianPhone } = require('../src/customer-registration/phone-normalization');
const { AuditEvent } = require('../src/operations/audit-event.entity');
const { AuditService } = require('../src/operations/audit.service');
const { assertPrivateTestDatabase } = require('./local-wallet-sandbox.cjs');

const argument = (name) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
};

(async () => {
  let phone;
  try {
    phone = normalizeNigerianPhone(argument('--phone') || '').canonical;
  } catch {
    throw new Error('Give the test phone to reset, for example: --phone 08012345678');
  }
  const expected = 'RESET-' + phone.slice(-4);
  const confirmation = argument('--confirm');
  if (confirmation !== undefined && confirmation !== expected)
    throw new Error('Confirmation does not match this phone. Nothing was changed.');

  process.env.NODE_ENV = 'test';
  const secret = JSON.parse(
    fs.readFileSync(
      path.join(process.env.LOCALAPPDATA, 'MonieNaija', 'sms-test', 'local-secrets.json'),
      'utf8',
    ),
  );
  const db = new DataSource({
    type: 'postgres',
    host: '127.0.0.1',
    port: 55432,
    username: 'monienaija_sms_test',
    password: secret.databasePassword,
    database: 'monienaija_sms_test_utf8',
    entities: [AuditEvent],
    logging: false,
  });
  assertPrivateTestDatabase(db);
  await db.initialize();
  try {
    await db.transaction(async (manager) => {
      const accounts = await manager.query(
        `SELECT c.id FROM customers c
           JOIN local_phone_test_accounts a ON a.customer_id=c.id
           JOIN customer_contact_methods p ON p.customer_id=c.id
          WHERE p.type='PHONE' AND p.normalized_value=$1 AND p.deleted_at IS NULL
            AND c.deleted_at IS NULL FOR UPDATE OF c, p`,
        [phone],
      );
      if (accounts.length !== 1)
        throw new Error('No enrolled test account uses that phone. Nothing was changed.');
      const customerId = accounts[0].id;
      const [{ transfers }] = await manager.query(
        `SELECT count(*)::int AS transfers FROM transfers
          WHERE source_customer_id=$1 OR destination_customer_id=$1`,
        [customerId],
      );
      console.log(`Test account ending ${phone.slice(-4)}: ${transfers} transfer(s) on record.`);
      if (confirmation === undefined) {
        console.log('Preview only. Nothing was changed. To reset this one account, run:');
        console.log(
          `  node scripts/local-reset-test-account.cjs --phone 0${phone} --confirm ${expected}`,
        );
        return;
      }
      await manager.query(
        `UPDATE authentication_sessions SET status='REVOKED', revoked_at=now()
          WHERE customer_id=$1 AND status='ACTIVE'`,
        [customerId],
      );
      await manager.query(
        `UPDATE kyc_registration_sessions
            SET status='REVOKED', revoked_at=clock_timestamp(),
                pending_token_hash=NULL, authorization_hash=NULL
          WHERE phone=$1 AND status<>'REVOKED'`,
        [phone],
      );
      for (const table of [
        'customer_authentication_credentials',
        'customer_transaction_pins',
        'customer_contact_methods',
      ])
        await manager.query(
          `UPDATE ${table} SET deleted_at=now(), updated_at=now()
            WHERE customer_id=$1 AND deleted_at IS NULL`,
          [customerId],
        );
      await manager.query(
        `UPDATE customers SET status='CLOSED', updated_at=now(), version=version+1 WHERE id=$1`,
        [customerId],
      );
      await manager.query('UPDATE local_phone_test_accounts SET ready=false WHERE customer_id=$1', [
        customerId,
      ]);
      await new AuditService(manager.getRepository(AuditEvent)).record(manager, {
        entityType: 'CUSTOMER',
        entityId: customerId,
        action: 'LOCAL_TEST_ACCOUNT_RETIRED',
        actor: 'local-test-account-reset',
        newValues: { status: 'CLOSED' },
      });
      console.log('Reset complete. This phone can now register again from the beginning.');
    });
  } finally {
    await db.destroy();
  }
})().catch((error) => {
  console.error(error.driverError ? 'Reset failed and was rolled back.' : error.message);
  process.exitCode = 1;
});
