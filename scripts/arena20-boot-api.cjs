#!/usr/bin/env node
'use strict';

/**
 * ARENA 20 — boots the real customer API for the customer-mobile theme walkthrough.
 *
 * Follows the proven isolated-KC suite recipe (scripts/run-isolated-kyc-tests.js and
 * test/batch2-legacy-registration.isolated-pg.test.ts): a disposable, socket-only
 * PostgreSQL cluster owned by the `kyc_synthetic` role, fully migrated from scratch,
 * with the real AppModule in-process, the platform's own TestNotificationProvider (so the
 * customer-registration OTP flow runs for real) and the approved KYC test-evidence seam so
 * wallet provisioning can pass the governed gate on this disposable database.
 *
 * The socket-only cluster is not a stylistic choice: KycRegistrationCompletionService
 * .assertDisposable() refuses synthetic registration completion against anything but a
 * marker-guarded, manifest-described, socket-only cluster as role `kyc_synthetic` serving a
 * `kyc_batch2_<32hex>` database — so this boot replicates that provenance contract exactly.
 *
 * The notification provider additionally mirrors every delivery to
 * /tmp/arena20-notifications.json so a separate capture process can read OTP codes.
 *
 * Run:
 *   node scripts/arena20-boot-api.cjs
 * Environment:
 *   ARENA20_API_PORT (default 3000)
 */
require('ts-node/register/transpile-only');
require('reflect-metadata');

const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { createHmac, pbkdf2Sync, randomBytes, randomUUID } = require('node:crypto');
const EmbeddedPostgres = require('embedded-postgres').default;

// Phone-test mode is isolated test tooling; default capture behavior is unchanged.
const PHONE_MODE = process.env.ARENA20_PHONE_TEST === '1';
if (PHONE_MODE) {
  const { assertConfig, assertNetworkNamespace } = require('./arena20-phone-sandbox.cjs');
  assertConfig();
  assertNetworkNamespace();
}
const API_PORT = Number(process.env.ARENA20_API_PORT || 3000);
// Portable temp location (POSIX + WSL-safe). This file mirrors synthetic OTP deliveries for
// the capture seam: it holds test-only codes/phone numbers, is created mode 600, must never be
// included in diagnostics, and is removed during shutdown.
const NOTIFICATIONS_FILE = path.join(os.tmpdir(), 'arena20-notifications.json');
const ROLE = 'kyc_synthetic';
const MARKER = '.kyc-isolated-disposable-cluster';
const MANIFEST = 'cluster.json';

/** Largest free loopback port guess is unnecessary: we ask the OS and release it immediately. */
function choosePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error('no port assigned'))));
    });
  });
}

async function main() {
  const runDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'arena20-kyc-'));
  const dataDirectory = path.join(runDirectory, 'pgdata');
  const socketDirectory = path.join(runDirectory, 'socket');
  fs.mkdirSync(dataDirectory);
  fs.mkdirSync(socketDirectory);
  fs.writeFileSync(path.join(runDirectory, MARKER), `pid=${process.pid}\n`);
  const port = await choosePort();

  const cluster = new EmbeddedPostgres({
    databaseDir: dataDirectory,
    port,
    user: ROLE,
    password: 'unused-socket-only',
    persistent: false,
    // Socket-only: no TCP listener at all — the provenance contract requires it.
    postgresFlags: ['-c', 'listen_addresses=', '-c', `unix_socket_directories=${socketDirectory}`],
    onLog: (m) => console.log('[pg]', m),
    onError: (m) => console.error('[pg]', m),
  });

  await cluster.initialise();
  // `initdb` writes an hba file that demands a password; socket-only + local trust is what
  // the isolated suites rely on (a pg client cannot present a password over peer auth).
  fs.writeFileSync(
    path.join(dataDirectory, 'pg_hba.conf'),
    [
      '# Arena 20 disposable socket-only cluster (generated).',
      'local   all   all                 trust',
      'host    all   all   127.0.0.1/32  reject',
      'host    all   all   ::1/128       reject',
      '',
    ].join('\n'),
  );
  await cluster.start();

  /*
   * Deterministic teardown (used by the S1 wrapper and manual runs): stop serving, stop the
   * disposable cluster, remove the run directory and the notification capture file. Registered
   * here — immediately after the cluster exists — so a later startup failure still cleans up.
   * The provenance contract and the socket-only cluster flags are untouched.
   */
  let appRef = null;
  let sidecarRef = null;
  let phoneSafetyCheck = null;
  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`ARENA20_SHUTDOWN signal=${signal}`);
    const forced = setTimeout(() => process.exit(0), 8000);
    try {
      if (sidecarRef) {
        try {
          sidecarRef.closeAllConnections?.();
        } catch {}
        await new Promise((resolve) => sidecarRef.close(() => resolve(undefined)));
      }
    } catch {}
    if (PHONE_MODE && phoneSafetyCheck) {
      try {
        const safe = await phoneSafetyCheck();
        console.log(safe ? 'ARENA20_PHONE_SAFETY_OK' : 'ARENA20_PHONE_SAFETY_FAILED');
      } catch {
        console.log('ARENA20_PHONE_SAFETY_FAILED');
      }
    }
    try {
      if (appRef) await appRef.close();
    } catch {}
    let clusterStopped = false;
    try {
      await cluster.stop();
      clusterStopped = true;
    } catch {}
    try {
      // Preserve the owned data directory for the parent to stop/recover if shutdown failed.
      if (!PHONE_MODE || (clusterStopped && !fs.existsSync(path.join(dataDirectory, 'postmaster.pid')))) {
        fs.rmSync(runDirectory, { recursive: true, force: true });
      }
    } catch {}
    try {
      fs.unlinkSync(NOTIFICATIONS_FILE);
    } catch {}
    clearTimeout(forced);
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  fs.writeFileSync(
    path.join(runDirectory, MANIFEST),
    `${JSON.stringify(
      {
        socketDirectory,
        dataDirectory,
        port,
        role: ROLE,
        minimumServerVersion: 16,
        listenAddresses: '',
        createdBy: 'scripts/arena20-boot-api.cjs',
        pid: process.pid,
      },
      null,
      2,
    )}\n`,
  );

  const dbName = `kyc_batch2_${randomUUID().replace(/-/g, '')}`;

  process.env.NODE_ENV = 'test';
  // B01's recovery frame is the self-service form; without this the policy fails closed onto the
  // "not available" state and the phone step can never be shown.
  process.env.CUSTOMER_CREDENTIAL_RECOVERY_ENABLED = 'true';
  process.env.LOG_LEVEL = process.env.LOG_LEVEL || 'silent';
  process.env.DB_HOST = socketDirectory;
  process.env.DB_PORT = String(port);
  process.env.DB_NAME = dbName;
  process.env.DB_USER = ROLE;
  process.env.DB_PASSWORD = 'unused-socket-only';
  process.env.DB_SSL = 'false';
  process.env.DB_SSL_REJECT_UNAUTHORIZED = 'false';
  process.env.PG_TEST_CONFIRM_DISPOSABLE_CLUSTER = 'yes';
  process.env.PG_TEST_RUN_ID = `arena20${Date.now().toString(36)}`;
  process.env.NOTIFICATION_WORKER_ENABLED = 'false';
  process.env.CASH_TO_CASH_EXPIRY_WORKER_ENABLED = 'false';
  process.env.LOCAL_DEV_SEED_CONFIRM = 'disposable-local-database';

  // Admin-create the suite database, then run the full real migration chain — the exact
  // recipe from test/batch2-legacy-registration.isolated-pg.test.ts.
  const { DataSource } = require('typeorm');
  const admin = new DataSource({
    type: 'postgres',
    host: socketDirectory,
    port,
    username: ROLE,
    password: 'unused-socket-only',
    database: 'postgres',
    synchronize: false,
    migrationsRun: false,
    entities: [],
    migrations: [],
  });
  await admin.initialize();
  await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.destroy();

  const dataSource = new DataSource({
    type: 'postgres',
    host: socketDirectory,
    port,
    username: ROLE,
    password: 'unused-socket-only',
    database: dbName,
    synchronize: false,
    migrationsRun: false,
    migrationsTableName: 'typeorm_migrations',
    entities: [path.join(__dirname, '../src/**/*.entity.ts')],
    migrations: [path.join(__dirname, '../src/migrations/*.ts')],
  });
  await dataSource.initialize();
  await dataSource.runMigrations({ transaction: 'all' });

  const { Test } = require('@nestjs/testing');
  const { ValidationPipe } = require('@nestjs/common');
  const { FastifyAdapter } = require('@nestjs/platform-fastify');
  const { AppModule } = require('../src/app.module');
  const {
    createTestEvidenceReader,
    overrideTrustedEvidenceReader,
  } = require('../test/support/kyc-test-evidence-reader');
  const { NOTIFICATION_PROVIDER_TOKEN } = require('../src/notification/notification.constants');
  const {
    TestNotificationProvider,
  } = require('../src/notification/notification-provider.interface');

  class FileMirrorNotificationProvider extends TestNotificationProvider {
    async send(request) {
      if (PHONE_MODE) {
        this.phoneAttempts = (this.phoneAttempts || 0) + 1;
        throw new Error('Notifications are unavailable in the read-only phone test');
      }
      const result = await super.send(request);
      try {
        const existing = JSON.parse(fs.readFileSync(NOTIFICATIONS_FILE, 'utf8'));
        existing.push({
          destination: request.destination,
          message: request.message,
          at: new Date().toISOString(),
        });
        fs.writeFileSync(NOTIFICATIONS_FILE, JSON.stringify(existing, null, 2));
      } catch {
        fs.writeFileSync(
          NOTIFICATIONS_FILE,
          JSON.stringify(
            [
              {
                destination: request.destination,
                message: request.message,
                at: new Date().toISOString(),
              },
            ],
            null,
            2,
          ),
          { mode: 0o600 },
        );
      }
      return result;
    }
  }

  const smsProvider = new FileMirrorNotificationProvider();
  const kycEvidence = createTestEvidenceReader({ mode: 'ELIGIBLE' });
  /*
   * The governed fixture (institutions, enrolments, wallets, maker/checker) authenticates its
   * own MFA principals through A2WorkforceSessionService.establish — but the runtime guard
   * refuses WORKFORCE_SESSION routes unless the workforce config is enabled. Enabling it via
   * DI override (the batch-2a E2E recipe) keeps the env's validated configuration untouched;
   * session validation reads real session rows, never OIDC.
   */
  const { A2_WORKFORCE_CONFIG } = require('../src/authorization/workforce-oidc.service');
  const workforceConfig = {
    enabled: true,
    environment: 'test',
    oidcIssuer: 'http://127.0.0.1:9/issuer',
    oidcJwksUri: 'http://127.0.0.1:9/jwks',
    oidcAudience: 'arena20-capture',
    oidcClientId: 'arena20-capture',
    internalAudience: 'workforce-admin',
    sessionTtlSeconds: 900,
    mfaFreshnessSeconds: 300,
    oidcJwksCacheSeconds: 60,
    oidcJwksMaxStalenessSeconds: 300,
    bootstrapEnabled: false,
    bootstrapIssuer: '',
    bootstrapAudience: '',
    bootstrapKeys: [],
    bootstrapFinanceAdminScopes: [],
    recoveryEnabled: false,
    recoveryAudience: '',
    recoveryKeys: [],
    // Legacy scope-compatibility vocabulary: the governed fixture's maker/checker principals
    // resolve scope strings (privileged:execute, finance:*) from these entries — without them
    // the fixture's checker cannot consume its own approved lifecycle change.
    roles: [
      'SUPER_ADMIN',
      'FINANCE_PREPARER',
      'FINANCE_CONTROLLER',
      'FINANCE_AUDITOR',
      'ADMINISTRATOR',
    ].map((roleKey) => ({
      roleKey,
      displayName: roleKey,
      description: 'Arena 20 capture fixture role.',
      enabled: true,
      scopes:
        roleKey === 'FINANCE_PREPARER'
          ? ['finance:prepare', 'privileged:request']
          : roleKey === 'FINANCE_AUDITOR'
            ? ['finance:view']
            : ['privileged:execute', 'privileged:request', 'privileged:approve'],
      applicableActions: [],
      mfaRequired: true,
      approvalCapability: roleKey === 'FINANCE_CONTROLLER' || roleKey === 'SUPER_ADMIN',
      makerEligible: roleKey !== 'FINANCE_AUDITOR',
      checkerEligible: roleKey === 'FINANCE_CONTROLLER' || roleKey === 'SUPER_ADMIN',
      administrativeCapability: roleKey === 'SUPER_ADMIN' || roleKey === 'ADMINISTRATOR',
    })),
    makerCheckerRules: [],
    rateLimits: [
      'workforce-authentication',
      'workforce-bootstrap',
      'finance-role-administration',
      'privileged-approval',
    ].map((category) => ({ category, capacity: 100, refillRatePerSecond: 100, enabled: true })),
    trustedProxyAddresses: ['127.0.0.1'],
  };
  const builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DataSource)
    .useValue(dataSource)
    .overrideProvider(A2_WORKFORCE_CONFIG)
    .useValue(workforceConfig)
    .overrideProvider(NOTIFICATION_PROVIDER_TOKEN)
    .useValue(smsProvider);
  const mod = await overrideTrustedEvidenceReader(builder, kycEvidence).compile();
  const app = mod.createNestApplication(new FastifyAdapter());
  appRef = app;
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }),
  );
  // The Expo web origin talks to this API directly from the capture browser.
  app.enableCors({
    origin: ['http://localhost:8081', 'http://127.0.0.1:8081'],
    credentials: false,
  });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  if (PHONE_MODE) {
    // Test-only fixture uses accepted governance helpers; no sidecar, provider or journal.
    const { LedgerService } = require('../src/ledger/ledger.service');
    const ledger = mod.get(LedgerService);
    let journalAttempts = 0;
    ledger.postJournal = async () => { journalAttempts++; throw new Error('Journal posting is disabled in the phone test'); };
    await app.listen({ port: API_PORT, host: '127.0.0.1' });
    const { provisionPhoneFixture } = require('./arena20-phone-fixture.cjs');
    await provisionPhoneFixture({ app, dataSource, kycEvidence });
    if (journalAttempts || smsProvider.phoneAttempts) throw new Error('Fixture attempted a prohibited operation');
    phoneSafetyCheck = async () => {
      const [counts] = await dataSource.query('SELECT (SELECT count(*) FROM ledger_journals)::int AS journals, (SELECT count(*) FROM ledger_lines)::int AS lines');
      return !journalAttempts && !smsProvider.phoneAttempts && counts.journals === 0 && counts.lines === 0;
    };
    console.log('ARENA20_PHONE_API_READY');
    return;
  }

  /*
   * Route BVN/NIN verification to the test-only SYNTHETIC provider through the platform's own
   * maker/checker governance path (never by inserting APPROVED rows — the protected-authority
   * triggers require a real approved proposal). Without this, registration's synthetic step
   * fails with DISABLED because the default configuration has null routes.
   */
  const {
    KycProviderGovernanceService,
  } = require('../src/kyc-verification/kyc-provider-governance.service');
  const governance = mod.get(KycProviderGovernanceService, { strict: false });
  const maker = {
    type: 'PRIVILEGED',
    principalId: 'arena20-boot-maker',
    sessionId: randomUUID(),
    roles: ['SUPER_ADMIN'],
    scopes: ['kyc.provider.view', 'kyc.provider.propose', 'kyc.policy.propose'],
    customerAccess: 'NONE',
    assuranceLevel: 'MFA',
  };
  const checker = {
    type: 'OPERATOR',
    principalId: 'arena20-boot-checker',
    sessionId: randomUUID(),
    roles: ['COMPLIANCE'],
    scopes: ['kyc.provider.view', 'kyc.provider.approve', 'kyc.policy.approve'],
    customerAccess: 'NONE',
    assuranceLevel: 'MFA',
  };
  const current = await governance.view(maker);
  if (current.configuration?.routes?.BVN?.primary !== 'SYNTHETIC') {
    const proposal = await governance.propose(maker, {
      requestId: randomUUID(),
      expectedVersion: current.version,
      configuration: {
        providers: {
          MONNIFY: { enabled: false, capabilities: [] },
          DOJAH: { enabled: false, capabilities: [] },
          PREMBLY: { enabled: false, capabilities: [] },
          SYNTHETIC: { enabled: true, capabilities: ['BVN', 'NIN'] },
        },
        routes: {
          BVN: { primary: 'SYNTHETIC', fallback: null },
          NIN: { primary: 'SYNTHETIC', fallback: null },
          ADDRESS_VERIFICATION: { primary: null, fallback: null },
          ENHANCED_DUE_DILIGENCE: { primary: null, fallback: null },
        },
      },
      reason: current.version === 0 ? 'INITIAL_SETUP' : 'ROUTING_CHANGE',
    });
    const decided = await governance.decide(checker, proposal.id, true);
    console.log(`ARENA20_SYNTHETIC_KYC_ROUTES version=${decided.version}`);
  }

  // Loopback only: the S1/test API is never exposed beyond this machine.
  await app.listen({ port: API_PORT, host: '127.0.0.1' });
  fs.writeFileSync(NOTIFICATIONS_FILE, '[]', { mode: 0o600 });
  fs.chmodSync(NOTIFICATIONS_FILE, 0o600);

  /*
   * Synthetic funding sidecar (loopback only): posts a real balanced journal through the
   * platform's own LedgerService so a disposable customer can hold a balance for the
   * walkthrough. This is capture tooling outside the app — no product code is bypassed.
   */
  const { createGovernedFinancialFixture } = require('../test/support/governed-financial-fixture');
  const { LedgerService } = require('../src/ledger/ledger.service');
  const { LedgerEntryDirection } = require('../src/ledger/ledger.enums');
  const {
    CustomerTransactionPinService,
  } = require('../src/customer/customer-transaction-pin.service');
  const fixture = createGovernedFinancialFixture({ app, dataSource, label: 'arena20' });
  const ledgerService = mod.get(LedgerService);
  const settlementCache = new Map();

  /*
   * Provision a financially real customer for the walkthrough — the exact recipe from
   * scripts/wallet-statement-acceptance.cjs: an ACTIVE, KYC-APPROVED customer (never
   * synthetic — `authenticate` refuses synthetic credentials by design), one verified
   * primary phone, governed eligibility + enrolment, a governed NGN wallet with
   * institution attribution, plus a PBKDF2 login passcode and transaction PIN.
   * UI registration alone can only produce onboarding-only synthetic customers, so the
   * capture logins go through this endpoint while every screen they open stays real.
   */
  function hashPassword(value) {
    const salt = randomBytes(16);
    const derived = pbkdf2Sync(value, salt, 10000, 32, 'sha256');
    return `PBKDF2$sha256$10000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
  }
  const provision = async ({ phone, displayName, passcode, pin, reference }) => {
    const canonical = String(phone).replace(/^0/, '');
    const e164 = `+234${canonical}`;
    const institutionId = await fixture.institution('own');
    const customerId = (
      await dataSource.query(
        `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status)
         VALUES ($1,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED') RETURNING id`,
        [reference],
      )
    )[0].id;
    await dataSource.query(
      'INSERT INTO customer_profiles (customer_id, display_name) VALUES ($1,$2)',
      [customerId, displayName],
    );
    await dataSource.query(
      `INSERT INTO customer_contact_methods (customer_id, type, value, normalized_value, is_primary, verified_at)
       VALUES ($1,'PHONE',$2,$3,true,clock_timestamp())`,
      [customerId, e164, canonical],
    );
    await fixture.makeCustomerEligible(customerId, kycEvidence);
    await fixture.enrolCustomer(customerId, institutionId);
    const wallet = await fixture.createWallet(customerId, 'NGN');
    await fixture.attributeWallet(wallet.walletId, institutionId);
    await dataSource.query(
      `INSERT INTO customer_authentication_credentials(id,customer_id,password_hash,hash_algorithm,password_version,status,mobile_otp_required)
       VALUES($1,$2,$3,'PBKDF2',1,'ACTIVE',false)`,
      [randomUUID(), customerId, hashPassword(String(passcode))],
    );
    await mod.get(CustomerTransactionPinService).setTransactionPin(customerId, {
      pinHash: hashPassword(String(pin)),
      hashAlgorithm: 'PBKDF2',
      pinVersion: 1,
      actor: customerId,
    });
    return { customerId, walletId: wallet.walletId, reference };
  };
  const fundWallet = async (walletId, amountMinor) => {
    const rows = await dataSource.query(
      'SELECT id, institution_id, ledger_account_id FROM wallet_accounts WHERE id = $1',
      [walletId],
    );
    const wallet = rows[0];
    if (!wallet) throw new Error('wallet not found');
    if (!wallet.institution_id) throw new Error('wallet has no institution attribution');
    let settlement = settlementCache.get(wallet.institution_id);
    if (!settlement) {
      settlement = await fixture.openInstitutionSettlementAccount(wallet.institution_id, {
        purpose: 'SETTLEMENT',
        currency: 'NGN',
        code: `ARENA20-SETTLE-${randomUUID().slice(0, 8).toUpperCase()}`,
        name: 'Arena 20 walkthrough settlement',
      });
      settlementCache.set(wallet.institution_id, settlement);
    }
    await ledgerService.postJournal({
      idempotencyKey: `arena20-fund-${randomUUID()}`,
      currency: 'NGN',
      accountingUnit: 'CUSTOMER_FUNDS',
      reference: 'ARENA20-FUND',
      description: 'Synthetic walkthrough funding',
      metadata: { institutionId: wallet.institution_id, canonicalService: 'CASH_IN' },
      lines: [
        { accountId: settlement, amountMinor, direction: LedgerEntryDirection.DEBIT },
        {
          accountId: wallet.ledger_account_id,
          amountMinor,
          direction: LedgerEntryDirection.CREDIT,
        },
      ],
    });
  };
  /**
   * DISPOSABLE-DB ACCEPTANCE FIXTURE (labeled) — same class as /provision and /fund.
   *
   * Fresh databases ship an EMPTY governed `banks` directory (no writer exists in this repo),
   * so the bank picker and automatic account-name enquiry cannot be exercised at all without
   * one directory row. This inserts exactly ONE ACTIVE/NIP fixture bank — and optionally ONE
   * saved BANK_ACCOUNT recipient for a customer — into THIS throwaway cluster only.
   *
   * What it is NOT: not provider evidence, not a successful enquiry, not a governed production
   * directory row, not an activation/config/consent/route payload. The enquiry path still has
   * no usable provider, so every account-enquiry in this environment honestly returns
   * outcome=UNAVAILABLE regardless of this fixture.
   */
  const seedBankingFixture = async ({ customerId, accountNumber, accountName } = {}) => {
    const bankCode = 'ARENA01';
    await dataSource.query(
      `INSERT INTO banks (bank_code, bank_name, short_name, nip_supported, status)
       VALUES ($1, 'Arena Fixture Bank', 'Fixture', true, 'ACTIVE')
       ON CONFLICT (bank_code) DO NOTHING`,
      [bankCode],
    );
    let beneficiaryId = null;
    if (customerId) {
      const number = String(accountNumber || '0123456789');
      const name = String(accountName || 'Fixture Saved Recipient');
      const rows = await dataSource.query(
        `INSERT INTO customer_beneficiaries
           (customer_id, beneficiary_type, display_name, reference,
            destination_identifier, normalized_destination_identifier,
            destination_name, destination_institution, status, verified, saved_at, version)
         VALUES ($1, 'BANK_ACCOUNT', $2, $3, $4, $4, $2, $5, 'ACTIVE', true, clock_timestamp(), 1)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [
          customerId,
          name,
          `arena20.fixture.${randomUUID().slice(0, 8)}`,
          number,
          bankCode,
        ],
      );
      beneficiaryId = rows[0]?.id ?? null;
    }
    return {
      ok: true,
      fixture: 'banking-directory',
      bankCode,
      bankName: 'Arena Fixture Bank',
      beneficiaryId,
      note: 'labeled disposable-DB fixture — not provider evidence, not a governed production row',
    };
  };
  /**
   * Marks a customer's live credential as workforce-issued temporary (rotationRequired) with a
   * known plaintext, so the B01 first-login rotation screen can be walked and captured. The
   * credential row mirrors what AdminCustomerCredentialsController issues — hash only, bounded
   * expiry, failed counters cleared.
   */
  const rotateCredential = async ({ customerId, tempPassword }) => {
    const rows = await dataSource.query(
      `UPDATE customer_authentication_credentials
          SET password_hash = $1,
              rotation_required = true,
              password_expires_at = clock_timestamp() + interval '72 hours',
              password_changed_at = clock_timestamp(),
              failed_authentication_count = 0,
              account_locked = false
        WHERE customer_id = $2 AND status = 'ACTIVE' AND deleted_at IS NULL
        RETURNING id`,
      [hashPassword(String(tempPassword)), String(customerId)],
    );
    if (!rows.length) throw new Error('active credential not found for customer');
    return { ok: true, credentialId: rows[0].id };
  };
  /*
   * Capture tooling (outside the product): mint a real workforce session exactly the way the
   * staff-claim integration journey does (an interim role assignment row + the platform's own
   * A2WorkforceSessionService.establish with MFA claims), so the ordinary staff HTTP endpoints
   * can create a claimable customer for the N07 browser capture. No product code is bypassed:
   * every subsequent call is a normal authenticated API request.
   */
  const { A2FinanceRoleAssignment } = require('../src/authorization/workforce-authentication.entity');
  const { A2WorkforceSessionService } = require('../src/authorization/workforce-session.service');
  const staffToken = async (roleKey, label) => {
    const principalId = `arena20:${label}:${randomUUID()}`.slice(0, 160);
    const now = new Date();
    await dataSource.getRepository(A2FinanceRoleAssignment).save({
      id: randomUUID(),
      assignmentReference: `arena20:${randomUUID()}`,
      assignmentVersion: 1,
      principalId,
      roleKey,
      scopes: [],
      status: 'ACTIVE',
      initiatedScope: 'SUPER_ADMIN_SCOPE',
      interim: true,
      effectiveFrom: new Date(now.getTime() - 60_000),
      effectiveTo: new Date(now.getTime() + 3_600_000),
      assignedBy: 'arena20-capture',
      assignedAt: now,
      revokedBy: null,
      revokedAt: null,
      bootstrapReference: null,
      approvalIds: [],
      auditReferences: [],
    });
    const sessions = mod.get(A2WorkforceSessionService, { strict: false });
    const established = await sessions.establish({
      issuer: 'https://local-dev-identity.monienaija.invalid',
      subject: principalId,
      principalId,
      audience: ['workforce-admin'],
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
      authenticatedAt: now.toISOString(),
      assuranceLevel: 'MFA',
      amr: ['pwd', 'otp'],
      acr: null,
      signingKeyId: 'arena20-capture-key',
    });
    return { token: established.accessToken, principalId, roleKey };
  };
  const apiCall = async (method, path, token, body) => {
    const res = await fetch(`http://127.0.0.1:${API_PORT}/api/v1${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    if (!res.ok) {
      throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
    }
    return json;
  };
  const lastOtpFor = (phone) => {
    const entries = JSON.parse(fs.readFileSync(NOTIFICATIONS_FILE, 'utf8'));
    const digits = String(phone).replace(/\D/g, '');
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      const dest = String(entry.destination || '').replace(/\D/g, '');
      if (dest.endsWith(digits.slice(-10)) || dest === digits) {
        const match = /code is (\d{6})/.exec(entry.message || '');
        if (match) return match[1];
      }
    }
    throw new Error(`no OTP code found in notifications for ${phone}`);
  };
  /*
   * Mirrors test/v1-staff-account-claim-journey's registerDraftCustomerByStaff + verifyBvn over
   * the real HTTP API (staff tokens above), producing a customer that is ready for the mobile
   * CLAIM journey: profile + verified phone + address + verified BVN evidence + approved Level 1
   * KYC + ACTIVE status, with no credentials and no wallet.
   */
  let staffEnvReady = false;
  /*
   * One-time staff-journey environment: the activation commercial fixture (same helper the
   * staff-claim integration journey seeds), the governed Tier 1 policy and the default Tier 1
   * customer class — each through its own real governed endpoint or fixture, exactly as the
   * journey does. Failures are logged, never hidden: register-claimable then fails loudly.
   */
  const ensureStaffEnvironment = async () => {
    if (staffEnvReady) return;
    const { seedActivationCommercialConfig } = require('../test/support/activation-config-fixture');
    await seedActivationCommercialConfig(dataSource, { actor: 'arena20-capture' });
    const superAdmin = await staffToken('SUPER_ADMIN', 'super-admin');
    const comp = await staffToken('COMPLIANCE', 'comp-env');
    const tierRules = {
      LEVEL_1: { all: [], any: [['BVN', 'NIN']] },
      LEVEL_2: { all: ['BVN', 'NIN'], any: [] },
    };
    try {
      const proposal = await apiCall(
        'POST',
        '/internal/kyc/tier-policies/proposals',
        superAdmin.token,
        {
          requestId: randomUUID(),
          expectedVersion: 0,
          definition: {
            regulatoryRequirementsConfirmed: true,
            effectiveFrom: new Date(Date.now() - 60_000).toISOString(),
            effectiveUntil: null,
            regulatory: tierRules,
            operator: tierRules,
          },
        },
      );
      await apiCall(
        'POST',
        `/internal/kyc/tier-policies/proposals/${proposal.id}/approve`,
        comp.token,
        {},
      );
      console.log('ARENA20_TIER_POLICY version=1');
    } catch (error) {
      console.log('ARENA20_TIER_POLICY', String(error.message).slice(0, 200));
    }
    try {
      await apiCall('POST', '/internal/customer-classes', superAdmin.token, {
        code: 'TIER_1_STANDARD',
        name: 'Tier 1 Standard Individual',
        description: 'Default class for verified Tier 1 retail customers',
        status: 'ACTIVE',
        enabled: true,
        configurationStatus: 'CONFIGURED',
        isDefault: true,
      });
      console.log('ARENA20_TIER_CLASS TIER_1_STANDARD');
    } catch (error) {
      console.log('ARENA20_TIER_CLASS', String(error.message).slice(0, 200));
    }
    // The mobile claim path refuses to compare an identifier MAC unless the singleton ownership
    // key state exists and matches the configured key (same proof the KYC store writes on a real
    // provider reservation). Seeded idempotently from the capture environment's own key env.
    const ownershipKey = Buffer.from(process.env.KYC_OWNERSHIP_KEY_BASE64, 'base64');
    const ownershipProof = createHmac('sha256', ownershipKey)
      .update('kyc-ownership-key-proof-v1')
      .digest('hex');
    await dataSource.query(
      `INSERT INTO kyc_ownership_key_state(singleton,key_version,key_proof) VALUES(true,$1,$2)
       ON CONFLICT DO NOTHING`,
      [process.env.KYC_OWNERSHIP_KEY_VERSION, ownershipProof],
    );
    staffEnvReady = true;
  };
  /*
   * Claim-compatible trusted evidence for the N07 staff-claim browser capture. One consent +
   * MATCH attempt + VERIFIED claim + workforce audit set that satisfies BOTH readers at once:
   *   - the capture environment's test-evidence reader (identity MAC over the effective stored
   *     profile + primary phone, key version from the handle), which drives the onboarding
   *     `identity_evidence` requirement; and
   *   - the strict mobile claim-match provenance (PREMBLY route, current identity revision on
   *     consent and attempt, workforce MFA consent audit, identifier MAC = the ownership-key
   *     HMAC of the BVN the customer types).
   * Seeded after the staff registration writes (so the identity revision is stable) and before
   * the assessment call; nothing in product code is bypassed.
   */
  const seedClaimEvidence = async (customerId, bvn) => {
    const profiles = await dataSource.query(
      `SELECT first_name,last_name,date_of_birth::text AS date_of_birth
         FROM customer_profiles WHERE customer_id=$1 AND is_active=true AND deleted_at IS NULL`,
      [customerId],
    );
    const phones = await dataSource.query(
      `SELECT normalized_value FROM customer_contact_methods
        WHERE customer_id=$1 AND type='PHONE' AND is_primary=true
          AND verified_at IS NOT NULL AND deleted_at IS NULL`,
      [customerId],
    );
    const profile = profiles[0];
    const phone = phones[0];
    if (!profile?.first_name || !profile.last_name || !profile.date_of_birth || !phone) {
      throw new Error('identity incomplete for claim evidence seed');
    }
    const identityMac = kycEvidence.identityMacFor(customerId, {
      firstName: profile.first_name,
      lastName: profile.last_name,
      dateOfBirth: profile.date_of_birth,
      phone: phone.normalized_value,
    });
    const revisions = await dataSource.query(
      'SELECT revision FROM kyc_customer_identity_revisions WHERE customer_id=$1',
      [customerId],
    );
    if (!revisions.length) throw new Error('identity revision missing for claim evidence');
    const revision = Number(revisions[0].revision);
    const ownershipKey = Buffer.from(process.env.KYC_OWNERSHIP_KEY_BASE64, 'base64');
    const identifierMac = createHmac('sha256', ownershipKey)
      .update('kyc-identifier-v1\0')
      .update('BVN')
      .update('\0')
      .update(String(bvn))
      .digest('hex');
    const now = new Date();
    const granted = new Date(now.getTime() - 2_000);
    const expires = new Date(now.getTime() + 3_600_000);
    const consentId = randomUUID();
    const attemptId = randomUUID();
    const actor = randomUUID();
    await dataSource.query(
      `INSERT INTO kyc_consents
         (id, customer_id, kind, notice_version, actor_id, granted_at, expires_at, withdrawn_at,
          session_id, request_id, provider, route_version, identity_revision)
       VALUES ($1, $2, 'BVN', 'v1.0-ng', $3, $4, $5, NULL, NULL, $6, 'PREMBLY', 1, $7)`,
      [consentId, customerId, actor, granted, expires, randomUUID(), revision],
    );
    await dataSource.query(
      `INSERT INTO kyc_verification_attempts
         (id, customer_id, consent_id, request_id, kind, provider, policy_version,
          request_mac, identity_mac, mac_key_version, outcome, completed_at, expires_at,
          identity_revision, provider_route_version, created_at)
       VALUES ($1, $2, $3, $4, 'BVN', 'PREMBLY', 'v1', $5, $6, $7, 'MATCH', $8, $9, $10, 1, $8)`,
      [
        attemptId,
        customerId,
        consentId,
        randomUUID(),
        randomBytes(32).toString('hex'),
        identityMac,
        kycEvidence.keyVersion,
        now,
        expires,
        revision,
      ],
    );
    await dataSource.query(
      `INSERT INTO kyc_identity_claims
         (id, kind, identifier_mac, customer_id, attempt_id, status, created_at)
       VALUES ($1, 'BVN', $2, $3, $4, 'VERIFIED', $5)`,
      [randomUUID(), identifierMac, customerId, attemptId, now],
    );
    await dataSource.query(
      `INSERT INTO kyc_private_audit
         (id, customer_id, resource_id, action, actor_id, outcome, occurred_at)
       VALUES ($1, $2, $3, 'CONSENT_GRANTED', $4, 'WORKFORCE_MFA', $5)`,
      [randomUUID(), customerId, consentId, actor, now],
    );
    return { revision };
  };
  const registerClaimable = async ({
    phone,
    bvn,
    firstName = 'Amina',
    lastName = 'Bello',
    dateOfBirth = '1994-06-15',
    activate = true,
  }) => {
    await ensureStaffEnvironment();
    const ops = await staffToken('OPERATIONS', 'ops');
    const comp = await staffToken('COMPLIANCE', 'comp');
    const customer = await apiCall('POST', '/customers', ops.token, { type: 'INDIVIDUAL' });
    const id = customer.id;
    await apiCall('POST', `/customers/${id}/registration-profile`, ops.token, {
      firstName,
      lastName,
      dateOfBirth,
      nationality: 'NG',
    });
    const contact = await apiCall('POST', `/customers/${id}/contact-method`, ops.token, {
      type: 'PHONE',
      value: phone,
      isPrimary: true,
    });
    await apiCall('POST', '/customers/registration/otp', ops.token, { phone });
    const code = lastOtpFor(phone);
    const otpVerified = await apiCall('POST', '/customers/registration/otp/verify', ops.token, {
      phone,
      code,
    });
    await apiCall('PATCH', `/customers/${id}/contact-methods/${contact.id}`, ops.token, {
      verificationToken: otpVerified.verificationToken,
    });
    await apiCall('POST', `/customers/${id}/address`, ops.token, {
      type: 'RESIDENTIAL',
      lineOne: '14 Zoo Road',
      city: 'Kano',
      state: 'Kano',
      country: 'NG',
      postalCode: '700213',
      isPrimary: true,
    });
    await apiCall('POST', `/customers/${id}/identity-document`, comp.token, {
      type: 'BVN',
      documentNumber: bvn,
      issuingCountry: 'NG',
    });
    await seedClaimEvidence(id, bvn);
    await apiCall('POST', `/customers/${id}/kyc-assessment`, comp.token, {
      level: 'LEVEL_1',
      status: 'APPROVED',
      assessedBy: comp.principalId,
      reason: 'Verified BVN matches Tier 1 requirements',
    });
    // The N07 capture claims while DRAFT (v8 p34 shows the saved-progress checklist only when
    // the account is not yet ACTIVE); staff journeys that continue to sign-in activate first.
    if (activate) {
      await apiCall('PATCH', `/customers/${id}`, ops.token, { status: 'ACTIVE' });
    }
    return { customerId: id, phone, bvn, opsToken: ops.token };
  };
  const sidecar = require('node:http').createServer((req, res) => {
    if (
      req.method !== 'POST' ||
      (req.url !== '/fund' &&
        req.url !== '/provision' &&
        req.url !== '/rotate' &&
        req.url !== '/staff-token' &&
        req.url !== '/register-claimable' &&
        req.url !== '/seed-banking-fixture')
    ) {
      res.writeHead(404).end();
      return;
    }
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', async () => {
      try {
        const payload = JSON.parse(body || '{}');
        const result =
          req.url === '/fund'
            ? await fundWallet(String(payload.walletId), String(payload.amountMinor))
            : req.url === '/rotate'
              ? await rotateCredential(payload)
              : req.url === '/staff-token'
                ? await staffToken(String(payload.role || 'OPERATIONS'), String(payload.label || 'cap'))
                : req.url === '/register-claimable'
                  ? await registerClaimable(payload)
                  : req.url === '/seed-banking-fixture'
                    ? await seedBankingFixture(payload)
                    : await provision(payload);
        res
          .writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify(result ?? { ok: true }));
      } catch (error) {
        res
          .writeHead(500, { 'content-type': 'application/json' })
          .end(JSON.stringify({ error: String(error && error.message) }));
      }
    });
  });
  sidecarRef = sidecar;
  sidecar.listen(55445, '127.0.0.1', () => {
    console.log(
      `ARENA20_API_READY on ${API_PORT} (fund sidecar 55445, db ${dbName} run=${runDirectory})`,
    );
  });
}

main().catch((error) => {
  console.error('ARENA20_API_FAILED', error);
  process.exit(1);
});
