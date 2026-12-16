#!/usr/bin/env node
/*
 * Arena24 read-only browser checks for the Notifications frame work.
 *
 * Modes:
 *   based-on   Template change rows: the "Based on" / active-version line in the change inspector,
 *              checked in the unloaded state (template tabs not visited) and the loaded state
 *              (SMS and Email template tabs visited in this session).
 *
 * Credentials are read only from the environment, never from files:
 *   MN_<ROLE>_PASSWORD   e.g. MN_SUPER_ADMIN_PASSWORD (ROLE = SUPER_ADMIN, FINANCE_AUDITOR, ...)
 * Browser (optional):
 *   BROWSER_EXECUTABLE_PATH, BROWSER_LIBRARY_PATH
 * Target (optional):
 *   ADMIN_WEB_URL (default http://localhost:5185/)
 *
 * The script opens drawers and tabs only. It never clicks Save, Approve, Reject, Execute, Submit,
 * Send, Apply or Activate, and it records every non-GET request it observes so the caller can
 * confirm "writes: []".
 *
 * Usage:
 *   node scripts/arena24-notification-browser-checks.cjs based-on SUPER_ADMIN <outDir>
 */
'use strict';

const fs = require('fs');
const path = require('path');

const [, , mode, roleArg, outArg] = process.argv;
const role = (roleArg || '').toUpperCase();
const outDir = path.resolve(outArg || 'arena24-browser-out');
const BASE = process.env.ADMIN_WEB_URL || 'http://localhost:5185/';

function fail(message) {
  console.error(message);
  process.exit(2);
}

if (!['based-on', 'credential', 'n14', 'n14-readonly'].includes(mode)) {
  fail('Usage: node scripts/arena24-notification-browser-checks.cjs <based-on|credential|n14|n14-readonly> <ROLE> [outDir]');
}
if (!/^[A-Z_]+$/.test(role)) fail('Role must be an uppercase role name, e.g. SUPER_ADMIN.');
const password = process.env[`MN_${role}_PASSWORD`];
if (!password) fail(`Set MN_${role}_PASSWORD in the environment. No credential is read from files.`);

const { chromium } = require('playwright');

const EXPECTED_NOT_LOADED =
  "Active version loaded in this browser: Not loaded. This is not the proposal's original base version.";
const EXPECTED_LOADED_RE =
  /^Active version loaded in this browser: version \d+\. This is not the proposal's original base version and has not been revalidated\.$/;

async function launch() {
  const opts = { args: ['--no-sandbox'] };
  if (process.env.BROWSER_EXECUTABLE_PATH) opts.executablePath = process.env.BROWSER_EXECUTABLE_PATH;
  if (process.env.BROWSER_LIBRARY_PATH) {
    opts.env = { ...process.env, LD_LIBRARY_PATH: process.env.BROWSER_LIBRARY_PATH };
  }
  const browser = await chromium.launch(opts);
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const writes = [];
  const fixtureWrites = [];
  page.on('response', (r) => {
    const method = r.request().method();
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) && !r.url().includes('local-admin-sessions')) {
      const label = `${method} ${new URL(r.url()).pathname} -> ${r.status()}`;
      // Responses fulfilled by this harness's route handlers never reach the API.
      if (FIXTURE_PATH.test(r.url())) fixtureWrites.push(label);
      else writes.push(label);
    }
  });
  return { browser, page, writes, fixtureWrites };
}

async function login(page) {
  const email = `${role.toLowerCase().replace(/_/g, '-')}@monienaija.local`;
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.fill('#admin-login-email', email);
  await page.fill('#admin-login-password', password);
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 30000 });
}

async function openNotifications(page) {
  const nav = page.locator('[data-testid="desktop-nav"]');
  if (!(await nav.getByText('Notifications', { exact: true }).first().isVisible().catch(() => false))) {
    await nav.getByText('Administration', { exact: true }).first().click();
    await page.waitForTimeout(400);
  }
  await nav.getByText('Notifications', { exact: true }).first().click();
  await page.waitForTimeout(1500);
}

async function readTemplateBasedOn(page, label) {
  const approvals = page.getByRole('tab', { name: /Approvals/ }).first();
  await approvals.click();
  await page.waitForTimeout(1200);
  const rows = page.locator('[data-testid^="change-request-row-"]').filter({ hasText: 'TEMPLATE' });
  const count = await rows.count();
  const details = [];
  for (let i = 0; i < count; i++) {
    const rowText = (await rows.nth(i).innerText()).replace(/\s+/g, ' ');
    const channel = /\bEMAIL\b/.test(rowText) ? 'EMAIL' : /\bSMS\b/.test(rowText) ? 'SMS' : 'UNKNOWN';
    await rows.nth(i).locator('button[aria-label^="Inspect change"]').click();
    await page.waitForTimeout(900);
    const line = page.getByTestId('change-based-on');
    const basedOn = (await line.count()) ? (await line.first().innerText()).trim() : null;
    details.push({ channel, basedOn });
    const close = page.getByRole('button', { name: /Close inspection|Close Inspector|Close/ }).first();
    if (await close.isVisible().catch(() => false)) {
      await close.click();
      await page.waitForTimeout(400);
    }
  }
  return { label, templateRows: count, details };
}

function judge(state) {
  if (state.templateRows === 0) return 'NO_TEMPLATE_ROWS';
  const bad = state.details.filter((d) => {
    if (d.basedOn === null) return true;
    if (state.label === 'unloaded') return d.basedOn !== EXPECTED_NOT_LOADED;
    return !EXPECTED_LOADED_RE.test(d.basedOn);
  });
  return bad.length === 0 ? 'PASS' : 'FAIL';
}

// Rendered credential line (NotificationManagementScreen, data-testid provider-credential-handling).
// Checked against the returned fields: hasStoredCredential and keyFingerprint.
const CREDENTIAL_LINE =
  'Credential handling: the key value is write-only and is not returned after save. The status shows only whether a credential is configured and a key fingerprint.';
const RETIRED_CREDENTIAL_WORDING = 'Stored keys are never returned';

async function credentialCheck(page, out) {
  await page.getByRole('tab', { name: /^Providers$/ }).first().click();
  await page.waitForTimeout(800);
  await page.getByRole('tab', { name: /Provider configuration/ }).first().click();
  await page.waitForTimeout(2000);
  const line = page.getByTestId('provider-credential-handling');
  const rendered = (await line.count()) > 0;
  const text = rendered ? (await line.first().innerText()).replace(/\s+/g, ' ').trim() : null;
  const body = await page.evaluate(() => document.body.innerText);
  out.checks = {
    lineRendered: rendered,
    lineMatchesExpected: text === CREDENTIAL_LINE,
    retiredWordingAbsent: !body.includes(RETIRED_CREDENTIAL_WORDING),
  };
  out.renderedLine = text;
  out.verdict =
    out.checks.lineRendered && out.checks.lineMatchesExpected && out.checks.retiredWordingAbsent
      ? 'PASS'
      : 'FAIL';
  await page.screenshot({ path: path.join(outDir, `credential-${role}.png`), fullPage: false });
}

// N14 fixture-render check. The customer notification history GET and the preview/confirm POSTs are
// answered by Playwright route handlers in this browser. No request for these endpoints reaches the
// API, so nothing is sent and nothing is persisted. The result is labelled fixture-render evidence.
const FIXTURE_PATH = /\/internal\/customers\/[^/]+\/notifications(\/|\?|$)/;
const N14_MESSAGE = 'Fixture-only message for render check';

async function n14Check(page, out) {
  const state = { historyCount: 0, getCount: 0, previewPosts: 0, confirmPosts: 0, otherWrites: 0 };
  const deliveryId = '00000000-0000-4000-8000-00000000f014';
  const previewId = '00000000-0000-4000-8000-00000000f015';
  const historyRow = () => ({
    deliveryId,
    sender: 'Fixture sender',
    sentAt: '2026-12-13T10:00:00.000Z',
    channel: 'SMS',
    status: 'SENT',
    outcome: 'SIMULATED',
    initialOutcome: null,
    simulated: true,
    handsetReceipt: 'NOT_CONFIRMED',
    message: N14_MESSAGE,
  });
  const workspaceFor = (customerId) => ({
    customerId,
    canSend: true,
    sms: { available: true, reason: null, destinationMasked: '+234*****0000', deliveryMode: 'SIMULATED', simulated: true },
    push: { available: false, reason: 'Unavailable' },
    inApp: { available: false, reason: 'Unavailable' },
    history: {
      data: state.historyCount ? [historyRow()] : [],
      page: 1,
      limit: 20,
      total: state.historyCount,
      totalPages: 1,
      hasNextPage: false,
    },
  });
  const json = (route, body) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const notif = /\/internal\/customers\/([^/]+)\/notifications(\?.*)?$/;
  await page.route(notif, async (route) => {
    const req = route.request();
    const customerId = req.url().match(/\/internal\/customers\/([^/]+)\//)[1];
    if (req.method() === 'GET') {
      state.getCount += 1;
      return json(route, workspaceFor(customerId));
    }
    state.otherWrites += 1;
    return route.abort();
  });
  await page.route(/\/internal\/customers\/[^/]+\/notifications\/previews$/, async (route) => {
    if (route.request().method() !== 'POST') return route.abort();
    state.previewPosts += 1;
    return json(route, {
      previewId,
      customerId: route.request().url().match(/customers\/([^/]+)\//)[1],
      channel: 'SMS',
      destinationMasked: '+234*****0000',
      message: N14_MESSAGE,
      deliveryMode: 'SIMULATED',
      simulated: true,
      expiresAt: '2030-01-01T00:00:00.000Z',
    });
  });
  await page.route(/\/internal\/customers\/[^/]+\/notifications\/previews\/[^/]+\/confirm$/, async (route) => {
    if (route.request().method() !== 'POST') return route.abort();
    state.confirmPosts += 1;
    state.historyCount = 1;
    return json(route, {
      deliveryId,
      customerId: route.request().url().match(/customers\/([^/]+)\//)[1],
      channel: 'SMS',
      status: 'SENT',
      outcome: 'SIMULATED',
      simulated: true,
      handsetReceipt: 'NOT_CONFIRMED',
      createdAt: '2026-12-13T10:00:00.000Z',
      sentAt: '2026-12-13T10:00:00.000Z',
    });
  });

  // Customers > Customers (directory) > first "Open Customer 360°".
  const nav = page.locator('[data-testid="desktop-nav"]');
  await nav.getByText('Customers', { exact: true }).first().click();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Customers', exact: true }).nth(1).click();
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: 'Open Customer 360°' }).first().click();
  await page.waitForTimeout(2000);
  const panel = page.getByTestId('customer-notification-panel');
  out.checks = { panelRendered: (await panel.count()) > 0 };
  out.checks.initialHistoryEmpty = (await panel.getByText('No staff notifications have been recorded for this customer.').count()) > 0;

  // Fixture send: compose, preview, confirm (all answered locally).
  await panel.getByRole('button', { name: 'Send notification' }).click();
  await panel.locator('textarea').first().fill(N14_MESSAGE);
  await panel.getByRole('button', { name: 'Preview message' }).click();
  await page.waitForTimeout(800);
  await panel.getByRole('button', { name: 'Confirm and send' }).click();
  const card = page.getByTestId('customer-saved-send-card');
  await card.waitFor({ timeout: 15000 });
  out.savedFields = {
    outcome: (await card.getByTestId('customer-saved-send-outcome').innerText()).trim(),
    mode: (await card.locator('dd').nth(1).innerText()).trim(),
    handsetReceipt: (await card.locator('dd').nth(2).innerText()).trim(),
    savedAt: (await card.locator('dd').nth(3).innerText()).trim(),
    note: (await card.locator('p').first().innerText()).trim(),
  };
  out.checks.savedCardRendered = true;
  out.checks.modeSimulated = out.savedFields.mode === 'Simulated (console)';
  out.checks.receiptNotConfirmed = out.savedFields.handsetReceipt === 'Not confirmed';
  out.checks.diagnosticsPresent = (await card.locator('details summary', { hasText: 'Diagnostics' }).count()) === 1;
  out.checks.diagnosticsClosedByDefault = (await card.locator('details').evaluate((d) => !d.open));
  const postsBeforeReopen = state.previewPosts + state.confirmPosts;

  // Reopen from history: GET only.
  const getsBefore = state.getCount;
  await card.getByTestId('customer-saved-send-reopen').click();
  await page.waitForTimeout(1200);
  const historyRows = panel.getByTestId('customer-notification-history-row');
  out.checks.historyRowAfterReopen = (await historyRows.count()) === 1;
  const rowAfterReopen = out.checks.historyRowAfterReopen ? (await historyRows.first().innerText()).replace(/\s+/g, ' ').trim() : null;
  out.checks.reopenIssuedGet = state.getCount > getsBefore;
  out.checks.zeroPostsOnReopen = state.previewPosts + state.confirmPosts === postsBeforeReopen;

  // Reload: leave the workspace and come back to the same customer. The saved-send card is client
  // state and must not be expected to survive. The history row must match the one just reopened.
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 30000 });
  await nav.getByText('Customers', { exact: true }).first().click();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Customers', exact: true }).nth(1).click();
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: 'Open Customer 360°' }).first().click();
  await page.waitForTimeout(2000);
  const panelAfter = page.getByTestId('customer-notification-panel');
  const rowsAfterReload = panelAfter.getByTestId('customer-notification-history-row');
  out.checks.historyRowAfterReload = (await rowsAfterReload.count()) === 1;
  const rowAfterReload = out.checks.historyRowAfterReload ? (await rowsAfterReload.first().innerText()).replace(/\s+/g, ' ').trim() : null;
  out.checks.rowUnchangedAfterReload = rowAfterReload !== null && rowAfterReload === rowAfterReopen;
  out.checks.savedCardGoneAfterReload = (await page.getByTestId('customer-saved-send-card').count()) === 0;
  out.rowAfterReload = rowAfterReload;
  out.counts = { ...state };
  out.checks.noRequestsBlockedOnWrites = state.otherWrites === 0;
  out.checks.postsIssuedOnlyForFixtureSend = state.previewPosts === 1 && state.confirmPosts === 1;
  await page.screenshot({ path: path.join(outDir, `n14-history-${role}.png`), fullPage: false });
  const failed = Object.entries(out.checks).filter(([, v]) => v !== true).map(([k]) => k);
  out.verdict = failed.length === 0 ? 'PASS' : 'FAIL';
  out.failedChecks = failed;
}

// Read-only N14 check against the real API (no route interception). Confirms the history panel and that
// the send controls are unavailable for a role without the customer-send function. Issues no writes.
async function n14ReadonlyCheck(page, out) {
  const nav = page.locator('[data-testid="desktop-nav"]');
  await nav.getByText('Customers', { exact: true }).first().click();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Customers', exact: true }).nth(1).click();
  await page.waitForTimeout(2000);
  const open = page.getByRole('button', { name: 'Open Customer 360°' });
  out.checks = { directoryOpened: (await open.count()) > 0 };
  if (!out.checks.directoryOpened) {
    out.verdict = 'FAIL';
    out.failedChecks = ['directoryOpened'];
    return;
  }
  await open.first().click();
  await page.waitForTimeout(2500);
  const panel = page.getByTestId('customer-notification-panel');
  out.checks.panelRendered = (await panel.count()) > 0;
  const text = out.checks.panelRendered ? (await panel.innerText()).replace(/\s+/g, ' ') : '';
  out.checks.sendStartAbsentOrDisabled =
    (await panel.getByRole('button', { name: 'Send notification' }).count()) === 0 ||
    (await panel.getByRole('button', { name: 'Send notification' }).isDisabled());
  out.checks.noSavedCardWithoutSend = (await page.getByTestId('customer-saved-send-card').count()) === 0;
  out.checks.historyOrRestrictionShown =
    /Notification history|restricted to authorized roles|No staff notifications/.test(text);
  out.panelExcerpt = text.slice(0, 240);
  const failed = Object.entries(out.checks).filter(([, v]) => v !== true).map(([k]) => k);
  out.verdict = failed.length === 0 ? 'PASS' : 'FAIL';
  out.failedChecks = failed;
  await page.screenshot({ path: path.join(outDir, `n14-readonly-${role}.png`), fullPage: false });
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const { browser, page, writes, fixtureWrites } = await launch();
  const out = { mode, role, base: BASE, states: [], writes, fixtureWrites };
  try {
    await login(page);
    await openNotifications(page);
    if (mode === 'credential') {
      await credentialCheck(page, out);
      return;
    }
    if (mode === 'n14-readonly') {
      out.evidenceClass = 'read-only (real API; no route interception; no writes)';
      await n14ReadonlyCheck(page, out);
      return;
    }
    if (mode === 'n14') {
      out.evidenceClass = 'fixture-render (route-intercepted; no send, no persistence)';
      await n14Check(page, out);
      return;
    }
    // Unloaded: first load, Approvals tab; template channels are not loaded yet.
    const unloaded = await readTemplateBasedOn(page, 'unloaded');
    unloaded.verdict = judge(unloaded);
    out.states.push(unloaded);

    // Loaded: visit SMS and Email template tabs (read-only), then return to Approvals.
    await page.getByRole('tab', { name: /^SMS$/ }).first().click();
    await page.waitForTimeout(1800);
    await page.getByRole('tab', { name: /^Email$/ }).first().click();
    await page.waitForTimeout(1800);
    const loaded = await readTemplateBasedOn(page, 'loaded');
    loaded.verdict = judge(loaded);
    out.states.push(loaded);
    await page.screenshot({ path: path.join(outDir, `based-on-${role}.png`), fullPage: false });
  } catch (error) {
    out.error = String(error && error.message).split('\n')[0].slice(0, 240);
  } finally {
    out.writesCount = writes.length;
    fs.writeFileSync(path.join(outDir, `${mode}-${role}.json`), JSON.stringify(out, null, 2));
    console.log(JSON.stringify(out, null, 2));
    await browser.close();
  }
  const failed =
    out.error || out.verdict === 'FAIL' || (out.states || []).some((s) => s.verdict !== 'PASS');
  if (failed) process.exitCode = 1;
})();
