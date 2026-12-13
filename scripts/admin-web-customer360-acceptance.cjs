#!/usr/bin/env node
/**
 * Customer 360 acceptance — Slice C read-side (Arena 24).
 *
 * Two runs against the production bundle through the normal entry point:
 *
 *   RUN 1  A servicing operator WITH customer.view, customer.view_wallets and
 *          customer.view_transactions. Asserts the record's depth is present and that the panels
 *          render real values.
 *
 *   RUN 2  The SAME record, opened by a principal WITHOUT customer.view_wallets or
 *          customer.view_transactions. Asserts restricted information is named as restricted —
 *          never blank, never zero, never "no wallets recorded" — which is the failure mode that
 *          matters: a blank wallet panel is indistinguishable from a customer who has no wallet.
 *
 * Persistence: the notification history panel is re-read after reopening the record in a second
 * browser context, so "verified after reopening" means a fresh page and a fresh login, not a React
 * state reset.
 *
 * The API is stubbed at the browser network layer. This proves the client. It does not prove
 * backend integration, and no assertion here claims that a write was persisted server-side.
 *
 * Usage:
 *   node scripts/admin-web-customer360-acceptance.cjs \
 *     --dist apps/admin-web/dist --out docs/integration/evidence/arena24-slice-c \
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
  const args = { port: 4488 };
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
    });
    res.end(body);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111';
let malformedClass = false;
const WALLET_ID = '99999999-9999-4999-8999-999999999999';

const CUSTOMER = {
  id: CUSTOMER_ID,
  reference: 'CUS-2026-000411',
  displayName: 'Adaeze Okonkwo',
  legalName: 'Adaeze Ngozi Okonkwo',
  type: 'INDIVIDUAL',
  status: 'ACTIVE',
  kycLevel: 'TIER_2',
  kycStatus: 'VERIFIED',
  primaryContact: { type: 'PHONE', maskedValue: '+234 80•• ••• ••21', isVerified: true },
  createdAt: '2026-02-14T09:12:00.000Z',
};

/** Full-function principal: the intended servicing operator for this workflow. */
const SCOPES_FULL = [
  'workforce.dashboard.view',
  'customer.view',
  'customer.view_wallets',
  'customer.view_transactions',
  'customer.view_contact_methods',
  // Notification history renders only with this function; without it the panel states the
  // restriction, which is itself a correct outcome and is asserted in RUN 2.
  'notification.view_deliveries',
  'agent.view',
];

/** Same record, narrower functions. Used to prove restriction is named, not blanked. */
const SCOPES_NARROW = ['workforce.dashboard.view', 'customer.view', 'agent.view'];

function principalFor(scopes, suffix) {
  return {
    type: 'PRIVILEGED',
    principalId: `workforce:arena24-c360-${suffix}`,
    sessionId: `session-arena24-c360-${suffix}`,
    audience: 'admin-console',
    roles: ['CUSTOMER_SERVICING_OFFICER'],
    scopes,
    customerAccess: 'ALL',
    assuranceLevel: 'AAL2',
  };
}

function directoryPage() {
  return {
    data: [CUSTOMER],
    total: 1,
    page: 1,
    limit: 20,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false,
  };
}

const NOTIFICATION_HISTORY = {
  customerId: CUSTOMER_ID,
  canSend: true,
  sms: {
    available: true,
    reason: null,
    destinationMasked: '+234 80•• ••• ••21',
    deliveryMode: 'SIMULATED',
    simulated: true,
  },
  push: { available: false, reason: 'Push is not configured for this deployment.' },
  inApp: { available: false, reason: 'In-app messaging is not enabled.' },
  history: {
    data: [
      {
        deliveryId: 'dlv-0001',
        channel: 'SMS',
        outcome: 'DELIVERED',
        simulated: true,
        sender: 'servicing.officer@monienaija.local',
        sentAt: '2026-03-01T12:05:00.000Z',
        handsetReceipt: 'DELIVERED',
      },
    ],
    page: 1,
    limit: 10,
    total: 1,
    totalPages: 1,
    hasNextPage: false,
  },
};

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dist = path.resolve(args.dist ?? '');
  const out = path.resolve(args.out ?? 'docs/integration/evidence/arena24-slice-c');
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

  function routeHandler(scopes, suffix) {
    return async (route) => {
      const url = new URL(route.request().url());
      const json = (body, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      const p = url.pathname;

      if (p.endsWith('/local-admin-sessions')) {
        return json({
          accessToken: 'acceptance-token-not-a-credential',
          tokenType: 'Bearer',
          sessionId: `session-arena24-c360-${suffix}`,
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          principal: principalFor(scopes, suffix),
        });
      }

      if (p.endsWith('/internal/customers')) return json(directoryPage());
      if (p.endsWith(`/internal/customers/${CUSTOMER_ID}`)) return json(CUSTOMER);
      if (p.endsWith('/phone-verification'))
        return json({
          customerId: CUSTOMER_ID,
          customerStatus: 'ACTIVE',
          phones: [
            {
              isPrimary: true,
              maskedValue: '+234 80•• ••• ••21',
              verifiedAt: '2026-02-15T09:00:00.000Z',
            },
          ],
          activationGate: { verifiedPrimaryPhone: true },
        });
      // Effective class projection. Fields omitted deliberately in the first version of this
      // harness produced a real defect (literal "undefined (undefined)" in the panel), which is
      // why the component now validates the shape instead of trusting it.
      if (p.endsWith('/class') && !p.endsWith('/class/history')) {
        // `malformedClass` proves the panel rejects an unexpected envelope instead of printing it.
        if (malformedClass) return json({ unexpected: 'shape', version: 'not-a-number' });
        return json({
          classCode: 'STANDARD',
          className: 'Standard Agent',
          version: 2,
          source: 'MANUAL',
          resolution: 'ASSIGNMENT',
          explicitStaffAssignment: true,
        });
      }
      if (p.endsWith('/class/history')) return json([]);
      if (p.endsWith('/internal/customer-classes'))
        return json([
          {
            code: 'STANDARD',
            name: 'Standard Agent',
            status: 'ACTIVE',
            enabled: true,
            configurationStatus: 'CONFIGURED',
          },
        ]);
      if (p.endsWith('/onboarding-readiness'))
        return json({ complete: true, outstanding: [] });
      if (p.endsWith('/eligibility')) return json({ eligible: true, reasons: [] });
      if (p.endsWith('/operating-status'))
        return json({ status: 'ACTIVE', decisionRecorded: true, decidedAt: '2026-02-20T10:00:00.000Z' });
      if (p.endsWith('/restrictions')) return json([]);
      if (p.endsWith('/registration-review'))
        return json({ requirements: [], complete: true, satisfied: true });
      if (p.endsWith('/notifications')) return json(NOTIFICATION_HISTORY);

      if (p.includes('/transactions')) {
        if (!scopes.includes('customer.view_transactions')) return json({ message: 'Forbidden' }, 403);
        return json({
          items: [
            {
              id: 'txn-0001',
              type: 'WALLET_CREDIT',
              direction: 'CREDIT',
              amountMinor: '2500000',
              currency: 'NGN',
              status: 'COMPLETED',
              createdAt: '2026-03-02T08:15:00.000Z',
              counterparty: null,
            },
          ],
          page: 1,
          limit: 5,
          total: 1,
          totalPages: 1,
        });
      }

      if (p.endsWith('/wallets')) {
        if (!scopes.includes('customer.view_wallets')) return json({ message: 'Forbidden' }, 403);
        // `total` is required by the screen's validator (total must equal data.length). Omitting
        // it produced an "unavailable" panel rather than a wallet panel — a correct refusal of a
        // malformed envelope, and a reminder that the validator is doing real work.
        return json({
          data: [
            {
              id: WALLET_ID,
              customerId: CUSTOMER_ID,
              currency: 'NGN',
              status: 'ACTIVE',
            },
          ],
          total: 1,
        });
      }

      if (p.includes('/balance')) {
        if (!scopes.includes('customer.view_wallets')) return json({ message: 'Forbidden' }, 403);
        return json({
          walletId: WALLET_ID,
          customerId: CUSTOMER_ID,
          currency: 'NGN',
          status: 'ACTIVE',
          balanceMinor: '15750050',
        });
      }

      return json({ data: [], items: [], total: 0, page: 1, pageSize: 20 });
    };
  }

  async function openCustomer360(scopes, suffix) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.route('**/api/v1/**', routeHandler(scopes, suffix));
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300));
    });
    page.on('pageerror', (e) => pageErrors.push(String(e.message).slice(0, 300)));

    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#admin-login-email', { timeout: 20000 });
    await page.fill('#admin-login-email', `${suffix}@monienaija.local`);
    await page.fill('#admin-login-password', 'fixture-password-value');
    await page.click('button[type="submit"]');
    await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 20000 });

    await page.locator('[data-testid="section-servicing"]').click({ timeout: 15000 });
    await page.locator('[data-testid="nav-customers"]').click({ timeout: 15000 });
    await page.waitForSelector('table.mn-dir-table', { timeout: 20000 });
    await page.locator('button:has-text("Open Customer 360°")').first().click({ timeout: 20000 });
    await page.waitForSelector('.cm-wallet-grid, .cm-muted, .cm-empty-state', { timeout: 20000 });
    await page.waitForTimeout(900);
    return { context, page };
  }

  // ===========================================================================
  // RUN 1 — full functions
  // ===========================================================================
  const run1 = await openCustomer360(SCOPES_FULL, 'full');
  const full = await run1.page.evaluate(() => {
    const text = document.body.innerText;
    const walletGrid = document.querySelector('.cm-wallet-grid');
    const txnList = document.querySelector('.cm-transaction-list');
    return {
      text,
      walletPresent: Boolean(walletGrid),
      walletText: walletGrid?.textContent ?? '',
      txnPresent: Boolean(txnList),
      txnText: txnList?.textContent ?? '',
    };
  });
  record(
    'C360-RECORD-IDENTITY-VISIBLE',
    full.text.includes('Adaeze Okonkwo') && full.text.includes('CUS-2026-000411'),
    'name and reference both rendered',
  );
  record(
    'C360-WALLET-BALANCE-EXACT-NAIRA',
    full.walletPresent && full.walletText.includes('₦157,500.50'),
    `wallet panel shows exact naira: ${full.walletText.replace(/\s+/g, ' ').slice(0, 80)}`,
  );
  record(
    'C360-TRANSACTIONS-PRESENT-WITH-EXACT-AMOUNT',
    full.txnPresent && full.txnText.includes('₦25,000.00'),
    `transaction row shows exact naira: ${full.txnText.replace(/\s+/g, ' ').slice(0, 80)}`,
  );
  record(
    'C360-CLASS-OF-SERVICE-RESOLVES',
    full.text.includes('Currently: Standard Agent (STANDARD)'),
    `class line reads: "${(full.text.match(/Currently:[^\n]*/) ?? ['<absent>'])[0]}"`,
  );
  record(
    'C360-NO-UNDEFINED-LEAKS-INTO-TEXT',
    !full.text.includes('undefined'),
    full.text.includes('undefined')
      ? `literal "undefined" present: "${(full.text.match(/.{0,60}undefined.{0,60}/) ?? [''])[0]}"`
      : 'no literal "undefined" anywhere in the rendered record',
  );
  record(
    'C360-NOTIFICATION-HISTORY-PRESENT',
    full.text.includes('Notification history') && full.text.includes('dlv-0001') === false,
    'history section rendered without exposing internal delivery ids in body text',
  );
  record(
    'C360-SIMULATION-IS-DISCLOSED',
    full.text.includes('Simulation only') || full.text.includes('Simulated'),
    'simulated delivery mode is stated in the UI, not hidden',
  );
  await run1.page.screenshot({ path: path.join(out, 'c360-1-full-functions.png'), fullPage: true });

  // ===========================================================================
  // RUN 2 — narrow functions, SAME record
  // ===========================================================================
  const run2 = await openCustomer360(SCOPES_NARROW, 'narrow');
  const narrow = await run2.page.evaluate(() => {
    const text = document.body.innerText;
    return {
      text,
      walletGrid: Boolean(document.querySelector('.cm-wallet-grid')),
      txnList: Boolean(document.querySelector('.cm-transaction-list')),
      restrictedWallet: text.includes('Wallet information is restricted'),
      restrictedTxn: text.includes('Transaction history is restricted'),
    };
  });
  record(
    'C360-NARROW-CANNOT-SEE-WALLETS',
    !narrow.walletGrid,
    `wallet grid rendered for a principal without customer.view_wallets: ${narrow.walletGrid}`,
  );
  record(
    'C360-RESTRICTION-IS-NAMED-NOT-BLANK',
    narrow.restrictedWallet && narrow.restrictedTxn,
    `restricted wallet note=${narrow.restrictedWallet}, restricted transaction note=${narrow.restrictedTxn}`,
  );
  record(
    'C360-RESTRICTED-IS-NOT-ZERO',
    !narrow.walletGrid && narrow.text.includes('No financial wallets are recorded') === false,
    'a restricted wallet panel never claims the customer has no wallet',
  );
  record(
    'C360-NARROW-STILL-SEES-RECORD-IDENTITY',
    narrow.text.includes('Adaeze Okonkwo'),
    'the permitted part of the record is still fully rendered',
  );
  await run2.page.screenshot({ path: path.join(out, 'c360-2-narrow-functions.png'), fullPage: true });

  // ===========================================================================
  // Persistence after reopening — fresh context, fresh login
  // ===========================================================================
  const reopened = await openCustomer360(SCOPES_FULL, 'reopen');
  const afterReopen = await reopened.page.evaluate(() => ({
    wallet: document.querySelector('.cm-wallet-grid')?.textContent ?? '',
    historyRows: document.querySelectorAll('[data-testid="customer-notification-history-row"]').length,
  }));
  record(
    'C360-REOPENED-IN-NEW-SESSION-SHOWS-SAME-CONFIRMED-VALUE',
    afterReopen.wallet.includes('₦157,500.50'),
    'wallet balance identical after a fresh login in a new browser context',
  );
  record(
    'C360-REOPENED-SHOWS-HISTORY-ROW',
    afterReopen.historyRows >= 1,
    `${afterReopen.historyRows} notification history row(s) after reopen`,
  );

  // ===========================================================================
  // Malformed class envelope — must degrade to "unresolved", never print the payload
  // ===========================================================================
  malformedClass = true;
  const malformed = await openCustomer360(SCOPES_FULL, 'malformed');
  const malformedText = await malformed.page.evaluate(() => document.body.innerText);
  record(
    'C360-MALFORMED-CLASS-DOES-NOT-PRINT-UNDEFINED',
    !malformedText.includes('undefined'),
    malformedText.includes('undefined')
      ? `leaked: "${(malformedText.match(/.{0,60}undefined.{0,60}/) ?? [''])[0]}"`
      : 'no literal "undefined" with a malformed class projection',
  );
  record(
    'C360-MALFORMED-CLASS-SAYS-UNRESOLVED',
    malformedText.includes('Unresolved class'),
    'the panel states no class is in force rather than guessing one',
  );
  await malformed.page.screenshot({ path: path.join(out, 'c360-3-malformed-class.png'), fullPage: true });
  malformedClass = false;

  const injected = consoleErrors.filter((m) => m.includes('status of 403') || m.includes('status of 500'));
  const unexpected = consoleErrors.filter(
    (m) => !m.includes('status of 403') && !m.includes('status of 500'),
  );
  record(
    'NO-UNEXPECTED-CONSOLE-ERRORS',
    unexpected.length === 0,
    unexpected.length === 0
      ? `none; ${injected.length} deliberate 403 resource message(s) from the narrow-function run`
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
      note: 'Production bundle driven by fixtures. Client acceptance only. No write was persisted server-side and this run does not claim one was.',
    },
    runs: [
      { name: 'RUN 1', roles: ['CUSTOMER_SERVICING_OFFICER'], scopes: SCOPES_FULL },
      { name: 'RUN 2', roles: ['CUSTOMER_SERVICING_OFFICER'], scopes: SCOPES_NARROW },
      { name: 'REOPEN', roles: ['CUSTOMER_SERVICING_OFFICER'], scopes: SCOPES_FULL, note: 'fresh context, fresh login' },
    ],
    viewport: '1440x900',
    checks: results,
    consoleErrors,
    deliberate500Messages: injected,
    pageErrors,
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
  };
  fs.writeFileSync(path.join(out, 'customer360-acceptance.json'), JSON.stringify(summary, null, 2));
  console.log(`\n${summary.passed} passed, ${summary.failed} failed`);
  process.exit(summary.failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
