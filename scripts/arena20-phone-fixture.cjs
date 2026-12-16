'use strict';

// Disposable offline fixture only. No endpoint, no provider, no notification or journal posting.
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomInt, randomUUID, pbkdf2Sync } = require('node:crypto');
const { assertConfig, assertNetworkNamespace } = require('./arena20-phone-sandbox.cjs');

async function provisionPhoneFixture({ app, dataSource, kycEvidence }) {
  assertConfig();
  assertNetworkNamespace();
  const tmp = fs.realpathSync(process.env.TMPDIR || '');
  const socket = fs.realpathSync(process.env.DB_HOST || '');
  const cluster = path.dirname(socket);
  if (path.dirname(cluster) !== tmp || !/^arena20-kyc-[A-Za-z0-9]+$/.test(path.basename(cluster)) ||
      !fs.existsSync(path.join(cluster, '.kyc-isolated-disposable-cluster')) ||
      process.env.DB_USER !== 'kyc_synthetic' || !/^kyc_batch2_[a-f0-9]{32}$/.test(process.env.DB_NAME || '') ||
      process.env.PG_TEST_CONFIRM_DISPOSABLE_CLUSTER !== 'yes') {
    throw new Error('disposable fixture provenance check failed');
  }
  const { createGovernedFinancialFixture } = require('../test/support/governed-financial-fixture');
  const fixture = createGovernedFinancialFixture({ app, dataSource, label: 'phone-offline' });
  const institutionId = await fixture.institution('offline');
  const identifier = `mn-${randomBytes(8).toString('hex')}`;
  const password = String(randomInt(100000, 1000000));
  const salt = randomBytes(16);
  const digest = pbkdf2Sync(password, salt, 10000, 32, 'sha256');
  const hash = `PBKDF2$sha256$10000$${salt.toString('base64url')}$${digest.toString('base64url')}`;
  const [customer] = await dataSource.query(
    `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status)
     VALUES ($1,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED') RETURNING id`, [identifier],
  );
  await dataSource.query('INSERT INTO customer_profiles (customer_id, display_name) VALUES ($1,$2)', [customer.id, 'Offline Test Customer']);
  await fixture.makeCustomerEligible(customer.id, kycEvidence, { phone: '8000000000' });
  await fixture.enrolCustomer(customer.id, institutionId);
  const wallet = await fixture.createWallet(customer.id, 'NGN');
  await fixture.attributeWallet(wallet.walletId, institutionId);
  await dataSource.query(
    `INSERT INTO customer_authentication_credentials(id,customer_id,password_hash,hash_algorithm,password_version,status,mobile_otp_required)
     VALUES($1,$2,$3,'PBKDF2',1,'ACTIVE',false)`, [randomUUID(), customer.id, hash],
  );
  const [counts] = await dataSource.query('SELECT (SELECT count(*) FROM ledger_journals)::int AS journals, (SELECT count(*) FROM ledger_lines)::int AS lines');
  if (counts.journals !== 0 || counts.lines !== 0 || await fixture.balanceOf(wallet.ledgerAccountId) !== 0n) {
    throw new Error('fixture must have a zero balance and no journal');
  }
  // Available only to the owning local account for the lifetime of this exact run.
  fs.writeFileSync(path.join(tmp, 'phone-fixture.json'), JSON.stringify({ identifier, password }), { mode: 0o600, flag: 'wx' });
}

module.exports = { provisionPhoneFixture };
