#!/usr/bin/env node
/**
 * Institution + Agent directory acceptance — shared application states (Arena 24, Slice A/B).
 *
 * Drives the production Vite bundle in a real Chromium through the normal login entry point, with
 * the intended staff functions held by the principal, and the API stubbed at the browser's network
 * layer. Every assertion is about the client. No assertion here claims any server behaviour, and
 * the report records `api.origin` so a reader cannot mistake fixtures for integration.
 *
 * Each directory is checked three ways: a failed initial read, a failed refresh that already holds
 * rows, and a successful read that returned nothing after filtration.
 *
 * Usage:
 *   node scripts/admin-web-directory-pilot.cjs \
 *     --dist apps/admin-web/dist --out docs/integration/evidence/arena24-slice-b \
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
  const args = { port: 4466 };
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

/**
 * Intended staff role for this workflow: an institution administrator holding the institution
 * functions, and a network manager holding the agent functions. Functions are what the console
 * reads — the role name is only what grants them in a real deployment.
 */
const SCOPES = [
  'workforce.dashboard.view',
  'customer.view',
  'institution.view',
  'institution.manage',
  'institution.attribution.view',
  'agent.view',
  'agent.create',
  'agent.activate',
  'agent.suspend',
];

const PRINCIPAL = {
  type: 'PRIVILEGED',
  principalId: 'workforce:arena24-institutions',
  sessionId: 'session-arena24-b1',
  audience: 'admin-console',
  roles: ['INSTITUTION_ADMIN', 'AGENT_NETWORK_MANAGER'],
  scopes: SCOPES,
  customerAccess: 'ALL',
  assuranceLevel: 'AAL2',
};

const sessionBody = () => ({
  accessToken: 'acceptance-token-not-a-credential',
  tokenType: 'Bearer',
  sessionId: 'session-arena24-b1',
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  principal: PRINCIPAL,
});

const INSTITUTIONS = [
  {
    id: 'aaaa1111-1111-4111-8111-111111111111',
    reference: 'INST-2026-0001',
    code: 'ZMFB',
    legalName: 'Zuru Microfinance Bank Limited',
    displayName: 'Zuru MFB',
    institutionType: 'MICROFINANCE_BANK',
    status: 'APPROVED',
    operationalAuthority: true,
    regulatorName: 'Central Bank of Nigeria',
    evidenceReference: 'CBN/ML/2026/0114',
    updatedAt: '2026-03-02T10:15:00.000Z',
  },
  {
    id: 'bbbb2222-2222-4222-8222-222222222222',
    reference: 'INST-2026-0002',
    code: 'KDFI',
    legalName: 'Kaduna Development Finance Institution',
    displayName: null,
    institutionType: 'DEVELOPMENT_FINANCE',
    status: 'REGISTERED',
    operationalAuthority: false,
    regulatorName: null,
    evidenceReference: null,
    updatedAt: '2026-03-05T08:40:00.000Z',
  },
];

const AGENTS = [
  {
    id: 'cccc3333-3333-4333-8333-333333333333',
    reference: 'AGENT-ZURU-1',
    businessName: 'Zuru Kaduna Feeds',
    status: 'ACTIVE',
    agentClassId: null,
    createdAt: '2026-01-20T11:00:00.000Z',
  },
  {
    id: 'dddd4444-4444-4444-8444-444444444444',
    reference: 'AGENT-ZURU-2',
    businessName: null,
    status: 'PENDING',
    agentClassId: null,
    createdAt: '2026-01-22T09:30:00.000Z',
  },
];

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dist = path.resolve(args.dist ?? '');
  const out = path.resolve(args.out ?? 'docs/integration/evidence/arena24-slice-b');
  const executable = args.executable ?? process.env.BROWSER_EXECUTABLE_PATH;
  const libPath = args['lib-path'] ?? process.env.BROWSER_LIBRARY_PATH;
  const port = Number(args.port);

  if (!dist || !fs.existsSync(path.join(dist, 'index.html'))) {
    console.error(`no built bundle at ${dist}`);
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
  let institutionsMode = 'ok';
  let agentsMode = 'ok';

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const json = (status, body) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (url.pathname.endsWith('/local-admin-sessions')) return json(200, sessionBody());

    if (url.pathname === '/api/v1/internal/institutions' || url.pathname.endsWith('/institutions')) {
      if (institutionsMode === 'failure')
        return json(500, { statusCode: 500, message: 'Institution read failed' });
      if (institutionsMode === 'empty') return json(200, []);
      return json(200, INSTITUTIONS);
    }

    if (url.pathname.endsWith('/attribution-gap-summary')) return json(200, []);

    if (url.pathname === '/api/v1/internal/agents' || /\/internal\/agents\?/.test(url.pathname + url.search)) {
      if (agentsMode === 'failure')
        return json(500, { statusCode: 500, message: 'Agent read failed' });
      if (agentsMode === 'empty') return json(200, { data: [], total: 0, page: 1, limit: 20 });
      return json(200, { data: AGENTS, total: AGENTS.length, page: 1, limit: 20 });
    }

    return json(200, { data: [], items: [], total: 0, page: 1, pageSize: 20 });
  });

  const page = await context.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300));
  });
  page.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 300)));

  // --- Normal entry point ------------------------------------------------------
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#admin-login-email', { timeout: 20000 });
  await page.fill('#admin-login-email', 'institution.admin@monienaija.local');
  await page.fill('#admin-login-password', 'fixture-password-value');
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 20000 });

  // ===========================================================================
  // INSTITUTION DIRECTORY
  // ===========================================================================
  institutionsMode = 'failure';
  await page.locator('[data-testid="section-institutions"]').click({ timeout: 15000 });
  await page.locator('[data-testid="nav-institutions"]').click({ timeout: 15000 });

  await page.waitForSelector('.mn-state--error', { timeout: 20000 });
  const instFailed = await page.evaluate(() => {
    const el = document.querySelector('.mn-state--error');
    return {
      title: el?.querySelector('.mn-state__title')?.textContent ?? null,
      role: el?.getAttribute('role') ?? null,
      retry: Boolean(el?.querySelector('.mn-state__action button')),
      emptyPresent: Boolean(document.querySelector('.mn-state--empty')),
      // The old defect: table headers drawn over an empty body, reading as "zero institutions".
      tablePresent: Boolean(document.querySelector('table.mn-inst__table')),
    };
  });
  record(
    'INST-FAILURE-RENDERS-ERROR-STATE',
    instFailed.title === 'Institutions could not be loaded' && instFailed.role === 'alert',
    `title="${instFailed.title}" role=${instFailed.role}`,
  );
  record('INST-FAILURE-OFFERS-RETRY', instFailed.retry === true, `retry present=${instFailed.retry}`);
  record(
    'INST-FAILURE-DRAWS-NO-EMPTY-TABLE',
    instFailed.tablePresent === false,
    `table rendered on failed first read=${instFailed.tablePresent} (must be false)`,
  );
  record(
    'INST-FAILURE-NOT-EMPTY-STATE',
    instFailed.emptyPresent === false,
    `empty state present=${instFailed.emptyPresent} (must be false)`,
  );
  await page.screenshot({ path: path.join(out, 'inst-1-failure.png') });

  // Recovery through the retry inside the state.
  institutionsMode = 'ok';
  await page.locator('.mn-state--error button').first().click();
  await page.waitForSelector('.mn-state--error', { state: 'detached', timeout: 20000 });
  await page.waitForFunction(
    () => document.querySelectorAll('table.mn-inst__table tbody tr').length >= 2,
    { timeout: 20000 },
  );
  const instRecovered = await page.evaluate(() => ({
    rows: document.querySelectorAll('table.mn-inst__table tbody tr').length,
    text: document.body.innerText,
  }));
  record(
    'INST-RETRY-RECOVERS-ROWS',
    instRecovered.rows >= 2,
    `${instRecovered.rows} rows after retry`,
  );
  record(
    'INST-STATUS-DISTINGUISHES-AUTHORITY',
    instRecovered.text.includes('Operational authority') &&
      instRecovered.text.includes('No financial authority'),
    'APPROVED shows operational authority; REGISTERED shows none',
  );
  record(
    'INST-MISSING-EVIDENCE-IS-NAMED',
    instRecovered.text.includes('Regulator not recorded') &&
      instRecovered.text.includes('No evidence reference recorded'),
    'absent regulator and evidence are labelled, not left blank',
  );
  await page.screenshot({ path: path.join(out, 'inst-2-populated.png') });

  // Failed refresh with rows held.
  institutionsMode = 'failure';
  await page.locator('button:has-text("Refresh")').first().click();
  await page.waitForSelector('.mn-alert--danger', { timeout: 20000 });
  const instStale = await page.evaluate(() => ({
    rows: document.querySelectorAll('table.mn-inst__table tbody tr').length,
    alert: document.querySelector('.mn-alert--danger')?.textContent ?? '',
    errorState: Boolean(document.querySelector('.mn-state--error')),
  }));
  record(
    'INST-FAILED-REFRESH-KEEPS-ROWS',
    instStale.rows >= 2 && !instStale.errorState && instStale.alert.includes('may be out of date'),
    `${instStale.rows} rows kept, labelled stale`,
  );
  await page.screenshot({ path: path.join(out, 'inst-3-stale-rows.png') });

  // Filtered-to-nothing empty.
  institutionsMode = 'ok';
  await page.locator('button:has-text("Refresh")').first().click();
  await page.waitForSelector('.mn-alert--danger', { state: 'detached', timeout: 20000 });
  await page.fill('#inst-search', 'Nonexistent Institution');
  await page.waitForSelector('.mn-state--empty', { timeout: 15000 });
  const instEmpty = await page.evaluate(() => {
    const el = document.querySelector('.mn-state--empty');
    return {
      title: el?.querySelector('.mn-state__title')?.textContent ?? null,
      filters: [...(el?.querySelectorAll('.mn-state__filter') ?? [])].map((n) => n.textContent),
      saysReadSucceeded: (el?.querySelector('.mn-state__description')?.textContent ?? '').includes(
        'completed successfully',
      ),
      errorPresent: Boolean(document.querySelector('.mn-state--error')),
    };
  });
  record(
    'INST-FILTERED-EMPTY-NAMES-THE-FILTER',
    instEmpty.filters.some((f) => (f ?? '').includes('Nonexistent Institution')),
    `filters shown: ${JSON.stringify(instEmpty.filters)}`,
  );
  record(
    'INST-EMPTY-CLAIMS-SUCCESSFUL-READ',
    instEmpty.saysReadSucceeded && !instEmpty.errorPresent,
    `description claims success=${instEmpty.saysReadSucceeded}, no error state`,
  );
  await page.screenshot({ path: path.join(out, 'inst-4-filtered-empty.png') });

  // ===========================================================================
  // AGENT NETWORK DIRECTORY
  // ===========================================================================
  await page.fill('#inst-search', '');
  agentsMode = 'failure';
  await page.locator('[data-testid="section-servicing"]').click({ timeout: 15000 });
  await page.locator('[data-testid="nav-agents"]').click({ timeout: 15000 });

  await page.waitForSelector('.mn-state--error', { timeout: 20000 });
  const agentFailed = await page.evaluate(() => {
    const el = document.querySelector('.mn-state--error');
    return {
      title: el?.querySelector('.mn-state__title')?.textContent ?? null,
      retry: Boolean(el?.querySelector('.mn-state__action button')),
      rows: document.querySelectorAll('.agent-network-directory-table tbody tr').length,
      emptyPresent: Boolean(document.querySelector('.mn-state--empty')),
    };
  });
  record(
    'AGENT-FAILURE-RENDERS-ERROR-STATE',
    agentFailed.title === 'Agent records could not be loaded',
    `title="${agentFailed.title}"`,
  );
  record(
    'AGENT-FAILURE-OFFERS-RETRY',
    agentFailed.retry === true,
    `retry present=${agentFailed.retry}`,
  );
  record(
    'AGENT-FAILURE-SHOWS-NO-ROWS',
    agentFailed.rows === 0 && agentFailed.emptyPresent === false,
    `rows=${agentFailed.rows}, empty state=${agentFailed.emptyPresent}`,
  );
  await page.screenshot({ path: path.join(out, 'agent-1-failure.png') });

  // Recovery.
  agentsMode = 'ok';
  await page.locator('.mn-state--error button').first().click();
  await page.waitForSelector('.mn-state--error', { state: 'detached', timeout: 20000 });
  await page.waitForFunction(
    () => document.querySelectorAll('.agent-network-directory-table tbody tr').length >= 2,
    { timeout: 20000 },
  );
  const agentRecovered = await page.evaluate(() => ({
    rows: document.querySelectorAll('.agent-network-directory-table tbody tr').length,
    unnamedLabelled: [...document.querySelectorAll('.agent-network-directory-table tbody tr')].some(
      (tr) => (tr.textContent ?? '').includes('Not recorded'),
    ),
  }));
  record(
    'AGENT-RETRY-RECOVERS-ROWS',
    agentRecovered.rows >= 2,
    `${agentRecovered.rows} rows after retry`,
  );
  record(
    'AGENT-UNNAMED-IS-LABELLED-NOT-GUESSED',
    agentRecovered.unnamedLabelled === true,
    'an Agent with no recorded business name shows "Not recorded", not another row\'s name',
  );
  await page.screenshot({ path: path.join(out, 'agent-2-populated.png') });

  // Failed refresh holding rows.
  agentsMode = 'failure';
  await page.locator('button:has-text("Refresh")').first().click();
  await page.waitForSelector('[data-testid="agent-directory-stale"]', { timeout: 20000 });
  const agentStale = await page.evaluate(() => ({
    rows: document.querySelectorAll('.agent-network-directory-table tbody tr').length,
    alert: document.querySelector('[data-testid="agent-directory-stale"]')?.textContent ?? '',
  }));
  record(
    'AGENT-FAILED-REFRESH-KEEPS-ROWS',
    agentStale.rows >= 2 && agentStale.alert.includes('may be out of date'),
    `${agentStale.rows} rows kept, labelled stale`,
  );
  await page.screenshot({ path: path.join(out, 'agent-3-stale-rows.png') });

  // Empty result.
  agentsMode = 'empty';
  await page.locator('button:has-text("Refresh")').first().click();
  await page.waitForSelector('[data-testid="agent-directory-stale"]', {
    state: 'detached',
    timeout: 20000,
  });
  await page.waitForSelector('.mn-state--empty', { timeout: 15000 });
  const agentEmpty = await page.evaluate(() => {
    const el = document.querySelector('.mn-state--empty');
    return {
      title: el?.querySelector('.mn-state__title')?.textContent ?? null,
      saysReadSucceeded: (el?.querySelector('.mn-state__description')?.textContent ?? '').includes(
        'completed successfully',
      ),
      errorPresent: Boolean(document.querySelector('.mn-state--error')),
    };
  });
  record(
    'AGENT-EMPTY-CLAIMS-SUCCESSFUL-READ',
    agentEmpty.saysReadSucceeded && !agentEmpty.errorPresent,
    `title="${agentEmpty.title}", claims success=${agentEmpty.saysReadSucceeded}`,
  );
  await page.screenshot({ path: path.join(out, 'agent-4-empty.png') });

  // --- Console hygiene ---------------------------------------------------------
  const injected = consoleErrors.filter((m) => m.includes('status of 500'));
  const unexpected = consoleErrors.filter((m) => !m.includes('status of 500'));
  record(
    'NO-UNEXPECTED-CONSOLE-ERRORS',
    unexpected.length === 0,
    unexpected.length === 0
      ? `none; ${injected.length} deliberate 500 resource message(s) from injected fixtures`
      : unexpected.join(' | '),
  );
  record('NO-PAGE-ERRORS', pageErrors.length === 0, pageErrors.length === 0 ? 'none' : pageErrors.join(' | '));

  await browser.close();
  server.close();

  const summary = {
    generatedAt: new Date().toISOString(),
    revision: process.env.ACCEPTANCE_REVISION ?? 'unknown',
    api: {
      origin: 'stubbed at the browser network layer',
      backendBooted: false,
      note: 'A production frontend bundle driven by fixtures. Client acceptance only; no backend integration or persistence is proven by this run.',
    },
    staffRole: { roles: PRINCIPAL.roles, scopes: PRINCIPAL.scopes },
    viewport: '1440x900',
    checks: results,
    consoleErrors,
    deliberateFixture500Messages: injected,
    pageErrors,
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
  };
  fs.writeFileSync(path.join(out, 'directories-slice-b.json'), JSON.stringify(summary, null, 2));
  console.log(`\n${summary.passed} passed, ${summary.failed} failed`);
  process.exit(summary.failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
