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
const { pbkdf2Sync, randomBytes, randomUUID } = require('node:crypto');
const EmbeddedPostgres = require('embedded-postgres').default;

const API_PORT = Number(process.env.ARENA20_API_PORT || 3000);
const NOTIFICATIONS_FILE = '/tmp/arena20-notifications.json';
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
    onLog: () => {},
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

  await app.listen({ port: API_PORT, host: '0.0.0.0' });
  fs.writeFileSync(NOTIFICATIONS_FILE, '[]');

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
  const sidecar = require('node:http').createServer((req, res) => {
    if (
      req.method !== 'POST' ||
      (req.url !== '/fund' && req.url !== '/provision' && req.url !== '/rotate')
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
  sidecar.listen(55445, '127.0.0.1', () => {
    console.log(`ARENA20_API_READY on ${API_PORT} (fund sidecar 55445, db ${dbName})`);
  });
}

main().catch((error) => {
  console.error('ARENA20_API_FAILED', error);
  process.exit(1);
});
