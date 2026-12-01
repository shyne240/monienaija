#!/usr/bin/env node
'use strict';

/**
 * ARENA 4 (B01) — real-Chromium Playwright acceptance against disposable PostgreSQL
 * with deployed-equivalent runtime/authority/migrator DB role separation.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { createHash, pbkdf2Sync, randomBytes, randomUUID } = require('node:crypto');
const { Client } = require('pg');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const DIST = path.resolve(process.env.B01_DIST_DIR || '/tmp/b01-admin-dist');
const OUT = path.resolve(
  process.env.B01_OUT_DIR ||
    path.join(__dirname, '..', 'docs', 'integration', 'evidence', 'b01-workforce-directory'),
);
const API_PORT = Number(process.env.B01_API_PORT || 4410);
const PREVIEW_PORT = Number(process.env.B01_PREVIEW_PORT || 4411);
const BASE_URL = `http://127.0.0.1:${PREVIEW_PORT}`;
const DB_NAME = process.env.B01_DB_NAME || 'monienaija_b01_browser';
const ISSUER =
  process.env.A2_WORKFORCE_OIDC_ISSUER || 'https://local-dev-identity.monienaija.invalid';

const ROLES = {
  runtimeRole: 'mn_b01_brw_runtime',
  runtimePassword: 'Mn_B01_Runtime_Pass_991!',
  authorityRole: 'mn_b01_brw_authority',
  authorityPassword: 'Mn_B01_Authority_Pass_991!',
  migratorRole: 'mn_b01_brw_migrator',
  migratorPassword: 'Mn_B01_Migrator_Pass_991!',
};

const SENSITIVE_PATTERN =
  /tokenHash|token_hash|passwordHash|password_hash|assertionEvidence|assertion_evidence|revokeReason|revoke_reason|"subject":|"issuer":/;

const checks = [];
function record(id, ok, detail) {
  checks.push({ id, ok: Boolean(ok), detail: String(detail ?? '').slice(0, 500) });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${id} :: ${String(detail ?? '').slice(0, 220)}\n`);
}

const sha256 = (v) => createHash('sha256').update(v).digest('hex');
const principalFor = (email) =>
  `${ISSUER}:local-admin-credential:${sha256(email.trim().toLowerCase()).slice(0, 32)}`;

function hashPassword(password) {
  const salt = randomBytes(16);
  const digest = pbkdf2Sync(password, salt, 10_000, 32, 'sha256');
  return `PBKDF2$sha256$10000$${salt.toString('base64url')}$${digest.toString('base64url')}`;
}

function adminConfig(database) {
  return {
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 5432),
    database,
    user: process.env.DB_USER || 'monienaija_dev',
    password: process.env.DB_PASSWORD || 'monienaija_dev_local',
  };
}

function assertLoopback() {
  const host = process.env.DB_HOST || '127.0.0.1';
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error(`Refusing to run against non-loopback DB_HOST=${host}`);
  }
}

async function provisionDisposableDatabase() {
  assertLoopback();
  const { DataSource } = require('typeorm');
  const provisionEnv = {
    ...process.env,
    RUNTIME_DB_USER: ROLES.runtimeRole,
    RUNTIME_DB_PASSWORD: ROLES.runtimePassword,
    AUTHORITY_DB_USER: ROLES.authorityRole,
    AUTHORITY_DB_PASSWORD: ROLES.authorityPassword,
    MIGRATOR_DB_USER: ROLES.migratorRole,
    MIGRATOR_DB_PASSWORD: ROLES.migratorPassword,
  };
  const provisionScript = path.join(__dirname, 'provision-database-roles.js');

  execFileSync(process.execPath, [provisionScript, '--phase=cluster'], {
    env: { ...provisionEnv, PROVISION_DATABASE: 'false' },
    stdio: 'inherit',
  });

  const rootClient = new Client(adminConfig(process.env.DB_NAME || 'monienaija'));
  await rootClient.connect();
  try {
    await rootClient.query(`DROP DATABASE IF EXISTS "${DB_NAME}" WITH (FORCE)`);
    await rootClient.query(`CREATE DATABASE "${DB_NAME}" OWNER "${ROLES.migratorRole}"`);
  } finally {
    await rootClient.end();
  }

  execFileSync(process.execPath, [provisionScript, '--phase=before-migrations'], {
    env: { ...provisionEnv, DB_NAME, PROVISION_DATABASE: 'false' },
    stdio: 'inherit',
  });

  const migratorDs = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 5432),
    database: DB_NAME,
    username: ROLES.migratorRole,
    password: ROLES.migratorPassword,
    migrationsTableName: 'typeorm_migrations',
    migrations: [path.join(__dirname, '..', 'dist', 'migrations', '*.js')],
    synchronize: false,
  });
  await migratorDs.initialize();
  try {
    await migratorDs.runMigrations({ transaction: 'all' });
  } finally {
    await migratorDs.destroy();
  }

  execFileSync(process.execPath, [provisionScript, '--phase=after-migrations'], {
    env: { ...provisionEnv, DB_NAME, PROVISION_DATABASE: 'false' },
    stdio: 'inherit',
  });

  // Verify runtime role is denied direct read of a2_workforce_sessions
  const runtimeCheck = new Client({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 5432),
    database: DB_NAME,
    user: ROLES.runtimeRole,
    password: ROLES.runtimePassword,
  });
  await runtimeCheck.connect();
  let deniedRuntimeSessionRead = false;
  try {
    await runtimeCheck.query('SELECT id, token_hash FROM a2_workforce_sessions LIMIT 1');
  } catch (err) {
    deniedRuntimeSessionRead = /permission denied/i.test(String(err.message));
  } finally {
    await runtimeCheck.end();
  }
  record(
    'DB-RUNTIME-SESSION-DENIED',
    deniedRuntimeSessionRead,
    deniedRuntimeSessionRead
      ? `${ROLES.runtimeRole} denied direct SELECT on a2_workforce_sessions`
      : 'Runtime role unexpectedly read a2_workforce_sessions',
  );
}

async function seedAccounts() {
  const adminClient = new Client(adminConfig(DB_NAME));
  await adminClient.connect();
  const authorityClient = new Client({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 5432),
    database: DB_NAME,
    user: ROLES.authorityRole,
    password: ROLES.authorityPassword,
  });
  await authorityClient.connect();

  const staff = [
    {
      email: 'super-admin@monienaija.local',
      password: 'MonieNaija_SUPER_ADMIN_123!',
      role: 'SUPER_ADMIN',
    },
    {
      email: 'ada.okafor@monienaija.local',
      password: 'MonieNaija_ADA_123!',
      role: 'ADMINISTRATOR',
    },
    {
      email: 'chidi.nnamdi@monienaija.local',
      password: 'MonieNaija_CHIDI_123!',
      role: 'FINANCE_AUDITOR',
    },
    {
      email: 'bode.adeyemi@monienaija.local',
      password: 'MonieNaija_BODE_123!',
      role: 'FINANCE_CONTROLLER',
    },
    {
      email: 'zainab.usman@monienaija.local',
      password: 'MonieNaija_ZAINAB_123!',
      role: 'FINANCE_PREPARER',
    },
    {
      email: 'operations@monienaija.local',
      password: 'MonieNaija_OPERATIONS_123!',
      role: 'OPERATIONS',
    },
  ];

  const assignRole = async (principalId, roleKey) => {
    await authorityClient.query(
      `INSERT INTO a2_finance_role_assignments
        (id, assignment_reference, assignment_version, principal_id, role_key, scopes, status,
         initiated_scope, interim, effective_from, effective_to, assigned_by, assigned_at,
         approval_ids, audit_references)
       VALUES ($1,$2,1,$3,$4,'[]','ACTIVE','SUPER_ADMIN_SCOPE',true,
               now()-interval '1 minute', now()+interval '1 year', 'b01-browser-seed', now(),
               '[]','[]')`,
      [randomUUID(), `b01-seed-${roleKey}-${randomUUID().slice(0, 8)}`, principalId, roleKey],
    );
  };

  try {
    for (const user of staff) {
      await adminClient.query(
        `INSERT INTO local_admin_credentials (id, email, password_hash, hash_algorithm)
         VALUES ($1, $2, $3, 'PBKDF2')`,
        [randomUUID(), user.email, hashPassword(user.password)],
      );
      await assignRole(principalFor(user.email), user.role);
    }

    const kanoInstId = randomUUID();
    const lagosInstId = randomUUID();
    await adminClient.query(
      `INSERT INTO financial_institutions (id, reference, code, legal_name, institution_type, created_by)
       VALUES ($1, $2, 'B01KANO', 'Kano Microfinance Bank', 'PSP', 'b01-browser-seed'),
              ($3, $4, 'B01LAGOS', 'Lagos Zenith Bank', 'PSP', 'b01-browser-seed')`,
      [
        kanoInstId,
        `B01-FI-${kanoInstId.slice(0, 8).toUpperCase()}`,
        lagosInstId,
        `B01-FI-${lagosInstId.slice(0, 8).toUpperCase()}`,
      ],
    );

    const extraScopedStaff = [
      {
        email: 'tunde.ade@monienaija.local',
        password: 'MonieNaija_TUNDE_123!',
        role: 'OPERATIONS',
      },
      {
        email: 'ngozi.foreign@monienaija.local',
        password: 'MonieNaija_NGOZI_123!',
        role: 'FINANCE_AUDITOR',
      },
    ];
    for (const user of extraScopedStaff) {
      await adminClient.query(
        `INSERT INTO local_admin_credentials (id, email, password_hash, hash_algorithm)
         VALUES ($1, $2, $3, 'PBKDF2')`,
        [randomUUID(), user.email, hashPassword(user.password)],
      );
      await assignRole(principalFor(user.email), user.role);
    }

    await authorityClient.query(
      `INSERT INTO workforce_institution_assignments (principal_id, institution_id, status, granted_by)
       VALUES ($1, $2, 'ACTIVE', 'b01-browser-seed'),
              ($3, $2, 'ACTIVE', 'b01-browser-seed'),
              ($4, $5, 'ACTIVE', 'b01-browser-seed')`,
      [
        principalFor('ada.okafor@monienaija.local'),
        kanoInstId,
        principalFor('tunde.ade@monienaija.local'),
        principalFor('ngozi.foreign@monienaija.local'),
        lagosInstId,
      ],
    );

    const supportId = randomUUID();
    await adminClient.query(
      `INSERT INTO support_workforce_users (id, username, password_hash, hash_algorithm, status, created_by)
       VALUES ($1, 'tunde.support', $2, 'PBKDF2', 'ACTIVE', 'b01-browser-seed')`,
      [supportId, hashPassword('Tunde-Support!123')],
    );
    await assignRole(supportId, 'FINANCE_AUDITOR');
    return { kanoInstId, lagosInstId };
  } finally {
    await authorityClient.end();
    await adminClient.end();
  }
}

async function startServer() {
  const child = spawn(
    process.execPath,
    [path.join(__dirname, 'b9-real-session-server.cjs'), DIST],
    {
      cwd: path.join(__dirname, '..'),
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DB_NAME,
        DB_USER: ROLES.runtimeRole,
        DB_PASSWORD: ROLES.runtimePassword,
        PROTECTED_AUTHORITY_DB_USER: ROLES.authorityRole,
        PROTECTED_AUTHORITY_DB_PASSWORD: ROLES.authorityPassword,
        A2_WORKFORCE_ENABLED: 'true',
        A5_PILOT_EMERGENCY_STOP: 'true',
        KYC_TIER_WORKER_ENABLED: 'false',
        B9_API_PORT: String(API_PORT),
        B9_PREVIEW_PORT: String(PREVIEW_PORT),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timed out')), 45_000);
    let logs = '';
    child.stdout.on('data', (chunk) => {
      logs += chunk.toString();
      if (logs.includes('B9_SERVER_READY')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', (chunk) => {
      logs += chunk.toString();
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited early (${code}): ${logs.slice(-1500)}`));
    });
  });

  return child;
}

async function launchChromium() {
  const sparticuz = require('@sparticuz/chromium').default;
  const { chromium } = require('playwright');
  const execPath = await sparticuz.executablePath();
  process.env.LD_LIBRARY_PATH = '/tmp/al2023/lib';
  return chromium.launch({
    executablePath: execPath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
}

async function dropDisposableDatabase() {
  const rootClient = new Client(adminConfig(process.env.DB_NAME || 'monienaija'));
  await rootClient.connect();
  try {
    await rootClient.query(`DROP DATABASE IF EXISTS "${DB_NAME}" WITH (FORCE)`);
  } finally {
    await rootClient.end();
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  await provisionDisposableDatabase();
  const { kanoInstId, lagosInstId } = await seedAccounts();
  const server = await startServer();
  const browser = await launchChromium();

  const pageErrors = [];
  const consoleErrors = [];
  const apiBodies = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('response', async (res) => {
      if (res.url().includes('/api/v1/internal/workforce/directory')) {
        const text = await res.text().catch(() => '');
        apiBodies.push({ status: res.status(), url: res.url(), text });
      }
    });

    const signIn = async (email, password) => {
      await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
      await page.evaluate(() => window.localStorage.clear());
      await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
      await page.fill('#admin-login-email', email);
      await page.fill('#admin-login-password', password);
      await page.click('button[type="submit"]');
      await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 20_000 });
    };

    const openSidebarWorkforceDirectory = async () => {
      const item = page.locator('[data-testid="nav-workforceDirectory"]');
      if (!(await item.isVisible().catch(() => false))) {
        const section = page.locator('[data-testid="section-platform"]').first();
        if ((await section.getAttribute('aria-expanded')) === 'false') {
          await section.click();
        }
      }
      const [res] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/v1/internal/workforce/directory?')),
        item.click(),
      ]);
      return res;
    };

    // 1. Authorized SUPER_ADMIN opens Workforce directory from sidebar
    await signIn('super-admin@monienaija.local', 'MonieNaija_SUPER_ADMIN_123!');
    const initialRes = await openSidebarWorkforceDirectory();
    await page.waitForSelector('[data-testid="a4-workforce-pagination-summary"]', {
      timeout: 15_000,
    });
    const initialBody = await initialRes.text();
    const hasAdaName = (await page.locator('body').innerText()).includes(
      'ada.okafor@monienaija.local',
    );
    record(
      'SIDEBAR-OPEN-AND-200',
      initialRes.status() === 200 && hasAdaName && !SENSITIVE_PATTERN.test(initialBody),
      `status=${initialRes.status()} adaVisible=${hasAdaName}`,
    );
    await page.screenshot({ path: path.join(OUT, '01-directory-loaded.png'), fullPage: true });

    // 2. Paginate (limit=5 -> page 1 -> Next page -> page 2 -> Previous page -> page 1)
    const [limitRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('limit=5')),
      page.selectOption('#a4-workforce-limit', '5'),
    ]);
    await page.waitForFunction(() =>
      document
        .querySelector('[data-testid="a4-workforce-pagination-summary"]')
        ?.textContent?.includes('page 1 of 2'),
    );
    const [page2Res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('page=2')),
      page.click('[data-testid="a4-workforce-next-page"]'),
    ]);
    await page.waitForFunction(() =>
      document
        .querySelector('[data-testid="a4-workforce-pagination-summary"]')
        ?.textContent?.includes('page 2 of 2'),
    );
    await page.screenshot({
      path: path.join(OUT, '02-directory-paginated-page2.png'),
      fullPage: true,
    });
    const [page1AgainRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('page=1')),
      page.click('[data-testid="a4-workforce-prev-page"]'),
    ]);
    await page.waitForFunction(() =>
      document
        .querySelector('[data-testid="a4-workforce-pagination-summary"]')
        ?.textContent?.includes('page 1 of 2'),
    );
    record(
      'PAGINATION',
      limitRes.status() === 200 && page2Res.status() === 200 && page1AgainRes.status() === 200,
      `limit5=${limitRes.status()} page2=${page2Res.status()} page1=${page1AgainRes.status()}`,
    );

    // 3. Search with no matches (distinct state)
    await page.fill('#a4-workforce-search', 'nobody-matches-b01');
    await Promise.all([
      page.waitForResponse((r) => r.url().includes('search=nobody-matches-b01')),
      page.click('button:has-text("Apply filters")'),
    ]);
    await page.waitForSelector('[data-testid="a4-workforce-no-matches"]', { timeout: 10_000 });
    const noMatchesOnly =
      (await page.locator('[data-testid="a4-workforce-no-matches"]').isVisible()) &&
      !(await page
        .locator('[data-testid="a4-workforce-empty-directory"]')
        .isVisible()
        .catch(() => false)) &&
      !(await page
        .locator('[data-testid="a4-workforce-read-error"]')
        .isVisible()
        .catch(() => false));
    record(
      'STATE-SEARCH-NO-MATCHES',
      noMatchesOnly,
      'Distinct search-with-no-matches state rendered',
    );
    await page.screenshot({
      path: path.join(OUT, '03-directory-search-no-matches.png'),
      fullPage: true,
    });

    // Clear filters
    await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/v1/internal/workforce/directory?')),
      page
        .locator('[data-testid="a4-workforce-no-matches"] button:has-text("Clear filters")')
        .click(),
    ]);
    await page.waitForSelector('[data-testid="a4-workforce-pagination-summary"]', {
      timeout: 10_000,
    });

    // 4. Search by name & inspect staff record
    await page.fill('#a4-workforce-search', 'ada.okafor');
    const [searchRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('search=ada.okafor')),
      page.click('button:has-text("Apply filters")'),
    ]);
    await page.waitForFunction(() =>
      document
        .querySelector('[data-testid="a4-workforce-pagination-summary"]')
        ?.textContent?.includes('1 principal'),
    );
    const [detailRes] = await Promise.all([
      page.waitForResponse((r) =>
        /\/api\/v1\/internal\/workforce\/directory\/[^?]+$/.test(r.url()),
      ),
      page.click('button:has-text("View details")'),
    ]);
    await page.waitForSelector('[aria-label="Workforce principal detail"]', { timeout: 10_000 });
    const detailBody = await detailRes.text();
    const detailText = await page.locator('[aria-label="Workforce principal detail"]').innerText();
    const detailOk =
      searchRes.status() === 200 &&
      detailRes.status() === 200 &&
      detailText.includes('ada.okafor@monienaija.local') &&
      detailText.includes('Kano Microfinance Bank') &&
      !SENSITIVE_PATTERN.test(detailBody);
    record(
      'SEARCH-BY-NAME-AND-INSPECT',
      detailOk,
      `search=${searchRes.status()} detail=${detailRes.status()} redacted=${!SENSITIVE_PATTERN.test(detailBody)}`,
    );
    await page.screenshot({
      path: path.join(OUT, '04-directory-search-and-detail.png'),
      fullPage: true,
    });

    // 5. Carry selected person into Role Governance without copying a UUID
    await Promise.all([
      page.waitForResponse((r) =>
        /\/api\/v1\/internal\/workforce\/directory\/[^?]+$/.test(r.url()),
      ),
      page.click('[data-testid="a4-govern-access"]'),
    ]);
    await page.waitForSelector('[data-testid="role-target-identity"]', { timeout: 15_000 });
    const targetCardText = await page.locator('[data-testid="role-target-identity"]').innerText();
    const targetInputVal = await page
      .locator('#role-target-principal')
      .inputValue()
      .catch(() => '');
    const handoffOk =
      targetCardText.includes('ada.okafor@monienaija.local') &&
      targetInputVal === principalFor('ada.okafor@monienaija.local');
    record(
      'HANDOFF-TO-ROLE-GOVERNANCE',
      handoffOk,
      `card="${targetCardText.split('\n')[0]}" prefilled=${Boolean(targetInputVal)}`,
    );
    await page.screenshot({
      path: path.join(OUT, '05-role-governance-handoff.png'),
      fullPage: true,
    });

    // 6. Distinct failed-read state (SIMULATED via Playwright page.route -> Retry recovers live)
    let failOnce = true;
    await page.route('**/api/v1/internal/workforce/directory?*', async (route) => {
      if (failOnce) {
        failOnce = false;
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 500, message: 'Simulated outage' }),
        });
        return;
      }
      await route.continue();
    });
    const navWorkforce = page.locator('[data-testid="nav-workforceDirectory"]');
    if (!(await navWorkforce.isVisible().catch(() => false))) {
      const section = page.locator('[data-testid="section-platform"]').first();
      if ((await section.getAttribute('aria-expanded')) === 'false') {
        await section.click();
      }
    }
    await navWorkforce.click();
    const discard = page.locator('button:has-text("Discard and leave")').first();
    if (await discard.isVisible().catch(() => false)) await discard.click();
    await page.waitForSelector('[data-testid="a4-workforce-read-error"]', { timeout: 10_000 });
    const failedStateOk =
      (await page.locator('[data-testid="a4-workforce-read-error"]').isVisible()) &&
      !(await page
        .locator('[data-testid="a4-workforce-empty-directory"]')
        .isVisible()
        .catch(() => false)) &&
      !(await page
        .locator('[data-testid="a4-workforce-no-matches"]')
        .isVisible()
        .catch(() => false));
    await page.screenshot({ path: path.join(OUT, '06-directory-failed-read.png'), fullPage: true });
    await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/v1/internal/workforce/directory?') && r.status() === 200,
      ),
      page.click('[data-testid="a4-workforce-read-error"] button:has-text("Retry")'),
    ]);
    await page.waitForSelector('[data-testid="a4-workforce-pagination-summary"]', {
      timeout: 10_000,
    });
    await page.unroute('**/api/v1/internal/workforce/directory?*');
    record(
      'SIMULATED-STATE-FAILED-READ-AND-RETRY',
      failedStateOk,
      'Simulated 500 read error via page.route rendered distinctly and Retry recovered live',
    );

    // 7. Distinct empty-directory state (SIMULATED unfiltered total=0 via page.route)
    await page.route('**/api/v1/internal/workforce/directory?*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [],
          total: 0,
          page: 1,
          limit: 20,
          totalPages: 0,
          hasNextPage: false,
          accessMode: 'READ_ONLY',
        }),
      });
    });
    await page.click('button:has-text("Apply filters")');
    await page.waitForSelector('[data-testid="a4-workforce-empty-directory"]', { timeout: 10_000 });
    const emptyDirOk =
      (await page.locator('[data-testid="a4-workforce-empty-directory"]').isVisible()) &&
      !(await page
        .locator('[data-testid="a4-workforce-no-matches"]')
        .isVisible()
        .catch(() => false)) &&
      !(await page
        .locator('[data-testid="a4-workforce-read-error"]')
        .isVisible()
        .catch(() => false));
    await page.screenshot({ path: path.join(OUT, '07-directory-empty.png'), fullPage: true });
    await page.unroute('**/api/v1/internal/workforce/directory?*');
    record(
      'SIMULATED-STATE-EMPTY-DIRECTORY',
      emptyDirOk,
      'Simulated empty directory via page.route rendered distinctly from no-matches and error',
    );

    // 8. Scoped operator acceptance: name search -> open detail -> Govern access ->
    //    foreign direct 404 -> separate-session scope revocation while signed in ->
    //    verify directory, open detail, and Role Governance clear stale UI & explain next steps
    const opContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const opPage = await opContext.newPage();
    opPage.on('pageerror', (err) => pageErrors.push(err.message));
    opPage.on('response', async (res) => {
      if (res.url().includes('/api/v1/internal/workforce/directory')) {
        const text = await res.text().catch(() => '');
        apiBodies.push({ status: res.status(), url: res.url(), text });
      }
    });

    await opPage.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await opPage.fill('#admin-login-email', 'ada.okafor@monienaija.local');
    await opPage.fill('#admin-login-password', 'MonieNaija_ADA_123!');
    await opPage.click('button[type="submit"]');
    await opPage.waitForSelector('[data-testid="desktop-nav"]', { timeout: 20_000 });

    const opSidebarDir = opPage.locator('[data-testid="nav-workforceDirectory"]');
    if (!(await opSidebarDir.isVisible().catch(() => false))) {
      const sec = opPage.locator('[data-testid="section-platform"]').first();
      if ((await sec.getAttribute('aria-expanded')) === 'false') await sec.click();
    }
    const [opListRes] = await Promise.all([
      opPage.waitForResponse((r) => r.url().includes('/api/v1/internal/workforce/directory?')),
      opSidebarDir.click(),
    ]);
    await opPage.waitForSelector('[data-testid="a4-workforce-pagination-summary"]', {
      timeout: 15_000,
    });
    const opListBody = await opListRes.text();
    const foreignHiddenInList = !opListBody.includes('ngozi.foreign@monienaija.local');

    // Direct access checks to foreign staff record & foreign institution filter (404 anti-probe)
    const tundeId = principalFor('tunde.ade@monienaija.local');
    const ngoziId = principalFor('ngozi.foreign@monienaija.local');
    const foreignChecks = await opPage.evaluate(
      async ({ ngoziPrincipalId, foreignInstId }) => {
        const token = localStorage.getItem('admin_workforce_token');
        const detailResp = await fetch(
          `/api/v1/internal/workforce/directory/${encodeURIComponent(ngoziPrincipalId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        const filterResp = await fetch(
          `/api/v1/internal/workforce/directory?institutionId=${encodeURIComponent(foreignInstId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        return { detailStatus: detailResp.status, filterStatus: filterResp.status };
      },
      { ngoziPrincipalId: ngoziId, foreignInstId: lagosInstId },
    );
    record(
      'SCOPED-FOREIGN-RECORD-404',
      foreignHiddenInList &&
        foreignChecks.detailStatus === 404 &&
        foreignChecks.filterStatus === 404,
      `foreignHidden=${foreignHiddenInList} directDetail=${foreignChecks.detailStatus} foreignFilter=${foreignChecks.filterStatus}`,
    );

    // Search scoped staff member by name (no UUID copied!)
    await opPage.fill('#a4-workforce-search', 'tunde.ade');
    await Promise.all([
      opPage.waitForResponse((r) => r.url().includes('search=tunde.ade')),
      opPage.click('button:has-text("Apply filters")'),
    ]);
    await opPage.waitForFunction(() =>
      document
        .querySelector('[data-testid="a4-workforce-pagination-summary"]')
        ?.textContent?.includes('1 principal'),
    );
    await Promise.all([
      opPage.waitForResponse((r) =>
        /\/api\/v1\/internal\/workforce\/directory\/[^?]+$/.test(r.url()),
      ),
      opPage.click('button:has-text("View details")'),
    ]);
    await opPage.waitForSelector('[aria-label="Workforce principal detail"]', { timeout: 10_000 });
    const scopedDetailHeading = await opPage
      .locator('[aria-label="Workforce principal detail"] h3')
      .first()
      .innerText();

    // Open a second tab in the same signed-in operator context keeping Tunde's detail open
    const opDetailTab = await opContext.newPage();
    await opDetailTab.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await opDetailTab.waitForSelector('[data-testid="desktop-nav"]', { timeout: 20_000 });
    const tabSidebarDir = opDetailTab.locator('[data-testid="nav-workforceDirectory"]');
    if (!(await tabSidebarDir.isVisible().catch(() => false))) {
      const sec = opDetailTab.locator('[data-testid="section-platform"]').first();
      if ((await sec.getAttribute('aria-expanded')) === 'false') await sec.click();
    }
    await Promise.all([
      opDetailTab.waitForResponse((r) => r.url().includes('/api/v1/internal/workforce/directory?')),
      tabSidebarDir.click(),
    ]);
    await opDetailTab.waitForSelector('[data-testid="a4-workforce-pagination-summary"]', {
      timeout: 15_000,
    });
    await opDetailTab.fill('#a4-workforce-search', 'tunde.ade');
    await Promise.all([
      opDetailTab.waitForResponse((r) => r.url().includes('search=tunde.ade')),
      opDetailTab.click('button:has-text("Apply filters")'),
    ]);
    await opDetailTab.waitForFunction(() =>
      document
        .querySelector('[data-testid="a4-workforce-pagination-summary"]')
        ?.textContent?.includes('1 principal'),
    );
    await Promise.all([
      opDetailTab.waitForResponse((r) =>
        /\/api\/v1\/internal\/workforce\/directory\/[^?]+$/.test(r.url()),
      ),
      opDetailTab.click('button:has-text("View details")'),
    ]);
    await opDetailTab.waitForSelector('[aria-label="Workforce principal detail"]', {
      timeout: 10_000,
    });

    // On opPage, follow Govern access into Role Governance
    await Promise.all([
      opPage.waitForResponse((r) =>
        /\/api\/v1\/internal\/workforce\/directory\/[^?]+$/.test(r.url()),
      ),
      opPage.click('[data-testid="a4-govern-access"]'),
    ]);
    await opPage.waitForSelector('[data-testid="role-target-identity"]', { timeout: 15_000 });
    const preRevokeCard = await opPage.locator('[data-testid="role-target-identity"]').innerText();
    const operatorSessionBefore = await opPage.evaluate(() =>
      localStorage.getItem('admin_workforce_session_id'),
    );

    // Separate authorized SUPER_ADMIN session revokes Tunde's Kano institution scope live
    const superAuthResp = await fetch(
      `http://127.0.0.1:${API_PORT}/api/v1/internal/a2/workforce/local-admin-sessions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'super-admin@monienaija.local',
          password: 'MonieNaija_SUPER_ADMIN_123!',
        }),
      },
    );
    const superAuth = await superAuthResp.json();
    const superToken = superAuth.sessionToken || superAuth.accessToken || superAuth.token;
    if (!superToken) {
      throw new Error(`SUPER_ADMIN login did not return token: ${JSON.stringify(superAuth)}`);
    }
    const revokeScopeResp = await fetch(
      `http://127.0.0.1:${API_PORT}/api/v1/internal/institutions/${kanoInstId}/workforce/${encodeURIComponent(tundeId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${superToken}` },
      },
    );

    // Operator stays signed in on Role Governance and attempts to proceed -> 404 clears stale handoff
    await opPage.selectOption('#role-key', 'CUSTOMER_SERVICE');
    await opPage.fill('#role-effective-from', '2026-12-02T10:00');
    await opPage.fill('#role-effective-to', '2027-01-02T10:00');
    const [handoff404Res] = await Promise.all([
      opPage.waitForResponse((r) =>
        /\/api\/v1\/internal\/workforce\/directory\/[^?]+$/.test(r.url()),
      ),
      opPage.click('button:has-text("Commit Role Assignment")'),
    ]);
    await opPage.waitForSelector('[data-testid="role-target-identity-problem"]', {
      timeout: 10_000,
    });
    const roleProblemText = await opPage
      .locator('[data-testid="role-target-identity-problem"]')
      .innerText();
    const roleIdentityGone =
      (await opPage.locator('[data-testid="role-target-identity"]').count()) === 0;
    const roleTargetCleared = (await opPage.locator('#role-target-principal').inputValue()) === '';
    await opPage.screenshot({
      path: path.join(OUT, '09-role-governance-scope-revoked.png'),
      fullPage: true,
    });

    // Return to Workforce directory -> Tunde is no longer exposed
    const afterRevokeListPromise = opPage.waitForResponse((r) =>
      r.url().includes('/api/v1/internal/workforce/directory?'),
    );
    await opPage.click('[data-testid="role-back-to-directory"]');
    const leaveConfirm = opPage.locator('button:has-text("Discard and leave")').first();
    if (await leaveConfirm.isVisible().catch(() => false)) {
      await leaveConfirm.click();
    }
    const afterRevokeListRes = await afterRevokeListPromise;
    await opPage.waitForSelector('[data-testid="a4-workforce-pagination-summary"]', {
      timeout: 10_000,
    });
    const afterRevokeListBody = await afterRevokeListRes.text();
    const directoryExcludesRevoked = !afterRevokeListBody.includes('tunde.ade@monienaija.local');

    // On opDetailTab (open detail panel), Refresh details -> 404 clears stale detail & refreshes directory
    const [openDetail404Res] = await Promise.all([
      opDetailTab.waitForResponse((r) =>
        /\/api\/v1\/internal\/workforce\/directory\/[^?]+$/.test(r.url()),
      ),
      opDetailTab.click('[data-testid="a4-workforce-refresh-detail"]'),
    ]);
    await opDetailTab.waitForSelector('[data-testid="a4-workforce-detail-error"]', {
      timeout: 10_000,
    });
    const openDetailErrorText = await opDetailTab
      .locator('[data-testid="a4-workforce-detail-error"]')
      .innerText();
    const openDetailCleared =
      (await opDetailTab.locator('[aria-label="Workforce principal detail"]').count()) === 0;
    await opDetailTab.screenshot({
      path: path.join(OUT, '10-directory-open-detail-revoked.png'),
      fullPage: true,
    });

    const operatorSessionAfter = await opPage.evaluate(() =>
      localStorage.getItem('admin_workforce_session_id'),
    );
    const scopeRevocationAcceptanceOk =
      scopedDetailHeading.startsWith('tunde.ade@monienaija.local') &&
      preRevokeCard.includes('tunde.ade@monienaija.local') &&
      revokeScopeResp.status === 200 &&
      operatorSessionBefore === operatorSessionAfter &&
      handoff404Res.status() === 404 &&
      roleIdentityGone &&
      roleTargetCleared &&
      roleProblemText.includes('no longer visible in your directory scope') &&
      directoryExcludesRevoked &&
      openDetail404Res.status() === 404 &&
      openDetailCleared &&
      openDetailErrorText.includes('no longer visible in your directory scope');

    record(
      'LIVE-SCOPE-REVOCATION-NON-EXPOSURE',
      scopeRevocationAcceptanceOk,
      `revoke=${revokeScopeResp.status} handoff404=${handoff404Res.status()} detail404=${openDetail404Res.status()} cleared=${roleIdentityGone && roleTargetCleared && openDetailCleared} dirExcludes=${directoryExcludesRevoked}`,
    );
    await opContext.close();

    // 9. Forbidden access: OPERATIONS cannot see Workforce directory in nav & API returns 403
    const opsContext = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const opsPage = await opsContext.newPage();
    await opsPage.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await opsPage.fill('#admin-login-email', 'operations@monienaija.local');
    await opsPage.fill('#admin-login-password', 'MonieNaija_OPERATIONS_123!');
    await opsPage.click('button[type="submit"]');
    await opsPage.waitForSelector('[data-testid="desktop-nav"]', { timeout: 20_000 });
    const opsCanSeeNav =
      (await opsPage.locator('[data-testid="nav-workforceDirectory"]').count()) > 0;
    const opsApiStatus = await opsPage.evaluate(async () => {
      const token = localStorage.getItem('admin_workforce_token');
      const res = await fetch('/api/v1/internal/workforce/directory?page=1&limit=20', {
        headers: { Authorization: `Bearer ${token}` },
      });
      return res.status;
    });
    record(
      'FORBIDDEN-OPERATIONS-403',
      !opsCanSeeNav && opsApiStatus === 403,
      `navVisible=${opsCanSeeNav} apiStatus=${opsApiStatus}`,
    );
    await opsContext.close();

    // 9. Revoked session -> 401 -> Admin Web returns to login screen
    const sessionId = await page.evaluate(() => localStorage.getItem('admin_workforce_session_id'));
    const authorityClient = new Client({
      host: process.env.DB_HOST || '127.0.0.1',
      port: Number(process.env.DB_PORT || 5432),
      database: DB_NAME,
      user: ROLES.authorityRole,
      password: ROLES.authorityPassword,
    });
    await authorityClient.connect();
    try {
      await authorityClient.query(
        `UPDATE a2_workforce_sessions
            SET status = 'REVOKED', revoked_at = NOW(), revoke_reason = 'b01-browser-revoked'
          WHERE id = $1`,
        [sessionId],
      );
    } finally {
      await authorityClient.end();
    }
    const [revokedRes] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/v1/internal/workforce/directory?')),
      page.click('button:has-text("Apply filters")'),
    ]);
    await page.waitForSelector('#admin-login-email', { timeout: 10_000 });
    record(
      'REVOKED-SESSION-401',
      revokedRes.status() === 401,
      `revokedStatus=${revokedRes.status()} returnedToLogin=true`,
    );
    await page.screenshot({
      path: path.join(OUT, '08-revoked-session-401-login.png'),
      fullPage: true,
    });

    // Confirm no sensitive session fields ever appeared in any directory HTTP body
    const leakedSensitive = apiBodies.some((b) => SENSITIVE_PATTERN.test(b.text));
    record(
      'NO-SENSITIVE-SESSION-FIELDS',
      !leakedSensitive && pageErrors.length === 0,
      `responses=${apiBodies.length} leaked=${leakedSensitive} pageErrors=${pageErrors.length}`,
    );

    const failed = checks.filter((c) => !c.ok);
    const report = {
      mission: 'ARENA 4 — B01 Workforce Directory',
      generatedAt: new Date().toISOString(),
      database: DB_NAME,
      runtimeRole: ROLES.runtimeRole,
      authorityRole: ROLES.authorityRole,
      browserVersion: browser.version(),
      checks,
      pageErrors,
      consoleErrors,
      passed: failed.length === 0,
    };
    fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));

    const summaryLines = [
      '# B01 Workforce Directory — Real Chromium Browser Acceptance',
      '',
      `- Generated: ${report.generatedAt}`,
      `- Browser: Chromium ${report.browserVersion} (headless)`,
      `- Database: disposable PostgreSQL \`${DB_NAME}\` with \`${ROLES.runtimeRole}\` / \`${ROLES.authorityRole}\``,
      `- Result: ${report.passed ? 'ALL PASSED' : 'FAILED'} (${checks.length - failed.length}/${checks.length})`,
      '',
      '| Check | Status | Detail |',
      '| --- | --- | --- |',
      ...checks.map(
        (c) => `| ${c.id} | ${c.ok ? 'PASS' : 'FAIL'} | ${c.detail.replace(/\|/g, '\\|')} |`,
      ),
      '',
      '## Screenshots',
      '- `01-directory-loaded.png`',
      '- `02-directory-paginated-page2.png`',
      '- `03-directory-search-no-matches.png`',
      '- `04-directory-search-and-detail.png`',
      '- `05-role-governance-handoff.png`',
      '- `06-directory-failed-read.png` (simulated via Playwright page.route)',
      '- `07-directory-empty.png` (simulated via Playwright page.route)',
      '- `08-revoked-session-401-login.png`',
      '- `09-role-governance-scope-revoked.png`',
      '- `10-directory-open-detail-revoked.png`',
    ];
    fs.writeFileSync(path.join(OUT, 'SUMMARY.md'), summaryLines.join('\n') + '\n');

    if (!report.passed) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close().catch(() => undefined);
    server.kill('SIGTERM');
    await dropDisposableDatabase().catch(() => undefined);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
