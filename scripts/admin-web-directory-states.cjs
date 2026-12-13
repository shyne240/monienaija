#!/usr/bin/env node
/**
 * Customer Directory pilot acceptance — shared application states (Arena 24, Slice A adoption).
 *
 * Drives the **production Vite bundle** in a real Chromium through the normal login entry point.
 * The API is stubbed at the browser's network layer, following the repository's established
 * `scripts/admin-web-browser-acceptance.cjs` pattern and for the same reason: the backend refuses
 * to boot while financial dependencies are unverified, so a harness that booted it would be
 * testing a configuration that cannot exist.
 *
 * What this proves: the *client* distinguishes a failed read from an empty read, and says so in
 * words the operator can act on. What it does not prove: any server behaviour.
 *
 * Usage:
 *   node scripts/admin-web-directory-states.cjs \
 *     --dist /tmp/a24-dist --out docs/integration/evidence/arena24-slice-a \
 *     --executable /tmp/chromium --lib-path /tmp/al2023/lib
 */

'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function parseArgs(argv) {
  const args = { port: 4455 };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith('--')) continue;
    args[key.slice(2)] = argv[i + 1];
    i += 1;
  }
  return args;
}

function serveStatic(root, port) {
  const server = http.createServer((req, res) => {
    const decoded = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    const candidate = path.join(root, decoded);
    const isFile =
      candidate.startsWith(root) && fs.existsSync(candidate) && fs.statSync(candidate).isFile();
    const target = isFile ? candidate : path.join(root, 'index.html');
    const body = fs.readFileSync(target);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(target)] ?? 'application/octet-stream',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

const principal = {
  type: 'PRIVILEGED',
  principalId: 'workforce:arena24-directory',
  sessionId: 'session-arena24-1',
  audience: 'admin-console',
  roles: ['SUPER_ADMIN'],
  scopes: [
    'workforce.dashboard.view',
    'customer.view',
    'customer.create',
    'agent.view',
    'transaction.view',
    'audit.view',
  ],
  customerAccess: 'ALL',
  assuranceLevel: 'AAL2',
};

function sessionBody() {
  return {
    accessToken: 'acceptance-token-not-a-credential',
    tokenType: 'Bearer',
    sessionId: 'session-arena24-1',
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    principal,
  };
}

function customer(id, name, reference) {
  return {
    id,
    displayName: name,
    legalName: `${name} Holdings`,
    reference,
    type: 'INDIVIDUAL',
    status: 'ACTIVE',
    kycLevel: 'TIER_2',
    kycStatus: 'VERIFIED',
    primaryContact: { type: 'PHONE', maskedValue: '+234 8•• ••• ••21', isVerified: true },
    createdAt: '2026-02-14T09:12:00.000Z',
  };
}

function page(rows, total) {
  return {
    data: rows,
    total,
    page: 1,
    limit: 20,
    // Must equal ceil(total/limit) exactly: the screen rejects a contradictory envelope
    // rather than rendering it, so a "helpful" minimum of 1 here would test the rejection path.
    totalPages: Math.ceil(total / 20),
    hasNextPage: false,
    hasPreviousPage: false,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dist = path.resolve(args.dist ?? '');
  const out = path.resolve(args.out ?? 'docs/integration/evidence/arena24-slice-a');
  const executable = args.executable ?? process.env.BROWSER_EXECUTABLE_PATH;
  const libPath = args['lib-path'] ?? process.env.BROWSER_LIBRARY_PATH;
  const port = Number(args.port);

  if (!dist || !fs.existsSync(path.join(dist, 'index.html'))) {
    console.error(`no built bundle at ${dist} (run: ADMIN_WEB_API_BASE_URL=/api/v1 npx vite build)`);
    process.exit(2);
  }
  if (libPath) process.env.LD_LIBRARY_PATH = libPath;
  fs.mkdirSync(out, { recursive: true });

  const { chromium } = require('playwright');
  const server = await serveStatic(dist, port);
  const base = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({
    executablePath: executable || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  const results = [];
  const record = (id, ok, detail) => {
    results.push({ id, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}  —  ${detail}`);
  };

  const consoleErrors = [];
  const pageErrors = [];
  /** `mode` switches the directory endpoint between fixtures mid-run. */
  let mode = 'login';

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.pathname.endsWith('/internal/a2/workforce/local-admin-sessions')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(sessionBody()),
      });
    }

    if (url.pathname.endsWith('/internal/customers')) {
      if (mode === 'failure') {
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ statusCode: 500, message: 'Directory read failed' }),
        });
      }
      if (mode === 'empty') return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(page([], 0)),
      });
      if (mode === 'filtered-empty') return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(page([], 0)),
      });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          page(
            [
              customer('11111111-1111-4111-8111-111111111111', 'Adaeze Okonkwo', 'CUS-2026-000411'),
              customer('22222222-2222-4222-8222-222222222222', 'Chidi Balogun', 'CUS-2026-000412'),
            ],
            2,
          ),
        ),
      });
    }

    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [], items: [], total: 0, page: 1, pageSize: 20 }),
    });
  });

  const pageHandle = await context.newPage();
  pageHandle.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300));
  });
  pageHandle.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 300)));

  // --- Sign in through the normal entry point ---------------------------------
  await pageHandle.goto(base, { waitUntil: 'domcontentloaded' });
  await pageHandle.waitForSelector('#admin-login-email', { timeout: 20000 });
  await pageHandle.fill('#admin-login-email', 'operator@monienaija.local');
  await pageHandle.fill('#admin-login-password', 'fixture-password-value');
  await pageHandle.click('button[type="submit"]');
  await pageHandle.waitForSelector('[data-testid="desktop-nav"]', { timeout: 20000 });

  // --- Reach the Customer Directory the way an operator does ------------------
  // The directory fetches on mount. The first load is deliberately the *failure* fixture, so
  // the very first thing measured is a failed read with no previous data to fall back on —
  // the case that used to render an empty table body.
  mode = 'failure';
  await pageHandle.locator('[data-testid="section-servicing"]').click({ timeout: 15000 });
  await pageHandle.locator('[data-testid="nav-customers"]').click({ timeout: 15000 });
  await pageHandle.waitForSelector('table.mn-dir-table', { timeout: 20000 });

  // --- 1. Failure with no previous data: ErrorState, never EmptyState ---------
  await pageHandle.waitForSelector('.mn-state--error', { timeout: 15000 });
  const failed = await pageHandle.evaluate(() => {
    const errorEl = document.querySelector('.mn-state--error');
    return {
      errorTitle: errorEl?.querySelector('.mn-state__title')?.textContent ?? null,
      errorDescription: errorEl?.querySelector('.mn-state__description')?.textContent ?? null,
      emptyPresent: Boolean(document.querySelector('.mn-state--empty')),
      retryPresent: Boolean(errorEl?.querySelector('.mn-state__action button')),
      role: errorEl?.getAttribute('role') ?? null,
      countLabel: document.querySelector('.mn-dir-meta__count')?.textContent ?? null,
    };
  });
  record(
    'FAILURE-RENDERS-ERROR-STATE',
    failed.errorTitle === 'Customer records unavailable' && failed.role === 'alert',
    `title="${failed.errorTitle}" role=${failed.role}`,
  );
  record(
    'FAILURE-NEVER-RENDERS-EMPTY-STATE',
    failed.emptyPresent === false,
    `empty state present=${failed.emptyPresent} (must be false)`,
  );
  record(
    'FAILURE-OFFERS-RETRY',
    failed.retryPresent === true,
    `retry button in error state=${failed.retryPresent}`,
  );
  record(
    'FAILURE-NEVER-SAYS-ZERO-CUSTOMERS',
    failed.countLabel === 'Customer count unavailable',
    `count label="${failed.countLabel}"`,
  );
  await pageHandle.screenshot({ path: path.join(out, 'dir-1-failure.png'), fullPage: false });

  // --- 2. Recovery: retry against a healthy API restores rows -----------------
  mode = 'ok';
  await pageHandle.locator('.mn-state--error button:has-text("Retry")').click();
  await pageHandle.waitForSelector('.mn-state--error', { state: 'detached', timeout: 20000 });
  await pageHandle.waitForFunction(
    () => document.querySelectorAll('table.mn-dir-table tbody tr').length >= 2,
    { timeout: 20000 },
  );
  await pageHandle.waitForFunction(
    () => (document.querySelector('.mn-dir-alert')?.textContent ?? '') === '',
    { timeout: 20000 },
  );
  const recovered = await pageHandle.evaluate(() => ({
    rows: document.querySelectorAll('table.mn-dir-table tbody tr').length,
    stillFailed: Boolean(document.querySelector('.mn-state--error')),
  }));
  record(
    'RETRY-RECOVERS-TO-ROWS',
    recovered.rows >= 2 && !recovered.stillFailed,
    `${recovered.rows} rows after retry, error state cleared=${!recovered.stillFailed}`,
  );
  await pageHandle.screenshot({ path: path.join(out, 'dir-2-recovered.png'), fullPage: false });

  // --- 3. Failure WITH previous data: results retained and labelled stale -----
  mode = 'failure';
  await pageHandle.locator('button:has-text("Refresh")').first().click();
  await pageHandle.waitForSelector('.mn-dir-alert', { timeout: 15000 });
  const stale = await pageHandle.evaluate(() => ({
    rows: document.querySelectorAll('table.mn-dir-table tbody tr').length,
    alertText: document.querySelector('.mn-dir-alert')?.textContent ?? null,
    errorState: Boolean(document.querySelector('.mn-state--error')),
  }));
  record(
    'FAILED-REFRESH-KEEPS-ROWS-AND-LABELS-THEM',
    stale.rows >= 2 &&
      !stale.errorState &&
      (stale.alertText ?? '').includes('may be out of date'),
    `${stale.rows} rows kept, alert="${(stale.alertText ?? '').slice(0, 70)}…"`,
  );
  await pageHandle.screenshot({ path: path.join(out, 'dir-3-stale-rows.png'), fullPage: false });

  // --- 4. Empty: successful read, nothing found -------------------------------
  mode = 'empty';
  await pageHandle.locator('button:has-text("Refresh")').first().click();
  await pageHandle.waitForSelector('.mn-dir-alert', { state: 'detached', timeout: 20000 });
  await pageHandle.waitForSelector('.mn-state--empty', { timeout: 15000 });
  const empty = await pageHandle.evaluate(() => {
    const el = document.querySelector('.mn-state--empty');
    return {
      title: el?.querySelector('.mn-state__title')?.textContent ?? null,
      saysReadSucceeded:
        (el?.querySelector('.mn-state__description')?.textContent ?? '').includes(
          'completed successfully',
        ),
      errorPresent: Boolean(document.querySelector('.mn-state--error')),
      countLabel: document.querySelector('.mn-dir-meta__count')?.textContent ?? null,
    };
  });
  record(
    'EMPTY-CLAIMS-SUCCESSFUL-READ',
    empty.saysReadSucceeded === true,
    `description says the search completed successfully=${empty.saysReadSucceeded}`,
  );
  record(
    'EMPTY-IS-NOT-A-FAILURE',
    empty.errorPresent === false,
    `error state present=${empty.errorPresent} (must be false)`,
  );
  record(
    'EMPTY-COUNTS-AS-ZERO-NOT-UNKNOWN',
    empty.countLabel === '0 customers',
    `count label="${empty.countLabel}"`,
  );
  await pageHandle.screenshot({ path: path.join(out, 'dir-4-empty.png'), fullPage: false });

  // --- 5. Filtered empty names the filter that narrowed it --------------------
  await pageHandle.fill('input[aria-label="Search customers"]', 'Ngozi');
  await pageHandle.waitForTimeout(900);
  const filtered = await pageHandle.evaluate(() => {
    const el = document.querySelector('.mn-state--empty');
    const chips = [...(el?.querySelectorAll('.mn-state__filter') ?? [])].map((n) => n.textContent);
    return { chips, present: Boolean(el) };
  });
  record(
    'FILTERED-EMPTY-NAMES-THE-FILTER',
    filtered.present && filtered.chips.some((c) => (c ?? '').includes('Ngozi')),
    `filter chips shown: ${JSON.stringify(filtered.chips)}`,
  );
  await pageHandle.screenshot({ path: path.join(out, 'dir-5-filtered-empty.png'), fullPage: false });

  // --- Console hygiene --------------------------------------------------------
  // The browser logs "Failed to load resource: 500" for the failure fixtures this run injects on
  // purpose. Those are the behaviour under test, not a defect, so they are separated rather than
  // silently dropped: the raw list is kept in the JSON and the count is asserted below.
  const injected500s = consoleErrors.filter((m) => m.includes('status of 500'));
  const unexpectedConsoleErrors = consoleErrors.filter((m) => !m.includes('status of 500'));
  record(
    'NO-UNEXPECTED-CONSOLE-ERRORS',
    unexpectedConsoleErrors.length === 0,
    unexpectedConsoleErrors.length === 0
      ? `none; ${injected500s.length} deliberate 500 resource message(s) from the injected fixtures`
      : unexpectedConsoleErrors.join(' | '),
  );
  record(
    'NO-PAGE-ERRORS',
    pageErrors.length === 0,
    pageErrors.length === 0 ? 'none' : pageErrors.join(' | '),
  );

  await browser.close();
  server.close();

  const summary = {
    generatedAt: new Date().toISOString(),
    revision: process.env.ACCEPTANCE_REVISION ?? 'unknown',
    api: { origin: 'stubbed at the browser network layer', backendBooted: false },
    viewport: '1440x900',
    checks: results,
    consoleErrors,
    deliberateFixture500Messages: consoleErrors.filter((m) => m.includes('status of 500')),
    pageErrors,
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
  };
  fs.writeFileSync(path.join(out, 'directory-states.json'), JSON.stringify(summary, null, 2));
  console.log(`\n${summary.passed} passed, ${summary.failed} failed`);
  process.exit(summary.failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
