'use strict';

// Workstation-only test profile. Database, login secrets and encryption keys stay
// under the current user's private local state directory. Never use as a release launcher.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomBytes, randomUUID, pbkdf2Sync } = require('node:crypto');
const { permittedRequest, permittedSmsRequest } = require('./local-sms-config-policy.cjs');
const ROOT = path.resolve(__dirname, '..');
const STATE = path.join(process.env.LOCALAPPDATA || '', 'MonieNaija', 'sms-test');
if (
  process.platform !== 'win32' ||
  !process.env.LOCALAPPDATA ||
  process.env.MONIENAIJA_LOCAL_SMS_CONFIRM !== 'local-notification-configuration'
) {
  throw new Error('Use the approved Windows notification configuration starter.');
}
if (fs.existsSync(path.join(ROOT, '.env')))
  throw new Error('This isolated checkout must not contain an inherited .env file.');
fs.mkdirSync(STATE, { recursive: true });
const secretFile = path.join(STATE, 'local-secrets.json');
if (!fs.existsSync(secretFile)) {
  fs.writeFileSync(
    secretFile,
    JSON.stringify({
      databasePassword: randomBytes(24).toString('base64url'),
      encryptionKey: randomBytes(32).toString('base64'),
      bindingKey: randomBytes(32).toString('base64'),
      operatorPassword: randomBytes(18).toString('base64url'),
      checkerPassword: randomBytes(18).toString('base64url'),
    }),
    { mode: 0o600, flag: 'wx' },
  );
}
const secrets = JSON.parse(fs.readFileSync(secretFile, 'utf8'));
const newTestIdentityKey = !secrets.testIdentityKey;
if (newTestIdentityKey) {
  secrets.testIdentityKey = randomBytes(32).toString('base64');
  fs.writeFileSync(secretFile, JSON.stringify(secrets), { mode: 0o600 });
}
// Created by the owner's own request; without it the test copy keeps its two staff logins.
const feePreparer = fs.existsSync(path.join(ROOT, 'scripts', 'test-fees-login.on'));
if (feePreparer && !secrets.preparerPassword) {
  secrets.preparerPassword = randomBytes(18).toString('base64url');
  fs.writeFileSync(secretFile, JSON.stringify(secrets), { mode: 0o600 });
}
// The owner's eleven default logins, one for each built-in role, added at his request.
const elevenLogins = fs.existsSync(path.join(ROOT, 'scripts', 'test-eleven-logins.on'));
const REQUIRED = {
  BANKING_ENABLED: 'false',
  BANK_TO_WALLET_ENABLED: 'false',
  BANK_TO_WALLET_PRODUCTION_ENABLED: 'false',
  BANK_TO_WALLET_RETURN_EXECUTION_ENABLED: 'false',
  BANKING_DISPATCH_WORKER_ENABLED: 'false',
  KYC_CUSTOMER_VERIFICATION_ENABLED: 'false',
  KYC_PROVIDER_CONTRACTS_REVIEWED: 'false',
  KYC_PROVIDER_LIVE_CALLS_ENABLED: 'false',
  MONNIFY_VERIFICATION_ENABLED: 'false',
  DOJAH_VERIFICATION_ENABLED: 'false',
  PREMBLY_SANDBOX_CALLS_ENABLED: 'false',
  PREMBLY_PRODUCTION_RELEASE_ENABLED: 'false',
  NOTIFICATION_EMAIL_PROVIDER: 'none',
  NOTIFICATION_PUSH_PROVIDER: 'none',
  CASH_TO_CASH_EXPIRY_WORKER_ENABLED: 'false',
  SCHEDULED_TRANSFER_WORKER_ENABLED: 'true',
  KYC_TIER_WORKER_ENABLED: 'false',
  A6_PARTNER_ENABLED: 'false',
  A6_PARTNER_ENVIRONMENT: 'sandbox',
};
for (const key of Object.keys(process.env)) {
  if (
    /^(DATABASE_URL|DB_|PROTECTED_AUTHORITY_DB_|ROBASE_|BANKING_MONNIFY_|MONNIFY_|DOJAH_|PREMBLY_|BREVO_|RESEND_|SMTP_|NOTIFICATION_|A2_|KYC_|EXPO_PUBLIC_)/.test(
      key,
    )
  )
    delete process.env[key];
}
// The way back in if emails stop: an empty file with this name, then start again.
delete process.env.MONIENAIJA_STAFF_CODE_OFF;
if (fs.existsSync(path.join(ROOT, 'sign-in-code.off')))
  process.env.MONIENAIJA_STAFF_CODE_OFF = 'true';
Object.assign(process.env, REQUIRED, {
  NODE_ENV: 'test',
  // Real recovery rules: a code to the verified phone plus identity evidence on file.
  CUSTOMER_CREDENTIAL_RECOVERY_ENABLED: 'true',
  PROCESS_ROLE: 'api',
  PORT: '3100',
  DB_HOST: '127.0.0.1',
  DB_PORT: '55432',
  DB_NAME: 'monienaija_sms_test_utf8',
  DB_USER: 'monienaija_sms_test',
  DB_PASSWORD: secrets.databasePassword,
  DB_SSL: 'false',
  DB_SSL_REJECT_UNAUTHORIZED: 'false',
  DB_POOL_MAX: '10',
  DB_CONNECTION_TIMEOUT_MS: '10000',
  LOCAL_DB_CONFIRMED_ISOLATED: 'yes',
  LOCAL_DEV_API_CONFIRM: 'disposable-local-database',
  LOCAL_DEV_SEED_CONFIRM: 'disposable-local-database',
  NOTIFICATION_SMS_PROVIDER: 'managed',
  NOTIFICATION_WORKER_ENABLED: 'false',
  NOTIFICATION_PROVIDER_ENCRYPTION_KEY: secrets.encryptionKey,
  NOTIFICATION_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION: 'v1',
  NOTIFICATION_PROVIDER_BINDING_KEYRING_JSON: JSON.stringify({ v1: secrets.bindingKey }),
  NOTIFICATION_PROVIDER_BINDING_ACTIVE_KEY_VERSION: 'v1',
  A2_WORKFORCE_ENABLED: 'false',
  A5_PILOT_EMERGENCY_STOP: 'true',
  POA_UPLOADS_ENABLED: 'false',
  // Fees are really charged on the test copy: VAT on top, commission paid to the agent at once.
  COMMERCIAL_ACCOUNTING_ENABLED: 'true',
  COMMERCIAL_ACCOUNTING_VAT_TREATMENT: 'EXCLUSIVE_ADD_ON',
  COMMERCIAL_COMMISSION_ACCOUNTING_TREATMENT: 'AGENT_WALLET_NETTING',
  COMMERCIAL_COMMISSION_RECOGNITION_TIMING: 'AT_COMPLETION',
});
require('ts-node').register({ transpileOnly: true });
require('reflect-metadata');

// Every phone reaches this server through one relay, so the per-address caps count all testers
// together. Raise only those here; the limits on codes and guesses per phone are unchanged.
for (const rule of [
  ...require('../src/customer-registration/customer-registration.constants')
    .CUSTOMER_REGISTRATION_RATE_LIMITS,
  ...require('../src/customer-recovery/customer-credential-recovery.constants')
    .CUSTOMER_CREDENTIAL_RECOVERY_RATE_LIMITS,
])
  if (rule.category.endsWith('_PER_IP'))
    Object.assign(rule, { capacity: 200, refillRatePerSecond: 200 / 3600 });
{
  const {
    KycRegistrationSessionService,
  } = require('../src/kyc-verification/kyc-registration-session.service');
  const limit = KycRegistrationSessionService.prototype.limit;
  KycRegistrationSessionService.prototype.limit = function (dimensions) {
    return limit.call(
      this,
      dimensions.map((item) => (item.category.endsWith('-ip') ? { ...item, max: 200 } : item)),
    );
  };
}

let cluster, app, web, refresh, bankWorker;
async function stop() {
  clearInterval(refresh);
  await bankWorker?.stop();
  await new Promise((resolve) => (web ? web.close(resolve) : resolve()));
  if (app) await app.close();
  if (cluster) await cluster.stop();
}
async function main() {
  const EmbeddedPostgres = (await import('embedded-postgres')).default;
  cluster = new EmbeddedPostgres({
    databaseDir: path.join(STATE, 'postgres'),
    port: 55432,
    user: process.env.DB_USER,
    password: secrets.databasePassword,
    persistent: true,
    initdbFlags: ['--encoding=UTF8'],
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1'],
    onLog: () => {},
    onError: () => {},
  });
  if (!fs.existsSync(path.join(STATE, 'postgres', 'PG_VERSION'))) await cluster.initialise();
  await cluster.start();
  const { Client } = require('pg');
  const connection = {
    host: '127.0.0.1',
    port: 55432,
    user: process.env.DB_USER,
    password: secrets.databasePassword,
  };
  const admin = new Client({ ...connection, database: 'postgres' });
  await admin.connect();
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [
    process.env.DB_NAME,
  ]);
  if (!exists.rowCount)
    await admin.query(
      "CREATE DATABASE monienaija_sms_test_utf8 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C' TEMPLATE template0",
    );
  await admin.end();
  const { DataSource } = require('typeorm');
  const ds = new DataSource({
    type: 'postgres',
    ...connection,
    username: connection.user,
    database: process.env.DB_NAME,
    synchronize: false,
    migrationsRun: false,
    migrationsTableName: 'typeorm_migrations',
    entities: [path.join(ROOT, 'src/**/*.entity.ts')],
    migrations: [path.join(ROOT, 'src/migrations/*.ts')],
  });
  await ds.initialize();
  await ds.runMigrations({ transaction: 'all' });
  console.log('Local test database migrated.');
  const { Test } = require('@nestjs/testing');
  const { ValidationPipe } = require('@nestjs/common');
  const { FastifyAdapter } = require('@nestjs/platform-fastify');
  const { AppModule } = require('../src/app.module');
  const { A2_WORKFORCE_CONFIG } = require('../src/authorization/workforce-oidc.service');
  const {
    NOTIFICATION_PROVIDER_HTTP_FETCH_TOKEN,
  } = require('../src/notification/notification-provider-config.service');
  const { createPinnedProviderHttpFetch } = require('../src/notification/provider-security');
  const pinnedFetch = createPinnedProviderHttpFetch();
  const { observedFetch } = require('./local-robase-diagnostics.cjs');
  const diagnosedFetch = observedFetch(pinnedFetch, (event) => {
    fs.appendFileSync(
      path.join(STATE, 'robase-diagnostics.jsonl'),
      JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n',
      { mode: 0o600 },
    );
  });
  const providerFetch = (url, init) => {
    if (!permittedSmsRequest(url, init)) throw new Error('LOCAL_OTP_TEST_ONLY');
    return diagnosedFetch(url, init);
  };
  const config = {
    enabled: true,
    environment: 'test',
    oidcIssuer: 'http://127.0.0.1:9/local',
    oidcJwksUri: 'http://127.0.0.1:9/jwks',
    oidcAudience: 'local-sms-test',
    oidcClientId: 'local-sms-test',
    internalAudience: 'workforce-admin',
    sessionTtlSeconds: 3600,
    mfaFreshnessSeconds: 3600,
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
    roles: [
      'SUPER_ADMIN',
      'FINANCE_PREPARER',
      'FINANCE_CONTROLLER',
      'FINANCE_AUDITOR',
      'ADMINISTRATOR',
    ].map((roleKey) => ({
      roleKey,
      displayName: roleKey,
      description: 'Local notification setup fixture.',
      enabled: true,
      scopes:
        roleKey === 'FINANCE_PREPARER'
          ? ['finance:prepare', 'privileged:request']
          : roleKey === 'FINANCE_AUDITOR'
            ? ['finance:view']
            : ['privileged:execute', 'privileged:request', 'privileged:approve'],
      applicableActions: [],
      mfaRequired: true,
      approvalCapability: ['FINANCE_CONTROLLER', 'SUPER_ADMIN'].includes(roleKey),
      makerEligible: roleKey !== 'FINANCE_AUDITOR',
      checkerEligible: ['FINANCE_CONTROLLER', 'SUPER_ADMIN'].includes(roleKey),
      administrativeCapability: roleKey === 'SUPER_ADMIN',
    })),
    // The documented standard rule (.env.example): a Super Admin asks, a finance controller approves.
    makerCheckerRules: ['FINANCE_ROLE_ASSIGN', 'FINANCE_ROLE_REVOKE'].map((action) => ({
      action,
      initiatingRoles: ['SUPER_ADMIN'],
      approvingRoles: ['FINANCE_CONTROLLER'],
      minimumApprovals: 1,
      separationRequired: true,
      selfApprovalProhibited: true,
      mfaRequired: true,
      minimumAssurance: 'MFA',
      materialityRequired: false,
    })),
    rateLimits: [
      'workforce-authentication',
      'workforce-bootstrap',
      'finance-role-administration',
      'privileged-approval',
    ].map((category) => ({ category, capacity: 100, refillRatePerSecond: 10, enabled: true })),
    trustedProxyAddresses: ['127.0.0.1'],
  };
  const {
    createTestEvidenceReader,
    overrideTrustedEvidenceReader,
  } = require('../test/support/kyc-test-evidence-reader');
  const testEvidence = createTestEvidenceReader({
    mode: 'ELIGIBLE',
    key: Buffer.from(secrets.testIdentityKey, 'base64'),
  });
  // Old automation-only fixture accounts used ephemeral keys and cannot be
  // attested after restart. Retire their local test admission, without deleting
  // customers, staff configuration or the approved Robase credentials.
  if (
    newTestIdentityKey &&
    (await ds.query("SELECT to_regclass('local_phone_test_accounts') AS table_name"))[0].table_name
  ) {
    await ds.query('UPDATE local_phone_test_accounts SET ready=false');
  }
  const builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(DataSource)
    .useValue(ds)
    .overrideProvider(A2_WORKFORCE_CONFIG)
    .useValue(config)
    .overrideProvider(NOTIFICATION_PROVIDER_HTTP_FETCH_TOKEN)
    .useValue(providerFetch);
  const { installBankSandbox, overrideBankProvider } = require('./local-bank-sandbox.cjs');
  overrideBankProvider(builder, ds);
  const mod = await overrideTrustedEvidenceReader(builder, testEvidence).compile();
  app = mod.createNestApplication(new FastifyAdapter(), { logger: ['error', 'warn'] });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
  );
  const phoneAccounts =
    await require('./local-phone-registration.cjs').installLocalPhoneRegistration(
      app,
      ds,
      testEvidence,
    );
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', async (req, reply) => {
      if (!permittedRequest(req.method, req.raw.url || '/')) {
        return reply.code(403).send({
          code: 'LOCAL_TEST_ACTION_BLOCKED',
          message: 'This action is currently unavailable.',
        });
      }
      if (
        req.headers.origin &&
        !['http://127.0.0.1:5173', 'https://192-168-0-125.sslip.io:8443'].includes(
          req.headers.origin,
        )
      ) {
        return reply.code(403).send({ message: 'Origin refused.' });
      }
    });
  await app.init();
  await phoneAccounts.prepareEnrolledAccounts();
  bankWorker = (await installBankSandbox(app, ds)).startWorker();
  refresh = phoneAccounts.startEligibilityRefresh();
  const {
    LocalAdminAuthenticationService,
  } = require('../src/local-admin-authentication/local-admin-authentication.service');
  const auth = app.get(LocalAdminAuthenticationService);
  await auth.seedDefaultAdmin({
    email: 'setup@monienaija.local',
    password: secrets.operatorPassword,
  });
  // Seed the separate checker using the same persisted, role-scoped fixture
  // representation as local-dev-seed-11-roles. The provider workflow requires
  // FINANCE_CONTROLLER; a second SUPER_ADMIN is not a substitute for that role.
  const {
    principalFor,
    assertSafe,
    seedLocalRoles,
    ROLES,
    emailFor,
    passwordFor,
  } = require('./local-dev-seed-11-roles.js');
  const {
    financeRoleAssignmentReference,
  } = require('../src/authorization/finance-role-administration.service');
  const { AuditService } = require('../src/operations/audit.service');
  const audit = app.get(AuditService);
  assertSafe(ds, config);
  const seedStaff = (checkerEmail, password, roleKey) =>
    ds.transaction(async (manager) => {
      const principal = principalFor(checkerEmail, config);
      const credentials = await manager.query(
        'SELECT id FROM local_admin_credentials WHERE identity_email=$1',
        [checkerEmail],
      );
      if (!credentials.length) {
        const salt = randomBytes(16);
        const hash = pbkdf2Sync(password, salt, 10000, 32, 'sha256');
        const encoded = [
          'PBKDF2',
          'sha256',
          '10000',
          salt.toString('base64url'),
          hash.toString('base64url'),
        ].join('$');
        const id = randomUUID();
        await manager.query(
          'INSERT INTO local_admin_credentials (id,email,password_hash,hash_algorithm) VALUES ($1,$2,$3,$4)',
          [id, checkerEmail, encoded, 'PBKDF2'],
        );
        await audit.record(manager, {
          entityType: 'LOCAL_ADMIN_CREDENTIAL',
          entityId: id,
          action: 'LOCAL_ADMIN_CREDENTIAL_SEEDED',
          actor: 'local-sms-test-fixture',
          newValues: { email: checkerEmail },
        });
      }
      const assignments = await manager.query(
        'SELECT role_key FROM a2_finance_role_assignments WHERE principal_id=$1',
        [principal],
      );
      // Any role on record, even one taken away since, means Admin Web decides from here on.
      if (!assignments.length) {
        const id = randomUUID();
        const ref = financeRoleAssignmentReference(principal, roleKey, config.environment);
        const scopes = config.roles.find((role) => role.roleKey === roleKey).scopes;
        await manager.query(
          "INSERT INTO a2_finance_role_assignments (id,assignment_reference,assignment_version,principal_id,role_key,scopes,status,interim,initiated_scope,effective_from,effective_to,assigned_by,assigned_at,approval_ids,audit_references,record_version) VALUES ($1,$2,1,$3,$5,$4::jsonb,'ACTIVE',true,'SUPER_ADMIN_SCOPE',now(),now()+interval '100 years','local-sms-test-fixture',now(),'[]'::jsonb,'[]'::jsonb,1)",
          [id, ref, principal, JSON.stringify(scopes), roleKey],
        );
        const event = await audit.record(manager, {
          entityType: 'A2_FINANCE_ROLE_ASSIGNMENT',
          entityId: id,
          action: 'LOCAL_DEV_ROLE_ASSIGNED',
          actor: 'local-sms-test-fixture',
          newValues: { principalId: principal, roleKey },
        });
        await manager.query(
          'UPDATE a2_finance_role_assignments SET audit_references=$1::jsonb WHERE id=$2',
          [JSON.stringify([event.id]), id],
        );
      }
    });
  await seedStaff('approval@monienaija.local', secrets.checkerPassword, 'FINANCE_CONTROLLER');
  // A preparer login exists only when the owner has asked for it by adding this file.
  if (feePreparer)
    await seedStaff('fees@monienaija.local', secrets.preparerPassword, 'FINANCE_PREPARER');
  // Adds only what is missing; an existing login or a changed password is left alone.
  if (elevenLogins) await seedLocalRoles(ds, config, audit, { leaveExisting: true });
  await app.listen({ host: '127.0.0.1', port: 3100 });
  const { ProductionReadinessService } = require('../src/production/production-readiness.service');
  const readiness = await app.get(ProductionReadinessService).getReadiness();
  console.log('Release readiness:', readiness.status, 'This is a local configuration test.');
  const dist = path.join(ROOT, 'apps/admin-web/dist');
  const mime = {
    '.html': 'text/html',
    '.js': 'application/javascript',
    '.css': 'text/css',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
  };
  web = http.createServer((req, res) => {
    if (req.url.startsWith('/api/v1/')) {
      const upstream = http.request(
        {
          hostname: '127.0.0.1',
          port: 3100,
          method: req.method,
          path: req.url,
          headers: { ...req.headers, host: '127.0.0.1:3100' },
        },
        (r) => {
          res.writeHead(r.statusCode, r.headers);
          r.pipe(res);
        },
      );
      upstream.on('error', () => {
        res.writeHead(502);
        res.end('Local API unavailable.');
      });
      req.pipe(upstream);
      return;
    }
    let urlPath;
    try {
      urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    const file = path.resolve(dist, '.' + urlPath);
    if (!file.startsWith(dist + path.sep) && file !== dist) {
      res.writeHead(403);
      res.end();
      return;
    }
    const target =
      fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(dist, 'index.html');
    res.writeHead(200, {
      'Content-Type': mime[path.extname(target)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(target).pipe(res);
  });
  await new Promise((resolve, reject) => {
    web.once('error', reject);
    web.listen(5173, '127.0.0.1', resolve);
  });
  fs.writeFileSync(
    path.join(STATE, 'staff-access.txt'),
    [
      'MonieNaija LOCAL TEST notification setup',
      'Open http://127.0.0.1:5173',
      '',
      'Setup login: setup@monienaija.local',
      'Password: ' + secrets.operatorPassword,
      '',
      'Separate FINANCE_CONTROLLER test checker: approval@monienaija.local',
      'Password: ' + secrets.checkerPassword,
      '',
      ...(feePreparer
        ? [
            'Fees and pricing login (starts changes, cannot approve): fees@monienaija.local',
            'Password: ' + secrets.preparerPassword,
            '',
          ]
        : []),
      ...(elevenLogins
        ? [
            'One login for each role:',
            ...ROLES.flatMap((role) => [emailFor(role), 'Password: ' + passwordFor(role)]),
            '',
          ]
        : []),
      'Use these only for this local test database. Enter the Robase key directly in Admin Web.',
      'Simulated wallet-to-wallet transfers between enrolled test accounts are enabled.',
      'Bank transfers go to a simulated bank. Real payments and live identity checks remain blocked.',
    ].join('\r\n'),
    { mode: 0o600 },
  );
  console.log('LOCAL_SMS_CONFIG_READY http://127.0.0.1:5173');
}
process.once('SIGINT', () => stop().finally(() => process.exit()));
process.once('SIGTERM', () => stop().finally(() => process.exit()));
main().catch(async (error) => {
  console.error('Local setup failed:', error.message);
  await stop().catch(() => {});
  process.exitCode = 1;
});
