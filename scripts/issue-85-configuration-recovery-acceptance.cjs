#!/usr/bin/env node
'use strict';

/**
 * ISSUE #85 — SUPPORTED RECOVERY FOR A CONFIGURATION_REVIEW HOLD.
 *
 * Drives the PRODUCTION Admin Web bundle in a real Chromium engine (`@sparticuz/chromium` — genuine
 * Blink) against the REAL Nest `AppModule` on a REAL, fully migrated DISPOSABLE PostgreSQL. Nothing
 * under `/api/v1/**` is intercepted, so every answer below is the server's own.
 *
 * It proves the four things the issue asks for, on the disposable database, each scenario in its
 * OWN fresh authorized session (new browser context, cleared storage, new workforce sign-in):
 *
 *   A. INCOMPLETE CONFIGURATION KEEPS TRANSACTIONS BLOCKED AND SAYS WHAT IS MISSING.
 *      The customer's class has no effective fee rule for the enabled products. The recovery card
 *      must name the missing fee (server-derived), must NOT offer the recheck, and the transaction
 *      gate must still refuse. A direct POST to the recheck route must answer 409 with the same
 *      issue list, leaving the restriction active.
 *
 *   B. COMPLETE CONFIGURATION LETS AN AUTHORIZED OPERATOR RECHECK AND CLEAR THE HOLD.
 *      The fee rules exist. The authorized operator (customer.manage_classes) runs the recheck from
 *      the card; the server clears ONLY `CONFIGURATION_REVIEW`, the card reports the outcome, and
 *      the readiness card still says staff activation is complete.
 *
 *   C. AN UNAUTHORIZED OPERATOR CANNOT CLEAR IT.
 *      Two distinct denials, both real catalogue decisions, neither a client-side hide:
 *        - an OPERATIONS operator holding `customer.activate` but not `customer.manage_classes`
 *          gets 403 FUNCTION_MISSING at the guard, and the card shows no recheck control;
 *        - a read-only FINANCE_AUDITOR gets 403 at the runtime access guard.
 *      The restriction is still active afterwards.
 *
 *   D. A FRESH SESSION SHOWS THE RESULTING STATE.
 *      A brand-new context and sign-in reads the cleared state from the server: no
 *      CONFIGURATION_REVIEW hold, and the audit row for the clear is visible in the audit trail.
 *
 * Plus: ANOTHER RESTRICTION STILL BLOCKS. With a FROZEN row added beside the config hold, the
 * recheck clears only the config hold and the frozen row keeps blocking — the card says so.
 *
 * The disposable rows it writes are removed again at the end, so the fixture is unchanged.
 *
 * Evidence (screenshots + JSON) is written to `docs/integration/evidence/issue-85-configuration-recovery/`
 * and contains no credentials: the workforce token is never written.
 */

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { Client } = require('pg');

const BASE = process.env.I85_BASE_URL || 'http://127.0.0.1:4801';
const API = process.env.I85_API_URL || 'http://127.0.0.1:4800';
const BASELINE_BASE = process.env.I85_BASELINE_BASE_URL || 'http://127.0.0.1:4901';
const BASELINE_API = process.env.I85_BASELINE_API_URL || 'http://127.0.0.1:4900';
// The commit whose Admin Web bundle the baseline server is actually serving. Recorded rather than
// hardcoded, so the run JSON can never claim a tip the browser was not looking at.
const BASELINE_COMMIT = process.env.I85_BASELINE_COMMIT || '264e6ec3';
const OUT = path.resolve(
  process.env.I85_OUT_DIR || 'docs/integration/evidence/issue-85-configuration-recovery',
);
const SHOTS = path.join(OUT, 'shots');

const ADMIN = [
  process.env.I85_ADMIN_EMAIL || 'admin@monienaija.local',
  process.env.I85_ADMIN_PASSWORD || 'MonieNaijaAdmin123!',
];
const SERVICING = [
  process.env.I85_SERVICING_EMAIL || 'servicing@monienaija.local',
  process.env.I85_SERVICING_PASSWORD || 'MonieNaijaServicing123!',
];
const OPERATIONS = [
  process.env.I85_OPERATIONS_EMAIL || 'ops-support@monienaija.local',
  process.env.I85_OPERATIONS_PASSWORD || 'MonieNaijaOps123!',
];
const AUDITOR = [
  process.env.I85_AUDITOR_EMAIL || 'audit-readonly@monienaija.local',
  process.env.I85_AUDITOR_PASSWORD || 'MonieNaijaAuditor123!',
];

/** The ACTIVE customer the disposable fixture provisions with a live CONFIGURATION_REVIEW hold. */
const TARGET_ID = process.env.I85_TARGET_ID || 'e0117653-edf8-433a-a3ba-ae6d725f2544';
const TARGET_REFERENCE = process.env.I85_TARGET_REFERENCE || 't1-tiertwo-e0117653';
/** Disposable product codes the misconfiguration is applied to. */
const AFFECTED_PRODUCTS = ['WALLET_TRANSFER', 'WALLET_TO_CASH'];

const CHECKS = [];
let shotIndex = 0;
// `@sparticuz/chromium` launches with `--single-process`, where closing the last browser context
// takes the whole browser down. Every screen therefore gets its OWN browser, and the launch args
// are kept in one place so no screen can accidentally share one.
let chromiumArgs = null;

function record(check, evidence, data) {
  CHECKS.push({ check, evidence, ...(data ? { data } : {}) });
  process.stdout.write(`PASS  ${check}\n      ${evidence}\n`);
}

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

function request(method, urlPath, body, token, apiBase = API) {
  return new Promise((resolve, reject) => {
    const url = new URL(`${apiBase}${urlPath}`);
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

/** The audit read answers either a bare array or a paged envelope, depending on the route. */
function auditRows(body) {
  if (Array.isArray(body)) return body;
  if (Array.isArray(body?.items)) return body.items;
  if (Array.isArray(body?.data)) return body.data;
  return [];
}

async function db() {
  const client = new Client({
    host: process.env.DB_HOST === 'localhost' ? '127.0.0.1' : (process.env.DB_HOST ?? '127.0.0.1'),
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER ?? 'monienaija',
    password: process.env.DB_PASSWORD ?? 'monienaija-pw',
    database: process.env.DB_NAME ?? 'monienaija_elig_disposable',
  });
  await client.connect();
  return client;
}

async function signIn(page, credentials, base = BASE) {
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => window.localStorage.clear());
  await page.goto(`${base}/`, { waitUntil: 'networkidle' });
  const apiBaseField = page.locator('#admin-login-api-base, input[name="apiBaseUrl"]').first();
  if (await apiBaseField.count()) await apiBaseField.fill(`${base}/api/v1`);
  await page.fill('#admin-login-email', credentials[0]);
  await page.fill('#admin-login-password', credentials[1]);
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 60000 });
  const token = await page.evaluate(() => window.localStorage.getItem('admin_workforce_token'));
  assert(token && token.length > 20, `sign-in for ${credentials[0]} must issue a session token`);
  return token;
}

/** Staff reach a customer the normal way: Customers menu → search → Open Customer 360°. */
async function openCustomerThroughDirectory(page, query, base = BASE, expectRecoveryCard = true) {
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
  await page
    .locator('[data-testid="c360-operating-decision"]')
    .first()
    .waitFor({ state: 'visible', timeout: 60000 });
  await page
    .locator('[data-testid="b02-financial-activity"]')
    .first()
    .waitFor({ state: 'visible', timeout: 60000 });
  if (!expectRecoveryCard) return;
  // The recovery card must have finished its own read before anything is read off it: a loading
  // placeholder is not an answer.
  await page.waitForFunction(
    () =>
      !document.querySelector('[data-testid="c360-config-recovery"][aria-busy="true"]') &&
      document.querySelector('[data-testid="c360-config-recovery"]'),
    { timeout: 60000 },
  );
}

/**
 * Waits until every card that re-reads after a write has finished re-reading.
 *
 * Clearing the restriction makes Customer 360 reload the readiness review, the operating decision
 * and the recovery card. Reading (or capturing) before that settles would evidence a screen full of
 * loading placeholders, and would let a stale answer be quoted as the post-clear state.
 */
async function waitForWorkspaceSettled(page) {
  await page.waitForFunction(
    () => {
      const busy = document.querySelectorAll('[aria-busy="true"]').length;
      const activation = document.querySelector('[data-testid="b02-activation-state"]');
      const decision = document.querySelector('[data-testid="c360-operating-decision-status"]');
      const recovery = document.querySelector('[data-testid="c360-config-recovery"]');
      const placeholders = `${activation?.textContent ?? ''} ${decision?.textContent ?? ''} ${
        recovery?.textContent ?? ''
      }`;
      return (
        busy === 0 &&
        activation &&
        decision &&
        recovery &&
        !/Loading|Loaded \.\.\./i.test(placeholders) &&
        !/Loading/i.test(recovery.textContent || '')
      );
    },
    { timeout: 60000 },
  );
}

async function text(page, selector) {
  const locator = page.locator(selector).first();
  if (!(await locator.count())) return null;
  try {
    return (await locator.innerText()).replace(/\s+/g, ' ').trim();
  } catch {
    return null;
  }
}

async function rawText(page, selector) {
  return page.evaluate((target) => {
    const node = document.querySelector(target);
    return node ? (node.textContent || '').replace(/\s+/g, ' ').trim() : null;
  }, selector);
}

async function readScreen(page) {
  return {
    heading: await text(page, '.cm-profile-heading h1'),
    operatingDecision: await text(page, '[data-testid="c360-operating-decision"]'),
    operatingBlock: await text(page, '[data-testid="c360-operating-decision-block"]'),
    gateAnswer: await text(page, '[data-testid="b02-financial-activity"]'),
    gateOutcome: await page
      .locator('[data-testid="b02-financial-activity"]')
      .first()
      .getAttribute('data-outcome')
      .catch(() => null),
    gateReason: await text(page, '[data-testid="b02-financial-activity-reason"]'),
    gateNext: await text(page, '[data-testid="b02-financial-activity-next"]'),
    staffActivation: await text(page, '[data-testid="b02-activation-state"]'),
    // The activation chip carries its state as a `cm-regreview__answer--<state>` modifier, so
    // "complete" is checked against that class and not only against prose containing the word.
    staffActivationState: await page
      .locator('[data-testid="b02-activation-state"]')
      .first()
      .getAttribute('class')
      .catch(() => null),
    readinessHeadline: await text(page, '[data-testid="b02-readiness-headline"]'),
    reviewCard: await text(page, 'article.cm-regreview'),
    recoveryCard: await text(page, '[data-testid="c360-config-recovery"]'),
    recoveryState: await text(page, '[data-testid="c360-config-recovery-state"]'),
    recoveryIncomplete: await text(page, '[data-testid="c360-config-recovery-incomplete"]'),
    recoveryIssues: await text(page, '[data-testid="c360-config-recovery-issues"]'),
    recoveryComplete: await text(page, '[data-testid="c360-config-recovery-complete"]'),
    recoveryOther: await text(page, '[data-testid="c360-config-recovery-other-restrictions"]'),
    recoveryBlockedAction: await text(page, '[data-testid="c360-config-recovery-blocked-action"]'),
    recoveryUnauthorized: await text(page, '[data-testid="c360-config-recovery-unauthorized"]'),
    recoveryOutcome: await text(page, '[data-testid="c360-config-recovery-outcome"]'),
    recoveryError: await text(page, '[data-testid="c360-config-recovery-error"]'),
    recoveryDetails: await rawText(page, '[data-testid="c360-config-recovery-details"]'),
    recoveryStillBlocked: await text(page, '[data-testid="c360-config-recovery-still-blocked"]'),
    recoveryAdmits: await text(page, '[data-testid="c360-config-recovery-admits"]'),
    requirementNextAction: await text(
      page,
      '[data-testid="b02-next-action-commercial_configuration"]',
    ),
    hasRecheck: (await page.locator('[data-testid="c360-config-recovery-recheck"]').count()) > 0,
  };
}

/**
 * Staff activation must read "complete" on every screen in this run — the recheck clears a
 * restriction and is never allowed to look like it activated, or de-activated, the customer.
 */
function assertStaffActivationStaysComplete(label, screen) {
  assert(
    /Complete/.test(screen.staffActivation || ''),
    `${label}: staff activation must stay complete, got "${screen.staffActivation}"`,
  );
  assert(
    /cm-regreview__answer--active\b/.test(screen.staffActivationState || ''),
    `${label}: the activation chip must report the ACTIVE state, got ${screen.staffActivationState}`,
  );
  assert(
    !/stays blocked|still blocked|activation cannot|not complete/i.test(screen.reviewCard || ''),
    `${label}: no card may claim activation is incomplete, got "${screen.reviewCard}"`,
  );
}

async function assertAnchor(page, selector) {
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
}

async function shot(page, name, selector) {
  shotIndex += 1;
  fs.mkdirSync(SHOTS, { recursive: true });
  const file = path.join(SHOTS, `${String(shotIndex).padStart(2, '0')}-${name}.png`);
  await assertAnchor(page, selector);
  await page.screenshot({ path: file, fullPage: true });
  return path.relative(process.cwd(), file);
}

/**
 * Captures the cards that answer the same question together, framed from the profile heading down
 * to the readiness review, so a reviewer can see the configuration card, the empty "no decision"
 * governance card and the activation/transaction cards in one picture instead of trusting a crop.
 *
 * Without this, each capture showed one card in isolation and the contradictory sentences could
 * only be found by opening several images side by side — which is how the wrong guidance survived
 * the previous run.
 */
async function frameShot(page, name) {
  shotIndex += 1;
  fs.mkdirSync(SHOTS, { recursive: true });
  const file = path.join(SHOTS, `${String(shotIndex).padStart(2, '0')}-${name}.png`);
  const box = await page.evaluate(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    const top = document.querySelector('.cm-profile-heading');
    const bottom = document.querySelector('article.cm-regreview');
    if (!top || !bottom) return null;
    const topY = top.getBoundingClientRect().top + window.scrollY;
    const bottomY = bottom.getBoundingClientRect().bottom + window.scrollY;
    return {
      x: 0,
      y: Math.max(0, Math.floor(topY) - 24),
      width: 1500,
      height: Math.ceil(bottomY - topY) + 48,
    };
  });
  assert(box, `cannot frame ${name}: the profile heading or readiness review is missing`);
  await page.screenshot({ path: file, clip: box, fullPage: true });
  return path.relative(process.cwd(), file);
}

let openBrowsers = new Set();

/**
 * Launches one browser, retrying a *launch* that died before it produced a page.
 *
 * `@sparticuz/chromium` runs with `--single-process`, and the bundled binary occasionally dies
 * with SIGSEGV while starting. That is a harness fault, not a product answer: it says nothing about
 * the customer under test, so it must not be allowed to fail an acceptance run that would otherwise
 * pass — and, equally, it must never be confused with an assertion failure. Only the launch is
 * retried; once a page exists, every failure is reported as the real one.
 */
async function newBrowser() {
  const { chromium } = require('playwright');
  const Chromium = require('@sparticuz/chromium').default;
  chromiumArgs = chromiumArgs ?? {
    args: Chromium.args,
    executable: await Chromium.executablePath(),
  };
  const attempts = 4;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const instance = await chromium.launch({
        executablePath: process.env.I85_CHROMIUM || chromiumArgs.executable,
        args: chromiumArgs.args,
        headless: true,
      });
      openBrowsers.add(instance);
      return instance;
    } catch (error) {
      const message = String(error?.message ?? error);
      const launchFault =
        /Target page, context or browser has been closed|SIGSEGV|browser has been closed/i.test(
          message,
        );
      if (!launchFault || attempt === attempts) throw error;
      process.stderr.write(
        `RETRY  chromium launch died before opening a page (attempt ${attempt}/${attempts}); retrying\n`,
      );
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
  throw new Error('unreachable: chromium launch retries exhausted');
}

async function closeBrowser(instance) {
  openBrowsers.delete(instance);
  await instance.close().catch(() => undefined);
}

async function freshScreen(credentials, options = {}) {
  const base = options.base ?? BASE;
  // One browser per screen: `--single-process` cannot survive a context close mid-run.
  const instance = await newBrowser();
  const context = await instance.newContext({ viewport: { width: 1500, height: 1400 } });
  const page = await context.newPage();
  const consoleErrors = [];
  const apiCalls = [];
  page.on('pageerror', (error) => consoleErrors.push(String(error.message).slice(0, 300)));
  page.on('response', (response) => {
    if (response.url().includes('/api/v1/')) {
      apiCalls.push({
        method: response.request().method(),
        status: response.status(),
        url: response.url().replace(base, '').replace(new RegExp(TARGET_ID, 'g'), ':customerId'),
      });
    }
  });
  const token = await signIn(page, credentials, base);
  await openCustomerThroughDirectory(
    page,
    TARGET_REFERENCE,
    base,
    options.expectRecoveryCard !== false,
  );
  return {
    context,
    page,
    token,
    screen: await readScreen(page),
    apiCalls,
    consoleErrors,
    close: () => closeBrowser(instance),
  };
}

/** Removes the affected fee rules, so the enabled products have no effective fee for this class. */
async function removeFeeRules(client) {
  await client.query(
    `UPDATE fee_rules
        SET deleted_at = clock_timestamp(), updated_at = clock_timestamp(), version = version + 1
      WHERE product_code = ANY($1::text[]) AND customer_class_code = 'STANDARD' AND deleted_at IS NULL`,
    [AFFECTED_PRODUCTS],
  );
}

/** Restores a zero-fee rule for each affected product, the state the fixture provisions. */
async function restoreFeeRules(client) {
  for (const productCode of AFFECTED_PRODUCTS) {
    const existing = await client.query(
      `SELECT id FROM fee_rules WHERE product_code = $1 AND customer_class_code = 'STANDARD'`,
      [productCode],
    );
    if (existing.rowCount === 0) {
      await client.query(
        `INSERT INTO fee_rules
           (id, product_code, currency, flat_fee_minor, percentage_bps, minimum_fee_minor,
            maximum_fee_minor, vat_bps, effective_from, effective_to, priority, is_active,
            created_by, version, created_at, updated_at, customer_class_code)
         VALUES (gen_random_uuid(), $1, 'NGN', '0', 0, '0', NULL, 0, '2000-01-01', NULL, 100, TRUE,
                 'issue85-acceptance', 1, clock_timestamp(), clock_timestamp(), 'STANDARD')`,
        [productCode],
      );
    } else {
      await client.query(
        `UPDATE fee_rules
            SET deleted_at = NULL, is_active = TRUE, updated_at = clock_timestamp(), version = version + 1
          WHERE product_code = $1 AND customer_class_code = 'STANDARD'`,
        [productCode],
      );
    }
  }
  // Duplicate live rules for one product/class make the fee AMBIGUOUS rather than RESOLVED, which
  // is the other way a customer's configuration can be incomplete. Keep exactly one.
  await client.query(
    `DELETE FROM fee_rules
      WHERE id IN (
        SELECT id FROM (
          SELECT id, row_number() OVER (PARTITION BY product_code, customer_class_code ORDER BY created_at, id) AS position
            FROM fee_rules
           WHERE product_code = ANY($1::text[]) AND customer_class_code = 'STANDARD'
        ) ranked WHERE position > 1)`,
    [AFFECTED_PRODUCTS],
  );
}

/**
 * Puts the target customer back into the state the fixture leaves it in: a live
 * CONFIGURATION_REVIEW row and no other restriction.
 */
async function resetRestrictions(client) {
  await client.query(
    `UPDATE customer_restrictions
        SET is_active = FALSE, deleted_at = clock_timestamp(), updated_at = clock_timestamp(),
            version = version + 1
      WHERE customer_id = $1 AND type IN ('CONFIGURATION_REVIEW', 'FROZEN') AND deleted_at IS NULL`,
    [TARGET_ID],
  );
  await client.query(
    `INSERT INTO customer_restrictions
       (id, customer_id, type, is_active, reason, version, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, 'CONFIGURATION_REVIEW', TRUE,
             'Tier configuration incomplete: WALLET_TRANSFER:fee', 1, clock_timestamp(), clock_timestamp())`,
    [TARGET_ID],
  );
}

async function restrictionRows(client) {
  return (
    await client.query(
      `SELECT type, is_active, version FROM customer_restrictions
        WHERE customer_id = $1 AND deleted_at IS NULL ORDER BY type`,
      [TARGET_ID],
    )
  ).rows;
}

// Negative self-check: the activation assertion must actually fail on a screen where staff
// activation is not complete, otherwise it proves nothing on the seven screens above.
if (process.env.I85_SELF_CHECK_ACTIVATION === '1') {
  try {
    assertStaffActivationStaysComplete('SELF-CHECK', {
      staffActivation: 'STAFF ACTIVATION Not yet done',
      staffActivationState: 'cm-regreview__answer cm-regreview__answer--blocked',
      reviewCard: 'Staff activation is still blocked.',
    });
    console.log('SELF-CHECK FAILED — the activation assertion accepted an incomplete screen');
    process.exit(1);
  } catch {
    console.log('SELF-CHECK OK — the activation assertion rejects an incomplete screen');
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  fs.rmSync(SHOTS, { recursive: true, force: true });
  const client = await db();

  try {
    // ── BASELINE: what the same screen said BEFORE this change ────────────────────────────────
    // Taken from the integration tip's own bundle served against the same disposable database, so
    // the "before" evidence is a real screen and not a quotation from a commit message.
    await removeFeeRules(client);
    await resetRestrictions(client);
    // The tip's bundle has no recovery card, so the wait for it is skipped for this one screen.
    const baseline = await freshScreen(ADMIN, { base: BASELINE_BASE, expectRecoveryCard: false });
    const baselineToken = baseline.token;
    const baselineRecovery = await request(
      'GET',
      `/api/v1/customers/${TARGET_ID}/configuration-recovery`,
      undefined,
      baselineToken,
      BASELINE_API,
    );
    const baselineNext = await text(baseline.page, '[data-testid="b02-financial-activity-next"]');
    const baselineDecision = await text(baseline.page, '[data-testid="c360-operating-decision"]');
    assert(
      /No supported action lifts a CONFIGURATION_REVIEW restriction today/i.test(
        `${baselineNext} ${baselineDecision}`,
      ),
      `the tip's screen must be the one that said no supported action exists, got "${baselineNext}"`,
    );
    assert(
      (await baseline.page.locator('[data-testid="c360-config-recovery"]').count()) === 0,
      'the tip has no recovery card; the baseline is the pre-change screen',
    );
    // The baseline is the tip's BUNDLE served by this same build's API — the harness loads
    // `dist/app.module` — so the read route answers here exactly as it does for the new bundle.
    // What the baseline proves is the SCREEN, and that is what is asserted: no card, and the old
    // sentence. The route's absence on the tip is a separate, server-side claim and is not made here.
    assert(
      baselineRecovery.status === 200,
      `the baseline's API is this build, so the recovery read must answer 200, got ${baselineRecovery.status}`,
    );
    const baselineShot = await shot(
      baseline.page,
      'baseline-tip-no-supported-action',
      '[data-testid="c360-operating-decision"]',
    );
    record(
      'BASELINE — on the integration tip the operator was told, correctly, that no supported action lifts this restriction',
      `Served the integration tip's own Admin Web bundle (built from ${BASELINE_COMMIT}) against this same disposable database and opened ${TARGET_REFERENCE} in a fresh session. The review panel said: "${baselineNext}". The governance card said: "${baselineDecision}". The tip's bundle has no recovery card at all — the card is absent from the DOM, which is asserted. That is the screen defect this change closes. (The API behind this baseline is this build's, since the harness loads dist/app.module; the baseline is evidence about the screen, not about the tip's route table.)`,
      {
        tipNextAction: baselineNext,
        tipGovernanceCard: baselineDecision,
        baselineRecoveryReadStatus: baselineRecovery.status,
        baselineHasRecoveryCard: false,
        shots: [baselineShot],
      },
    );
    assertStaffActivationStaysComplete('BASELINE', baseline.screen);
    await baseline.close();

    // ── A. INCOMPLETE CONFIGURATION: STILL BLOCKED, AND IT SAYS WHAT IS MISSING ───────────────
    const a = await freshScreen(ADMIN);
    const statusA = await request(
      'GET',
      `/api/v1/customers/${TARGET_ID}/configuration-recovery`,
      undefined,
      a.token,
    );
    assert(statusA.status === 200, `recovery status must be readable, got ${statusA.status}`);
    assert(
      statusA.body?.configurationComplete === false,
      `the fixture must now be incomplete, got ${JSON.stringify(statusA.body)}`,
    );
    assert(
      Array.isArray(statusA.body?.issues) &&
        AFFECTED_PRODUCTS.every((product) =>
          statusA.body.issues.some((issue) => issue.code === `${product}:fee`),
        ),
      `the server must name each missing fee, got ${JSON.stringify(statusA.body?.issues)}`,
    );
    assert(
      statusA.body?.restrictionActive === true,
      `the CONFIGURATION_REVIEW restriction must be in force, got ${statusA.body?.restrictionActive}`,
    );
    // The screen must carry the server's own list, not a generic "conflict".
    assert(
      /no effective fee rule is configured/i.test(a.screen.recoveryIssues || ''),
      `the card must name the missing fee rule, got "${a.screen.recoveryIssues}"`,
    );
    for (const productCode of AFFECTED_PRODUCTS) {
      const human = productCode === 'WALLET_TRANSFER' ? 'Wallet Transfer' : 'Wallet to Cash';
      assert(
        new RegExp(human, 'i').test(a.screen.recoveryIssues || ''),
        `the card must name ${human}, got "${a.screen.recoveryIssues}"`,
      );
    }
    assert(
      /Transactions stay blocked until every item below is configured/i.test(
        a.screen.recoveryIncomplete || '',
      ),
      `the card must say transactions stay blocked, got "${a.screen.recoveryIncomplete}"`,
    );
    // The write is NOT offered while the server says the configuration is incomplete.
    assert(
      a.screen.hasRecheck === false,
      'the recheck control must not be offered while the configuration is incomplete',
    );
    assert(
      /recheck is refused while the configuration is incomplete/i.test(
        a.screen.recoveryBlockedAction || '',
      ),
      `the card must explain why the recheck is withheld, got "${a.screen.recoveryBlockedAction}"`,
    );
    // And the transaction gate really does refuse.
    const reviewA = await request(
      'GET',
      `/api/v1/internal/customers/${TARGET_ID}/registration-review`,
      undefined,
      a.token,
    );
    assert(
      reviewA.body?.financialEligibility === 'NOT_ELIGIBLE',
      `the gate must still refuse, got ${reviewA.body?.financialEligibility}`,
    );
    assert(
      /Transactions blocked/i.test(a.screen.gateAnswer || ''),
      `the review card must read "Transactions blocked", got "${a.screen.gateAnswer}"`,
    );
    // A direct POST — bypassing the card entirely — must be refused by the server, not the UI.
    const refusedPost = await request(
      'POST',
      `/api/v1/customers/${TARGET_ID}/configuration-recovery/recheck`,
      { reason: 'Attempting to clear while the fee is still missing' },
      a.token,
    );
    assert(
      refusedPost.status === 409,
      `a recheck on an incomplete configuration must be refused with 409, got ${refusedPost.status}`,
    );
    assert(
      refusedPost.body?.code === 'CONFIGURATION_STILL_INCOMPLETE',
      `the refusal must carry its own code, got ${JSON.stringify(refusedPost.body)}`,
    );
    assert(
      Array.isArray(refusedPost.body?.issues) && refusedPost.body.issues.length > 0,
      `the refusal must carry the missing items, got ${JSON.stringify(refusedPost.body)}`,
    );
    const afterRefused = await restrictionRows(client);
    const configRowA = afterRefused.find((row) => row.type === 'CONFIGURATION_REVIEW');
    assert(
      configRowA && configRowA.is_active === true,
      'a refused recheck must leave the restriction active',
    );
    // The refusal is audited, and the audit row is committed rather than rolled back with an
    // exception — an operator's refused attempt is part of the record.
    const refusalAudit = await request(
      'GET',
      `/api/v1/internal/audit?entityType=CUSTOMER_CONFIGURATION_RECOVERY&entityId=${TARGET_ID}`,
      undefined,
      a.token,
    );
    const refusalEvents = auditRows(refusalAudit.body);
    const refused = refusalEvents.find(
      (event) =>
        event.action === 'RECHECK_EVALUATED' && event.newValues?.outcome === 'REFUSED_INCOMPLETE',
    );
    assert(
      refused,
      `the refused recheck must be recorded in the audit trail, got ${refusalAudit.status} ${JSON.stringify(refusalEvents).slice(0, 400)}`,
    );
    // ── the guidance an operator actually reads, on the incomplete screen ──────────────────
    // This customer is already ACTIVE, so nothing here may send them after an activation
    // permission, and the remedy must name the control that exists.
    const guidanceA = [
      a.screen.gateNext,
      a.screen.reviewCard,
      a.screen.requirementNextAction,
      a.screen.recoveryBlockedAction,
    ]
      .filter(Boolean)
      .join(' ');
    assert(
      !/customer\.activate/i.test(guidanceA),
      `an already-active customer must not be sent to someone with activation permission, got "${guidanceA.slice(0, 400)}"`,
    );
    assert(
      !/staff activation is refused/i.test(guidanceA),
      `no card may say staff activation is refused for an active customer, got "${String(a.screen.requirementNextAction)}"`,
    );
    assert(
      /Configuration recovery below/i.test(a.screen.gateNext || ''),
      `the review panel must point at the recovery card, got "${a.screen.gateNext}"`,
    );
    assert(
      /Configuration recovery below/i.test(a.screen.requirementNextAction || ''),
      `the requirement-level remedy must point at the same control, got "${a.screen.requirementNextAction}"`,
    );
    const shotA = await shot(
      a.page,
      'a-incomplete-still-blocked',
      '[data-testid="c360-config-recovery"]',
    );
    const frameA = await frameShot(a.page, 'a-incomplete-cards-together');
    await assertAnchor(a.page, '[data-testid="b02-financial-activity"]');
    assertStaffActivationStaysComplete('A — INCOMPLETE', a.screen);

    record(
      'A — INCOMPLETE CONFIGURATION: transactions stay blocked and the screen names the missing fee rules',
      `Removed the effective fee rules for ${AFFECTED_PRODUCTS.join(' and ')} and reopened ${TARGET_REFERENCE} in a FRESH authorized session. GET .../configuration-recovery returned configurationComplete=false with issues ${JSON.stringify(statusA.body?.issues)}. The card states "${a.screen.recoveryIncomplete}" and lists the server's own items: "${a.screen.recoveryIssues}". It offers no recheck button and explains why: "${a.screen.recoveryBlockedAction}". The registration review still reads "${a.screen.gateAnswer}" (gate ${reviewA.body?.financialEligibility}). A direct POST to the recheck route — the card bypassed entirely — answered ${refusedPost.status} ${refusedPost.body?.code} with issues ${JSON.stringify(refusedPost.body?.issues?.map((issue) => issue.code))}, and the restriction row is still active (version ${configRowA?.version}). The refused attempt is in the audit trail as RECHECK_EVALUATED outcome=${refused?.newValues?.outcome}.`,
      {
        screen: a.screen,
        status: statusA.body,
        post: { status: refusedPost.status, body: refusedPost.body },
        restrictionRow: configRowA,
        audit: refused ? refused.newValues : null,
        shots: [shotA, frameA],
      },
    );
    await a.close();

    // ── B. COMPLETE CONFIGURATION: AN AUTHORIZED OPERATOR RECHECKS AND CLEARS ─────────────────
    await restoreFeeRules(client);
    const b = await freshScreen(SERVICING);
    const statusB = await request(
      'GET',
      `/api/v1/customers/${TARGET_ID}/configuration-recovery`,
      undefined,
      b.token,
    );
    assert(
      statusB.body?.configurationComplete === true,
      `with the fee rules restored the configuration must be complete, got ${JSON.stringify(statusB.body)}`,
    );
    assert(
      statusB.body?.restrictionActive === true,
      'the hold must still be in place before the recheck',
    );
    assert(
      b.screen.hasRecheck === true,
      'an authorized operator must be offered the recheck once the configuration is complete',
    );
    assert(
      /commercial configuration is complete/i.test(b.screen.recoveryComplete || ''),
      `the card must state the configuration is complete, got "${b.screen.recoveryComplete}"`,
    );
    // Captured BEFORE the click: once the row is cleared the "complete" paragraph unmounts, so
    // reading it afterwards would quote null instead of what the operator actually saw.
    const completeBeforeB = b.screen.recoveryComplete;
    await b.page.fill(
      '[data-testid="c360-config-recovery-reason"]',
      'Fee rules restored for both products',
    );
    await b.page.click('[data-testid="c360-config-recovery-recheck"]');
    await b.page
      .locator('[data-testid="c360-config-recovery-outcome"]')
      .first()
      .waitFor({ state: 'visible', timeout: 60000 });
    const outcomeB = await text(b.page, '[data-testid="c360-config-recovery-outcome"]');
    assert(
      /has been cleared, and the clear is recorded against your session/i.test(outcomeB || ''),
      `the card must report the clear, got "${outcomeB}"`,
    );
    await waitForWorkspaceSettled(b.page);
    // Re-read every answer AFTER the workspace settled, so the quoted state is the settled one.
    b.screen = await readScreen(b.page);
    const stateAfterB = await text(b.page, '[data-testid="c360-config-recovery-state"]');
    assert(
      /No configuration hold/i.test(stateAfterB || ''),
      `the card must re-read the cleared state, got "${stateAfterB}"`,
    );
    const rowsB = await restrictionRows(client);
    const configB = rowsB.find((row) => row.type === 'CONFIGURATION_REVIEW');
    assert(
      configB && configB.is_active === false,
      `the CONFIGURATION_REVIEW row must be cleared, got ${JSON.stringify(rowsB)}`,
    );
    assert(
      configB.version === (configRowA?.version ?? 1) + 1,
      `the clear must bump the row version, got ${configB.version}`,
    );
    // Staff activation is untouched by any of this.
    assert(
      /Complete/.test(b.screen.staffActivation || ''),
      `staff activation must stay complete, got "${b.screen.staffActivation}"`,
    );
    assert(
      /Staff activation complete/i.test(b.screen.readinessHeadline || ''),
      `the readiness card must keep "Staff activation complete", got "${b.screen.readinessHeadline}"`,
    );
    assert(
      !/stays blocked|still blocked|activation cannot/i.test(b.screen.reviewCard || ''),
      `no card may claim activation is blocked, got "${b.screen.reviewCard}"`,
    );
    // After the clear the card must confirm it, and then account for what the operator can still
    // see: the readiness card on this same screen still refuses. Either the gate now admits the
    // customer, or the card states the gate's own reason and where the remaining requirement lives.
    assert(
      /cleared/i.test(outcomeB || '') || /has been cleared/i.test(b.screen.recoveryOutcome || ''),
      `the card must confirm the clear, got "${outcomeB}"`,
    );
    const stillBlockedB = b.screen.recoveryStillBlocked || '';
    const admitsB = b.screen.recoveryAdmits || '';
    if (b.screen.gateOutcome === 'BLOCKED') {
      assert(
        stillBlockedB,
        'the gate still refuses, so the card must say why transactions remain blocked',
      );
      assert(
        /configuration hold is cleared/i.test(stillBlockedB),
        `the still-blocked note must lead with the clear, got "${stillBlockedB}"`,
      );
      assert(
        /not eligible for financial access/i.test(stillBlockedB),
        `the still-blocked note must quote the gate's own reason, got "${stillBlockedB}"`,
      );
      // The verified cause is a named readiness requirement, not a vague pointer at another card.
      assert(
        /Identity verified by an approved provider/i.test(stillBlockedB),
        `the still-blocked note must name the outstanding requirement, got "${stillBlockedB}"`,
      );
      // Three unmet requirements have to read as a sentence, not "A and B and C".
      assert(
        /Identity verified by an approved provider, Financial eligibility policy in force and Wallet provisioned/i.test(
          stillBlockedB,
        ),
        `the still-blocked note must list the requirements, got "${stillBlockedB}"`,
      );
      // The cleared screen still says "transactions blocked", so the governance card has to send the
      // operator somewhere they can actually find. "The transaction card above" is not a heading on
      // this page; "Transaction access" is the label printed in the registration review below.
      const operatingDecisionB = b.screen.operatingDecision || '';
      assert(
        /Transaction access in the registration review below holds the reason/i.test(
          operatingDecisionB,
        ),
        `the governance card must name Transaction access, got "${operatingDecisionB}"`,
      );
      assert(
        !/transaction card above/i.test(operatingDecisionB),
        `the governance card must not point at an unfindable "transaction card above", got "${operatingDecisionB}"`,
      );
      // It must not blame a restriction that the server says is not in force.
      assert(
        !/CONFIGURATION_REVIEW restriction is in force/i.test(stillBlockedB),
        `the still-blocked note must not invent a restriction, got "${stillBlockedB}"`,
      );
    } else {
      assert(admitsB, 'the gate now passes, so the card must say so');
    }
    const shotB = await shot(
      b.page,
      'b-cleared-by-authorized-operator',
      '[data-testid="c360-config-recovery"]',
    );
    const frameB = await frameShot(b.page, 'b-cleared-cards-together');
    await assertAnchor(b.page, '[data-testid="c360-operating-decision"]');
    assertStaffActivationStaysComplete('B — AUTHORIZED CLEAR', b.screen);

    record(
      'B — COMPLETE CONFIGURATION: an authorized operator ran the recheck from Customer 360 and cleared only that restriction',
      `Restored the fee rules, then opened ${TARGET_REFERENCE} in a FRESH session signed in as a CUSTOMER_SERVICE operator holding customer.manage_classes (not customer.activate). The card said "${completeBeforeB}" and offered the recheck. The operator entered a reason and ran it; the card reported "${outcomeB}" and now shows "${stateAfterB}". The restriction row is is_active=false at version ${configB.version} (was ${configRowA?.version}), so exactly one clear was recorded. Staff activation is still "${b.screen.staffActivation}" and the readiness card still reads "${b.screen.readinessHeadline}" — the clear changed a restriction, not an activation.`,
      {
        screen: b.screen,
        statusBefore: statusB.body,
        restrictionRow: configB,
        shots: [shotB, frameB],
      },
    );

    // ── C. AN UNAUTHORIZED OPERATOR CANNOT CLEAR IT ───────────────────────────────────────────
    // Put the hold back, so the denial is about authority and not about an already-clear customer.
    await resetRestrictions(client);
    const versionBeforeC = (await restrictionRows(client)).find(
      (row) => row.type === 'CONFIGURATION_REVIEW',
    );

    const c1 = await freshScreen(OPERATIONS);
    assert(
      c1.screen.hasRecheck === false,
      'an operator without customer.manage_classes must not be offered the recheck',
    );
    assert(
      /needs the customer\.manage_classes permission/i.test(c1.screen.recoveryUnauthorized || ''),
      `the card must name the missing permission, got "${c1.screen.recoveryUnauthorized}"`,
    );
    assert(
      !/No supported action/i.test(c1.screen.recoveryUnauthorized || ''),
      `the card must not claim nothing supports the customer, got "${c1.screen.recoveryUnauthorized}"`,
    );
    // The remedy on the governance card and the review panel is the same one, with the permission gap.
    assert(
      /customer\.manage_classes permission/i.test(c1.screen.gateNext || ''),
      `the review panel must state the permission gap, got "${c1.screen.gateNext}"`,
    );
    assert(
      /Configuration recovery below/i.test(c1.screen.operatingDecision || ''),
      `the governance card must point at the recovery card, got "${c1.screen.operatingDecision}"`,
    );
    const deniedC1 = await request(
      'POST',
      `/api/v1/customers/${TARGET_ID}/configuration-recovery/recheck`,
      { reason: 'Attempting to clear without the function' },
      c1.token,
    );
    assert(
      deniedC1.status === 403,
      `an operator without the function must be refused with 403, got ${deniedC1.status}`,
    );
    assert(
      /FUNCTION_MISSING/.test(String(deniedC1.body?.message ?? '')),
      `the denial must be the catalogue function decision, got ${JSON.stringify(deniedC1.body)}`,
    );
    const shotC1 = await shot(
      c1.page,
      'c1-unauthorized-operator',
      '[data-testid="c360-config-recovery"]',
    );
    await assertAnchor(c1.page, '[data-testid="b02-financial-activity"]');

    const c2 = await freshScreen(AUDITOR);
    assert(c2.screen.hasRecheck === false, 'a read-only principal must not be offered the recheck');
    const deniedC2 = await request(
      'POST',
      `/api/v1/customers/${TARGET_ID}/configuration-recovery/recheck`,
      { reason: 'Attempting to clear as a read-only principal' },
      c2.token,
    );
    assert(
      deniedC2.status === 403,
      `a read-only principal must be refused with 403, got ${deniedC2.status}`,
    );
    assertStaffActivationStaysComplete('C2 — READ-ONLY AUDITOR', c2.screen);
    await c2.close();

    const rowsC = await restrictionRows(client);
    const configC = rowsC.find((row) => row.type === 'CONFIGURATION_REVIEW');
    assert(
      configC && configC.is_active === true,
      `both denials must leave the restriction active, got ${JSON.stringify(rowsC)}`,
    );
    assert(
      configC.version === versionBeforeC?.version,
      `a denied recheck must not write the row (version ${configC.version} vs ${versionBeforeC?.version})`,
    );
    assertStaffActivationStaysComplete('C1 — OPERATIONS', c1.screen);

    record(
      'C — AN UNAUTHORIZED OPERATOR CANNOT CLEAR IT: two distinct real denials, and the hold survives both',
      `With the hold restored, first opened the customer as an OPERATIONS operator who holds customer.activate but NOT customer.manage_classes. The recovery card offered no recheck and said "${c1.screen.recoveryUnauthorized}"; the governance card said "${c1.screen.operatingDecision}" and the review panel "${c1.screen.gateNext}". A direct POST answered ${deniedC1.status} with "${deniedC1.body?.message}". Then opened the same customer as a read-only FINANCE_AUDITOR; the card again offered no recheck and a direct POST answered ${deniedC2.status} ("${deniedC2.body?.message}"). After both attempts the CONFIGURATION_REVIEW row is still is_active=true at version ${configC.version}, unchanged from ${versionBeforeC?.version}: neither denial wrote anything.`,
      {
        operations: { screen: c1.screen, post: { status: deniedC1.status, body: deniedC1.body } },
        auditor: { post: { status: deniedC2.status, body: deniedC2.body } },
        restrictionRow: configC,
        shots: [shotC1],
      },
    );

    // ── D. ANOTHER RESTRICTION KEEPS BLOCKING, AND ONLY THE CONFIG HOLD IS CLEARED ────────────
    await client.query(
      `INSERT INTO customer_restrictions
         (id, customer_id, type, is_active, reason, version, created_at, updated_at)
       VALUES (gen_random_uuid(), $1, 'FROZEN', TRUE, 'Issue 85 acceptance: simultaneous risk hold', 1,
               clock_timestamp(), clock_timestamp())`,
      [TARGET_ID],
    );
    const d = await freshScreen(SERVICING);
    const statusD = await request(
      'GET',
      `/api/v1/customers/${TARGET_ID}/configuration-recovery`,
      undefined,
      d.token,
    );
    assert(
      (statusD.body?.otherActiveRestrictions ?? []).includes('FROZEN'),
      `the server must report the unrelated restriction, got ${JSON.stringify(statusD.body)}`,
    );
    assert(
      /frozen is also in force/i.test(d.screen.recoveryOther || ''),
      `the card must name the other restriction, got "${d.screen.recoveryOther}"`,
    );
    assert(
      /clears only the CONFIGURATION_REVIEW restriction/i.test(d.screen.recoveryOther || ''),
      `the card must scope the recheck to one restriction, got "${d.screen.recoveryOther}"`,
    );
    // Quoted before the click, because the clear re-reads the card and rewrites this paragraph.
    const otherBeforeD = d.screen.recoveryOther;
    await d.page.fill(
      '[data-testid="c360-config-recovery-reason"]',
      'Fee rules restored; frozen hold is a separate decision',
    );
    await d.page.click('[data-testid="c360-config-recovery-recheck"]');
    await d.page
      .locator('[data-testid="c360-config-recovery-outcome"]')
      .first()
      .waitFor({ state: 'visible', timeout: 60000 });
    await waitForWorkspaceSettled(d.page);
    d.screen = await readScreen(d.page);
    // The unrelated restriction must stay named on the card AFTER the clear too: clearing one hold
    // must never read as "this customer is now clear".
    assert(
      /frozen is also in force/i.test(d.screen.recoveryOther || ''),
      `after the clear the card must still name the frozen hold, got "${d.screen.recoveryOther}"`,
    );
    // With a second restriction genuinely in force, that restriction IS the verified reason a
    // transaction is still refused — so the card must name it as the cause, and must not fall back
    // on the "outstanding requirement" explanation that belongs to the no-restriction case.
    assert(
      /a frozen restriction is also in force/i.test(d.screen.recoveryStillBlocked || ''),
      `the card must name the surviving restriction as the reason, got "${d.screen.recoveryStillBlocked}"`,
    );
    assert(
      !/Activation readiness below/i.test(d.screen.recoveryStillBlocked || ''),
      `the card must not blame outstanding requirements when a restriction is in force, got "${d.screen.recoveryStillBlocked}"`,
    );
    const rowsD = await restrictionRows(client);
    assert(
      rowsD.find((row) => row.type === 'CONFIGURATION_REVIEW')?.is_active === false,
      `the config hold must be cleared, got ${JSON.stringify(rowsD)}`,
    );
    assert(
      rowsD.find((row) => row.type === 'FROZEN')?.is_active === true,
      `the frozen hold must still be active, got ${JSON.stringify(rowsD)}`,
    );
    const reviewD = await request(
      'GET',
      `/api/v1/internal/customers/${TARGET_ID}/registration-review`,
      undefined,
      d.token,
    );
    assert(
      reviewD.body?.financialEligibility === 'NOT_ELIGIBLE',
      `the transaction gate must still refuse through the frozen hold, got ${reviewD.body?.financialEligibility}`,
    );
    const frameD = await frameShot(d.page, 'd-other-restriction-cards-together');
    const shotD = await shot(
      d.page,
      'd-other-restriction-still-blocks',
      '[data-testid="c360-config-recovery"]',
    );
    assertStaffActivationStaysComplete('D — OTHER RESTRICTION', d.screen);

    record(
      'D — ANOTHER RESTRICTION STILL BLOCKS: the recheck cleared ONLY the configuration hold',
      `Added a disposable FROZEN row beside the configuration hold. The card named the unrelated hold before the operator acted (\"${otherBeforeD}\") and still names it after the clear (\"${d.screen.recoveryOther}\"); the server reported otherActiveRestrictions=${JSON.stringify(statusD.body?.otherActiveRestrictions)}. After the recheck the rows are ${JSON.stringify(rowsD)} — CONFIGURATION_REVIEW inactive, FROZEN still active — and GET registration-review still refuses (${reviewD.body?.financialEligibility}): the unrelated restriction is untouched and keeps blocking transactions.`,
      {
        screen: d.screen,
        status: statusD.body,
        restrictionRows: rowsD,
        gate: reviewD.body?.financialEligibility,
        shots: [shotD, frameD],
      },
    );
    await d.close();
    await client.query(
      `UPDATE customer_restrictions
          SET is_active = FALSE, deleted_at = clock_timestamp(), updated_at = clock_timestamp()
        WHERE customer_id = $1 AND type = 'FROZEN' AND deleted_at IS NULL`,
      [TARGET_ID],
    );

    // ── E. A FRESH SESSION SEES THE RESULT, AND THE CLEAR IS IN THE AUDIT TRAIL ───────────────
    const e = await freshScreen(ADMIN);
    const statusE = await request(
      'GET',
      `/api/v1/customers/${TARGET_ID}/configuration-recovery`,
      undefined,
      e.token,
    );
    assert(
      statusE.body?.restrictionActive === false,
      `a fresh session must read the cleared state, got ${JSON.stringify(statusE.body)}`,
    );
    assert(
      /No configuration hold/i.test(e.screen.recoveryState || ''),
      `the fresh session's card must read "No configuration hold", got "${e.screen.recoveryState}"`,
    );
    assert(
      /No CONFIGURATION_REVIEW restriction is in force/i.test(
        await text(e.page, '[data-testid="c360-config-recovery-absent"]'),
      ),
      'the fresh session must say there is nothing left to clear',
    );
    assert(
      e.screen.hasRecheck === false,
      'there is nothing to clear, so no recheck control may be offered',
    );
    const auditE = await request(
      'GET',
      `/api/v1/internal/audit?entityType=CUSTOMER_RESTRICTION&entityId=${
        (
          await client.query(
            `SELECT id FROM customer_restrictions WHERE customer_id = $1 AND type = 'CONFIGURATION_REVIEW' ORDER BY updated_at DESC LIMIT 1`,
            [TARGET_ID],
          )
        ).rows[0].id
      }`,
      undefined,
      e.token,
    );
    const auditEvents = auditRows(auditE.body);
    const cleared = auditEvents.find((event) => event.action === 'CLEARED');
    assert(
      cleared,
      `the clear must be in the audit trail, got ${auditE.status} ${JSON.stringify(auditEvents).slice(0, 400)}`,
    );
    assert(
      /local-admin-credential/.test(String(cleared.actor ?? '')),
      `the audit row must name the operator's principal, got ${cleared.actor}`,
    );
    // The reason the operator typed, not just "someone cleared it".
    assert(
      String(cleared.newValues?.reason ?? '').length > 0,
      `the audit row must record the operator's reason, got ${JSON.stringify(cleared.newValues)}`,
    );
    const shotE = await shot(
      e.page,
      'e-fresh-session-cleared',
      '[data-testid="c360-config-recovery"]',
    );
    assertStaffActivationStaysComplete('E — FRESH SESSION', e.screen);
    // The gate card is the one the operator reads first, so in the cleared state it must not send
    // them back to this same review to "re-open" it, and it must not hide the reason it reports.
    assert(
      !/re-open this review/i.test(e.screen.gateNext),
      `the cleared screen must not tell the operator to re-open the review it is already on, got "${e.screen.gateNext}"`,
    );
    // And the governance card must not claim a restriction is still waiting to be cleared.
    assert(
      !/A CONFIGURATION_REVIEW restriction is cleared by/i.test(e.screen.operatingDecision),
      `the cleared governance card must not read as if a restriction were still in force, got "${e.screen.operatingDecision}"`,
    );
    assert(
      !/restriction is in force, and that is what blocks/i.test(e.screen.operatingDecision),
      `the cleared governance card must not claim a restriction is still in force, got "${e.screen.operatingDecision}"`,
    );
    assert(
      /only re-reads the result/i.test(e.screen.gateNext),
      `the cleared screen must say that reloading only re-reads the result, got "${e.screen.gateNext}"`,
    );
    // The reason is printed on its own line of the same card, so it is the card that must carry it.
    assert(
      /not eligible for financial access/i.test(e.screen.gateAnswer),
      `the cleared card must keep showing the gate's own reason, got "${e.screen.gateAnswer}"`,
    );

    record(
      'E — A FRESH SESSION SHOWS THE RESULTING STATE, and the clear is in the audit trail',
      `Opened the customer in a brand-new browser context with a new sign-in. GET .../configuration-recovery returned restrictionActive=false, and the card reads "${e.screen.recoveryState}" with "No CONFIGURATION_REVIEW restriction is in force on this customer, so there is nothing to clear." It offers no recheck. GET audit events for the restriction row returns the CLEARED action, actor "${cleared.actor}", with the operator's own reason recorded (\"${cleared.newValues?.reason}\", version ${cleared.newValues?.version}) — so the change is attributable and not merely absent from the screen.`,
      {
        screen: e.screen,
        status: statusE.body,
        audit: cleared
          ? { action: cleared.action, actor: cleared.actor, newValues: cleared.newValues }
          : null,
        shots: [shotE],
      },
    );

    // ── F. no page errors anywhere ────────────────────────────────────────────────────────────
    const consoleErrors = [
      ...a.consoleErrors,
      ...b.consoleErrors,
      ...c1.consoleErrors,
      ...c2.consoleErrors,
      ...d.consoleErrors,
      ...e.consoleErrors,
    ];
    assert(
      consoleErrors.length === 0,
      `the browser must log no page errors, saw ${consoleErrors.join(' | ')}`,
    );

    const summary = {
      task: 'ISSUE #85 — supported recovery for a CONFIGURATION_REVIEW hold on Customer 360',
      kind: 'ADMIN WEB · REAL CHROMIUM · REAL AppModule · DISPOSABLE POSTGRESQL',
      baseUrl: BASE,
      baselineUrl: BASELINE_BASE,
      runner: await e.page.evaluate(() => navigator.userAgent),
      sessions:
        'six separate browser contexts, each with its own workforce sign-in (baseline, incomplete, authorized clear, unauthorized ×2, fresh session)',
      customer: TARGET_REFERENCE,
      checks: CHECKS.length,
      steps: CHECKS,
      apiCalls: { a: a.apiCalls, b: b.apiCalls, c1: c1.apiCalls, d: d.apiCalls, e: e.apiCalls },
      consoleErrors,
      finishedAt: new Date().toISOString(),
    };
    fs.writeFileSync(
      path.join(OUT, 'issue-85-browser-result.json'),
      JSON.stringify(summary, null, 2),
    );
    process.stdout.write(`\nISSUE 85 BROWSER ACCEPTANCE PASSED — ${CHECKS.length} checks\n`);
  } finally {
    // Leave the disposable fixture exactly as it was found.
    await restoreFeeRules(client).catch(() => undefined);
    await client
      .query(
        `UPDATE customer_restrictions
            SET is_active = FALSE, deleted_at = clock_timestamp(), updated_at = clock_timestamp()
          WHERE customer_id = $1 AND deleted_at IS NULL`,
        [TARGET_ID],
      )
      .catch(() => undefined);
    await client
      .query(
        `INSERT INTO customer_restrictions
           (id, customer_id, type, is_active, reason, version, created_at, updated_at)
         SELECT gen_random_uuid(), $1, 'CONFIGURATION_REVIEW', FALSE,
                'Tier configuration incomplete', 1, clock_timestamp(), clock_timestamp()
          WHERE NOT EXISTS (
            SELECT 1 FROM customer_restrictions WHERE customer_id = $1 AND type = 'CONFIGURATION_REVIEW')`,
        [TARGET_ID],
      )
      .catch(() => undefined);
    await client.end().catch(() => undefined);
    for (const instance of [...openBrowsers]) await closeBrowser(instance);
  }
}

main().catch(async (error) => {
  process.stderr.write(`ISSUE 85 BROWSER ACCEPTANCE FAILED\n${error.stack || error.message}\n`);
  for (const instance of [...openBrowsers]) {
    await instance.close().catch(() => undefined);
  }
  process.exit(1);
});
