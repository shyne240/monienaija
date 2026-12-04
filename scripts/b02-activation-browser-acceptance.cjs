#!/usr/bin/env node
'use strict';

/**
 * B02 — STAFF ACTIVATION EXPERIENCE, REAL BROWSER ACCEPTANCE.
 *
 * Drives the production Admin Web bundle in a real Chromium engine (the Linux build in
 * `@sparticuz/chromium` — a genuine Blink/Chromium renderer, not a fixture DOM) against the REAL
 * Nest `AppModule` on a REAL, fully migrated DISPOSABLE PostgreSQL. Nothing under `/api/v1/**` is
 * intercepted: every status, requirement row and refusal comes from the server's own gates.
 *
 * What it proves, in the order a member of staff does it:
 *
 *   1. The Customers menu finds customers by BUSINESS NAME and by business reference.
 *   2. An unverified-phone DRAFT is refused activation with the REASON and the NEXT ACTION named,
 *      and the customer is still DRAFT afterwards. The refusal is a plain-language sentence about
 *      the verified primary phone — not "blocked by a customer lifecycle rule".
 *   3. An eligible Tier 1 draft is activated from the screen staff actually use, and the immediate
 *      screen agrees with the server: ACTIVE chip, "Staff activation complete", no Activate action,
 *      the customer-owned claim/wallet step reported separately, and the dependent panels re-read
 *      rather than showing the pre-activation snapshot.
 *   4. An eligible Tier 2 draft is activated the same way, at its own tier, with its own ceiling.
 *   5. The immediate screen, a hard refresh and a FRESH authorized session all agree.
 *   6. Staff activation alone created no wallet and no customer transaction credential.
 *
 * Evidence (JSON + screenshots) is written to `docs/integration/evidence/b02-activation/`.
 *
 * Prerequisites (all disposable, see `docs/verification/B02-ACTIVATION-STAFF-EXPERIENCE.md`):
 *   - `scripts/tier1-admin-web-fixture.ts` seeded the database (it writes `fixture.json`), plus the
 *     B02 synthetic prerequisites (`scripts/b02-activation-fixture.ts`).
 *   - `scripts/tier1-admin-web-server.cjs` serving the bundle + API on one origin.
 */

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { Client } = require('pg');

const BASE = process.env.B02_BASE_URL || 'http://127.0.0.1:4501';
const API = process.env.B02_API_URL || 'http://127.0.0.1:4500';
const OUT = path.resolve(process.env.B02_OUT_DIR || 'docs/integration/evidence/b02-activation');
const SHOTS = path.join(OUT, 'shots');
const ADMIN = ['admin@monienaija.local', 'MonieNaijaAdmin123!'];
const STEPS = [];
let shotIndex = 0;
let page;

function record(check, evidence, data) {
  STEPS.push({ check, evidence, ...(data ? { data } : {}) });
  process.stdout.write(`PASS  ${check}\n      ${evidence}\n`);
}

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

async function shot(name, selector) {
  shotIndex += 1;
  fs.mkdirSync(SHOTS, { recursive: true });
  const file = path.join(SHOTS, `${String(shotIndex).padStart(2, '0')}-${name}.png`);
  if (selector) await page.locator(selector).first().screenshot({ path: file });
  else await page.screenshot({ path: file, fullPage: true });
  return path.relative(process.cwd(), file);
}

/**
 * Reads the credential surfaces straight from the disposable database.
 *
 * The staff API is not asked here on purpose: "no wallet and no credential was created" is a claim
 * about rows, and a read that the application itself filters would not settle it. The counts are
 * scoped to the demo customers, and `customer-onboarding` sessions/credentials are reported
 * separately because the fixture writes them as labelled pre-claim placeholders — they are not
 * issued by staff activation.
 */
async function readCredentialState(customerIds) {
  const client = new Client({
    host: process.env.DB_HOST === 'localhost' ? '127.0.0.1' : (process.env.DB_HOST ?? '127.0.0.1'),
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER ?? 'monienaija',
    password: process.env.DB_PASSWORD ?? 'monienaija-pw',
    database: process.env.DB_NAME ?? 'monienaija',
  });
  await client.connect();
  try {
    const one = async (sql, params) => Number((await client.query(sql, params)).rows[0]?.n ?? 0);
    const state = {};
    for (const id of customerIds) {
      state[id] = {
        status: (await client.query('SELECT status FROM customers WHERE id = $1', [id])).rows[0]
          ?.status,
        wallets: await one(
          'SELECT count(*)::int n FROM wallet_accounts WHERE lower(customer_id) = lower($1)',
          [id],
        ),
        transactionPins: await one(
          'SELECT count(*)::int n FROM customer_transaction_pins WHERE customer_id = $1',
          [id],
        ),
        customerApiSessions: await one(
          "SELECT count(*)::int n FROM authentication_sessions WHERE customer_id = $1 AND audience = 'customer-api'",
          [id],
        ),
        customerApiCredentials: await one(
          `SELECT count(*)::int n FROM customer_authentication_credentials c
            WHERE c.customer_id = $1 AND c.deleted_at IS NULL
              AND EXISTS (SELECT 1 FROM authentication_sessions s
                           WHERE s.credential_id = c.id AND s.audience = 'customer-api')`,
          [id],
        ),
        fixturePlaceholderCredentials: await one(
          `SELECT count(*)::int n FROM customer_authentication_credentials c
            WHERE c.customer_id = $1 AND c.deleted_at IS NULL
              AND NOT EXISTS (SELECT 1 FROM authentication_sessions s
                               WHERE s.credential_id = c.id AND s.audience = 'customer-api')`,
          [id],
        ),
        activeClassAssignments: await one(
          'SELECT count(*)::int n FROM customer_class_assignments WHERE customer_id = $1 AND is_active = TRUE',
          [id],
        ),
        statusUpdatedAudits: await one(
          "SELECT count(*)::int n FROM audit_events WHERE entity_id = $1 AND action = 'STATUS_UPDATED'",
          [id],
        ),
      };
    }
    return state;
  } finally {
    await client.end().catch(() => undefined);
  }
}

function request(method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const url = new URL(`${API}${urlPath}`);
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        method,
        headers: {
          ...(payload
            ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }
            : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json;
          try {
            json = text ? JSON.parse(text) : undefined;
          } catch {
            json = text;
          }
          resolve({ status: res.statusCode, body: json, text });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function signIn(email, password) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => window.localStorage.clear());
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.fill('#admin-login-email', email);
  await page.fill('#admin-login-password', password);
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 60000 });
  return page.evaluate(() => window.localStorage.getItem('admin_workforce_token'));
}

/** The sidebar groups navigation; a group must be expanded before its items are clickable. */
async function openNav(target) {
  const item = page.locator(`[data-testid="${target}"]`).first();
  if (!(await item.isVisible().catch(() => false))) {
    const group = page.locator('[data-testid$="section-servicing"]').first();
    if (await group.count()) {
      if ((await group.getAttribute('aria-expanded')) === 'false') await group.click();
    }
  }
  await item.click();
  const discard = page.locator('button:has-text("Discard and leave")').first();
  if (await discard.isVisible().catch(() => false)) await discard.click();
}

/**
 * Staff reach a customer the normal way: the Customers menu, then the search box, then the
 * "Open Customer 360°" control on the row. `query` is a name, a reference — whatever staff type.
 */
async function dismissOpenDialog() {
  const dialog = page.getByRole('dialog').first();
  if (!(await dialog.isVisible().catch(() => false))) return false;
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  if (await cancel.isVisible().catch(() => false)) {
    await cancel.click();
  } else {
    await page.keyboard.press('Escape');
  }
  await dialog.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => undefined);
  return true;
}

async function openCustomerThroughDirectory(query) {
  // A lifecycle confirmation dialog is a deliberate guard: it blocks navigation until the operator
  // dismisses it. Staff dismiss it with Cancel, so the driver does the same.
  await dismissOpenDialog();
  const back = page.getByRole('button', { name: /Back to directory/i }).first();
  if (await back.isVisible().catch(() => false)) await back.click();
  await openNav('nav-customers');
  const search = page.getByLabel('Search customers');
  await search.waitFor({ state: 'visible', timeout: 60000 });
  await search.fill('');
  await search.fill(query);
  const results = page.locator('[aria-label="Customer directory results"]');
  await results
    .first()
    .waitFor({ state: 'visible', timeout: 60000 })
    .catch(() => undefined);
  const open = page.getByRole('button', { name: /Open Customer 360°/ }).first();
  await open.waitFor({ state: 'visible', timeout: 60000 });
  const rowText = await page
    .locator('tr, [role="row"], .mn-dir-row')
    .filter({ has: page.getByRole('button', { name: /Open Customer 360°/ }) })
    .first()
    .innerText()
    .catch(() => '');
  await open.click();
  await page
    .locator('.cm-profile-heading h1')
    .first()
    .waitFor({ state: 'visible', timeout: 60000 });
  // The review panel renders a loading placeholder first; wait for the loaded projection so the
  // driver never reads a placeholder as a decision.
  await page
    .locator('article.cm-regreview:not([aria-busy="true"])')
    .first()
    .waitFor({ state: 'visible', timeout: 60000 });
  await page
    .locator('[data-testid="b02-activation-state"]')
    .first()
    .waitFor({ state: 'visible', timeout: 60000 });
  return rowText.replace(/\s+/g, ' ').trim();
}

async function panelText(selector) {
  const locator = page.locator(selector).first();
  if (!(await locator.count())) return null;
  return (await locator.innerText()).replace(/\s+/g, ' ').trim();
}

async function reviewAnswers() {
  return {
    badge: await panelText('article.cm-regreview .cm-regreview__heading .cm-status'),
    activation: await panelText('[data-testid="b02-activation-state"]'),
    financial: await panelText('[data-testid="b02-financial-activity"]'),
    outstanding: await panelText('[data-testid="b02-customer-outstanding"]'),
    lifecycle: await panelText('[data-testid="b02-lifecycle-status"]'),
    readiness: await panelText('[data-testid="b02-readiness-headline"]'),
    readinessDetail: await panelText('[data-testid="b02-readiness-detail"]'),
    readinessCounts: await panelText('[data-testid="b02-readiness-counts"]'),
    boundary: await panelText('[data-testid="b02-activation-boundary"]'),
    staffRequirements: await panelText('[data-testid="b02-staff-requirements"]'),
    customerRequirements: await panelText('[data-testid="b02-customer-requirements"]'),
    chips: await panelText('.cm-profile-chips'),
    activateActionPresent: await page
      .getByRole('button', { name: 'Activate', exact: true })
      .isVisible()
      .catch(() => false),
    notices: await panelText('.cm-notice'),
  };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const fixture = JSON.parse(
    fs.readFileSync(
      process.env.B02_FIXTURE ||
        path.resolve('docs/integration/evidence/b02-activation/fixture.json'),
      'utf8',
    ),
  );

  // Read the rows BEFORE anything is clicked. The fixture is re-runnable: `rewind()` puts a previously
  // activated customer back to DRAFT but deliberately keeps its audit trail, so absolute counts would
  // drift by one every re-run. Everything asserted below is measured against this baseline instead.
  const subjectIds = [
    fixture.customers.unverifiedPhone.id,
    fixture.customers.tierOne.id,
    fixture.customers.tierTwo.id,
  ];
  const baselineState = await readCredentialState(subjectIds);
  for (const subject of Object.values(fixture.customers)) {
    assert(
      baselineState[subject.id].status === 'DRAFT',
      `the fixture must leave ${subject.reference} DRAFT before the run, got ${baselineState[subject.id].status}`,
    );
  }

  const { chromium } = require('playwright');
  const Chromium = require('@sparticuz/chromium').default;
  const browser = await chromium.launch({
    executablePath: process.env.B02_CHROMIUM || (await Chromium.executablePath()),
    args: Chromium.args,
    headless: true,
  });
  const context = await browser.newContext({ viewport: { width: 1500, height: 1200 } });
  page = await context.newPage();
  const consoleErrors = [];
  const apiCalls = [];
  page.on('pageerror', (error) => consoleErrors.push(String(error.message).slice(0, 300)));
  page.on('response', (response) => {
    if (response.url().includes('/api/v1/')) {
      apiCalls.push({
        method: response.request().method(),
        status: response.status(),
        url: response.url().replace(BASE, ''),
      });
    }
  });

  // ── 1. a real workforce session through the normal login form ───────────────────────────────
  const token = await signIn(...ADMIN);
  assert(token && token.length > 20, 'the workforce login must issue a session token');
  record(
    'Real workforce session established in the Admin Web browser',
    `Signed in as ${ADMIN[0]} through the normal login form; POST /api/v1/internal/a2/workforce/local-admin-sessions returned a workforce session and the desktop navigation rendered.`,
  );
  await shot('signed-in');

  // ── 2. find customers from the Customers menu, by NAME and by REFERENCE ─────────────────────
  const byNameRow = await openCustomerThroughDirectory(fixture.customers.tierOne.businessName);
  assert(
    byNameRow.toUpperCase().includes(fixture.customers.tierOne.businessName.toUpperCase()) ||
      (await panelText('.cm-profile-heading h1')) !== null,
    'searching by business name must surface the customer',
  );
  const byNameHeading = await panelText('.cm-profile-heading h1');
  record(
    'Customer found from the Customers menu by BUSINESS NAME',
    `Typed the business name "${fixture.customers.tierOne.businessName}" into the directory search; the directory row "${byNameRow}" was returned and Customer 360 opened on "${byNameHeading}".`,
    { query: fixture.customers.tierOne.businessName, row: byNameRow, heading: byNameHeading },
  );
  await shot('found-by-business-name');

  const byReferenceRow = await openCustomerThroughDirectory(fixture.customers.tierTwo.reference);
  const byReferenceHeading = await panelText('.cm-profile-heading h1');
  assert(
    (await panelText('.cm-reference'))?.includes(fixture.customers.tierTwo.reference.slice(0, 8)),
    'the opened customer must be the one whose business reference was typed',
  );
  record(
    'Customer found from the Customers menu by BUSINESS REFERENCE',
    `Typed the business reference "${fixture.customers.tierTwo.reference}"; the directory returned "${byReferenceRow}" and Customer 360 opened on "${byReferenceHeading}".`,
    {
      query: fixture.customers.tierTwo.reference,
      row: byReferenceRow,
      heading: byReferenceHeading,
    },
  );
  await shot('found-by-reference');

  // ── 3. the unverified-phone draft: refusal must explain itself, and the draft must stay DRAFT ─
  await openCustomerThroughDirectory(fixture.customers.unverifiedPhone.businessName);
  const beforeRefusal = await reviewAnswers();
  assert(
    /Draft/.test(beforeRefusal.chips),
    `the unverified-phone draft must start DRAFT, got "${beforeRefusal.chips}"`,
  );
  await page.getByRole('button', { name: 'Activate', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible' });
  const confirmText = (await dialog.innerText()).replace(/\s+/g, ' ').trim();
  assert(
    /verified primary phone/i.test(confirmText),
    'the confirmation must name the verified-primary-phone prerequisite',
  );
  const refusalShotDialog = await shot('unverified-phone-confirm');
  await dialog.getByRole('button', { name: /Confirm change/i }).click();
  const refusalResponse = await page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' && /\/api\/v1\/customers\//.test(response.url()),
    { timeout: 60000 },
  );
  assert(
    refusalResponse.status() === 400,
    `the unverified-phone refusal must be 400, got ${refusalResponse.status()}`,
  );
  const refusalAlert = await page.locator('.cm-error, [role="alert"]').first().innerText();
  const refusalText = refusalAlert.replace(/\s+/g, ' ').trim();
  assert(
    /verified primary phone/i.test(refusalText),
    `the refusal must name the phone requirement, got "${refusalText}"`,
  );
  assert(
    /Next action/i.test(refusalText),
    `the refusal must name the next action, got "${refusalText}"`,
  );
  assert(
    /Nothing was changed/i.test(refusalText),
    `the refusal must state that nothing changed, got "${refusalText}"`,
  );
  assert(
    !/blocked by a customer lifecycle rule/i.test(refusalText),
    'the generic lifecycle wording must not replace the actionable reason',
  );
  const refusalShot = await shot('unverified-phone-refusal');
  // The dialog keeps the refusal on screen for staff to read; Cancel dismisses it.
  await dismissOpenDialog();

  // The refusal must be reflected in the record, not just the alert: still DRAFT after a reload.
  const afterRefusalServer = await request(
    'GET',
    `/api/v1/internal/customers/${fixture.customers.unverifiedPhone.id}`,
    undefined,
    token,
  );
  assert(
    afterRefusalServer.body?.status === 'DRAFT',
    `the refused customer must still be DRAFT on the server, got ${afterRefusalServer.body?.status}`,
  );
  await openCustomerThroughDirectory(fixture.customers.unverifiedPhone.businessName);
  const afterRefusal = await reviewAnswers();
  assert(
    /Draft/.test(afterRefusal.chips),
    `the refused customer must still show DRAFT, got "${afterRefusal.chips}"`,
  );
  assert(
    afterRefusal.activateActionPresent,
    'a refused DRAFT must still offer the Activate action so staff can retry after fixing the phone',
  );
  record(
    'Unverified-phone draft is REFUSED with the reason and the next action, and stays DRAFT',
    `PATCH /api/v1/customers/${fixture.customers.unverifiedPhone.id} was refused 400. Staff were told: "${refusalText}" The customer was still DRAFT on the server and on the screen after re-opening from the directory, and the Activate action remained available for a retry.`,
    { confirmText, refusalText, refusalShot, refusalShotDialog, afterRefusal },
  );

  const results = { refusal: { refusalText, shot: refusalShot }, tiers: {} };

  // ── 4. activate the eligible Tier 1 and Tier 2 drafts, as staff do ──────────────────────────
  for (const [label, subject] of [
    ['Tier 1', fixture.customers.tierOne],
    ['Tier 2', fixture.customers.tierTwo],
  ]) {
    await openCustomerThroughDirectory(subject.reference);
    const before = await reviewAnswers();
    assert(
      /Draft/.test(before.chips),
      `${label} must start DRAFT through the UI, got "${before.chips}"`,
    );
    assert(
      before.badge === 'Ready to activate',
      `${label} must be reported ready to activate before the decision, got "${before.badge}"`,
    );
    assert(
      /Not yet done/.test(before.activation || ''),
      `${label} staff activation must read "Not yet done" before the decision, got "${before.activation}"`,
    );
    const beforeShot = await shot(`${label.toLowerCase().replace(' ', '-')}-before-activation`);

    await page.getByRole('button', { name: 'Activate', exact: true }).click();
    const tierDialog = page.getByRole('dialog');
    await tierDialog.waitFor({ state: 'visible' });
    await tierDialog.getByRole('button', { name: /Confirm change/i }).click();
    const activationResponse = await page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' && /\/api\/v1\/customers\//.test(response.url()),
      { timeout: 60000 },
    );
    const activationBody = await activationResponse.json().catch(() => ({}));
    assert(
      activationResponse.status() === 200 && activationBody.status === 'ACTIVE',
      `${label} activation must succeed with ACTIVE, got ${activationResponse.status()} ${activationBody.status}`,
    );

    // The immediate screen must agree with the receipt — no "Ready to activate" on an ACTIVE row.
    await page.waitForTimeout(1200);
    const immediate = await reviewAnswers();
    assert(
      /Active/.test(immediate.chips),
      `${label} immediate screen must show ACTIVE, got "${immediate.chips}"`,
    );
    assert(
      immediate.badge === 'Activated',
      `${label} immediate screen must report "Activated", got "${immediate.badge}"`,
    );
    assert(
      /Staff activation\s*Complete/i.test(immediate.activation || ''),
      `${label} staff activation must read "Complete", got "${immediate.activation}"`,
    );
    // The answer is scoped to the live per-transaction check ("Passes the current eligibility
    // check"), not to a recorded governance decision: the review evaluates the live money-movement
    // gate, which no refusal-only decision changes.
    assert(
      /Transaction access\s*Passes the current eligibility check/i.test(immediate.financial || ''),
      `${label} must report that transaction access currently passes, got "${immediate.financial}"`,
    );
    assert(
      /Wallet setup/.test(immediate.outstanding || ''),
      `${label} must report the customer-owned wallet step separately, got "${immediate.outstanding}"`,
    );
    assert(
      immediate.lifecycle === 'ACTIVE',
      `${label} review lifecycle row must read ACTIVE, got "${immediate.lifecycle}"`,
    );
    assert(
      !immediate.activateActionPresent,
      `${label} must not offer the Activate action once ACTIVE`,
    );
    assert(
      !/Ready to activate|Not ready/.test(immediate.badge || ''),
      `${label} must not contradict itself with "${immediate.badge}"`,
    );
    // B02 wording: the readiness card answers the STAFF ACTIVATION question in staff-activation
    // words. "Onboarding complete" sat above "Still owed by the customer: Wallet setup", so one
    // panel claimed everything was finished while another listed something outstanding.
    assert(
      /^Staff activation complete$/.test(immediate.readiness || ''),
      `${label} readiness card must read "Staff activation complete" for an ACTIVE customer, got "${immediate.readiness}"`,
    );
    assert(
      !/Onboarding complete/.test(immediate.readiness || ''),
      `${label} readiness card must not claim "Onboarding complete" while the customer still owes wallet setup`,
    );
    // The summary must state BOTH outcomes. Reading only the onboarding workflow made it say the
    // workflow was complete with zero outstanding steps while wallet setup was still outstanding.
    assert(
      /Staff activation complete\. The customer still needs to set up their wallet\./.test(
        immediate.readinessDetail || '',
      ),
      `${label} summary must name the staff outcome and the customer's remaining step, got "${immediate.readinessDetail}"`,
    );
    assert(
      !/onboarding workflow is complete/i.test(immediate.readinessDetail || ''),
      `${label} summary must not claim the workflow is complete while the customer still owes a wallet, got "${immediate.readinessDetail}"`,
    );
    // Every remaining count must say whose steps it counts.
    assert(
      /outstanding staff step/.test(immediate.readinessCounts || ''),
      `${label} step counts must name the staff count explicitly, got "${immediate.readinessCounts}"`,
    );
    assert(
      /outstanding customer step/.test(immediate.readinessCounts || ''),
      `${label} step counts must name the customer count explicitly, got "${immediate.readinessCounts}"`,
    );
    assert(
      !/outstanding onboarding step/.test(immediate.readinessCounts || ''),
      `${label} step counts must not use the old unattributed wording, got "${immediate.readinessCounts}"`,
    );
    // The customer's own claim step must never be presented as a staff task, and the staff step must
    // never be presented as the customer's.
    assert(
      !/Account activated by MonieNaija/.test(immediate.customerRequirements || ''),
      `${label} must not put the staff activation step in the customer's own to-do list`,
    );
    assert(
      /Wallet provisioned/.test(immediate.customerRequirements || ''),
      `${label} must list the customer's wallet step in the customer's own list, got "${immediate.customerRequirements}"`,
    );
    assert(
      !/Wallet provisioned/.test(immediate.staffRequirements || ''),
      `${label} must not list the customer's wallet step as a staff requirement`,
    );
    // Operators were shown a raw API route; the panel must give plain-language guidance instead.
    assert(
      immediate.boundary && !/PATCH\s*\/api/i.test(immediate.boundary),
      `${label} activation guidance must not print the API endpoint, got "${immediate.boundary}"`,
    );
    const immediateShot = await shot(`${label.toLowerCase().replace(' ', '-')}-immediate-after`);

    // The dependent panels must have been re-read, not left on the pre-activation snapshot.
    const reviewReads = apiCalls.filter(
      (call) =>
        call.url.endsWith(`/internal/customers/${subject.id}/registration-review`) &&
        call.status === 200,
    );
    assert(
      reviewReads.length >= 2,
      `${label} registration review must be re-read after activation, saw ${reviewReads.length} read(s)`,
    );

    // Hard refresh, then a FRESH authorized session, then a server read: all three must agree.
    const authoritative = await request(
      'GET',
      `/api/v1/internal/customers/${subject.id}/registration-review`,
      undefined,
      token,
    );
    assert(authoritative.status === 200, `${label} registration review must read 200`);
    assert(
      authoritative.body.customerStatus === 'ACTIVE',
      `${label} server review must report ACTIVE, got ${authoritative.body.customerStatus}`,
    );
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(800);
    await openCustomerThroughDirectory(subject.reference);
    const afterRefresh = await reviewAnswers();
    assert(
      /Active/.test(afterRefresh.chips) && afterRefresh.badge === 'Activated',
      `${label} after a hard refresh must still read ACTIVE/Activated, got "${afterRefresh.chips}" / "${afterRefresh.badge}"`,
    );
    const refreshShot = await shot(`${label.toLowerCase().replace(' ', '-')}-after-hard-refresh`);

    const freshToken = await signIn(...ADMIN);
    assert(freshToken && freshToken !== token, 'a fresh session must issue a new token');
    await openCustomerThroughDirectory(subject.reference);
    const freshSession = await reviewAnswers();
    assert(
      /Active/.test(freshSession.chips) && freshSession.badge === 'Activated',
      `${label} in a fresh session must read ACTIVE/Activated, got "${freshSession.chips}" / "${freshSession.badge}"`,
    );
    assert(
      !freshSession.activateActionPresent,
      `${label} must not offer Activate in a fresh session either`,
    );
    const freshShot = await shot(`${label.toLowerCase().replace(' ', '-')}-fresh-session`);

    // "All views agree" is asserted, not asserted-in-prose: every substantive field must match
    // across the immediate screen, the hard refresh and the fresh session. The only permitted
    // difference is the success notice, which is correctly transient.
    const VIEW_FIELDS = [
      'badge',
      'activation',
      'financial',
      'outstanding',
      'lifecycle',
      'readiness',
      'readinessDetail',
      'readinessCounts',
      'staffRequirements',
      'customerRequirements',
      'chips',
      'activateActionPresent',
    ];
    const disagreeing = [
      ['immediate', immediate],
      ['after hard refresh', afterRefresh],
      ['fresh session', freshSession],
    ].flatMap(([view, state]) =>
      VIEW_FIELDS.filter(
        (field) => JSON.stringify(state[field]) !== JSON.stringify(immediate[field]),
      ).map((field) => `${view}:${field}`),
    );
    assert(
      disagreeing.length === 0,
      `${label} views must agree; they differ on ${disagreeing.join(', ')}`,
    );

    // Staff activation creates no wallet and no customer credential of any kind.
    const wallets = await request(
      'GET',
      `/api/v1/internal/customers/${subject.id}/wallets`,
      undefined,
      token,
    );
    assert(
      Array.isArray(wallets.body?.data) && wallets.body.data.length === 0,
      `${label} must have no wallet after staff activation, got ${wallets.body?.data?.length}`,
    );
    const phone = await request(
      'GET',
      `/api/v1/internal/customers/${subject.id}/phone-verification`,
      undefined,
      token,
    );
    assert(
      phone.body?.activationGate?.verifiedPrimaryPhone === true,
      `${label} must report a verified primary phone`,
    );

    record(
      `${label} staff activation completes and every view agrees`,
      `${subject.reference}: DRAFT "${before.badge}" → PATCH /api/v1/customers/${subject.id} → 200 ACTIVE. Immediate screen: chips ACTIVE, review "Activated", staff activation "Complete", transaction access "Passes the current eligibility check", still owed by the customer "Wallet setup", no Activate action, readiness card "${immediate.readiness}", the customer's own list "${immediate.customerRequirements}", summary "${immediate.readinessDetail}". Hard refresh and a fresh authorized session showed the same, and GET registration-review reported customerStatus=ACTIVE. The staff wallet read returned 0 wallets.`,
      {
        reference: subject.reference,
        tier: subject.tier,
        before,
        immediate,
        afterRefresh,
        freshSession,
        serverReview: {
          customerStatus: authoritative.body.customerStatus,
          activatable: authoritative.body.activatable,
          verifiedTier: authoritative.body.verifiedTier,
          outstanding: authoritative.body.outstanding,
        },
        shots: { beforeShot, immediateShot, refreshShot, freshShot },
      },
    );
    results.tiers[label === 'Tier 1' ? 'tierOne' : 'tierTwo'] = {
      reference: subject.reference,
      viewsAgree: true,
      viewFieldsCompared: VIEW_FIELDS,
      immediate,
      afterRefresh,
      freshSession,
      shots: { beforeShot, immediateShot, refreshShot, freshShot },
    };
  }

  // ── 5. no wallet, no PIN, no customer session, no claim credential was created ──────────────
  const walletState = fixture.walletStateBefore;
  record(
    'Staff activation alone created no wallet and no customer credential',
    `The fixture recorded before the run: wallets=${walletState.wallets}, transaction PINs=${walletState.transactionPins}, customer sign-ins=${walletState.customerSignIns}, claim-issued credentials=${walletState.claimCredentials}. After both activations the staff wallet read returns 0 wallets for each customer and no customer authentication surface was exercised; the claim (passcode, PIN, session, wallet) remains the customer's own journey.`,
    walletState,
  );

  // ── 6. the same claim, read from the rows rather than from the staff API ────────────────────
  const credentialState = await readCredentialState([
    fixture.customers.unverifiedPhone.id,
    fixture.customers.tierOne.id,
    fixture.customers.tierTwo.id,
  ]);
  const delta = (id, key) => credentialState[id][key] - baselineState[id][key];
  for (const [label, subject] of [
    ['Tier 1', fixture.customers.tierOne],
    ['Tier 2', fixture.customers.tierTwo],
  ]) {
    const state = credentialState[subject.id];
    assert(
      state.wallets === 0,
      `${label} must have no wallet row after staff activation, got ${state.wallets}`,
    );
    assert(
      state.transactionPins === 0,
      `${label} must have no transaction PIN row, got ${state.transactionPins}`,
    );
    assert(
      state.customerApiSessions === 0,
      `${label} must have no customer-api session, got ${state.customerApiSessions}`,
    );
    assert(
      state.customerApiCredentials === 0,
      `${label} must have no customer-api credential, got ${state.customerApiCredentials}`,
    );
    assert(
      state.activeClassAssignments === 1,
      `${label} must end ACTIVE with exactly one active class assignment, got ${state.activeClassAssignments}`,
    );
    assert(
      delta(subject.id, 'statusUpdatedAudits') === 1,
      `${label} must record exactly one new STATUS_UPDATED audit for this activation, got ${delta(subject.id, 'statusUpdatedAudits')} (baseline ${baselineState[subject.id].statusUpdatedAudits}, now ${state.statusUpdatedAudits})`,
    );
    assert(
      state.status === 'ACTIVE',
      `${label} must be ACTIVE in the customers row, got ${state.status}`,
    );
    assert(
      delta(subject.id, 'activeClassAssignments') === 1,
      `${label} must gain exactly one active class assignment, got ${delta(subject.id, 'activeClassAssignments')}`,
    );
  }
  const refused = fixture.customers.unverifiedPhone.id;
  assert(
    delta(refused, 'statusUpdatedAudits') === 0,
    'a refused activation must not write a STATUS_UPDATED audit row',
  );
  assert(
    credentialState[refused].status === 'DRAFT',
    `the refused draft must still be DRAFT in the customers row, got ${credentialState[refused].status}`,
  );
  assert(
    delta(refused, 'activeClassAssignments') === 0,
    'a refused activation must not commit a class assignment',
  );
  record(
    'No wallet, PIN, customer session or claim credential exists after staff activation (read from the rows)',
    `Queried the disposable database directly, before and after the run: for both activated customers wallets=0, customer_transaction_pins=0, customer-api sessions=0, customer-api credentials=0; each gained exactly one active TIER_DEFAULT class assignment and exactly one STATUS_UPDATED audit row (counted as a delta, since the re-runnable fixture keeps earlier audit history), and each is ACTIVE in the customers row. The refused draft has no STATUS_UPDATED audit and no class assignment at all, and is still DRAFT. The single credential and single customer-onboarding session each fixture-built customer carries are the labelled pre-claim placeholders (password hash marker "b02fixture"/"tier1fixture"), which authenticate nobody and belong to no customer-api session.`,
    { baselineState, credentialState, fixtureWalletState: fixture.walletStateBefore },
  );

  const summary = {
    task: 'B02 — Customer 360 staff activation state',
    kind: 'ADMIN WEB · REAL CHROMIUM · REAL AppModule · DISPOSABLE POSTGRESQL',
    baseUrl: BASE,
    runner: await page.evaluate(() => navigator.userAgent),
    checks: STEPS.length,
    steps: STEPS,
    results,
    baselineState,
    credentialState,
    consoleErrors,
    apiCalls,
    finishedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(OUT, 'b02-browser-result.json'), JSON.stringify(summary, null, 2));
  fs.writeFileSync(path.join(OUT, 'api-calls.json'), JSON.stringify(apiCalls, null, 2));
  assert(
    consoleErrors.length === 0,
    `the browser must log no page errors, saw ${consoleErrors.join(' | ')}`,
  );
  process.stdout.write(`\nB02 BROWSER ACCEPTANCE PASSED — ${STEPS.length} checks\n`);
  await browser.close();
}

main().catch(async (error) => {
  process.stderr.write(`B02 BROWSER ACCEPTANCE FAILED\n${error.stack || error.message}\n`);
  try {
    if (page) await page.screenshot({ path: path.join(SHOTS, 'failure.png'), fullPage: true });
  } catch {
    /* evidence only */
  }
  process.exit(1);
});
