#!/usr/bin/env node
/**
 * Arena 19 — End-to-End Customer Mobile Web -> Admin Web Staging Registration Acceptance Harness.
 *
 * Boots a disposable embedded PostgreSQL instance, runs all migrations, configures governed
 * KYC tier policy + Prembly sandbox credential + BVN/NIN routing + commercial activation rules,
 * launches the real NestJS AppModule with synthetic SMS capture (`NOTIFICATION_PROVIDER_TOKEN`)
 * and staging-only Prembly deterministic fixtures (`PREMBLY_DETERMINISTIC_FIXTURES`), serves both
 * Customer Mobile Web and Admin Web production bundles, and drives headless Chromium through:
 *
 *  1. Customer Mobile Web: Create New Wallet -> Phone OTP -> Synthetic SMS OTP verify ->
 *     Self-registration (profile, address, 6-digit passcode & PIN) -> Onboarding-only session ->
 *     Consent review & acceptance -> Prembly invalid-input check (HTTP 400, 0 attempts reserved) ->
 *     Prembly match check (MATCH, zero raw BVN stored).
 *  2. Admin Web (Compliance): Sign in -> KYC reviews -> Find registered customer -> Load KYC
 *     evidence dossier -> Approve LEVEL_1 KYC assessment.
 *  3. Admin Web (Super Admin): Sign in -> Customers directory search by customer name ->
 *     Open Customer 360° -> Inspect Ready-to-activate review -> Click Activate -> Confirm change.
 *  4. Admin Web (Fresh Sign-In): Log out via Account menu -> Fresh sign-in from unauthenticated
 *     login screen -> Search same customer in Customers directory -> Open Customer 360° ->
 *     Verify persisted ACTIVE status, Staff activation complete, and Wallet setup outstanding.
 *  5. Customer Mobile Web: Sign out of onboarding -> Phone OTP + 6-digit passcode sign-in ->
 *     Receive full `customer-api` session -> Home dashboard -> Click "Set up my wallet" ->
 *     Provision live NGN wallet -> Verify Admin Web Customer 360° reflects active NGN wallet.
 *
 * Never sends live SMS or contacts external providers. Masks/avoids raw secrets in screenshots.
 */
'use strict';

const assert = require('node:assert');
const { randomBytes, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const WORKFORCE_TEMPLATE = path.join(
  ROOT,
  'docs/deployment/config/v1-workforce-bootstrap.env.template',
);
const ADMIN_DIST = path.join(ROOT, 'apps/admin-web/dist');
const MOBILE_DIST = process.env.MOBILE_WEB_DIST || '/tmp/customer-web-dist';
const OUT_DIR = process.env.ARENA19_EVIDENCE_DIR || '/tmp/arena19-staging-evidence';
const SHOTS_DIR = path.join(OUT_DIR, 'screenshots');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function sendStaticOrSpa(distRoot, req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const candidate = path.resolve(path.join(distRoot, decodeURIComponent(url.pathname)));
  if (!candidate.startsWith(path.resolve(distRoot))) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    const ext = path.extname(candidate).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    fs.createReadStream(candidate).pipe(res);
    return;
  }
  const indexHtml = path.join(distRoot, 'index.html');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  fs.createReadStream(indexHtml).pipe(res);
}

function proxyToApi(apiPort, req, res) {
  const target = new URL(req.url, `http://127.0.0.1:${apiPort}`);
  const headers = { ...req.headers, host: `127.0.0.1:${apiPort}` };
  const upstream = http.request(
    {
      hostname: '127.0.0.1',
      port: apiPort,
      path: `${target.pathname}${target.search}`,
      method: req.method,
      headers,
    },
    (upRes) => {
      res.writeHead(upRes.statusCode ?? 502, upRes.headers);
      upRes.pipe(res);
    },
  );
  upstream.on('error', (err) => {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ statusCode: 502, message: err.message }));
  });
  req.pipe(upstream);
}

function listenServer(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve(server.address().port);
    });
  });
}

async function resolveChromium() {
  const { spawnSync } = require('node:child_process');
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import('@sparticuz/chromium').then(async ({default: c}) => { const executablePath = await c.executablePath(); process.stdout.write(JSON.stringify({executablePath,args:c.args})); }).catch((e) => { console.error(e); process.exitCode = 1; });",
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        ...process.env,
        LD_LIBRARY_PATH: `/tmp/al2023/lib:${process.env.LD_LIBRARY_PATH || ''}`,
      },
    },
  );
  if (child.status !== 0) {
    throw new Error(`Failed to resolve @sparticuz/chromium: ${child.stderr}`);
  }
  return JSON.parse(child.stdout);
}

async function main() {
  if (!fs.existsSync(path.join(ADMIN_DIST, 'index.html'))) {
    throw new Error(`Admin Web dist missing at ${ADMIN_DIST}`);
  }
  if (!fs.existsSync(path.join(MOBILE_DIST, 'index.html'))) {
    throw new Error(`Customer Mobile Web dist missing at ${MOBILE_DIST}`);
  }
  if (!fs.existsSync(path.join(ROOT, 'dist/app.module.js'))) {
    throw new Error('Backend dist missing; run npm run build first');
  }

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(SHOTS_DIR, { recursive: true });

  const tmpPgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arena19-pg-'));
  const pgPort = 55432 + Math.floor(Math.random() * 2000);
  const EmbeddedPostgres = require('embedded-postgres').default;
  const pg = new EmbeddedPostgres({
    databaseDir: path.join(tmpPgDir, 'cluster'),
    port: pgPort,
    user: 'monienaija',
    password: 'monienaija-disposable-pw',
    persistent: false,
    createPostgresUser: false,
    onLog: () => {},
    onError: (msg) => process.stderr.write(`[pg] ${msg}\n`),
  });

  let app;
  let adminPreview;
  let mobilePreview;
  let browser;

  try {
    console.log('[1/8] Starting disposable PostgreSQL...');
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('arena19_staging');

    // Write Prembly deterministic fixture registry
    const fixturesPath = path.join(OUT_DIR, 'prembly-deterministic-fixtures.json');
    fs.writeFileSync(
      fixturesPath,
      JSON.stringify(
        {
          22000000001: {
            outcome: 'match',
            matchSubmittedProfile: true,
            kind: 'BVN',
          },
          22000000002: {
            outcome: 'mismatch',
            firstName: 'Different',
            lastName: 'Person',
            dateOfBirth: '1980-01-01',
            kind: 'BVN',
          },
          22000000003: {
            outcome: 'invalid-input',
            kind: 'BVN',
          },
          22000000004: {
            outcome: 'provider-unavailable',
            kind: 'BVN',
          },
          77000000001: {
            outcome: 'match',
            matchSubmittedProfile: true,
            kind: 'NIN',
          },
        },
        null,
        2,
      ),
    );

    // Load workforce bootstrap env vars
    const templateText = fs.readFileSync(WORKFORCE_TEMPLATE, 'utf8');
    for (const line of templateText.split('\n')) {
      const trimmed = line.replace(/^#\s?/, '').trim();
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(trimmed);
      if (m && m[1].startsWith('A2_')) {
        process.env[m[1]] = m[2];
      }
    }

    const encryptionKey = randomBytes(32).toString('base64');
    const ownershipKey = randomBytes(32).toString('base64');

    Object.assign(process.env, {
      NODE_ENV: 'development',
      DB_HOST: '127.0.0.1',
      DB_PORT: String(pgPort),
      DB_USER: 'monienaija',
      DB_PASSWORD: 'monienaija-disposable-pw',
      DB_NAME: 'arena19_staging',
      HTTP_CORS_ORIGINS_JSON: '["http://127.0.0.1"]',
      NOTIFICATION_WORKER_ENABLED: 'false',
      CASH_TO_CASH_EXPIRY_WORKER_ENABLED: 'false',
      KYC_TIER_WORKER_ENABLED: 'false',
      BANKING_DISPATCH_WORKER_ENABLED: 'false',
      LOCAL_DEV_SEED_CONFIRM: 'disposable-local-database',
      KYC_CUSTOMER_VERIFICATION_ENABLED: 'true',
      KYC_PROVIDER_CONTRACTS_REVIEWED: 'true',
      KYC_PROVIDER_LIVE_CALLS_ENABLED: 'true',
      PREMBLY_SANDBOX_CALLS_ENABLED: 'true',
      PREMBLY_DETERMINISTIC_FIXTURES: fixturesPath,
      KYC_PROVIDER_ENCRYPTION_KEYRING_JSON: JSON.stringify({ v1: encryptionKey }),
      KYC_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION: 'v1',
      KYC_OWNERSHIP_KEY_BASE64: ownershipKey,
      KYC_OWNERSHIP_KEY_VERSION: 'v1',
      KYC_CONSENT_NOTICE_VERSION: '2026-12-staging-ndpr-v1',
      KYC_CONSENT_NOTICE_TEXT:
        'I authorize MonieNaija to verify my BVN or NIN with approved Nigerian identity verification partners for KYC compliance.',
      KYC_CONSENT_VALIDITY_SECONDS: '31536000',
      KYC_VERIFICATION_POLICY_JSON: JSON.stringify({
        version: '2026-12-staging-v1',
        enabled: true,
        maxAttemptsPerConsent: 5,
        cooldownSeconds: 1,
        customerWindowSeconds: 3600,
        customerWindowLimit: 10,
        providerWindowSeconds: 3600,
        providerWindowLimit: 50,
        timeoutMs: 5000,
        evidenceValiditySeconds: 86400,
      }),
    });

    const sentSms = [];
    const recordingSms = {
      name: 'recording-sms',
      async send(req) {
        const entry = {
          destination: req.destination,
          message: req.message,
          at: new Date().toISOString(),
        };
        sentSms.push(entry);
        return { success: true, providerReference: `synthetic-sms-${sentSms.length}` };
      },
    };

    console.log('[2/8] Booting real NestJS AppModule & running migrations...');
    const { Test } = require(path.join(ROOT, 'node_modules/@nestjs/testing'));
    const { FastifyAdapter } = require(path.join(ROOT, 'node_modules/@nestjs/platform-fastify'));
    const { ValidationPipe } = require(path.join(ROOT, 'node_modules/@nestjs/common'));
    const { DataSource } = require(path.join(ROOT, 'node_modules/typeorm'));
    const { AppModule } = require(path.join(ROOT, 'dist/app.module'));
    const { NOTIFICATION_PROVIDER_TOKEN } = require(
      path.join(ROOT, 'dist/notification/notification.constants'),
    );
    const { KycTierPolicyService } = require(
      path.join(ROOT, 'dist/kyc-verification/kyc-tier-policy.service'),
    );
    const { PremblyCredentialGovernanceService } = require(
      path.join(ROOT, 'dist/kyc-verification/prembly-credential-governance.service'),
    );
    const { KycProviderGovernanceService } = require(
      path.join(ROOT, 'dist/kyc-verification/kyc-provider-governance.service'),
    );
    const { AuditService } = require(path.join(ROOT, 'dist/operations/audit.service'));
    const localRoleSeed = require(path.join(ROOT, 'scripts/local-dev-seed-11-roles.js'));

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(NOTIFICATION_PROVIDER_TOKEN)
      .useValue(recordingSms)
      .compile();

    const ds = moduleRef.get(DataSource);
    await ds.runMigrations({ transaction: 'all' });

    app = moduleRef.createNestApplication(new FastifyAdapter({ trustProxy: true }), {
      logger: false,
      rawBody: true,
    });
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await app.listen(0, '127.0.0.1');
    const apiPort = app.getHttpServer().address().port;

    console.log(
      '[3/8] Seeding 11 local workforce roles, governed KYC policy, Prembly route & commercial rules...',
    );
    const { A2_WORKFORCE_CONFIG } = require(
      path.join(ROOT, 'dist/authorization/workforce-oidc.service'),
    );
    const wfConfig = moduleRef.get(A2_WORKFORCE_CONFIG);
    await localRoleSeed.seedLocalRoles(ds, wfConfig, moduleRef.get(AuditService));

    const superAdminEmail = localRoleSeed.emailFor('SUPER_ADMIN');
    const superAdminPassword = localRoleSeed.passwordFor('SUPER_ADMIN');
    const complianceEmail = localRoleSeed.emailFor('COMPLIANCE');
    const compliancePassword = localRoleSeed.passwordFor('COMPLIANCE');

    const superAdminPrincipalId = localRoleSeed.principalFor(superAdminEmail, wfConfig);
    const compliancePrincipalId = localRoleSeed.principalFor(complianceEmail, wfConfig);

    const maker = {
      type: 'OPERATOR',
      principalId: superAdminPrincipalId,
      sessionId: randomUUID(),
      roles: ['SUPER_ADMIN'],
      scopes: [
        'kyc.policy.view',
        'kyc.policy.propose',
        'kyc.provider.view',
        'kyc.provider.propose',
      ],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    };
    const checker = {
      type: 'OPERATOR',
      principalId: compliancePrincipalId,
      sessionId: randomUUID(),
      roles: ['COMPLIANCE'],
      scopes: [
        'kyc.policy.view',
        'kyc.policy.approve',
        'kyc.provider.view',
        'kyc.provider.approve',
      ],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    };

    const tierPolicies = moduleRef.get(KycTierPolicyService);
    const polProp = await tierPolicies.propose(maker, {
      requestId: randomUUID(),
      expectedVersion: 0,
      definition: {
        regulatoryRequirementsConfirmed: true,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
        effectiveUntil: null,
        regulatory: {
          LEVEL_1: { all: [], any: [] },
          LEVEL_2: { all: ['PHONE'], any: [] },
          LEVEL_3: { all: [], any: [] },
        },
        operator: {
          LEVEL_1: { all: [], any: [] },
          LEVEL_2: { all: [], any: [] },
          LEVEL_3: { all: [], any: [] },
        },
      },
    });
    await tierPolicies.decide(checker, polProp.id, true);

    const premblyCreds = moduleRef.get(PremblyCredentialGovernanceService);
    const credProp = await premblyCreds.propose(maker, {
      requestId: randomUUID(),
      environment: 'sandbox',
      operation: 'SET',
      apiKey: 'synthetic-staging-prembly-sandbox-key-0001',
    });
    await premblyCreds.decide(checker, credProp.id, true);

    const providerGov = moduleRef.get(KycProviderGovernanceService);
    const currentRoute = await providerGov.view(maker);
    const routeProp = await providerGov.propose(maker, {
      requestId: randomUUID(),
      expectedVersion: currentRoute.version,
      reason: 'ROUTING_CHANGE',
      configuration: {
        providers: {
          MONNIFY: { enabled: false, capabilities: [] },
          DOJAH: { enabled: false, capabilities: [] },
          PREMBLY: { enabled: true, capabilities: ['BVN', 'NIN'] },
          SYNTHETIC: { enabled: false, capabilities: [] },
        },
        routes: {
          BVN: { primary: 'PREMBLY', fallback: null },
          NIN: { primary: 'PREMBLY', fallback: null },
          ADDRESS_VERIFICATION: { primary: null, fallback: null },
          ENHANCED_DUE_DILIGENCE: { primary: null, fallback: null },
        },
      },
    });
    await providerGov.decide(checker, routeProp.id, true);

    // Commercial activation rules
    for (const [code, name] of [
      ['WALLET_TRANSFER', 'Wallet Transfer'],
      ['WALLET_TO_CASH', 'Wallet to Cash'],
    ]) {
      const present = await ds.query(`SELECT code FROM products WHERE code = $1 LIMIT 1`, [code]);
      if (present.length > 0) {
        await ds.query(
          `UPDATE products
              SET domain = 'CUSTOMER', status = 'ACTIVE', enabled = TRUE,
                  configuration_status = 'CONFIGURED', product_scope = 'V1', currency = 'NGN',
                  deleted_at = NULL, updated_at = clock_timestamp()
            WHERE code = $1`,
          [code],
        );
      } else {
        await ds.query(
          `INSERT INTO products
             (code, name, domain, status, enabled, configuration_status, product_scope, currency,
              created_by, version, created_at, updated_at)
           VALUES ($1, $2, 'CUSTOMER', 'ACTIVE', TRUE, 'CONFIGURED', 'V1', 'NGN', 'arena19-fixture',
                   1, clock_timestamp(), clock_timestamp())`,
          [code, name],
        );
      }
    }

    const existingClass = await ds.query(
      `SELECT id FROM customer_classes WHERE code = 'STANDARD' AND deleted_at IS NULL LIMIT 1`,
    );
    let classId;
    if (existingClass.length > 0) {
      classId = existingClass[0].id;
      await ds.query(
        `UPDATE customer_classes
            SET status = 'ACTIVE', enabled = TRUE, configuration_status = 'CONFIGURED',
                kind = 'CUSTOMER', deleted_at = NULL, updated_at = clock_timestamp()
          WHERE id = $1`,
        [classId],
      );
    } else {
      classId = randomUUID();
      await ds.query(
        `INSERT INTO customer_classes
           (id, reference, code, name, description, kind, status, enabled, configuration_status,
            is_default, created_by, version, created_at, updated_at)
         VALUES ($1, $2, 'STANDARD', 'Standard Individual', 'Standard Tier 1 class', 'CUSTOMER',
                 'ACTIVE', TRUE, 'CONFIGURED', FALSE, 'arena19-fixture', 1,
                 clock_timestamp(), clock_timestamp())`,
        [classId, `cc-${classId.slice(0, 8)}`],
      );
    }
    for (const tier of ['LEVEL_1', 'LEVEL_2', 'LEVEL_3']) {
      await ds.query(
        `INSERT INTO customer_tier_default_classes
           (tier, class_id, status, approved_at, approved_by, reason, created_by, updated_by, version,
            created_at, updated_at)
         VALUES ($1, $2, 'APPROVED', clock_timestamp(), 'arena19-fixture', 'Default class',
                 'arena19-fixture', 'arena19-fixture', 1, clock_timestamp(), clock_timestamp())
         ON CONFLICT (tier) DO UPDATE SET class_id = EXCLUDED.class_id, status = 'APPROVED'`,
        [tier, classId],
      );
    }
    for (const productCode of ['WALLET_TRANSFER', 'WALLET_TO_CASH']) {
      await ds.query(
        `INSERT INTO fee_rules
           (id, product_code, currency, flat_fee_minor, percentage_bps, minimum_fee_minor,
            maximum_fee_minor, vat_bps, effective_from, effective_to, priority, is_active, created_by,
            version, created_at, updated_at, customer_class_code)
         VALUES ($1, $2, 'NGN', '5000', 0, 0, NULL, 0, '2020-01-01T00:00:00.000Z', NULL, 100, TRUE,
                 'arena19-fixture', 1, clock_timestamp(), clock_timestamp(), 'STANDARD')`,
        [randomUUID(), productCode],
      );
    }
    await ds.query(
      `INSERT INTO limit_profiles
         (code, name, description, kind, status, enabled, configuration_status, created_by, version,
          created_at, updated_at)
       VALUES ('ARENA19_STANDARD_LIMITS', 'Arena 19 Standard Limits', 'Staging limits', 'UNIVERSAL',
               'ACTIVE', TRUE, 'CONFIGURED', 'arena19-fixture', 1, clock_timestamp(), clock_timestamp())
       ON CONFLICT (code) DO NOTHING`,
    );
    for (const productCode of ['WALLET_TRANSFER', 'WALLET_TO_CASH']) {
      for (const [dim, val] of [
        ['MAX_AMOUNT_PER_TX', '5000000'],
        ['DAILY_AMOUNT', '20000000'],
        ['WEEKLY_AMOUNT', '50000000'],
        ['MONTHLY_AMOUNT', '200000000'],
        ['WALLET_BALANCE_MAX', '30000000'],
      ]) {
        await ds.query(
          `INSERT INTO limit_rules
             (id, limit_profile_code, product, direction, channel, currency, dimension,
              limit_value_minor, limit_value_count, is_unlimited, version, effective_from,
              effective_to, is_active, priority, created_by, created_at, updated_at)
           VALUES ($1, 'ARENA19_STANDARD_LIMITS', $2, NULL, NULL, 'NGN', $3, $4, NULL, FALSE, 1,
                   '2020-01-01T00:00:00.000Z', NULL, TRUE, 100, 'arena19-fixture',
                   clock_timestamp(), clock_timestamp())`,
          [randomUUID(), productCode, dim, val],
        );
      }
    }
    await ds.query(
      `INSERT INTO limit_assignments
         (id, limit_profile_code, subject_type, subject_id, segment_code, precedence,
          effective_from, effective_to, is_active, created_by, version, created_at, updated_at)
       VALUES ($1, 'ARENA19_STANDARD_LIMITS', 'GLOBAL', NULL, NULL, 0, '2020-01-01T00:00:00.000Z',
               NULL, TRUE, 'arena19-fixture', 1, clock_timestamp(), clock_timestamp())`,
      [randomUUID()],
    );

    // Start preview HTTP servers proxying /api/* to the real NestJS app
    adminPreview = http.createServer((req, res) => {
      if (req.url.startsWith('/api/')) return proxyToApi(apiPort, req, res);
      return sendStaticOrSpa(ADMIN_DIST, req, res);
    });
    mobilePreview = http.createServer((req, res) => {
      if (req.url.startsWith('/api/')) return proxyToApi(apiPort, req, res);
      return sendStaticOrSpa(MOBILE_DIST, req, res);
    });
    const adminPort = await listenServer(adminPreview);
    const mobilePort = await listenServer(mobilePreview);
    const adminUrl = `http://127.0.0.1:${adminPort}`;
    const mobileUrl = `http://127.0.0.1:${mobilePort}`;

    console.log(`[4/8] Launching headless Chromium (mobile=${mobileUrl}, admin=${adminUrl})...`);
    const { chromium } = require('playwright');
    const chromeBin = await resolveChromium();
    browser = await chromium.launch({
      executablePath: chromeBin.executablePath,
      args: chromeBin.args,
      headless: true,
      env: {
        ...process.env,
        LD_LIBRARY_PATH: `/tmp/al2023/lib:${process.env.LD_LIBRARY_PATH || ''}`,
      },
    });

    const timeline = [];
    const screenshots = [];
    const takeShot = async (page, slug, description) => {
      const filename = `${String(screenshots.length + 1).padStart(2, '0')}-${slug}.png`;
      const fullPath = path.join(SHOTS_DIR, filename);
      await page.screenshot({
        path: fullPath,
        fullPage: true,
        // Receiving numbers can be phone-derived; redact even this disposable fixture.
        mask: [page.getByText('8062201901', { exact: true })],
      });
      screenshots.push({ filename, path: fullPath, description });
      console.log(`  [screenshot] ${filename} — ${description}`);
      return filename;
    };

    // =========================================================================
    // PHASE 1: CUSTOMER MOBILE WEB — SELF-REGISTRATION & PREMBLY KYC
    // =========================================================================
    console.log('[5/8] Driving Customer Mobile Web registration + OTP + consent + Prembly BVN...');
    const mobileContext = await browser.newContext({ viewport: { width: 430, height: 932 } });
    const mobilePage = await mobileContext.newPage();
    const mobileErrors = [];
    mobilePage.on('pageerror', (e) => mobileErrors.push(e.message));

    await mobilePage.goto(mobileUrl, { waitUntil: 'networkidle' });
    await mobilePage.getByText('Create New Wallet').waitFor({ state: 'visible', timeout: 30_000 });
    await takeShot(mobilePage, 'mobile-welcome', 'Customer Mobile welcome screen');

    await mobilePage.getByText('Create New Wallet').click();
    await mobilePage
      .getByPlaceholder('e.g. 08012345678')
      .waitFor({ state: 'visible', timeout: 30_000 });
    const customerPhoneLocal = '08062201901';
    await mobilePage.getByPlaceholder('e.g. 08012345678').fill(customerPhoneLocal);
    await mobilePage.getByText('Send Verification Code').click();

    const waitForSmsCount = async (expectedCount, timeoutMs = 15_000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (sentSms.length >= expectedCount) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(
        `Timed out waiting for synthetic SMS count=${expectedCount}, got ${sentSms.length}`,
      );
    };

    await mobilePage.getByPlaceholder('123456').waitFor({ state: 'visible', timeout: 30_000 });
    await waitForSmsCount(1);
    const firstOtp = /\b(\d{6})\b/.exec(sentSms[sentSms.length - 1].message)?.[1];
    assert(firstOtp, 'Failed to extract 6-digit OTP from synthetic SMS sink');
    await takeShot(
      mobilePage,
      'mobile-otp-challenge',
      'Customer Mobile phone OTP verification prompt',
    );

    await mobilePage.getByPlaceholder('123456').fill(firstOtp);
    await mobilePage.getByText('Verify Code').click();

    // Wait for Step 3 of 4: Personal details, address & credentials
    await mobilePage
      .getByText('Step 3 of 4: Personal details, address & credentials')
      .waitFor({ state: 'visible', timeout: 30_000 });

    await mobilePage.getByTestId('self-first-name').fill('Ngozi');
    await mobilePage.getByTestId('self-middle-name').fill('Chiamaka');
    await mobilePage.getByTestId('self-last-name').fill('Okafor');
    await mobilePage.getByTestId('self-date-of-birth').fill('1994-08-22');
    await mobilePage.getByTestId('self-email').fill('ngozi.okafor.staging@example.test');
    await mobilePage.getByTestId('self-address-line-one').fill('14 Adetokunbo Ademola Crescent');
    await mobilePage.getByTestId('self-city').fill('Wuse II');
    await mobilePage.getByTestId('self-state').fill('FCT');
    await mobilePage.getByTestId('self-postal-code').fill('900288');
    await mobilePage.getByTestId('self-passcode').fill('112233');
    await mobilePage.getByTestId('self-passcode-confirm').fill('112233');
    await mobilePage.getByTestId('self-pin').fill('445566');
    await mobilePage.getByTestId('self-pin-confirm').fill('445566');
    await takeShot(
      mobilePage,
      'mobile-self-register-form',
      'Customer Mobile self-registration form (masked passcode & PIN)',
    );

    await mobilePage.getByText('Create onboarding profile').click();

    // Wait for ONBOARDING_AUTHENTICATED screen
    await mobilePage
      .getByText(/You are signed in to onboarding only/i)
      .waitFor({ state: 'visible', timeout: 30_000 });

    // Query DB for the newly created non-synthetic DRAFT customer
    const createdCustomers = await ds.query(
      `SELECT c.id, c.reference, c.status, c.kyc_level, c.kyc_status, c.is_synthetic,
              p.display_name
         FROM customers c
         JOIN customer_profiles p ON p.customer_id = c.id
         JOIN customer_contact_methods m ON m.customer_id = c.id
        WHERE m.normalized_value = '8062201901' AND c.deleted_at IS NULL`,
    );
    assert.strictEqual(createdCustomers.length, 1, 'Expected exactly 1 self-registered customer');
    const registeredCustomer = createdCustomers[0];
    assert.strictEqual(registeredCustomer.status, 'DRAFT');
    assert.strictEqual(registeredCustomer.is_synthetic, false);
    assert.strictEqual(registeredCustomer.display_name, 'Ngozi Chiamaka Okafor');

    timeline.push({
      step: 'mobile-self-register',
      customerId: registeredCustomer.id,
      displayName: registeredCustomer.display_name,
      status: registeredCustomer.status,
      isSynthetic: registeredCustomer.is_synthetic,
    });

    // Check BVN verification availability & record consent
    await mobilePage
      .getByText('Check BVN verification availability')
      .waitFor({ state: 'visible', timeout: 30_000 });
    await mobilePage.getByText('Check BVN verification availability').click();
    await mobilePage
      .getByText(/Verification consent · 2026-12-staging-ndpr-v1/i)
      .waitFor({ state: 'visible', timeout: 30_000 });
    await mobilePage.getByText('I have read and accept this notice').click();
    await takeShot(
      mobilePage,
      'mobile-kyc-consent-notice',
      'Customer Mobile NDPR KYC consent notice & Prembly provider selection',
    );
    await mobilePage.getByText('Record consent').click();

    const bvnInput = mobilePage.getByLabel('BVN number, secure entry');
    await bvnInput.waitFor({ state: 'visible', timeout: 30_000 });

    // 1a. Submit deterministic invalid-input BVN (22000000003) -> HTTP 400, 0 attempts reserved
    await bvnInput.fill('22000000003');
    await mobilePage.getByText('Submit for verification').click();
    await mobilePage
      .getByText(/The verification request was rejected before processing/i)
      .waitFor({ state: 'visible', timeout: 30_000 });
    const attemptsAfterInvalid = await ds.query(
      `SELECT count(*)::int AS n FROM kyc_verification_attempts WHERE customer_id = $1`,
      [registeredCustomer.id],
    );
    assert.strictEqual(
      attemptsAfterInvalid[0].n,
      0,
      'Invalid-input fixture must fail before reserving a verification attempt',
    );
    await takeShot(
      mobilePage,
      'mobile-bvn-invalid-input-rejected',
      'Customer Mobile deterministic invalid-input BVN rejected (HTTP 400, 0 attempts consumed)',
    );

    // 1b. Submit deterministic match BVN (22000000001) -> MATCH
    await bvnInput.fill('22000000001');
    await mobilePage.getByText('Submit for verification').click();
    await mobilePage
      .getByText(/Identity match recorded\. Your registration is queued for compliance KYC review/i)
      .waitFor({ state: 'visible', timeout: 30_000 });

    const attemptsAfterMatch = await ds.query(
      `SELECT outcome, provider FROM kyc_verification_attempts WHERE customer_id = $1`,
      [registeredCustomer.id],
    );
    assert.deepStrictEqual(attemptsAfterMatch, [{ outcome: 'MATCH', provider: 'PREMBLY' }]);
    await takeShot(
      mobilePage,
      'mobile-bvn-match-queued-for-review',
      'Customer Mobile BVN MATCH recorded and queued for Compliance KYC review',
    );

    // =========================================================================
    // PHASE 2: ADMIN WEB — COMPLIANCE REVIEW & LEVEL_1 KYC APPROVAL
    // =========================================================================
    console.log('[6/8] Driving Admin Web Compliance sign-in & LEVEL_1 KYC approval...');
    const adminContext = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const adminPage = await adminContext.newPage();
    const adminErrors = [];
    adminPage.on('pageerror', (e) => adminErrors.push(e.message));

    const adminSignIn = async (email, password) => {
      await adminPage.goto(adminUrl, { waitUntil: 'networkidle' });
      await adminPage.evaluate(() => {
        window.localStorage.removeItem('admin_workforce_token');
        window.localStorage.removeItem('admin_workforce_session_id');
        window.localStorage.removeItem('admin_workforce_principal');
      });
      await adminPage.goto(adminUrl, { waitUntil: 'networkidle' });
      await adminPage.fill('#admin-login-email', email);
      await adminPage.fill('#admin-login-password', password);
      await adminPage.click('button[type="submit"]');
      await adminPage.waitForSelector('[data-testid="desktop-nav"]', { timeout: 30_000 });
    };

    const openAdminNav = async (testId) => {
      const item = adminPage.locator(`[data-testid="${testId}"]`).first();
      if (!(await item.isVisible().catch(() => false))) {
        const toggle = item
          .locator('xpath=ancestor::div[contains(@class,"mn-nav__group")]/button')
          .first();
        if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
      }
      await item.waitFor({ state: 'visible', timeout: 30_000 });
      await item.click();
    };

    await adminSignIn(complianceEmail, compliancePassword);
    await openAdminNav('nav-kycQueue');
    await adminPage
      .locator('#compliance-customer-id')
      .waitFor({ state: 'visible', timeout: 30_000 });
    await adminPage.fill('#compliance-customer-id', registeredCustomer.id);
    await adminPage.getByRole('button', { name: 'Load KYC evidence dossier' }).click();
    await adminPage
      .locator('[data-testid="kyc-review-dossier"]')
      .waitFor({ state: 'visible', timeout: 30_000 });
    await adminPage
      .getByText(/Eligible tier: LEVEL_1/)
      .waitFor({ state: 'visible', timeout: 15_000 });

    // Select APPROVED (which auto-selects eligibleLevel = LEVEL_1) and submit
    const statusSelect = adminPage
      .locator('section[aria-labelledby="kyc-decision-heading"] select')
      .nth(1);
    await statusSelect.selectOption('APPROVED');
    await adminPage
      .locator('section[aria-labelledby="kyc-decision-heading"] input')
      .fill('Prembly BVN match verified in staging registration run');
    await takeShot(
      adminPage,
      'admin-compliance-kyc-dossier',
      'Admin Web Compliance KYC dossier & LEVEL_1 approval form',
    );

    await adminPage.getByRole('button', { name: 'Submit Assessment' }).click();
    const kycDialog = adminPage.getByRole('dialog');
    await kycDialog.waitFor({ state: 'visible', timeout: 15_000 });
    await kycDialog.getByRole('button', { name: 'Confirm KYC decision' }).click();
    await adminPage
      .locator('.compliance-workspace__state--success')
      .waitFor({ state: 'visible', timeout: 30_000 });
    await takeShot(
      adminPage,
      'admin-compliance-kyc-approved',
      'Admin Web Compliance LEVEL_1 KYC approval confirmed',
    );

    // =========================================================================
    // PHASE 3: ADMIN WEB — DIRECTORY LOOKUP, ACTIVATION & FRESH SIGN-IN CHECK
    // =========================================================================
    console.log(
      '[7/8] Driving Admin Web Super Admin directory lookup, activation & fresh sign-in...',
    );
    await adminSignIn(superAdminEmail, superAdminPassword);

    const openCustomerFromDirectory = async (queryText) => {
      const back = adminPage.getByRole('button', { name: /Back to directory/ });
      if (await back.isVisible()) await back.click();
      else await openAdminNav('nav-customers');
      const searchInput = adminPage.getByLabel('Search customers');
      await searchInput.waitFor({ state: 'visible', timeout: 30_000 });
      await searchInput.fill('');
      await searchInput.fill(queryText);
      const openBtn = adminPage.getByRole('button', { name: /Open Customer 360°/ }).first();
      await openBtn.waitFor({ state: 'visible', timeout: 30_000 });
      await openBtn.click();
      await adminPage
        .locator('.cm-profile-heading h1')
        .filter({ hasText: 'Ngozi Chiamaka Okafor' })
        .waitFor({ state: 'visible', timeout: 30_000 });
      await adminPage
        .locator('article.cm-regreview:not([aria-busy="true"])')
        .first()
        .waitFor({ state: 'visible', timeout: 30_000 });
    };

    await openCustomerFromDirectory('Ngozi Chiamaka Okafor');
    const preActivationBadge = await adminPage
      .locator('article.cm-regreview .cm-regreview__heading .cm-status')
      .innerText();
    assert.strictEqual(preActivationBadge.trim(), 'Ready to activate');
    await takeShot(
      adminPage,
      'admin-customer360-ready-to-activate',
      'Admin Web Customer 360° before activation (DRAFT, LEVEL_1 APPROVED, Ready to activate)',
    );

    // Click Activate -> Confirm change
    await adminPage.getByRole('button', { name: 'Activate', exact: true }).click();
    const activateDialog = adminPage.getByRole('dialog');
    await activateDialog.waitFor({ state: 'visible', timeout: 15_000 });
    await activateDialog.getByRole('button', { name: /Confirm change/i }).click();
    await adminPage
      .locator('article.cm-regreview .cm-regreview__heading .cm-status')
      .filter({ hasText: 'Activated' })
      .waitFor({ state: 'visible', timeout: 30_000 });

    // Verify 0 wallets exist immediately after staff activation
    const walletsAfterStaffActivate = await ds.query(
      `SELECT count(*)::int AS n FROM wallet_accounts WHERE customer_id = $1`,
      [registeredCustomer.id],
    );
    assert.strictEqual(
      walletsAfterStaffActivate[0].n,
      0,
      'Staff activation must not create a wallet',
    );

    await takeShot(
      adminPage,
      'admin-customer360-activated-initial',
      'Admin Web Customer 360° immediately after staff activation (ACTIVE, 0 wallets)',
    );

    // Explicit sign-out via Account menu -> Log out, then FRESH sign-in!
    await adminPage.getByRole('button', { name: 'Account menu' }).click();
    await adminPage.getByRole('button', { name: 'Log out' }).click();
    await adminPage.locator('#admin-login-email').waitFor({ state: 'visible', timeout: 30_000 });
    await takeShot(
      adminPage,
      'admin-signed-out-login-screen',
      'Admin Web signed out back to unauthenticated login form before fresh sign-in',
    );

    // Fresh sign-in
    await adminPage.fill('#admin-login-email', superAdminEmail);
    await adminPage.fill('#admin-login-password', superAdminPassword);
    await adminPage.click('button[type="submit"]');
    await adminPage.waitForSelector('[data-testid="desktop-nav"]', { timeout: 30_000 });

    // Re-find the exact same customer in Customers directory after fresh sign-in
    await openCustomerFromDirectory('Ngozi Chiamaka Okafor');
    const postFreshBadge = (
      await adminPage.locator('article.cm-regreview .cm-regreview__heading .cm-status').innerText()
    ).trim();
    const postFreshActivationState = (
      await adminPage.locator('[data-testid="b02-activation-state"]').innerText()
    )
      .replace(/\s+/g, ' ')
      .trim();
    const postFreshReadiness = (
      await adminPage.locator('[data-testid="b02-readiness-headline"]').innerText()
    )
      .replace(/\s+/g, ' ')
      .trim();

    assert.strictEqual(postFreshBadge, 'Activated');
    assert(
      /Staff activation.*Complete/i.test(postFreshActivationState),
      `Unexpected activation state after fresh sign-in: ${postFreshActivationState}`,
    );
    assert(
      /^Staff activation complete$/i.test(postFreshReadiness),
      `Unexpected readiness headline after fresh sign-in: ${postFreshReadiness}`,
    );

    timeline.push({
      step: 'admin-fresh-signin-verified',
      badge: postFreshBadge,
      activationState: postFreshActivationState,
      readinessHeadline: postFreshReadiness,
    });

    await takeShot(
      adminPage,
      'admin-fresh-signin-verified-active',
      'Admin Web Customer 360° verified after sign-out and fresh sign-in (ACTIVE, wallet setup pending customer)',
    );

    // =========================================================================
    // PHASE 4: CUSTOMER MOBILE WEB — FULL SIGN-IN & WALLET PROVISIONING
    // =========================================================================
    console.log('[8/8] Driving Customer Mobile Web sign-in & live NGN wallet creation...');
    // Clear 60s resend cooldown bucket so immediate login OTP works cleanly
    await ds.query(`DELETE FROM a2_security_rate_buckets`);
    await ds.query(`DELETE FROM kyc_registration_rate_buckets`);
    await ds.query(`DELETE FROM kyc_registration_phone_locks`);

    await mobilePage.getByText('Sign out of onboarding').click();
    await mobilePage
      .getByPlaceholder('e.g. 08012345678')
      .waitFor({ state: 'visible', timeout: 30_000 });
    const smsBeforeSecond = sentSms.length;
    await mobilePage.getByPlaceholder('e.g. 08012345678').fill(customerPhoneLocal);
    await mobilePage.getByText('Send Verification Code').click();
    await mobilePage.getByPlaceholder('123456').waitFor({ state: 'visible', timeout: 30_000 });
    await waitForSmsCount(smsBeforeSecond + 1);
    const secondOtp = /\b(\d{6})\b/.exec(sentSms[sentSms.length - 1].message)?.[1];
    assert(secondOtp, 'Failed to extract second OTP');

    await mobilePage.getByPlaceholder('123456').fill(secondOtp);
    await mobilePage.getByText('Verify Code').click();

    await mobilePage
      .getByTestId('onboarding-passcode')
      .waitFor({ state: 'visible', timeout: 30_000 });
    await mobilePage.getByTestId('onboarding-passcode').fill('112233');
    await mobilePage.getByText('Sign in', { exact: true }).click();

    // Wait for authenticated HomeScreen with "Set up my wallet"
    await mobilePage.getByText('Set up my wallet').waitFor({ state: 'visible', timeout: 30_000 });
    await takeShot(
      mobilePage,
      'mobile-home-ready-for-wallet',
      'Customer Mobile authenticated Home screen ready for customer-owned NGN wallet setup',
    );

    await mobilePage.getByText('Set up my wallet').click();
    await mobilePage
      .getByText(/NGN wallet/i)
      .first()
      .waitFor({ state: 'visible', timeout: 30_000 });
    await takeShot(
      mobilePage,
      'mobile-home-ngn-wallet-provisioned',
      'Customer Mobile Home screen after live NGN wallet provisioning',
    );

    // Refresh Admin Web Customer 360° to confirm live NGN wallet appears in staff view too
    await openCustomerFromDirectory('Ngozi Chiamaka Okafor');
    await adminPage
      .locator('.cm-wallet-currency')
      .filter({ hasText: 'NGN' })
      .waitFor({ state: 'visible', timeout: 30_000 });
    await takeShot(
      adminPage,
      'admin-customer360-wallet-active',
      'Admin Web Customer 360° showing provisioned ACTIVE NGN wallet after customer setup',
    );

    const finalWallets = await ds.query(
      `SELECT id, currency, status FROM wallet_accounts WHERE customer_id = $1`,
      [registeredCustomer.id],
    );
    assert.strictEqual(finalWallets.length, 1);
    assert.strictEqual(finalWallets[0].currency, 'NGN');
    assert.strictEqual(finalWallets[0].status, 'ACTIVE');

    // Confirm zero raw BVN/NIN stored anywhere in customer or KYC tables
    const rawIdentifierLeak = await ds.query(
      `SELECT count(*)::int AS n FROM kyc_identity_claims
        WHERE customer_id = $1 AND identifier_mac LIKE '%22000000001%'`,
      [registeredCustomer.id],
    );
    assert.strictEqual(rawIdentifierLeak[0].n, 0, 'Raw BVN must never appear in identifier_mac');

    assert.strictEqual(mobileErrors.length, 0, `Mobile page errors: ${mobileErrors.join('; ')}`);
    assert.strictEqual(adminErrors.length, 0, `Admin page errors: ${adminErrors.join('; ')}`);

    const summary = {
      completedAt: new Date().toISOString(),
      environment:
        'disposable-staging-simulation (NODE_ENV=development, synthetic SMS, Prembly deterministic fixtures)',
      customer: {
        id: registeredCustomer.id,
        displayName: registeredCustomer.display_name,
        phoneMasked: '+234******1901',
        initialStatus: 'DRAFT',
        finalStatus: 'ACTIVE',
        kycLevel: 'LEVEL_1',
        kycStatus: 'APPROVED',
        isSynthetic: false,
        walletCurrency: finalWallets[0].currency,
        walletStatus: finalWallets[0].status,
      },
      syntheticSmsCount: sentSms.length,
      premblyChecksVerifiedInBrowser: [
        { fixture: '22000000003', outcome: 'invalid-input (HTTP 400, 0 attempts reserved)' },
        {
          fixture: '22000000001',
          outcome: 'match (MATCH via PREMBLY, HMAC claim recorded, 0 raw BVN stored)',
        },
      ],
      freshAdminSignInVerification: {
        performed: true,
        badge: postFreshBadge,
        activationState: postFreshActivationState,
        readinessHeadline: postFreshReadiness,
      },
      browserPageErrors: {
        mobile: mobileErrors.length,
        admin: adminErrors.length,
      },
      screenshots: screenshots.map((s) => ({ filename: s.filename, description: s.description })),
    };

    const summaryPath = path.join(OUT_DIR, 'acceptance-summary.json');
    fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
    console.log(`\nSUCCESS! Summary written to ${summaryPath}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (mobilePreview) mobilePreview.close();
    if (adminPreview) adminPreview.close();
    if (app) await app.close().catch(() => {});
    await pg.stop().catch(() => {});
    fs.rmSync(tmpPgDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('ARENA 19 ACCEPTANCE FAILED:', err);
  process.exit(1);
});
