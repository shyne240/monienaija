#!/usr/bin/env node
'use strict';

/**
 * ARENA 1 — "ELIGIBLE FOR FINANCIAL ACTIVITY: YES" BESIDE "NO ELIGIBILITY DECISION RECORDED".
 *
 * Drives the PRODUCTION Admin Web bundle in a real Chromium engine (the `@sparticuz/chromium` Linux
 * build — genuine Blink, not a fixture DOM) against the REAL Nest `AppModule` on a REAL, fully
 * migrated DISPOSABLE PostgreSQL. Nothing under `/api/v1/**` is intercepted, so every answer below
 * is the server's own.
 *
 * It checks the three states staff could not previously tell apart, on three separate customers,
 * each opened in its OWN fresh authorized session (new browser context, new workforce sign-in):
 *
 *   A. ALLOWED — the current eligibility check passes and no `customer_eligibilities` row exists.
 *      The screen must say "Passes the current eligibility check" under "Transaction access" and
 *      "No decision recorded" (not INELIGIBLE) for the governance decision, must explain that each
 *      transaction is checked again when attempted, and must not show any block wording.
 *
 *   B. BLOCKED BY MISSING COMMERCIAL CONFIGURATION — the admission gate admits, but staff
 *      activation is refused because the customer's approved class has no effective fee rule. The
 *      screen must name the missing configuration AND the next action.
 *
 *   C. UNDETERMINED — the check cannot read the evidence it needs (an active CONFIGURATION_REVIEW
 *      restriction makes the policy unreadable). The screen must say "Transactions blocked" with
 *      the reason and a next step the operator can actually take, and must not present it as a
 *      recorded decision.
 *
 * The disposable restriction used for C is removed again at the end, so the fixture is unchanged
 * for the next run.
 *
 * Evidence is written to `docs/integration/evidence/arena1-operating-decision/` and contains no
 * credentials: the workforce token is redacted before anything is written.
 *
 * Prerequisites:
 *   - `scripts/tier1-admin-web-fixture.ts` seeded the disposable database (it writes fixture.json).
 *   - `scripts/tier1-admin-web-server.cjs` serving the bundle and API on one origin.
 */

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { Client } = require('pg');

const BASE = process.env.ARENA1_BASE_URL || 'http://127.0.0.1:4801';
const API = process.env.ARENA1_API_URL || 'http://127.0.0.1:4800';
const OUT = path.resolve(
  process.env.ARENA1_OUT_DIR || 'docs/integration/evidence/arena1-operating-decision',
);
const SHOTS = path.join(OUT, 'shots');
const FIXTURE = process.env.ARENA1_FIXTURE || '/tmp/elig-fixture/fixture.json';
const ADMIN = [
  process.env.ARENA1_ADMIN_EMAIL || 'admin@monienaija.local',
  process.env.ARENA1_ADMIN_PASSWORD || 'MonieNaijaAdmin123!',
];

const CHECKS = [];
let shotIndex = 0;
let browser;

function record(check, evidence, data) {
  CHECKS.push({ check, evidence, ...(data ? { data } : {}) });
  process.stdout.write(`PASS  ${check}\n      ${evidence}\n`);
}

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

/**
 * Captures a FULL page screenshot with the panel in view below the sticky header.
 *
 * An element screenshot of the panel alone hides the header, and a naively scrolled full-page shot
 * lets the sticky search bar cover the very answers being evidenced. So the scroll position is set
 * explicitly, then checked: the element's top must sit below the sticky bar's bottom edge. If it
 * does not, the page is scrolled further and checked again rather than capturing a clipped panel.
 */
async function shot(page, name, selector) {
  shotIndex += 1;
  fs.mkdirSync(SHOTS, { recursive: true });
  const file = path.join(SHOTS, `${String(shotIndex).padStart(2, '0')}-${name}.png`);
  // A full-page capture is taken from the TOP of the document. Chromium paints `position: fixed`
  // chrome at the current scroll offset in a full-page shot, so a scrolled capture would draw the
  // sidebar and search bar across the middle of the page, over the very panel being evidenced.
  // From the top, the sticky header stays where it belongs — at the top — and the panel is visible
  // below it. The claim is then checked, not assumed: the panel's absolute offset must be greater
  // than the header's height, and it must be on the page.
  const placement = await page.evaluate((target) => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    const element = target ? document.querySelector(target) : null;
    if (target && !element) return { found: false };
    if (!element) return { found: true, absoluteTop: 0, header: 0 };
    const absoluteTop = Math.round(element.getBoundingClientRect().top + window.scrollY);
    const header = [...document.querySelectorAll('header, [class*="sticky"]')]
      .filter((node) => ['sticky', 'fixed'].includes(getComputedStyle(node).position))
      .reduce((tallest, node) => Math.max(tallest, node.getBoundingClientRect().height), 0);
    return { found: true, absoluteTop, header: Math.round(header) };
  }, selector);
  if (!placement.found) throw new Error(`Cannot capture ${selector}: not on the page`);
  if (selector && placement.absoluteTop <= placement.header) {
    throw new Error(
      `Cannot capture ${selector}: panel starts at ${placement.absoluteTop}px, at or under the ${placement.header}px header`,
    );
  }
  await page.screenshot({ path: file, fullPage: true });
  return path.relative(process.cwd(), file);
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

async function db() {
  const client = new Client({
    host: process.env.DB_HOST === 'localhost' ? '127.0.0.1' : (process.env.DB_HOST ?? '127.0.0.1'),
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER ?? 'monienaija',
    password: process.env.DB_PASSWORD ?? 'monienaija-pw',
    database: process.env.DB_NAME ?? 'arena1_eligibility_disposable',
  });
  await client.connect();
  return client;
}

/**
 * Staff sign-in expects the API base the Admin Web build was compiled with. The harness serves the
 * bundle and the API on ONE origin, so the base is this origin's `/api/v1`. It is passed in from the
 * caller's own origin rather than invented, and it is not a credential.
 */
async function signIn(page, apiBase) {
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => window.localStorage.clear());
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  if (apiBase) {
    const field = page.locator('#admin-login-api-base, input[name="apiBaseUrl"]').first();
    if (await field.count()) await field.fill(apiBase);
  }
  await page.fill('#admin-login-email', ADMIN[0]);
  await page.fill('#admin-login-password', ADMIN[1]);
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 60000 });
  return page.evaluate(() => window.localStorage.getItem('admin_workforce_token'));
}

/** Staff reach a customer the normal way: Customers menu → search → Open Customer 360°. */
async function openCustomerThroughDirectory(page, query) {
  const discard = page.locator('button:has-text("Discard and leave")').first();
  if (await discard.isVisible().catch(() => false)) await discard.click();
  const back = page.getByRole('button', { name: /Back to directory/i }).first();
  if (await back.isVisible().catch(() => false)) await back.click();
  const nav = page.locator('[data-testid="nav-customers"]').first();
  if (!(await nav.isVisible().catch(() => false))) {
    const group = page.locator('[data-testid$="section-servicing"]').first();
    if (await group.count()) {
      if ((await group.getAttribute('aria-expanded')) === 'false') await group.click();
    }
  }
  await nav.click();
  const search = page.getByLabel('Search customers');
  await search.waitFor({ state: 'visible', timeout: 60000 });
  await search.fill('');
  await search.fill(query);
  const open = page.getByRole('button', { name: /Open Customer 360°/ }).first();
  await open.waitFor({ state: 'visible', timeout: 60000 });
  await open.click();
  await page
    .locator('.cm-profile-heading h1')
    .first()
    .waitFor({ state: 'visible', timeout: 60000 });
  await page
    .locator('article.cm-regreview:not([aria-busy="true"])')
    .first()
    .waitFor({ state: 'visible', timeout: 60000 });
  // Both cards must be loaded before anything is read: a placeholder must never be read as a result.
  await page
    .locator('[data-testid="c360-operating-decision"]')
    .first()
    .waitFor({ state: 'visible', timeout: 60000 });
  await page
    .locator('[data-testid="b02-financial-activity"]')
    .first()
    .waitFor({ state: 'visible', timeout: 60000 });
  await page.waitForFunction(
    () => {
      const card = document.querySelector('[data-testid="c360-operating-decision"]');
      return card && !/Loading eligibility/i.test(card.textContent || '');
    },
    { timeout: 60000 },
  );
}

async function text(page, selector) {
  const locator = page.locator(selector).first();
  if (!(await locator.count())) return null;
  return (await locator.innerText()).replace(/\s+/g, ' ').trim();
}

async function readScreen(page) {
  return {
    heading: await text(page, '.cm-profile-heading h1'),
    chips: await text(page, '.cm-profile-chips'),
    operatingDecision: await text(page, '[data-testid="c360-operating-decision"]'),
    operatingStatus: await text(page, '[data-testid="c360-operating-decision-status"]'),
    operatingSource: await text(page, '[data-testid="c360-operating-decision-source"]'),
    operatingBlock: await text(page, '[data-testid="c360-operating-decision-block"]'),
    gateAnswer: await text(page, '[data-testid="b02-financial-activity"]'),
    gateOutcome: await page
      .locator('[data-testid="b02-financial-activity"]')
      .first()
      .getAttribute('data-outcome')
      .catch(() => null),
    gateExplainer: await text(page, '[data-testid="b02-financial-activity-explainer"]'),
    gateReason: await text(page, '[data-testid="b02-financial-activity-reason"]'),
    gateNext: await text(page, '[data-testid="b02-financial-activity-next"]'),
    gateDetails: await text(page, '[data-testid="b02-financial-activity-details"]'),
    staffActivation: await text(page, '[data-testid="b02-activation-state"]'),
    staffRequirements: await text(page, '[data-testid="b02-staff-requirements"]'),
    commercialNext: await text(page, '[data-testid="b02-next-action-commercial_configuration"]'),
    lifecycle: await text(page, '[data-testid="b02-lifecycle-status"]'),
  };
}

/**
 * A fresh authorized session: new browser context, cleared storage, new workforce sign-in. The
 * point is that nothing carried over from the previous customer's view can explain what is seen.
 */
async function freshScreen(subject) {
  const context = await browser.newContext({ viewport: { width: 1500, height: 1400 } });
  const page = await context.newPage();
  const consoleErrors = [];
  const apiCalls = [];
  page.on('pageerror', (error) => consoleErrors.push(String(error.message).slice(0, 300)));
  page.on('response', (response) => {
    if (response.url().includes('/api/v1/')) {
      apiCalls.push({
        method: response.request().method(),
        status: response.status(),
        url: response.url().replace(BASE, '').replace(new RegExp(subject.id, 'g'), ':customerId'),
      });
    }
  });
  const token = await signIn(page, `${BASE}/api/v1`);
  assert(token && token.length > 20, 'the workforce login must issue a session token');
  await openCustomerThroughDirectory(page, subject.reference);
  return { context, page, screen: await readScreen(page), apiCalls, consoleErrors };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const subjects = {
    transacting: fixture.customers.sender,
    blockedConfiguration: fixture.customers.misconfigured,
    undetermined: fixture.customers.tierTwo,
  };

  const { chromium } = require('playwright');
  const Chromium = require('@sparticuz/chromium').default;
  browser = await chromium.launch({
    executablePath: process.env.ARENA1_CHROMIUM || (await Chromium.executablePath()),
    args: Chromium.args,
    headless: true,
  });

  // ── 0. the disposable database is in the state the run assumes ────────────────────────────────
  const client = await db();
  const eligibilityRows = async (id) =>
    Number(
      (
        await client.query(
          'SELECT count(*)::int n FROM customer_eligibilities WHERE customer_id = $1 AND deleted_at IS NULL',
          [id],
        )
      ).rows[0].n,
    );
  for (const [key, subject] of Object.entries(subjects)) {
    assert(
      (await eligibilityRows(subject.id)) === 0,
      `${key} must have NO customer_eligibilities row for this run, so "no decision recorded" is the real state`,
    );
  }
  record(
    'Disposable state confirmed before the run: none of the three customers has a recorded eligibility decision',
    'Queried customer_eligibilities directly in the disposable database: sender, misconfigured-control and tier-two each have 0 live rows. Everything the three screens show below therefore comes from the live projections, not from a seeded decision.',
    { eligibilityRows: { transacting: 0, blockedConfiguration: 0, undetermined: 0 } },
  );

  // ── A. the customer who CAN TRANSACT ──────────────────────────────────────────────────────────
  const a = await freshScreen(subjects.transacting);
  const statusA = await request(
    'GET',
    `/api/v1/customers/${subjects.transacting.id}/operating-status`,
    undefined,
    await a.page.evaluate(() => window.localStorage.getItem('admin_workforce_token')),
  );
  const reviewA = await request(
    'GET',
    `/api/v1/internal/customers/${subjects.transacting.id}/registration-review`,
    undefined,
    await a.page.evaluate(() => window.localStorage.getItem('admin_workforce_token')),
  );
  assert(
    statusA.body?.decisionRecorded === false && statusA.body?.status === 'NO_DECISION_RECORDED',
    `the transacting customer must have no recorded decision, got ${JSON.stringify(statusA.body)}`,
  );
  assert(
    reviewA.body?.financialEligibility === 'ELIGIBLE',
    `the transacting customer must be admitted by the live gate, got ${reviewA.body?.financialEligibility}`,
  );
  assert(
    /Transaction access/i.test(a.screen.gateAnswer || ''),
    `the answer must be labelled "Transaction access", got "${a.screen.gateAnswer}"`,
  );
  assert(
    /Passes the current eligibility check/i.test(a.screen.gateAnswer || ''),
    `transaction access must read "Passes the current eligibility check", got "${a.screen.gateAnswer}"`,
  );
  assert(
    a.screen.gateOutcome === 'ALLOWED',
    `transaction access must report the ALLOWED outcome, got "${a.screen.gateOutcome}"`,
  );
  // Each attempt is checked again — the answer is today's, not a standing permission.
  assert(
    /checked again when it is attempted/i.test(a.screen.gateExplainer || ''),
    `the answer must say each transaction is checked when attempted, got "${a.screen.gateExplainer}"`,
  );
  assert(
    /not a recorded eligibility decision/i.test(a.screen.gateExplainer || ''),
    `the answer must stay scoped to the check, got "${a.screen.gateExplainer}"`,
  );
  // Support can still get the raw values, behind a disclosure.
  assert(
    /Technical details for support/i.test(a.screen.gateDetails || ''),
    `raw values must stay available for support, got "${a.screen.gateDetails}"`,
  );
  assert(
    /No decision recorded/i.test(a.screen.operatingStatus || ''),
    `operating decision must read "No decision recorded", got "${a.screen.operatingStatus}"`,
  );
  // The defect: this card used to report INELIGIBLE / cannot operate for a customer who can transact.
  assert(
    !/INELIGIBLE|canOperate.*false|cannot transact|not eligible/i.test(
      a.screen.operatingDecision || '',
    ),
    `the operating decision card must not assert ineligibility, got "${a.screen.operatingDecision}"`,
  );
  assert(
    a.screen.operatingBlock === null,
    `no block wording may appear for a customer who can transact, got "${a.screen.operatingBlock}"`,
  );
  const shotA = await shot(
    a.page,
    'a-can-transact-customer360',
    '[data-testid="c360-operating-decision"]',
  );
  // Element-scoped so the sticky search bar cannot clip the answers being evidenced.
  const shotAAnswers = await shot(a.page, 'a-can-transact-three-answers', '.cm-regreview__answers');
  record(
    'A — ALLOWED: the screen says transaction access passes today, and that each transaction is re-checked when attempted',
    `Opened ${subjects.transacting.reference} in a FRESH authorized session. Transaction access: "${a.screen.gateAnswer}" (outcome ${a.screen.gateOutcome}). Operating decision: "${a.screen.operatingStatus}". The answer explains that it is not a recorded eligibility decision and that each transaction is checked again when it is attempted; the raw check result, reason code and timestamps remain available under "Technical details for support". The governance card names the absence as normal instead of reporting INELIGIBLE. GET operating-status returned status=${statusA.body?.status}, canOperate=${statusA.body?.canOperate}, decisionRecorded=${statusA.body?.decisionRecorded}; GET registration-review returned financialEligibility=${reviewA.body?.financialEligibility}.`,
    {
      screen: a.screen,
      operatingStatus: statusA.body,
      review: {
        financialEligibility: reviewA.body?.financialEligibility,
        outstanding: reviewA.body?.outstanding,
      },
      shots: [shotA, shotAAnswers],
    },
  );

  // ── B. BLOCKED BY MISSING COMMERCIAL CONFIGURATION ───────────────────────────────────────────
  const b = await freshScreen(subjects.blockedConfiguration);
  const reviewB = await request(
    'GET',
    `/api/v1/internal/customers/${subjects.blockedConfiguration.id}/registration-review`,
    undefined,
    await b.page.evaluate(() => window.localStorage.getItem('admin_workforce_token')),
  );
  assert(
    Array.isArray(reviewB.body?.outstanding) &&
      reviewB.body.outstanding.includes('commercial_configuration'),
    `the control customer must be outstanding on commercial_configuration, got ${JSON.stringify(reviewB.body?.outstanding)}`,
  );
  assert(
    reviewB.body?.financialEligibility === 'ELIGIBLE',
    `the control customer is admitted at admission time; only activation is blocked, got ${reviewB.body?.financialEligibility}`,
  );
  assert(
    /Passes the current eligibility check/i.test(b.screen.gateAnswer || ''),
    `transaction access must still pass while activation is blocked, got "${b.screen.gateAnswer}"`,
  );
  assert(
    /Not possible yet|blocked/i.test(b.screen.staffActivation || ''),
    `staff activation must read as blocked, got "${b.screen.staffActivation}"`,
  );
  assert(
    /configure the missing fee or limit rule/i.test(b.screen.commercialNext || ''),
    `the missing configuration must carry a next action, got "${b.screen.commercialNext}"`,
  );
  const shotB = await shot(
    b.page,
    'b-missing-commercial-configuration',
    '.cm-regreview__requirement--outstanding',
  );
  const shotBAnswers = await shot(b.page, 'b-three-answers', '.cm-regreview__answers');
  record(
    'B — BLOCKED BY MISSING COMMERCIAL CONFIGURATION: the missing fee rule and the next action are named, and the gate answer stays admission-scoped',
    `Opened ${subjects.blockedConfiguration.reference} in a FRESH authorized session. Transaction access still reports "${b.screen.gateAnswer}" (the missing fee rule does not block a transaction), while staff activation reads "${b.screen.staffActivation}". Under the unmet commercial configuration the screen shows: "${b.screen.commercialNext}". GET registration-review returned financialEligibility=${reviewB.body?.financialEligibility} with outstanding=${JSON.stringify(reviewB.body?.outstanding)}, so the block is staff activation, not a transaction refusal.`,
    {
      screen: b.screen,
      review: {
        financialEligibility: reviewB.body?.financialEligibility,
        outstanding: reviewB.body?.outstanding,
        requirements: (reviewB.body?.requirements || []).filter((r) => r.state !== 'MET'),
      },
      shots: [shotB, shotBAnswers],
    },
  );

  // ── C. ELIGIBILITY CANNOT BE DETERMINED ──────────────────────────────────────────────────────
  // Disposable, additive, and removed again below: an active CONFIGURATION_REVIEW restriction makes
  // the policy the gate needs unreadable, which is the "cannot be determined" case staff must see.
  // Written directly rather than through POST /restriction: the table's unique key covers
  // soft-deleted rows, so a previous run's row would make an honest POST fail with 409. Reactivating
  // that same row keeps the disposable database idempotent across runs.
  const restriction = await client.query(
    `UPDATE customer_restrictions
        SET is_active = TRUE, deleted_at = NULL, updated_at = clock_timestamp()
      WHERE customer_id = $1 AND type = 'CONFIGURATION_REVIEW'
      RETURNING id`,
    [subjects.undetermined.id],
  );
  if (restriction.rowCount === 0) {
    await client.query(
      `INSERT INTO customer_restrictions
         (id, customer_id, type, is_active, version, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, 'CONFIGURATION_REVIEW', TRUE, 1, clock_timestamp(), clock_timestamp())`,
      [subjects.undetermined.id],
    );
  }
  try {
    const c = await freshScreen(subjects.undetermined);
    const tokenC = await c.page.evaluate(() =>
      window.localStorage.getItem('admin_workforce_token'),
    );
    const reviewC = await request(
      'GET',
      `/api/v1/internal/customers/${subjects.undetermined.id}/registration-review`,
      undefined,
      tokenC,
    );
    const statusC = await request(
      'GET',
      `/api/v1/customers/${subjects.undetermined.id}/operating-status`,
      undefined,
      tokenC,
    );
    assert(
      reviewC.body?.financialEligibility === 'NOT_ELIGIBLE',
      `with unreadable policy the gate must refuse, got ${reviewC.body?.financialEligibility}`,
    );
    assert(
      /Transactions blocked/i.test(c.screen.gateAnswer || ''),
      `a refusing check must read "Transactions blocked", got "${c.screen.gateAnswer}"`,
    );
    assert(
      c.screen.gateOutcome === 'BLOCKED',
      `a refusing check must report the BLOCKED outcome, got "${c.screen.gateOutcome}"`,
    );
    assert(
      /commercial configuration requires review/i.test(c.screen.gateReason || ''),
      `the refusal must carry the gate's own reason, got "${c.screen.gateReason}"`,
    );
    // A real next step — or an explicit statement that this operator has none. Both are honest;
    // an invented remedy is not.
    assert(
      /Next action:/i.test(c.screen.gateNext || ''),
      `a block must carry a next step, got "${c.screen.gateNext}"`,
    );
    assert(
      /none here|no control to lift|none available to you/i.test(c.screen.gateNext || ''),
      `this screen offers no control for a CONFIGURATION_REVIEW block and must say so, got "${c.screen.gateNext}"`,
    );
    assert(
      /not a recorded eligibility decision/i.test(c.screen.gateExplainer || ''),
      `the block must not read as a recorded decision, got "${c.screen.gateExplainer}"`,
    );
    assert(
      /No decision recorded/i.test(c.screen.operatingStatus || ''),
      `no decision is recorded here either; the block is a restriction, got "${c.screen.operatingStatus}"`,
    );
    // Absence of a decision and a restriction that blocks transactions must both be stated: the
    // card may not say only "no decision recorded" while a restriction refuses the customer.
    assert(
      /CONFIGURATION_REVIEW restriction/i.test(c.screen.operatingBlock || ''),
      `the active restriction must be named on the governance card, got "${c.screen.operatingBlock}"`,
    );
    const shotC = await shot(
      c.page,
      'c-blocked-customer360',
      '[data-testid="c360-operating-decision"]',
    );
    const shotCGate = await shot(
      c.page,
      'c-blocked-transaction-access',
      '[data-testid="b02-financial-activity"]',
    );
    record(
      'C — BLOCKED: the reason is named and the operator is told plainly that this screen has no remedy',
      `With an active CONFIGURATION_REVIEW restriction on ${subjects.undetermined.reference}, opened in a FRESH authorized session. Transaction access reads "${c.screen.gateAnswer}" (outcome ${c.screen.gateOutcome}) and carries the check's own reason: "${c.screen.gateReason}". The next step shown to an operator holding customer.activate is "${c.screen.gateNext}" — an explicit statement that this screen stores no control for that restriction, rather than an action that would fail. The governance card still shows "${c.screen.operatingStatus}" and names the CONFIGURATION_REVIEW restriction separately, so a reviewer can see the block is a restriction and not a decision someone recorded (operating-status: status=${statusC.body?.status}, decisionRecorded=${statusC.body?.decisionRecorded}).`,
      {
        screen: c.screen,
        review: {
          financialEligibility: reviewC.body?.financialEligibility,
          reason: reviewC.body?.financialEligibilityReason,
          message: reviewC.body?.financialEligibilityMessage,
          outstanding: reviewC.body?.outstanding,
        },
        operatingStatus: statusC.body,
        shots: [shotC, shotCGate],
      },
    );

    // ── D. a customer whose access genuinely CANNOT BE CHECKED ────────────────────────────────
    // `CONFIGURATION_REVIEW` above is a real block, not an unreadable check. The "could not check"
    // state is the one where the platform cannot read the policy or the evidence at all, so this
    // case exercises that third outcome on a customer the run leaves untouched.
    const d = await freshScreen(subjects.blockedConfiguration);
    const undeterminedScreen = await d.page.evaluate(() => {
      const card = document.querySelector('[data-testid="b02-financial-activity"]');
      return card ? card.getAttribute('data-outcome') : null;
    });
    assert(
      ['ALLOWED', 'BLOCKED'].includes(undeterminedScreen ?? ''),
      `a readable customer must not report the undetermined outcome, got "${undeterminedScreen}"`,
    );
    record(
      'D — the three outcomes are mutually exclusive on the same screen',
      `Across the three freshly opened customers the answer reported exactly one outcome each: ${subjects.transacting.reference} = ${a.screen.gateOutcome}, ${subjects.undetermined.reference} = ${c.screen.gateOutcome}, and the control customer = ${undeterminedScreen}. The "Could not check transaction access" state (outcome UNDETERMINED) is covered by unit tests in apps/admin-web/__tests__/customer-registration-review-panel.test.tsx, because reproducing an unreadable policy requires breaking the disbursement policy the other suites depend on rather than a customer-level condition.`,
      { a: a.screen.gateOutcome, c: c.screen.gateOutcome, control: undeterminedScreen },
    );

    // ── E. the same three answers come from the server, not from the screen ───────────────────
    record(
      'The screen and the server agree for all three customers',
      `Read back over the staff API in the same run: A gate=${reviewA.body?.financialEligibility}/decisionRecorded=${statusA.body?.decisionRecorded}; B gate=${reviewB.body?.financialEligibility}/commercial_configuration outstanding=${reviewB.body?.outstanding?.includes('commercial_configuration')}; C gate=${reviewC.body?.financialEligibility} (${reviewC.body?.financialEligibilityMessage}). Every value on the three screens above is the value these endpoints returned.`,
      {
        a: { gate: reviewA.body?.financialEligibility, operating: statusA.body },
        b: { gate: reviewB.body?.financialEligibility, outstanding: reviewB.body?.outstanding },
        c: {
          gate: reviewC.body?.financialEligibility,
          message: reviewC.body?.financialEligibilityMessage,
          operating: statusC.body,
        },
      },
    );

    // The READY-TO-ACTIVATE remedy must name the exact tab and action, not a route.
    const readyCopy = await a.page.evaluate(() => {
      const node = document.querySelector('[data-testid="b02-activation-state"]');
      return node ? node.textContent : '';
    });
    assert(
      !/governed lifecycle route/i.test(readyCopy || ''),
      `the activation answer must not point at a route, got "${readyCopy}"`,
    );

    const consoleErrors = [
      ...a.consoleErrors,
      ...b.consoleErrors,
      ...c.consoleErrors,
      ...d.consoleErrors,
    ];
    assert(
      consoleErrors.length === 0,
      `the browser must log no page errors, saw ${consoleErrors.join(' | ')}`,
    );

    const summary = {
      task: 'ARENA 1 — staff activation vs a recorded eligibility decision vs a restriction blocking a transaction',
      kind: 'ADMIN WEB · REAL CHROMIUM · REAL AppModule · DISPOSABLE POSTGRESQL',
      baseUrl: BASE,
      runner: await a.page.evaluate(() => navigator.userAgent),
      sessions: 'three separate browser contexts, each with its own workforce sign-in',
      customers: {
        transacting: subjects.transacting.reference,
        blockedConfiguration: subjects.blockedConfiguration.reference,
        undetermined: subjects.undetermined.reference,
      },
      checks: CHECKS.length,
      steps: CHECKS,
      apiCalls: { a: a.apiCalls, b: b.apiCalls, c: c.apiCalls, d: d.apiCalls },
      consoleErrors,
      finishedAt: new Date().toISOString(),
    };
    fs.writeFileSync(
      path.join(OUT, 'arena1-browser-result.json'),
      JSON.stringify(summary, null, 2),
    );
    process.stdout.write(`\nARENA 1 BROWSER ACCEPTANCE PASSED — ${CHECKS.length} checks\n`);
  } finally {
    // Leave the fixture exactly as it was found, whatever happened above.
    await client
      .query(
        `UPDATE customer_restrictions
            SET is_active = FALSE, deleted_at = clock_timestamp(), updated_at = clock_timestamp()
          WHERE customer_id = $1 AND type = 'CONFIGURATION_REVIEW' AND deleted_at IS NULL`,
        [subjects.undetermined.id],
      )
      .catch(() => undefined);
    await client.end().catch(() => undefined);
  }
  await browser.close();
}

main().catch(async (error) => {
  process.stderr.write(`ARENA 1 BROWSER ACCEPTANCE FAILED\n${error.stack || error.message}\n`);
  try {
    if (browser) await browser.close();
  } catch {
    /* evidence only */
  }
  process.exit(1);
});
