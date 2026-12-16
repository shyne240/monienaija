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

const MODES = ['based-on', 'credential', 'n14', 'n14-readonly', 'captures', 'fa-reopen', 'n20', 'n03', 'n05', 'g3', 'g3-list'];
if (!MODES.includes(mode)) {
  fail(`Usage: node scripts/arena24-notification-browser-checks.cjs <${MODES.join('|')}> <ROLE> [outDir]`);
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
// Identifier-bearing elements are masked in every saved screenshot: monospace identifiers (code),
// page headings that carry customer names, and any element whose text is a raw UUID or mn-cus reference.
function maskLocators(page) {
  return [
    page.locator('code'),
    page.locator('h1'),
    page.locator('h2'),
    page.locator('td:has-text("-")'),
    page.getByText(/mn-cus-/),
    page.getByText(/Damilola Framecheck/),
  ];
}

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
  out.evidenceClass = 'browser-intercepted fixture render (send and preview POSTs answered by route interception; not persisted)';
  // Scroll to and assert the saved card is inside the viewport before capturing the real panel.
  await card.scrollIntoViewIfNeeded();
  const cardBox = await card.boundingBox();
  const vp = page.viewportSize();
  out.checks.savedCardInViewport = !!cardBox && cardBox.y >= 0 && cardBox.y + cardBox.height <= vp.height + 4;
  await panel.screenshot({ path: path.join(outDir, `n14-panel-saved-card-${role}.png`), mask: maskLocators(page) });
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
  if (out.checks.historyRowAfterReopen) {
    await historyRows.first().scrollIntoViewIfNeeded();
    await panel.screenshot({ path: path.join(outDir, `n14-panel-history-after-reopen-${role}.png`), mask: maskLocators(page) });
  }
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
  await page.screenshot({ path: path.join(outDir, `n14-readonly-${role}.png`), fullPage: false, mask: maskLocators(page) });
}

// ---- batch 8 read-only modes -------------------------------------------------------------------
async function openFirstInspection(page, rowFilter) {
  await page.getByRole('tab', { name: /Approvals/ }).first().click();
  await page.waitForTimeout(1200);
  let rows = page.locator('[data-testid^="change-request-row-"]');
  // REVIEW_ROW_FILTER tokens joined by '&' must all match the row text, e.g. 'APPLIED&SMS'.
  if (rowFilter) for (const token of rowFilter.split('&')) rows = rows.filter({ hasText: token.trim() });
  if ((await rows.count()) === 0) return { opened: false, reason: rowFilter ? `no change rows matching ${rowFilter}` : 'no change rows' };
  await rows.first().locator('button[aria-label^="Inspect change"]').click();
  await page.waitForTimeout(900);
  return { opened: (await page.getByTestId('change-result-card').count()) > 0 };
}

async function closeInspection(page) {
  const close = page.getByRole('button', { name: /Close inspection|Close Inspector|Close/ }).first();
  if (await close.isVisible().catch(() => false)) {
    await close.click();
    await page.waitForTimeout(500);
  }
}

async function capturesCheck(page, out) {
  const shots = {};
  const insp = await openFirstInspection(page);
  out.inspection = insp;
  if (insp.opened) {
    const result = page.getByTestId('change-result-card');
    out.resultCardText = (await result.innerText()).replace(/\s+/g, ' ').trim();
    await result.screenshot({ path: path.join(outDir, `result-card-${role}.png`) });
    shots.resultCard = `result-card-${role}.png`;
    const stage = page.getByTestId('change-stage-card');
    if ((await stage.count()) > 0) {
      out.stageCardText = (await stage.innerText()).replace(/\s+/g, ' ').trim();
      await stage.screenshot({ path: path.join(outDir, `change-stage-card-${role}.png`) });
      shots.changeStageCard = `change-stage-card-${role}.png`;
    }
    await closeInspection(page);
  }
  await page.getByRole('tab', { name: /^Providers$/ }).first().click();
  await page.waitForTimeout(800);
  await page.getByRole('tab', { name: /Provider configuration/ }).first().click();
  await page.waitForTimeout(2000);
  const stageCard = page.getByTestId('provider-stage-card');
  if ((await stageCard.count()) > 0) {
    out.providerStageCardText = (await stageCard.innerText()).replace(/\s+/g, ' ').trim();
    await stageCard.screenshot({ path: path.join(outDir, `provider-stage-card-${role}.png`) });
    shots.providerStageCard = `provider-stage-card-${role}.png`;
  }
  const review = page.getByTestId('provider-proposal-review-card');
  out.providerReviewCardRendered = (await review.count()) > 0;
  if (out.providerReviewCardRendered) {
    out.providerReviewText = (await review.innerText()).replace(/\s+/g, ' ').trim();
    await review.screenshot({ path: path.join(outDir, `provider-review-card-${role}.png`) });
    shots.providerReviewCard = `provider-review-card-${role}.png`;
  }
  out.screenshots = shots;
  out.checks = {
    resultCardRendered: insp.opened,
    providerStageCardRendered: (await stageCard.count()) > 0,
  };
  const failed = Object.entries(out.checks).filter(([, v]) => v !== true).map(([k]) => k);
  out.verdict = failed.length === 0 ? 'PASS' : 'FAIL';
  out.failedChecks = failed;
}

async function faReopenCheck(page, out) {
  const checks = {};
  const first = await openFirstInspection(page);
  checks.inspectorOpenedFirst = first.opened;
  const before = first.opened ? (await page.getByTestId('change-result-card').innerText()).replace(/\s+/g, ' ').trim() : null;
  await closeInspection(page);
  checks.inspectorClosed = (await page.getByTestId('change-result-card').count()) === 0;
  // Reopen the same row (first row) by a fresh inspect click.
  const reopen = await openFirstInspection(page, rowFilter);
  checks.inspectorReopened = reopen.opened;
  const after = reopen.opened ? (await page.getByTestId('change-result-card').innerText()).replace(/\s+/g, ' ').trim() : null;
  checks.reopenedMatchesFirstOpen = before !== null && before === after;
  await closeInspection(page);

  // Test-Send: open (read-only), leave, return.
  await page.getByRole('tab', { name: /^Send message$/ }).first().click();
  await page.waitForTimeout(800);
  await page.getByRole('tab', { name: /Controlled test-send/ }).first().click();
  await page.waitForTimeout(1200);
  const body1 = await page.evaluate(() => document.body.innerText);
  checks.testSendTabOpened = body1.includes('Controlled Connectivity Probe Test-Send');
  checks.permissionRequiredShown = body1.includes('Permission Required');
  const submitState = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button'));
    const submit = buttons.filter((b) => /Send probe|Submit|Send test|Run probe/i.test(b.innerText || ''));
    return submit.map((b) => ({ label: (b.innerText || '').trim().slice(0, 60), disabled: b.disabled }));
  });
  out.testSendSubmitControls = submitState;
  checks.submitDisabledForRole = submitState.length > 0 && submitState.every((b) => b.disabled);
  await page.getByRole('tab', { name: /^Overview$/ }).first().click();
  await page.waitForTimeout(800);
  await page.getByRole('tab', { name: /^Send message$/ }).first().click();
  await page.waitForTimeout(800);
  await page.getByRole('tab', { name: /Controlled test-send/ }).first().click();
  await page.waitForTimeout(1200);
  const body2 = await page.evaluate(() => document.body.innerText);
  checks.testSendReopenedSameState = body2.includes('Permission Required') === checks.permissionRequiredShown;
  out.checks = checks;
  const failed = Object.entries(checks).filter(([, v]) => v !== true).map(([k]) => k);
  out.verdict = failed.length === 0 ? 'PASS' : 'FAIL';
  out.failedChecks = failed;
  await page.screenshot({ path: path.join(outDir, `fa-testsend-reopen-${role}.png`), fullPage: false });
}

async function n20Check(page, out) {
  await page.getByRole('tab', { name: /^Providers$/ }).first().click();
  await page.waitForTimeout(800);
  await page.getByRole('tab', { name: /Provider configuration/ }).first().click();
  await page.waitForTimeout(2000);
  const review = page.getByTestId('provider-proposal-review-card');
  out.checks = { reviewCardRendered: (await review.count()) > 0 };
  if (out.checks.reviewCardRendered) {
    out.text = (await review.innerText()).replace(/\s+/g, ' ').trim();
    out.checks.noGovernanceButtonsInCard = (await review.getByRole('button').count()) === 0;
    out.checks.reopenLinkPresent = (await review.getByTestId('provider-review-reopen').count()) === 1;
    out.checks.messageSentNo = /Message sent\s*No\. Provider configuration governance does not dispatch messages\./.test(out.text);
  }
  const failed = Object.entries(out.checks).filter(([, v]) => v !== true).map(([k]) => k);
  out.verdict = failed.length === 0 ? 'PASS' : 'FAIL';
  out.failedChecks = failed;
  if (out.checks.reviewCardRendered) {
    await review.screenshot({ path: path.join(outDir, `n20-review-card-${role}.png`) });
  }
}

// ---- N03 SMS template editor composition (read-only; never clicks submit or preview) ----------
async function n03Check(page, out) {
  await page.getByRole('tab', { name: 'SMS', exact: true }).first().click();
  await page.waitForTimeout(2500);
  const workspace = page.getByTestId('template-workspace-sms');
  out.checks = { workspaceRendered: (await workspace.count()) > 0 };
  if (!out.checks.workspaceRendered) {
    out.verdict = 'FAIL';
    out.failedChecks = ['workspaceRendered'];
    return;
  }
  const summary = page.getByTestId('template-preview-summary');
  out.checks.summaryRendered = (await summary.count()) === 1;
  const summaryText = out.checks.summaryRendered ? (await summary.innerText()).replace(/\s+/g, ' ').trim() : '';
  out.summaryText = summaryText;
  out.checks.previewDoesNotSend = /Preview Does not send/.test(summaryText);
  const activeText = out.checks.summaryRendered
    ? (await page.getByTestId('template-preview-active-version').innerText()).trim()
    : '';
  out.activeVersionText = activeText;
  out.checks.activeVersionIsConfirmedOrNotConfirmed = /^(v\d+|Not confirmed)$/.test(activeText);
  const variablesText = out.checks.summaryRendered
    ? (await page.getByTestId('template-preview-allowed-variables').innerText()).trim()
    : '';
  out.checks.allowedVariablesShown = variablesText.length > 0;
  out.checks.submitControlPresent = (await page.getByTestId('submit-template-version-btn').count()) === 1;
  out.submitDisabled = out.checks.submitControlPresent
    ? await page.getByTestId('submit-template-version-btn').isDisabled()
    : null;
  out.checks.noSubmitClicked = true;
  const failed = Object.entries(out.checks).filter(([, v]) => v !== true).map(([k]) => k);
  out.verdict = failed.length === 0 ? 'PASS' : 'FAIL';
  out.failedChecks = failed;
  await workspace.screenshot({
    path: path.join(outDir, `n03-sms-editor-${role}.png`),
    mask: maskLocators(page),
  });
}

// ---- N05/N18/N21 focused review (read-only; never clicks approve, reject or execute) -----------
async function n05Check(page, out) {
  const rowFilter = process.env.REVIEW_ROW_FILTER || undefined;
  out.rowFilter = rowFilter ?? null;
  const opened = await openFirstInspection(page, rowFilter);
  out.checks = { inspectionOpened: opened.opened };
  if (!opened.opened) {
    out.verdict = 'FAIL';
    out.failedChecks = ['inspectionOpened'];
    out.note = opened.reason ?? 'no inspection opened';
    return;
  }
  const grid = page.getByTestId('notification-review-focused');
  out.checks.focusedGridRendered = (await grid.count()) === 1;
  const aside = page.getByTestId('notification-review-decision-checks');
  out.checks.decisionChecksRendered = (await aside.count()) === 1;
  out.checks.headingHasNoRawId = (await page.getByRole('heading', { name: 'Change inspection' }).count()) === 1
    && !/Change inspection\s+—/.test(await page.locator('[data-testid="notification-change-inspector"]').innerText());
  const diag = page.getByTestId('change-inspection-diagnostics');
  out.checks.rawIdInDiagnosticsOnly = (await diag.count()) === 1;
  out.checks.resultCardRendered = (await page.getByTestId('change-result-card').count()) > 0;
  out.checks.stageCardRendered = (await page.getByTestId('change-stage-card').count()) > 0;
  out.checks.decisionCopyNoSendNoActivation = /Approval is not application/.test(await aside.innerText());
  // Governed decision controls are server-gated; record enabled state for the role without clicking.
  const approve = page.getByTestId('direct-workforce-approve-btn');
  out.approveButtonPresent = (await approve.count()) === 1;
  out.approveDisabled = out.approveButtonPresent ? await approve.isDisabled() : null;
  // Close and reopen the same row (read-only).
  await page.getByRole('button', { name: 'Close inspection' }).first().click();
  await page.waitForTimeout(700);
  out.checks.closedCleanly = (await page.getByTestId('notification-review-focused').count()) === 0;
  const reopen = await openFirstInspection(page, rowFilter);
  out.checks.reopenedSameRow = reopen.opened && (await page.getByTestId('notification-review-focused').count()) === 1;
  out.factsSample = {
    eventAndChannel: (await page.locator('[data-testid="notification-change-inspector"] dd').first().innerText().catch(() => '')).trim(),
  };
  await page.getByTestId('notification-review-focused').screenshot({
    path: path.join(outDir, `n05-focused-review-${rowFilter ? rowFilter.toLowerCase() + '-' : ''}${role}.png`),
    mask: maskLocators(page),
  });
  const failed = Object.entries(out.checks).filter(([, v]) => v !== true).map(([k]) => k);
  out.verdict = failed.length === 0 ? 'PASS' : 'FAIL';
  out.failedChecks = failed;
}

// ---- Group 3: N06/N15/N19/N22/N23 activation and result (read-only; never clicks approve, reject or execute)
// Top-level tab labels that the reopen control must select (the selected tab text is exact).
const G3_TABS = { events: /^Events$/, smsTemplates: /^SMS$/, emailTemplates: /^Email$/ };

async function g3Check(page, out) {
  const rowFilter = process.env.REVIEW_ROW_FILTER || undefined;
  out.rowFilter = rowFilter ?? null;
  const opened = await openFirstInspection(page, rowFilter);
  out.checks = { inspectionOpened: opened.opened };
  if (!opened.opened) {
    out.verdict = 'FAIL';
    out.failedChecks = ['inspectionOpened'];
    out.note = opened.reason ?? 'no inspection opened';
    return;
  }
  const inspector = page.locator('[data-testid="notification-change-inspector"]');
  const text = (await inspector.innerText()).replace(/\s+/g, ' ');
  const statusMatch = text.match(/(TEMPLATE_CREATE|TEMPLATE_ACTIVATE|EVENT_TRIGGER_CONFIG)\s*·\s*(APPROVED|APPLIED|PENDING_APPROVAL|REJECTED|CANCELLED|EXPIRED)/);
  out.recordedStatus = statusMatch ? statusMatch[2] : null;
  out.recordedType = statusMatch ? statusMatch[1] : null;
  out.checks.statusRecorded = out.recordedStatus !== null;
  const aside = page.getByTestId('notification-review-activation');
  const asideCount = await aside.count();
  out.activationAsideRendered = asideCount === 1;
  out.checks.activationAsideMatchesStatus =
    out.recordedStatus === 'APPROVED' || out.recordedStatus === 'APPLIED'
      ? asideCount === 1
      : asideCount === 0;
  out.checks.resultCardRendered = (await page.getByTestId('change-result-card').count()) === 1;
  out.checks.stageCardRendered = (await page.getByTestId('change-stage-card').count()) === 1;
  out.checks.messageSentNo = /Message sent\s*No/.test(text) || /Message sent: No/.test(text);
  out.checks.noRevalidateOrPreview = !/revalidat|Preview active-version/i.test(text);
  out.checks.noReplayControl = (await page.getByRole('button', { name: /replay|retry|revalidate|provision/i }).count()) === 0;
  if (asideCount === 1) out.activationTitle = (await aside.locator('h3').first().innerText()).trim();
  const reopenBtn = page.getByTestId('notification-review-reopen-btn');
  out.reopenOffered = (await reopenBtn.count()) === 1;
  out.checks.reopenOnlyForApplied = out.reopenOffered ? out.recordedStatus === 'APPLIED' : true;
  out.approveDisabled = (await page.getByTestId('direct-workforce-approve-btn').count()) === 1
    ? await page.getByTestId('direct-workforce-approve-btn').isDisabled()
    : null;
  out.executeDisabled = (await page.getByTestId('direct-execute-approved-btn').count()) === 1
    ? await page.getByTestId('direct-execute-approved-btn').isDisabled()
    : null;
  out.checks.noApproveClicked = true;
  out.checks.noExecuteClicked = true;
  await page.getByTestId('notification-review-focused').screenshot({
    path: path.join(outDir, `g3-activation-${(out.recordedStatus || 'x').toLowerCase()}-${rowFilter ? rowFilter.replace(/[^A-Za-z]+/g, '-').toLowerCase() + '-' : ''}${role}.png`),
    mask: maskLocators(page),
  });
  if (out.reopenOffered) {
    const target = (await reopenBtn.innerText()).replace(/^Reopen\s+/, '').trim();
    out.reopenTargetLabel = target;
    await reopenBtn.click();
    await page.waitForTimeout(1500);
    const tabKey = /event/i.test(target) ? 'events' : /^SMS/i.test(target) ? 'smsTemplates' : 'emailTemplates';
    const selected = page.locator('[role="tab"][aria-selected="true"]');
    const selectedText = (await selected.allInnerTexts()).map((t) => t.trim()).join(' | ');
    out.reopenSelectedTab = selectedText.replace(/\s+/g, ' ').trim();
    out.checks.reopenNavigated = G3_TABS[tabKey].test(selectedText.replace(/\s+/g, ' ').trim());
    out.checks.reopenNoError = (await page.getByRole('alert').filter({ hasText: /failed|error/i }).count()) === 0;
    await page.getByRole('tab', { name: /Approvals/ }).first().click();
    await page.waitForTimeout(1200);
  }
  // Close and reopen the same row (read-only).
  await closeInspection(page);
  const again = await openFirstInspection(page, rowFilter);
  out.checks.reopenedSameRow = again.opened && (await page.getByTestId('change-result-card').count()) === 1;
  await closeInspection(page);
  const failed = Object.entries(out.checks).filter(([, v]) => v !== true).map(([k]) => k);
  out.verdict = failed.length === 0 ? 'PASS' : 'FAIL';
  out.failedChecks = failed;
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const { browser, page, writes, fixtureWrites } = await launch();
  const out = { mode, role, base: BASE, states: [], writes, fixtureWrites };
  try {
    // G3_FIXTURE=APPROVED-SMS|APPROVED-EMAIL: route-intercepted fixture for the APPROVED state (matrix N06/N22).
    // The real list is fetched, and one APPROVED clone of an existing APPLIED row is added. It is labelled
    // as a fixture, is never persisted, and the approve and execute controls are never clicked.
    const g3Fixture = mode === 'g3' || mode === 'g3-list' ? process.env.G3_FIXTURE : undefined;
    if (g3Fixture) {
      const wantChannel = g3Fixture === 'APPROVED-SMS' ? 'SMS' : 'EMAIL';
      out.fixture = { kind: 'route-intercepted', cloneOf: 'first CONSUMED (APPLIED) TEMPLATE row for the channel', status: 'APPROVED', channel: wantChannel };
      await page.route(/\/internal\/notifications\/changes(\?|$)/, async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        const list = Array.isArray(body) ? body : Array.isArray(body?.items) ? body.items : Array.isArray(body?.data) ? body.data : null;
        out.fixtureDebug = { url: new URL(response.url()).pathname, isArray: Array.isArray(body), keys: Object.keys(body || {}).slice(0, 6), listLength: list ? list.length : null };
        if (!list) return route.fulfill({ response });
        const source = list.find((row) => row.status === 'CONSUMED' && row.type === 'TEMPLATE' && row.channel === wantChannel);
        out.fixtureDebug.sourceFound = Boolean(source);
        if (!source) return route.fulfill({ response });
        const fixtureRow = {
          ...source,
          id: 'fixture-g3-approved',
          approvalId: 'fixture-g3-approval',
          status: 'APPROVED',
          decidedAt: source.decidedAt ?? null,
          summary: 'Fixture (route-intercepted, not persisted): APPROVED state for activation review.',
        };
        const next = Array.isArray(body) ? [...list, fixtureRow] : Array.isArray(body?.items) ? { ...body, items: [...list, fixtureRow] } : { ...body, data: [...list, fixtureRow] };
        return route.fulfill({ response, json: next });
      });
    }
    await login(page);
    await openNotifications(page);
    if (mode === 'credential') {
      await credentialCheck(page, out);
      return;
    }
    if (mode === 'captures') {
      out.evidenceClass = 'read-only capture (real API; no writes)';
      await capturesCheck(page, out);
      return;
    }
    if (mode === 'fa-reopen') {
      out.evidenceClass = 'read-only reopen (real API; no writes; Test-Send not submitted)';
      await faReopenCheck(page, out);
      return;
    }
    if (mode === 'n05') {
      out.evidenceClass = 'read-only (real API; recorded change rows; no approve, reject or execute)';
      await n05Check(page, out);
      return;
    }
    if (mode === 'g3-list') {
      // Read-only listing of queue rows for choosing exact filters. Local output only; not published.
      await page.getByRole('tab', { name: /Approvals/ }).first().click();
      await page.waitForTimeout(1200);
      const rows = page.locator('[data-testid^="change-request-row-"]');
      const n = await rows.count();
      out.rows = [];
      for (let i = 0; i < n; i++) {
        const cells = await rows.nth(i).locator('td').allInnerTexts();
        out.rows.push(cells.map((c) => c.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' | ').slice(0, 700));
      }
      out.verdict = 'LIST';
      return;
    }
    if (mode === 'g3') {
      out.evidenceClass = 'read-only (real API; recorded activation and result rows; no approve, reject, execute or reopen write)';
      await g3Check(page, out);
      return;
    }
    if (mode === 'n03') {
      out.evidenceClass = 'read-only (real API; no submit, no preview request)';
      await n03Check(page, out);
      return;
    }
    if (mode === 'n20') {
      out.evidenceClass = 'read-only (real API; recorded proposals only)';
      await n20Check(page, out);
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
    await page.screenshot({ path: path.join(outDir, `based-on-${role}.png`), fullPage: false, mask: maskLocators(page) });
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
