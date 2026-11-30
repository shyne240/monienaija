'use strict';

/**
 * Arena 11A — Group 2 real-browser evidence.
 *
 * Drives the PRODUCTION Admin Web bundle against the REAL Nest AppModule (dist) over the
 * repository's own real-session harness, in an isolated Chromium context per role. Nothing is
 * mocked at the network layer and no session is impersonated: each context signs in through the
 * real password form with the seeded 11-role accounts, whose credentials are never modified.
 *
 * It records the three Group 2 observations that must be proven fixed:
 *
 *   1. Platform Funds — an open comparison A must never be shown as a cached comparison B after
 *      B's institution assignment is revoked, and the 404 denial must be visible. Includes rapid
 *      selection and a late (out-of-order) response.
 *   2. Audit Inspection — a limit=25 page must contain at most 25 rows while total stays correct;
 *      empty/failed searches must not leave stale rows or detail; late responses never replace
 *      newer results.
 *   3. Audit Events — a journal reference typed into Entity ID must be refused with a clear
 *      message instead of a 500, while legitimate UUID and correlation searches still work.
 *
 * Usage (disposable environment only):
 *   A11_BROWSER_CONFIRM=disposable-local-database \
 *     node scripts/a11-group2-browser-evidence.cjs \
 *       --base http://127.0.0.1:4501 --api http://127.0.0.1:4502 \
 *       --executable /tmp/chromium --out /tmp/a11-group2-before
 */

const fs = require('node:fs');
const path = require('node:path');

const args = {};
for (let i = 0; i < process.argv.length; i += 1) {
  if (!process.argv[i].startsWith('--')) continue;
  args[process.argv[i].slice(2)] = process.argv[i + 1];
  i += 1;
}
const BASE = (args.base ?? 'http://127.0.0.1:4501').replace(/\/$/, '');
const OUT = path.resolve(args.out ?? '/tmp/a11-group2-evidence');
const EXECUTABLE = args.executable ?? process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const LIB_PATH = args['lib-path'];
const PHASE = args.phase ?? 'after';
if (LIB_PATH) process.env.LD_LIBRARY_PATH = LIB_PATH;
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

const PASSWORD = 'MonieNaija_FINANCE_AUDITOR_123!'; // Finance Auditor
const PREPARER = {
  email: 'finance-preparer@monienaija.local',
  password: 'MonieNaija_FINANCE_PREPARER_123!',
};
const AUDITOR = { email: 'finance-auditor@monienaija.local', password: PASSWORD };

const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail, at: new Date().toISOString() });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} :: ${detail}`);
};

const NET = [];
const PAGE_ERRORS = [];

async function main() {
  if (process.env.A11_BROWSER_CONFIRM !== 'disposable-local-database') {
    throw new Error(
      'Set A11_BROWSER_CONFIRM=disposable-local-database (disposable environment only)',
    );
  }
  const { chromium } = require('playwright');
  const browser = await chromium.launch({
    executablePath: EXECUTABLE || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const browserVersion = await browser.version();

  const openSession = async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    page.on('pageerror', (error) => PAGE_ERRORS.push(String(error.message).slice(0, 300)));
    page.on('response', (response) => {
      const url = response.url();
      if (url.includes('/api/v1/')) NET.push({ status: response.status(), url, at: Date.now() });
    });
    return { context, page };
  };
  const signIn = async (page, account) => {
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await page.evaluate(() => window.localStorage.clear());
    await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
    await page.fill('#admin-login-email', account.email);
    await page.fill('#admin-login-password', account.password);
    await page.click('button[type="submit"]');
    await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 30_000 });
  };
  const nav = async (page, view, section) => {
    const item = page.locator(`[data-testid="nav-${view}"]`).first();
    if (!(await item.isVisible().catch(() => false))) {
      const collapsed = page.locator('[data-testid^="section-"][aria-expanded="false"]');
      const count = await collapsed.count();
      for (let i = 0; i < count; i += 1) {
        await collapsed.nth(i).click();
        if (await item.isVisible().catch(() => false)) break;
      }
    }
    await item.click();
    const discard = page.locator('button:has-text("Discard and leave")').first();
    if (await discard.isVisible().catch(() => false)) await discard.click();
  };

  // =========================================================== Group 2.1 Platform Funds
  const funds = await openSession();
  await signIn(funds.page, PREPARER);
  await nav(funds.page, 'platformFunds', 'finance');
  await funds.page.waitForSelector('section[aria-label="Comparisons"]', { timeout: 30_000 });
  await funds.page.waitForFunction(
    () => !document.body.textContent.includes('Loading comparisons'),
    undefined,
    { timeout: 30_000 },
  );

  const listButtons = funds.page.locator(
    'section[aria-label="Comparisons"] button.mn-platform-funds__list-item',
  );
  const listCount = await listButtons.count();
  const listTexts = [];
  for (let i = 0; i < listCount; i += 1)
    listTexts.push((await listButtons.nth(i).innerText()).replace(/\s+/g, ' ').trim());
  record('funds list rendered', listCount >= 1, `options=${listCount} :: ${listTexts.join(' | ')}`);

  const optionFor = (statementReference) =>
    funds.page
      .locator(
        `section[aria-label="Comparisons"] button.mn-platform-funds__list-item:has-text("${statementReference}")`,
      )
      .first();
  const aOption = await optionFor('A11-STMT-A-1129');
  const bOption = await optionFor('A11-STMT-B-1129');
  const aVisible = await aOption.count();
  const bVisible = await bOption.count();
  record(
    'both fixture comparisons listed before revocation',
    aVisible === 1 && bVisible === 1,
    `A=${aVisible} B=${bVisible}`,
  );

  // Open A for real and prove A's own statement is rendered.
  const aOpened = funds.page.waitForResponse(
    (r) =>
      r.url().includes('/platform-funds/comparisons/') &&
      !r.url().includes('?') &&
      r.status() === 200,
    { timeout: 30_000 },
  );
  await aOption.click();
  const aResponse = await aOpened;
  const aId = aResponse.url().split('/').pop();
  await funds.page.waitForFunction((id) => document.body.textContent.includes(id), aId, {
    timeout: 30_000,
  });
  const aDetailText = await funds.page
    .locator('section[aria-label="Comparison detail"]')
    .innerText();
  record(
    'A open and its own statement rendered',
    aDetailText.includes('A11-STMT-A-1129') && aDetailText.includes(aId),
    `A id=${aId} :: statement present=${aDetailText.includes('A11-STMT-A-1129')}`,
  );
  await funds.page.screenshot({ path: path.join(OUT, 'funds-1-A-open.png'), fullPage: true });
  fs.writeFileSync(path.join(OUT, 'funds-1-A-open.txt'), aDetailText);

  // Revoke B's institution assignment while A is still open (real API call, out of band).
  const revoke = await revokeB();
  record('B access revoked out of band', revoke.ok, revoke.detail);

  // Click cached B. The console must show the denial and must never show A's payload as B.
  const bClickedAt = Date.now();
  const bResponsePromise = funds.page
    .waitForResponse(
      (r) => r.url().includes('/platform-funds/comparisons/') && !r.url().includes('?'),
      { timeout: 30_000 },
    )
    .catch(() => null);
  await bOption.click();
  const bResponse = await bResponsePromise;
  await funds.page.waitForTimeout(1200);
  const afterB = await funds.page.locator('section[aria-label="Comparison detail"]').innerText();
  const bodyAfterB = await funds.page.locator('body').innerText();
  const selectedAttr = await optionFor('A11-STMT-B-1129')
    .evaluate((el) => el.getAttribute('data-selected'))
    .catch(() => 'unavailable');
  const denialShown =
    /Comparison not found|denied|not available|no longer|revoked|not found/i.test(bodyAfterB) &&
    Boolean(await funds.page.locator('.mn-platform-funds__error, [role="alert"]').count());
  const showsAUnderB = afterB.includes(aId) || afterB.includes('A11-STMT-A-1129');
  const paneIdAfterB = await funds.page
    .locator('section[aria-label="Comparison detail"]')
    .first()
    .getAttribute('data-comparison-id')
    .catch(() => 'unavailable');
  record(
    'B denial visible after revoked access',
    denialShown,
    `status=${bResponse ? bResponse.status() : 'none'} latency=${Date.now() - bClickedAt}ms selected=${selectedAttr}`,
  );
  record(
    'A is never displayed as B',
    !showsAUnderB,
    showsAUnderB
      ? `A payload still rendered after selecting B: ${afterB.replace(/\s+/g, ' ').slice(0, 180)}`
      : `detail pane data-comparison-id=${paneIdAfterB ?? 'absent'}; no A reference after the denied B read`,
  );
  await funds.page.screenshot({ path: path.join(OUT, 'funds-2-B-denied.png'), fullPage: true });
  fs.writeFileSync(path.join(OUT, 'funds-2-B-denied.txt'), afterB);

  // Rapid selection: alternate A / B / A / B quickly, then let the network settle.
  const rapid = [];
  for (const ref of ['A11-STMT-A-1129', 'A11-STMT-B-1129', 'A11-STMT-A-1129', 'A11-STMT-B-1129']) {
    rapid.push(ref);
    await (await optionFor(ref)).click({ noWaitAfter: true }).catch(() => undefined);
  }
  await funds.page.waitForTimeout(2500);
  const afterRapid = await funds.page
    .locator('section[aria-label="Comparison detail"]')
    .innerText();
  const rapidBody = await funds.page.locator('body').innerText();
  const rapidShowsB = afterRapid.includes('A11-STMT-B-1129');
  record(
    'rapid selection never renders B content',
    !rapidShowsB,
    `sequence=${rapid.length} clicks :: B payload present=${rapidShowsB} :: denial=${/not found|denied/i.test(rapidBody)}`,
  );
  await funds.page.screenshot({ path: path.join(OUT, 'funds-3-rapid.png'), fullPage: true });

  // Late response: delay A's transport so B's denial resolves first, then release A.
  await funds.page.evaluate(() => {
    const originalFetch = window.fetch;
    window.__a11Control = { delayMs: 1500, target: 'A11-A', released: 0 };
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      if (window.__a11Control.active && url.includes('/platform-funds/comparisons/')) {
        window.__a11Control.active = false;
        await new Promise((resolve) => setTimeout(resolve, window.__a11Control.delayMs));
        window.__a11Control.released += 1;
      }
      return originalFetch(input, init);
    };
  });
  await funds.page.evaluate(() => {
    window.__a11Control.active = true;
  });
  await (await optionFor('A11-STMT-A-1129')).click({ noWaitAfter: true }).catch(() => undefined);
  await funds.page.waitForTimeout(400);
  await (await optionFor('A11-STMT-B-1129')).click({ noWaitAfter: true }).catch(() => undefined);
  await funds.page.waitForTimeout(2600);
  const afterLate = await funds.page.locator('section[aria-label="Comparison detail"]').innerText();
  const lateBody = await funds.page.locator('body').innerText();
  const lateReleased = await funds.page.evaluate(() => window.__a11Control?.released ?? 0);
  const lateShowsA = afterLate.includes(aId);
  record(
    'late A response cannot replace the newer B denial',
    !lateShowsA,
    `delayed reads released=${lateReleased} :: A payload present=${lateShowsA} :: denial=${/not found|denied/i.test(lateBody)}`,
  );
  await funds.page.screenshot({ path: path.join(OUT, 'funds-4-late.png'), fullPage: true });
  fs.writeFileSync(path.join(OUT, 'funds-4-late.txt'), afterLate);
  await funds.context.close();

  // ====================================================== Group 2.2 Audit Inspection
  const audit = await openSession();
  await signIn(audit.page, AUDITOR);
  // Arm the response listener BEFORE navigating: the workspace requests its first page on mount.
  const initialResponsePromise = audit.page
    .waitForResponse((r) => r.url().includes('/internal/audit/inspection?'), { timeout: 30_000 })
    .catch(() => null);
  await nav(audit.page, 'auditInspection', 'platform');
  await audit.page.waitForSelector('[data-testid="a4-audit-privacy-notice"]', { timeout: 30_000 });
  const initialResponse = await initialResponsePromise;
  await audit.page
    .waitForSelector('[data-testid="a4-audit-results"]', { timeout: 30_000 })
    .catch(() => undefined);
  const initialBody = initialResponse ? await initialResponse.json().catch(() => null) : null;
  await audit.page.waitForTimeout(800);
  const tableRows = await audit.page.locator('table tbody tr').count();
  const toggleRows = await audit.page
    .locator('[data-testid="a4-audit-results"] table tbody tr button')
    .count();
  const summaryText = await audit.page
    .locator('p.a4-ops__muted')
    .first()
    .innerText()
    .catch(() => '');
  record(
    'audit inspection request page size honoured',
    initialBody ? initialBody.limit === 25 && (initialBody.data?.length ?? 0) <= 25 : false,
    initialBody
      ? `rows returned=${initialBody.data?.length} total=${initialBody.total} limit=${initialBody.limit} totalPages=${initialBody.totalPages}`
      : 'no inspection response captured',
  );
  record(
    'rendered row count does not exceed the requested page size',
    (tableRows > 0 || toggleRows > 0) && Math.max(tableRows, toggleRows) <= 25,
    `rendered table rows=${tableRows} detail controls=${toggleRows} :: summary="${summaryText.replace(/\s+/g, ' ').slice(0, 120)}"`,
  );
  await audit.page.screenshot({ path: path.join(OUT, 'audit-1-page.png'), fullPage: true });

  // A synthetic delivery trace returns exactly one row; open its detail.
  await audit.page.fill('#a4-audit-correlation-id', 'A11-TRACE-SINGLE-001');
  const oneRow = audit.page.waitForResponse(
    (r) => r.url().includes('/internal/audit/inspection?'),
    { timeout: 30_000 },
  );
  await audit.page.click('button[type="submit"]');
  const traceResponse = await oneRow;
  await audit.page.waitForTimeout(600);
  const traceRows = await audit.page.locator('table tbody tr').count();
  const traceControls = await audit.page
    .locator('[data-testid="a4-audit-results"] table tbody tr button')
    .count();
  record(
    'trace search returns its own rows',
    traceRows >= 1 && traceRows <= 25,
    `rows=${traceRows} controls=${traceControls} status=${traceResponse.status()}`,
  );
  const viewResponse = audit.page
    .waitForResponse((r) => /\/internal\/audit\/inspection\/[0-9a-f-]{36}$/i.test(r.url()), {
      timeout: 30_000,
    })
    .catch(() => null);
  await audit.page
    .locator('table tbody tr')
    .first()
    .locator('button.commercial-detail-trigger')
    .click();
  const opened = await viewResponse;
  await audit.page.waitForTimeout(1200);
  const detailBefore = await audit.page
    .locator('section[aria-label="Audit record detail"]')
    .count();
  record(
    'detail opens for the searched row',
    detailBefore === 1,
    `detail sections=${detailBefore} status=${opened ? opened.status() : 'none'}`,
  );
  await audit.page.screenshot({ path: path.join(OUT, 'audit-2-detail.png'), fullPage: true });

  // Empty search: a correlation that cannot exist.
  await audit.page.fill('#a4-audit-correlation-id', `A11-EMPTY-${Date.now()}`);
  const emptyResponse = audit.page.waitForResponse(
    (r) => r.url().includes('/internal/audit/inspection?'),
    { timeout: 30_000 },
  );
  await audit.page.click('button[type="submit"]');
  const emptyResult = await emptyResponse;
  const emptyBody = await emptyResult.json().catch(() => null);
  await audit.page.waitForTimeout(800);
  const emptyRows = await audit.page.locator('table tbody tr').count();
  const emptyText = await audit.page.locator('body').innerText();
  const staleDetail = await audit.page.locator('section[aria-label="Audit record detail"]').count();
  record(
    'empty search clears rows and old detail',
    (emptyBody?.data?.length ?? -1) === 0 && emptyRows === 0 && staleDetail === 0,
    `api rows=${emptyBody?.data?.length} rendered rows=${emptyRows} stale detail=${staleDetail} emptyMessage=${/No audit records match/i.test(emptyText)}`,
  );
  await audit.page.screenshot({ path: path.join(OUT, 'audit-3-empty.png'), fullPage: true });
  fs.writeFileSync(path.join(OUT, 'audit-3-empty.txt'), emptyText);

  // Failed search: an invalid institutionId is rejected by the server (400).
  await audit.page.fill('#a4-audit-institution', 'not-a-uuid');
  const failResponse = audit.page.waitForResponse(
    (r) => r.url().includes('/internal/audit/inspection?'),
    { timeout: 30_000 },
  );
  await audit.page.click('button[type="submit"]');
  const failed = await failResponse;
  await audit.page.waitForTimeout(900);
  const failedText = await audit.page.locator('body').innerText();
  const failedRows = await audit.page.locator('table tbody tr').count();
  const failedDetail = await audit.page
    .locator('section[aria-label="Audit record detail"]')
    .count();
  record(
    'failed search shows the refusal and no stale data',
    failed.status() === 400 &&
      /could not be loaded|invalid|rejected/i.test(failedText) &&
      failedRows === 0 &&
      failedDetail === 0,
    `status=${failed.status()} rows=${failedRows} stale detail=${failedDetail} :: ${failedText.replace(/\s+/g, ' ').slice(0, 140)}`,
  );
  await audit.page.screenshot({ path: path.join(OUT, 'audit-4-failed.png'), fullPage: true });
  fs.writeFileSync(path.join(OUT, 'audit-4-failed.txt'), failedText);
  await audit.page.fill('#a4-audit-institution', '');

  // Late responses: hold the first of two searches so the second resolves first.
  await audit.page.fill('#a4-audit-correlation-id', 'A11-TRACE-SINGLE-001');
  await audit.page.evaluate(() => {
    const originalFetch = window.fetch;
    window.__a11Late = { holdFirst: true, released: 0 };
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      if (window.__a11Late.holdFirst && url.includes('/internal/audit/inspection?')) {
        window.__a11Late.holdFirst = false;
        await new Promise((resolve) => setTimeout(resolve, 1800));
        window.__a11Late.released += 1;
      }
      return originalFetch(input, init);
    };
  });
  const slowResponse = audit.page
    .waitForResponse((r) => r.url().includes('/internal/audit/inspection?'), { timeout: 30_000 })
    .catch(() => null);
  await audit.page.click('button[type="submit"]');
  await audit.page.waitForTimeout(350);
  const faster = audit.page.waitForResponse(
    (r) => r.url().includes('/internal/audit/inspection?'),
    { timeout: 30_000 },
  );
  await audit.page.fill('#a4-audit-correlation-id', `A11-NEWER-${Date.now()}`);
  await audit.page.click('button[type="submit"]');
  const newer = await faster;
  await audit.page.waitForTimeout(2600);
  const stale = await slowResponse;
  const lateText = await audit.page.locator('body').innerText();
  const lateRows = await audit.page.locator('table tbody tr').count();
  const appliedLine = await audit.page
    .locator('[data-testid="a4-audit-applied-filters"]')
    .innerText();
  const newerIsEmpty = /A11-NEWER-/.test(appliedLine);
  record(
    'late response does not replace the newer search',
    newerIsEmpty && /No audit records match/i.test(lateText) && lateRows === 0,
    `newer=${newer?.status()} slow=${stale?.status()} rows=${lateRows} applied="${appliedLine.replace(/\s+/g, ' ').slice(0, 120)}"`,
  );
  await audit.page.screenshot({ path: path.join(OUT, 'audit-5-late.png'), fullPage: true });

  // Preserve the legitimate correlation search afterwards.
  await nav(audit.page, 'dashboard', 'home');
  await nav(audit.page, 'auditInspection', 'platform');
  await audit.page.waitForSelector('[data-testid="a4-audit-privacy-notice"]', { timeout: 30_000 });
  await audit.page.fill('#a4-audit-correlation-id', 'A11-TRACE-SINGLE-001');
  const restored = audit.page.waitForResponse(
    (r) => r.url().includes('/internal/audit/inspection?'),
    { timeout: 30_000 },
  );
  await audit.page.click('button[type="submit"]');
  const restoredResponse = await restored;
  await audit.page.waitForTimeout(700);
  const restoredRows = await audit.page.locator('table tbody tr').count();
  record(
    'legitimate correlation search preserved',
    restoredResponse.status() === 200 && restoredRows >= 1,
    `status=${restoredResponse.status()} rows=${restoredRows}`,
  );
  await audit.context.close();

  // ========================================================== Group 2.3 Audit Events
  const events = await openSession();
  await signIn(events.page, AUDITOR);
  await nav(events.page, 'auditEvents', 'platform');
  await events.page.waitForSelector('#audit-entity', { timeout: 30_000 }).catch(async () => {
    await events.page.waitForSelector('form', { timeout: 30_000 });
  });
  const fieldIds = await events.page.evaluate(() =>
    Array.from(document.querySelectorAll('input,select')).map((el) => ({
      id: el.id,
      label: el.getAttribute('aria-label'),
    })),
  );
  fs.writeFileSync(path.join(OUT, 'audit-events-fields.json'), JSON.stringify(fieldIds, null, 2));

  const entityIdInput = events.page.locator('#audit-entity');
  const correlationInput = events.page.locator('#audit-correlation');
  await entityIdInput.fill('A11-CORRECTION-001');
  const journalRequest = events.page
    .waitForResponse((r) => r.url().includes('/internal/audit?'), { timeout: 2000 })
    .catch(() => null);
  await events.page.locator('button[type="submit"]').first().click();
  const journalResult = await journalRequest;
  await events.page.waitForTimeout(700);
  const journalAlert = await events.page
    .locator('[data-testid="audit-events-error"]')
    .innerText()
    .catch(() => '');
  const journalServerError = journalResult ? journalResult.status() >= 500 : false;
  const clearMessage =
    /UUID resource identifier/i.test(journalAlert) && /Correlation ID/i.test(journalAlert);
  record(
    'journal reference in Entity ID is refused clearly and never as a 500',
    !journalServerError && clearMessage,
    `request=${journalResult ? journalResult.status() : 'refused before send'} alert="${journalAlert.replace(/\s+/g, ' ').slice(0, 160)}"`,
  );
  fs.writeFileSync(path.join(OUT, 'events-1-journal-alert.txt'), journalAlert);
  await events.page.screenshot({ path: path.join(OUT, 'events-1-journal.png'), fullPage: true });

  // Legitimate UUID search still works.
  const uuid = await auditEventUuid();
  await entityIdInput.fill(uuid);
  const uuidResponse = events.page
    .waitForResponse((r) => r.url().includes('/internal/audit?'), { timeout: 30_000 })
    .catch(() => null);
  await events.page.locator('button[type="submit"]').first().click();
  const uuidResult = await uuidResponse;
  await events.page.waitForTimeout(900);
  const uuidText = await events.page.locator('body').innerText();
  record(
    'legitimate UUID entity search preserved',
    uuidResult ? uuidResult.status() === 200 : false,
    `status=${uuidResult ? uuidResult.status() : 'none'} :: ${uuidText.replace(/\s+/g, ' ').slice(0, 160)}`,
  );
  await events.page.screenshot({ path: path.join(OUT, 'events-2-uuid.png'), fullPage: true });

  // Legitimate correlation search still works.
  await entityIdInput.fill('');
  await correlationInput.fill('A11-TRACE-SINGLE-001');
  const corrResponse = events.page
    .waitForResponse((r) => r.url().includes('/internal/audit?'), { timeout: 30_000 })
    .catch(() => null);
  await events.page.locator('button[type="submit"]').first().click();
  const corrResult = await corrResponse;
  await events.page.waitForTimeout(900);
  const corrRows = await events.page.locator('table tbody tr').count();
  record(
    'legitimate correlation search preserved',
    corrResult ? corrResult.status() === 200 && corrRows >= 1 : false,
    `status=${corrResult ? corrResult.status() : 'none'} rows=${corrRows}`,
  );
  await events.page.screenshot({
    path: path.join(OUT, 'events-3-correlation.png'),
    fullPage: true,
  });
  await events.context.close();

  // ============================ Group 2.4 (#58) failed delivery -> matching audit event
  // #58 links Notification Operations -> "Trace this request in audit events" -> Audit Events,
  // pre-filled with the delivery's correlation. This branch changed AuditTrailScreen (2.3), so the
  // link is retested on the combined tree: the delivery record must open, the link must carry the
  // correlation, and the audit result must contain the one event for that delivery.
  const link = await openSession();
  await signIn(link.page, AUDITOR);
  await nav(link.page, 'notificationOperations', 'platform');
  const deliverySection = link.page.locator('section[aria-label="Notification operations"]');
  await deliverySection.waitFor({ timeout: 30_000 });
  const deliveryRows = await deliverySection.locator('table tbody tr').count();
  const deliveryTriggers = deliverySection.locator('button.commercial-detail-trigger');
  const triggerCount = await deliveryTriggers.count();
  await deliveryTriggers.first().click();
  const linkButton = link.page.locator('[data-testid="open-audit-from-delivery"]');
  const linkVisible = await linkButton
    .waitFor({ timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  const deliveryPane = await link.page
    .locator('section[aria-label="Notification delivery detail"]')
    .innerText()
    .catch(() => '');
  fs.writeFileSync(path.join(OUT, 'link-1-delivery-pane.txt'), deliveryPane);
  await link.page.screenshot({ path: path.join(OUT, 'link-1-delivery.png'), fullPage: true });
  const paneHasDeliveryId = deliveryPane.includes('39de1fdb-bfc6-4370-b222-3ba414bae3ed');
  const paneHasCorrelation = deliveryPane.includes('A11B-FAILED-DELIVERY');
  record(
    'failed delivery opens with its audit link',
    linkVisible && paneHasDeliveryId && paneHasCorrelation,
    `rows=${deliveryRows} triggers=${triggerCount} link=${linkVisible ? 'visible' : 'absent'} id=${paneHasDeliveryId} correlation=${paneHasCorrelation}`,
  );

  const auditFromLink = link.page.waitForResponse(
    (r) => r.url().includes('/internal/audit?') && r.url().includes('correlationId='),
    { timeout: 30_000 },
  );
  await linkButton.click();
  const linkedResponse = await auditFromLink.catch(() => null);
  await link.page.waitForSelector('#audit-correlation', { timeout: 30_000 });
  await link.page.waitForTimeout(1500);
  const carriedCorrelation = await link.page.inputValue('#audit-correlation').catch(() => '');
  const entityInputValue = await link.page.inputValue('#audit-entity').catch(() => '');

  // The results table shows actor/action/entity type/entity id; the event id lives on the
  // detail button's accessible name and in the drawer, so the click is part of the check.
  const auditRows = link.page.locator('table tbody tr');
  const rowCount = await auditRows.count();
  const firstRow = rowCount === 1 ? (await auditRows.first().innerText()).replace(/\s+/g, ' ') : '';
  const detailButton = link.page.locator('button[aria-label^="View audit event "]').first();
  const detailLabel = (await detailButton.getAttribute('aria-label').catch(() => '')) || '';
  const detailVisible = await detailButton.isVisible().catch(() => false);
  let drawerText = '';
  if (detailVisible) {
    await detailButton.click();
    drawerText = await link.page
      .locator('aside, [role="dialog"], .mn-audit__drawer')
      .first()
      .innerText()
      .catch(() => '');
  }
  const rowMatches =
    firstRow.includes('DELIVERY_FAILED') &&
    firstRow.includes('NOTIFICATION_DELIVERY') &&
    firstRow.includes('39de1fdb-bfc6-4370-b222-3ba414bae3ed');
  const eventMatched =
    detailLabel.includes('f42483bf-08fc-4f24-bac1-7690e566d5ae') ||
    drawerText.includes('f42483bf-08fc-4f24-bac1-7690e566d5ae');
  fs.writeFileSync(
    path.join(OUT, 'link-2-audit.txt'),
    `row: ${firstRow}\ndetailLabel: ${detailLabel}\ndrawer: ${drawerText.replace(/\s+/g, ' ')}`,
  );
  await link.page.screenshot({ path: path.join(OUT, 'link-2-audit.png'), fullPage: true });

  record(
    '#58 delivery link opens the matching audit event',
    Boolean(linkedResponse) &&
      linkedResponse.status() === 200 &&
      carriedCorrelation === 'A11B-FAILED-DELIVERY' &&
      entityInputValue === '' &&
      rowCount === 1 &&
      rowMatches &&
      eventMatched,
    `status=${linkedResponse ? linkedResponse.status() : 'none'} correlation="${carriedCorrelation}" entityId="${entityInputValue}" rows=${rowCount} rowMatches=${rowMatches} eventMatched=${eventMatched}`,
  );
  await link.context.close();

  await browser.close();

  fs.writeFileSync(path.join(OUT, 'network.json'), JSON.stringify(NET, null, 2));
  fs.writeFileSync(path.join(OUT, 'page-errors.json'), JSON.stringify(PAGE_ERRORS, null, 2));
  const record401 = NET.filter((r) => r.status >= 500).map((r) => `${r.status} ${r.url}`);
  fs.writeFileSync(
    path.join(OUT, `summary-${PHASE}.json`),
    JSON.stringify(
      {
        phase: PHASE,
        base: BASE,
        browser: browserVersion,
        results,
        serverErrors: record401,
        pageErrors: PAGE_ERRORS,
      },
      null,
      2,
    ),
  );
  const failures = results.filter((r) => !r.ok).length;
  console.log(
    `\n${PHASE.toUpperCase()}: ${results.length - failures}/${results.length} checks passed`,
  );
  console.log(`server 5xx responses: ${record401.length}`);
  for (const line of record401.slice(0, 10)) console.log('  5xx', line);
  process.exitCode = failures === 0 ? 0 : 1;
}

/**
 * Revokes the Finance Preparer's synthetic institution assignment for comparison B. Uses the real
 * API where the path permits it and the domain service otherwise (the workforce revoke route
 * cannot carry a 96-character principal id in its path — an unrelated Fastify param-length limit).
 */
async function revokeB() {
  const http = require('node:http');
  const request = (method, endpoint, token, body) =>
    new Promise((resolve, reject) => {
      const data = body ? JSON.stringify(body) : null;
      const r = http.request(
        {
          hostname: '127.0.0.1',
          port: Number(args['api-port'] ?? 4500),
          path: `/api/v1${endpoint}`,
          method,
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
          },
        },
        (res) => {
          let b = '';
          res.on('data', (c) => (b += c));
          res.on('end', () => {
            let parsed;
            try {
              parsed = JSON.parse(b);
            } catch {
              parsed = b;
            }
            resolve({ status: res.statusCode, body: parsed });
          });
        },
      );
      r.on('error', reject);
      if (data) r.write(data);
      r.end();
    });
  const login = await request('POST', '/internal/a2/workforce/local-admin-sessions', null, {
    email: 'super-admin@monienaija.local',
    password: 'MonieNaija_SUPER_ADMIN_123!',
  });
  if (login.status !== 201) return { ok: false, detail: `super admin login ${login.status}` };
  // The workforce revoke route cannot carry a 96-character principal id in its path
  // (Fastify FST_ERR_MAX_PARAM_LENGTH), so the fixture calls the same domain method the route
  // calls. The helper path is supplied by the operator; nothing is guessed.
  if (!process.env.A11_REVOKE_HELPER) {
    return { ok: false, detail: 'A11_REVOKE_HELPER not set; cannot revoke B out of band' };
  }
  const { execFileSync } = require('node:child_process');
  const output = execFileSync(process.execPath, [process.env.A11_REVOKE_HELPER], {
    encoding: 'utf8',
  }).trim();
  return { ok: /REVOKED/.test(output), detail: output };
}

async function auditEventUuid() {
  const { Client } = require('pg');
  const client = new Client({
    host: process.env.DB_HOST ?? '127.0.0.1',
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.A11_DB_ADMIN_USER,
    password: process.env.A11_DB_ADMIN_PASSWORD,
    database: process.env.DB_NAME,
  });
  await client.connect();
  const rows = await client.query(
    "SELECT entity_id FROM audit_events WHERE entity_type='A11_SYNTHETIC_AUDIT' LIMIT 1",
  );
  await client.end();
  return rows.rows[0].entity_id;
}

main().catch((error) => {
  console.error('A11 BROWSER EVIDENCE FAILED', error && (error.stack || error.message));
  fs.writeFileSync(path.join(OUT, 'failure.txt'), String(error && (error.stack || error.message)));
  process.exit(1);
});
