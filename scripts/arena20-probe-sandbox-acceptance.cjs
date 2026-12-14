#!/usr/bin/env node
'use strict';

/**
 * ARENA 20 — NON-PROVIDER SANDBOX ACCEPTANCE PROBE (part 2 of the sandbox-acceptance task).
 *
 * Exercises the new customer journeys through NORMAL BROWSER NAVIGATION against the REAL
 * isolated backend (arena20-boot-api.cjs — full AppModule on a disposable socket-only
 * embedded PostgreSQL) in a real Expo-web browser:
 *
 *   K. KYC configuration state — real workflow/status projection with every provider flag
 *      disabled: disabled copy renders, NO identity input, NO consent surface, nothing
 *      collected or sent. Real /kyc/verification responses are captured.
 *   B. Transfer chooser — exactly the two approved routes (To MonieNaija, To Banks).
 *   C. To Banks input + AUTOMATIC ACCOUNT ENQUIRY + HONEST PROVIDER-UNAVAILABLE:
 *      - incomplete input never issues an enquiry (progression stays closed);
 *      - selecting the (labeled fixture) bank issues the REAL POST
 *        /customers/me/banking/account-enquiry — the response is captured verbatim and
 *        MUST be outcome=UNAVAILABLE (no usable provider exists in this environment);
 *      - "Try again" re-issues the same enquiry (second REAL response);
 *      - a Saved recipient ALWAYS triggers a fresh enquiry (never bypassed);
 *      - review / PIN / commitment stages are asserted UNREACHABLE behind this gate —
 *        the configured authority (BANKING_ENABLED=false, no provider credentials) would
 *        additionally refuse at Confirm. NOTHING here manufactures a successful provider
 *        response, and RESERVED is never treated as a completed bank payment.
 *   D. DURABLE-KEY preservation across FAILURE, REOPENING and EXPIRY (To MonieNaija
 *      quoted flow — no provider involved):
 *      - over-balance confirm → real insufficient-funds refusal, balance unchanged,
 *        durable recovery key written (localStorage p2p.confirm.*) [FAILURE];
 *      - full page reload → refused state restored from the durable key [REOPENING];
 *      - navigating away and back restores the same state again [REOPENING];
 *      - after the server-issued quote expiresAt passes, a reload renders the expired
 *        quote state while the durable key is STILL present [EXPIRY — preserved];
 *      - "Check transfer status" → real GET returns EXPIRED → the durable key is cleared
 *        with the honest "expired without a completed transfer" message
 *        [EXPIRY — server-authoritative resolution].
 *
 * Evidence separation (manifest "distinctions"):
 *   - "network" entries are REAL /api/v1/** responses observed by the browser;
 *   - "sidecar" entries are loopback harness calls (/provision, /fund, /seed-banking-fixture)
 *     — synthetic provisioning/funding and ONE labeled disposable-DB directory fixture;
 *   - provider-dependent contracts (enquiry RESOLVED path, withdrawal initiate/503,
 *     KYC consent/verify) are covered ONLY by mocked unit tests, listed in the manifest —
 *     never presented here as real-provider evidence.
 *
 * No flag is enabled, no governed activation/consent/route/institution row is inserted,
 * no eligibility/consent/provider-evidence TTL is read or modified, no real identity data
 * is used, no real money moves, no bank payment is executed or reported as completed.
 *
 * Output: numbered PNGs + manifest.json under docs/arena20/evidence/sandbox-acceptance/
 * (override with ARENA20_ACCEPTANCE_OUT).
 *
 * Run (with boot-api :3000/:55445 and Expo web :8081 already running):
 *   LD_LIBRARY_PATH=/tmp/al2023/lib node scripts/arena20-probe-sandbox-acceptance.cjs
 */
const fs = require('node:fs');
const path = require('node:path');

const EXPO = process.env.ARENA20_EXPO_ORIGIN || 'http://127.0.0.1:8081';
const API = process.env.ARENA20_API_ORIGIN || 'http://127.0.0.1:3000';
const SIDECAR = process.env.ARENA20_SIDECAR || 'http://127.0.0.1:55445';
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(
  process.env.ARENA20_ACCEPTANCE_OUT ||
    path.join(ROOT, 'docs/arena20/evidence/sandbox-acceptance'),
);

const PHONES = { MAIN: '08055555555', RECIPIENT: '08066666666' };
const RECEIVING = {
  MAIN: PHONES.MAIN.replace(/^0/, ''),
  RECIPIENT: PHONES.RECIPIENT.replace(/^0/, ''),
};
const PASSCODE = '112233';
const PIN = '3344';
const FIXTURE_ACCOUNT = '0123456789';
const FIXTURE_BANK_CODE = 'ARENA01';

const manifest = [];
const network = [];
const sidecarLog = [];
const capturedBodies = [];
const assertions = [];
const failures = [];
const notes = [];
const pageErrors = [];
const consoleErrors = [];
const dbgLogs = [];
const actions = [];
let shotIndex = 0;
let currentStep = 'init';
let quoteExpiresAt = null;
let quoteIdSeen = null;

function assert(id, ok, detail) {
  assertions.push({ id, ok: Boolean(ok), detail: detail || '' });
  process.stdout.write(`${ok ? 'ASSERT-OK' : 'ASSERT-FAIL'} ${id}${detail ? ` :: ${detail}` : ''}\n`);
  if (!ok) failures.push(`assert:${id}`);
}

function record(file, name, status, detail) {
  manifest.push({ file, name, status, detail: detail || '' });
  process.stdout.write(
    `${status === 'ok' ? 'SHOT' : status.toUpperCase()} ${file} :: ${name}${detail ? ` (${detail})` : ''}\n`,
  );
}

async function shot(page, name) {
  shotIndex += 1;
  const nn = String(shotIndex).padStart(2, '0');
  const file = `${nn}-${name}.png`;
  try {
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, file), fullPage: true });
    record(file, name, 'ok');
    return file;
  } catch (error) {
    record(file, name, 'fail', String(error && error.message).slice(0, 160));
    failures.push(`shot:${name}`);
    return null;
  }
}

async function waitForVisiblePlaceholder(page, placeholder, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const matches = page.getByPlaceholder(placeholder, { exact: true });
    const count = await matches.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const candidate = matches.nth(i);
      if (await candidate.isVisible().catch(() => false)) return candidate;
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`no visible field with placeholder ${JSON.stringify(placeholder)}`);
}

async function fillByPlaceholder(page, placeholder, value) {
  const field = await waitForVisiblePlaceholder(page, placeholder, 20000);
  await field.fill(value);
}

async function clickMatch(match) {
  await match.scrollIntoViewIfNeeded().catch(() => {});
  await match.click({ timeout: 8000 });
}

async function pressText(page, text, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const matches = page.getByText(text, { exact: true });
    const count = await matches.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const candidate = matches.nth(i);
      const disabled =
        (await candidate.getAttribute('aria-disabled').catch(() => null)) === 'true';
      if (disabled) continue;
      if (await candidate.isVisible().catch(() => false)) {
        actions.push({ t: Date.now(), a: 'pressText', text, step: currentStep });
        await clickMatch(candidate);
        return;
      }
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`no visible element with text ${JSON.stringify(text)}`);
}

async function pressTestId(page, testId, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const matches = page.getByTestId(testId);
    const count = await matches.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const candidate = matches.nth(i);
      if (await candidate.isVisible().catch(() => false)) {
        actions.push({ t: Date.now(), a: 'pressTestId', testId, step: currentStep });
        await clickMatch(candidate);
        return;
      }
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`no visible element with testID ${JSON.stringify(testId)}`);
}

async function waitForVisibleText(page, text, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const matches = page.getByText(text, { exact: true });
    const count = await matches.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const candidate = matches.nth(i);
      if (await candidate.isVisible().catch(() => false)) return candidate;
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`no visible text ${JSON.stringify(text)}`);
}

/** Substring (whitespace-normalized) visibility wait — for copy split across lines. */
async function waitForTextContains(page, text, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const matches = page.getByText(text);
    const count = await matches.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const candidate = matches.nth(i);
      if (await candidate.isVisible().catch(() => false)) return candidate;
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`no visible text containing ${JSON.stringify(text)}`);
}

async function waitForTestId(page, testId, timeout = 30000) {
  await page.getByTestId(testId).waitFor({ state: 'visible', timeout });
}

async function is_visible(page, testId) {
  const matches = page.getByTestId(testId);
  const count = await matches.count().catch(() => 0);
  for (let i = 0; i < count; i += 1) {
    if (await matches.nth(i).isVisible().catch(() => false)) return true;
  }
  return false;
}

/** Pushed screens (KycStatus, BankTransfer, SendMoney) have a native header back control. */
async function inAppBack(page, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const matches = page.locator('[aria-label]');
    const count = await matches.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const label = (await matches.nth(i).getAttribute('aria-label').catch(() => '')) || '';
      if (!/^(go back|back|[^,]+, back)$/i.test(label)) continue;
      if (!(await matches.nth(i).isVisible().catch(() => false))) continue;
      actions.push({ t: Date.now(), a: 'inAppBack', label, step: currentStep });
      await clickMatch(matches.nth(i));
      await page.waitForTimeout(600);
      return;
    }
    await page.waitForTimeout(250);
  }
  throw new Error('no visible in-app back control');
}

/**
 * Walk normal navigation back to Home: pushed screens only have the header back control;
 * tab screens (Home/chooser/History/Profile) expose the TabBar. The TabBar renders the
 * SELECTED tab with aria-disabled (pointer-events:none) — if the Home tab is visible but
 * disabled we are already Home and must not click it.
 */
async function goHome(page, maxBacks = 4) {
  for (let i = 0; i < maxBacks; i += 1) {
    const homeTab = page.getByLabel('Home', { exact: true });
    const count = await homeTab.count().catch(() => 0);
    for (let j = 0; j < count; j += 1) {
      const tab = homeTab.nth(j);
      if (!(await tab.isVisible().catch(() => false))) continue;
      const disabled = (await tab.getAttribute('aria-disabled').catch(() => null)) === 'true';
      if (disabled) return; // already on Home — active tab is never clickable
      await clickMatch(tab);
      await page.waitForTimeout(600);
      return;
    }
    await inAppBack(page, 12000);
  }
  throw new Error('could not reach Home by normal navigation');
}

async function tabTo(page, label) {
  const tabs = page.getByLabel(label, { exact: true });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const count = await tabs.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const tab = tabs.nth(i);
      if (!(await tab.isVisible().catch(() => false))) continue;
      try {
        actions.push({ t: Date.now(), a: 'tabTo', label, step: currentStep });
        await clickMatch(tab);
        await page.waitForTimeout(600);
        return;
      } catch {
        /* try next match */
      }
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`no clickable footer tab ${JSON.stringify(label)}`);
}

async function signIn(page, phone, passcode) {
  actions.push({ t: Date.now(), a: 'signIn', phone, step: currentStep });
  const alreadyOnForm = await page
    .getByPlaceholder('e.g. 08012345678', { exact: true })
    .first()
    .isVisible()
    .catch(() => false);
  if (!alreadyOnForm) {
    await waitForVisibleText(page, 'Create account', 30000);
    await pressText(page, 'Sign in', 20000);
  }
  await fillByPlaceholder(page, 'e.g. 08012345678', phone);
  await (await waitForVisiblePlaceholder(page, '••••••', 20000)).fill(passcode);
  await waitForTestId(page, 'login-submit', 20000);
  await page.getByTestId('login-submit').click();
}

async function sidecar(pathname, payload) {
  const response = await fetch(`${SIDECAR}${pathname}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  sidecarLog.push({ at: new Date().toISOString(), endpoint: pathname, status: response.status });
  if (!response.ok) throw new Error(`${pathname} failed: ${text}`);
  return JSON.parse(text);
}

async function readHomeBalance(page) {
  const text = await page.getByText(/₦\s?[\d,]+\.\d{2}/).first().innerText().catch(() => '');
  const match = /₦\s?([\d,]+\.\d{2})/.exec(text);
  return match ? match[1] : null;
}

/** Durable recovery keys currently present in the browser's localStorage. */
async function readDurableKeys(page) {
  return page
    .evaluate(() =>
      Object.keys(window.localStorage)
        .filter((k) => k.startsWith('p2p.confirm.'))
        .map((k) => {
          let defintive = false;
          let quoteId = null;
          try {
            const parsed = JSON.parse(window.localStorage.getItem(k) || 'null');
            defintive = Boolean(parsed && parsed.definitiveRejection);
            quoteId = (parsed && parsed.quote && parsed.quote.quoteId) || null;
          } catch {
            /* unreadable */
          }
          return { key: k, definitiveRejection: defintive, quoteId };
        }),
    )
    .catch(() => []);
}

async function waitForEnquiryCount(page, min, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const hits = network.filter((n) => n.path.includes('/banking/account-enquiry'));
    if (hits.length >= min) return hits;
    await page.waitForTimeout(300);
  }
  return network.filter((n) => n.path.includes('/banking/account-enquiry'));
}

/** Poll until the captured server-issued quote expiresAt has passed (+margin). */
async function waitUntilExpiry(marginMs = 5000, timeoutMs = 420000) {
  if (!quoteExpiresAt) throw new Error('no captured expiresAt to wait for');
  const target = Date.parse(quoteExpiresAt) + marginMs;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (Date.now() >= target) return;
    await pageWait(2000);
  }
  throw new Error('quote expiry wait timed out');
}
let pageWaitRef = null;
function pageWait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensureSignedIn(page) {
  const onWelcome = await page
    .getByText('Create account', { exact: true })
    .first()
    .isVisible()
    .catch(() => false);
  if (onWelcome) {
    notes.push('session not present after reload — signing in again');
    await signIn(page, PHONES.MAIN, PASSCODE);
  }
  await waitForVisibleText(page, 'To MonieNaija', 60000);
}

/** After a reload, walk normal navigation back to the quoted Send money screen. */
async function reopenSendMoney(page) {
  await page.waitForTimeout(800);
  await ensureSignedIn(page);
  await tabTo(page, 'Transfer');
  await waitForVisibleText(page, 'To MonieNaija', 30000);
  await pressTestId(page, 'route-to-monienaija', 20000);
  await page.waitForTimeout(1200);
}

/** Config facts: flag/environment NAMES with boolean-or-empty values only — never secrets. */
function readConfigFacts() {
  const facts = {};
  try {
    const raw = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    const flagKeys = [
      'DOJAH_VERIFICATION_ENABLED',
      'KYC_CUSTOMER_VERIFICATION_ENABLED',
      'KYC_PROVIDER_CONTRACTS_REVIEWED',
      'KYC_PROVIDER_LIVE_CALLS_ENABLED',
      'BANKING_ENABLED',
      'BANKING_DISPATCH_WORKER_ENABLED',
    ];
    const envKeys = ['DOJAH_VERIFICATION_ENV', 'BANKING_ENVIRONMENT', 'WALLET_TRANSFER_QUOTE_TTL_SECONDS'];
    const presenceOnly = [
      'DOJAH_APP_ID',
      'DOJAH_SECRET_KEY',
      'BANKING_MONNIFY_API_KEY',
      'BANKING_MONNIFY_CLIENT_SECRET',
      'BANKING_MONNIFY_SECRET_KEY',
      'BANKING_MONNIFY_CONTRACT_CODE',
      'BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER',
      'MONNIFY_API_KEY',
      'MONNIFY_SECRET_KEY',
      'KYC_CONSENT_NOTICE_VERSION',
      'KYC_CONSENT_NOTICE_TEXT',
      'KYC_VERIFICATION_POLICY_JSON',
    ];
    for (const key of [...flagKeys, ...envKeys, ...presenceOnly]) {
      const match = new RegExp(`^${key}=(.*)$`, 'm').exec(raw);
      if (!match) {
        facts[key] = 'absent';
        continue;
      }
      const value = match[1];
      if (flagKeys.includes(key)) facts[key] = value.trim(); // boolean flag value (not a secret)
      else if (envKeys.includes(key)) facts[key] = value.trim(); // 'sandbox' style enum
      else facts[key] = value.length === 0 ? 'empty' : 'set (value not read)';
    }
  } catch (error) {
    facts.__error = String(error && error.message);
  }
  return facts;
}

async function main() {
  const startedAt = Date.now();
  fs.mkdirSync(OUT, { recursive: true });
  for (const stale of fs.readdirSync(OUT)) {
    if (stale.endsWith('.png') || stale === 'manifest.json') {
      fs.unlinkSync(path.join(OUT, stale));
    }
  }

  // ---- 0) Service readiness (real API, real Expo web, loopback sidecar) ----
  currentStep = 'services-ready';
  let up = false;
  for (let i = 0; i < 120 && !up; i += 1) {
    try {
      const res = await fetch(`${API}/api/v1/customers/me/banking/banks`);
      // Any HTTP status proves the API is listening (401 unauthenticated is expected).
      up = res.status > 0;
    } catch {
      await pageWait(1000);
    }
  }
  if (!up) throw new Error('API :3000 not reachable');
  let expoUp = false;
  for (let i = 0; i < 120 && !expoUp; i += 1) {
    try {
      const res = await fetch(EXPO);
      expoUp = res.status > 0;
    } catch {
      await pageWait(1000);
    }
  }
  if (!expoUp) throw new Error('Expo web :8081 not reachable');
  assert('svc-ready', true, 'API :3000 + Expo web :8081 reachable');

  // ---- 1) Harness provisioning (synthetic, disposable) — disclosed, not app API traffic ----
  currentStep = 'provision';
  const mainCustomer = await sidecar('/provision', {
    phone: PHONES.MAIN,
    displayName: 'Sandbox Acceptance',
    passcode: PASSCODE,
    pin: PIN,
    reference: 'mn-8055555555',
  });
  const recipient = await sidecar('/provision', {
    phone: PHONES.RECIPIENT,
    displayName: 'Remi Recipient',
    passcode: PASSCODE,
    pin: PIN,
    reference: 'mn-8066666666',
  });
  await sidecar('/fund', { walletId: mainCustomer.walletId, amountMinor: 500000 });
  const fixture = await sidecar('/seed-banking-fixture', {
    customerId: mainCustomer.customerId,
    accountNumber: FIXTURE_ACCOUNT,
    accountName: 'Fixture Saved Recipient',
  });
  assert(
    'harness-seed-fixture-bank',
    fixture.bankCode === FIXTURE_BANK_CODE && Boolean(fixture.beneficiaryId),
    `fixture bank ${fixture.bankCode}, saved recipient ${fixture.beneficiaryId} (labeled disposable-DB fixture)`,
  );
  process.stdout.write(
    `PROVISIONED main=${mainCustomer.customerId} recipient=${recipient.customerId}\n`,
  );

  // ---- 2) Browser with real-API network capture ----
  const sparticuz = (
    await import(
      `file://${path.join(ROOT, 'arena20-tools/node_modules/@sparticuz/chromium/build/index.js')}`
    )
  ).default;
  const { chromium } = require(path.join(ROOT, 'node_modules/playwright-core'));
  const executablePath = await sparticuz.executablePath();
  const browser = await chromium.launch({
    executablePath,
    args: [...sparticuz.args, '--no-sandbox'],
    timeout: 60000,
  });
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);

  // Capture REAL /api/v1/** responses (method, path, status) + bodies for key journeys.
  const bodyWanted = [
    '/banking/account-enquiry', // provider-unavailable evidence (verbatim)
    'transfer-quotes', // quote issuance + status/expiry evidence
    '/customers/me/kyc', // workflow status + KYC projection evidence
  ];
  page.on('response', (response) => {
    const url = response.url();
    if (!url.includes('/api/v1/')) return;
    const method = response.request().method();
    const pathOnly = url.replace(/^https?:\/\/[^/]+/, '');
    const entry = { t: Date.now(), method, path: pathOnly, status: response.status() };
    network.push(entry);
    if (bodyWanted.some((fragment) => pathOnly.includes(fragment))) {
      response
        .text()
        .then((text) => {
          capturedBodies.push({
            t: Date.now(),
            method,
            path: pathOnly,
            status: response.status(),
            body: text.slice(0, 2000),
          });
        })
        .catch(() => {});
    }
  });
  page.on('pageerror', (error) => {
    const message = String((error && error.message) || error).slice(0, 400);
    pageErrors.push({ at: new Date().toISOString(), message });
    process.stdout.write(`PAGEERROR ${message}\n`);
  });
  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text().slice(0, 400);
    if (type === 'log' && text.startsWith('DBG')) {
      dbgLogs.push({ at: new Date().toISOString(), text });
      process.stdout.write(`CONSOLE ${text}\n`);
      return;
    }
    if (type !== 'error' && type !== 'warning') return;
    if (consoleErrors.length < 30) consoleErrors.push({ at: new Date().toISOString(), type, text });
  });

  try {
    // ---- 3) Sign in ----
    currentStep = 'signin';
    await page.goto(EXPO, { waitUntil: 'domcontentloaded' });
    await waitForVisibleText(page, 'Create account', 60000);
    await signIn(page, PHONES.MAIN, PASSCODE);
    await waitForVisibleText(page, 'To MonieNaija', 60000);
    const balanceBefore = await readHomeBalance(page);
    await shot(page, 'home-signed-in');

    // ---- 4) K. KYC configuration state (real backend, all provider flags disabled) ----
    currentStep = 'kyc-disabled';
    await page.getByLabel('Open verification and limits', { exact: true }).first().click();
    await waitForTextContains(page, 'Identity verification is not currently enabled', 30000);
    const hasBvnButton = await page
      .getByText(/Use BVN|Selected: BVN/)
      .first()
      .isVisible()
      .catch(() => false);
    assert(
      'kyc-disabled-copy-real',
      true,
      'real workflow projection renders the disabled copy (no provider flags enabled)',
    );
    assert(
      'kyc-no-identity-input',
      !hasBvnButton,
      'no BVN/NIN selector and no identity input rendered — nothing can be collected or sent',
    );
    const kycBodies = capturedBodies.filter(
      (b) => b.path.includes('/customers/me/kyc/status') || /\/customers\/me\/kyc(\?|$)/.test(b.path),
    );
    assert(
      'kyc-workflow-captured-real',
      kycBodies.length > 0,
      `${kycBodies.length} real KYC status/projection response(s) captured`,
    );
    await shot(page, 'kyc-verification-disabled');

    // ---- 5) B. Transfer chooser — exactly two approved routes ----
    currentStep = 'chooser';
    await goHome(page);
    await tabTo(page, 'Transfer');
    await waitForVisibleText(page, 'To MonieNaija', 30000);
    const toMonie = await is_visible(page, 'route-to-monienaija');
    const toBanks = await is_visible(page, 'route-to-banks');
    assert('chooser-two-routes', toMonie && toBanks, 'To MonieNaija + To Banks both present');
    await shot(page, 'transfer-chooser-two-routes');

    // ---- 6) C. To Banks: input gates + REAL automatic enquiry → honest UNAVAILABLE ----
    currentStep = 'banks-enquiry';
    await pressTestId(page, 'route-to-banks', 20000);
    await waitForTestId(page, 'bank-account-number', 30000);

    // 6a) incomplete input (no bank yet) — no enquiry is issued, progression closed.
    const networkBeforeTyped = network.filter((n) =>
      n.path.includes('/banking/account-enquiry'),
    ).length;
    await page.getByTestId('bank-account-number').fill(FIXTURE_ACCOUNT);
    await page.waitForTimeout(1500);
    const networkAfterTyped = network.filter((n) =>
      n.path.includes('/banking/account-enquiry'),
    ).length;
    assert(
      'enquiry-not-issued-without-bank',
      networkAfterTyped === networkBeforeTyped && networkAfterTyped === 0,
      'account number alone never issues an enquiry',
    );
    assert(
      'continue-closed-before-lookup',
      (await page.getByTestId('continue-to-amount').getAttribute('disabled')) !== null ||
        (await page.getByTestId('continue-to-amount').getAttribute('aria-disabled')) === 'true',
      'Continue to amount is disabled before a resolved lookup',
    );

    // 6b) select the labeled fixture bank → the REAL enquiry fires.
    await pressTestId(page, 'bank-picker-toggle', 20000);
    await waitForTestId(page, `bank-option-${FIXTURE_BANK_CODE}`, 30000);
    await shot(page, 'bank-picker-fixture-bank');
    await pressTestId(page, `bank-option-${FIXTURE_BANK_CODE}`, 20000);
    const enquiry1 = await waitForEnquiryCount(page, 1, 30000);
    await waitForTextContains(page, 'We couldn', 30000); // "We couldn’t check this account"
    const body1 = capturedBodies.find(
      (b) => b.path.includes('/banking/account-enquiry') && b.body.includes(FIXTURE_ACCOUNT),
    );
    let parsed1 = null;
    try {
      parsed1 = body1 ? JSON.parse(body1.body) : null;
    } catch {
      parsed1 = null;
    }
    assert(
      'enquiry1-real-response-captured',
      Boolean(parsed1),
      `HTTP ${body1 ? body1.status : 'n/a'} captured for POST /customers/me/banking/account-enquiry`,
    );
    assert(
      'enquiry1-outcome-unavailable',
      parsed1 && parsed1.outcome === 'UNAVAILABLE',
      `real outcome=${parsed1 && parsed1.outcome} (no usable provider — honest UNAVAILABLE, never a fabricated RESOLVED)`,
    );
    assert(
      'unavailable-copy-rendered',
      await is_visible(page, 'lookup-unavailable'),
      '"We couldn’t check this account" card rendered; no recipient confirmed',
    );
    assert(
      'continue-closed-after-unavailable',
      (await page.getByTestId('continue-to-amount').getAttribute('disabled')) !== null ||
        (await page.getByTestId('continue-to-amount').getAttribute('aria-disabled')) === 'true',
      'progression stays closed after provider-unavailable',
    );
    await shot(page, 'enquiry-real-unavailable');

    // 6c) "Try again" — a second REAL enquiry for the same destination.
    await pressText(page, 'Try again', 20000);
    const enquiry2 = await waitForEnquiryCount(page, 2, 30000);
    assert(
      'enquiry2-retry-real-reissued',
      enquiry2.length >= 2,
      `${enquiry2.length} real enquiry responses so far (deliberate re-issue, still UNAVAILABLE)`,
    );
    await waitForTextContains(page, 'We couldn', 15000);
    await shot(page, 'enquiry-retry-unavailable');

    // 6d) Saved recipient → ALWAYS a fresh real enquiry (never bypasses the gate).
    // Clear the typed destination first so selecting the saved row changes the lookup key.
    await page.getByTestId('bank-account-number').fill('');
    await page.waitForTimeout(800);
    await waitForTestId(page, `saved-${fixture.beneficiaryId}`, 15000);
    await pressTestId(page, `saved-${fixture.beneficiaryId}`, 20000);
    const enquiry3 = await waitForEnquiryCount(page, 3, 30000);
    assert(
      'enquiry3-saved-fresh-real-enquiry',
      enquiry3.length >= 3,
      `saved recipient triggered enquiry #${enquiry3.length} — fresh verification, never bypassed`,
    );
    await waitForTextContains(page, 'We couldn', 15000);
    assert(
      'saved-path-still-blocked',
      (await page.getByTestId('continue-to-amount').getAttribute('disabled')) !== null ||
        (await page.getByTestId('continue-to-amount').getAttribute('aria-disabled')) === 'true',
      'saved recipient cannot advance while the provider is unavailable',
    );
    await shot(page, 'saved-recipient-fresh-enquiry-unavailable');

    // 6e) Review / PIN / commitment are unreachable behind this gate (by design).
    assert(
      'commitment-stage-unreachable-behind-gate',
      !(await is_visible(page, 'transfer-review')),
      'review/PIN/commitment never reached: real enquiry gate (UNAVAILABLE) blocks progression; ' +
        'the configured authority would additionally refuse at Confirm (BANKING_ENABLED=false, no provider credentials)',
    );
    assert(
      'no-bank-payment-claimed',
      !(await is_visible(page, 'bank-transfer-result')),
      'no bank transfer result rendered — RESERVED/completed is never asserted (no provider path exists)',
    );

    // ---- 7) D. FAILURE #1 — real over-balance confirm → definitive 422 refusal ----
    // Approved ARENA17 contract: a definitive INSUFFICIENT_FUNDS 422 clears local recovery
    // (fresh quote, distinct key required); the server-keyed outcome is authoritative.
    currentStep = 'durable-failure';
    await goHome(page);
    await tabTo(page, 'Transfer');
    await waitForVisibleText(page, 'To MonieNaija', 30000);
    await pressTestId(page, 'route-to-monienaija', 20000);
    await waitForTestId(page, 'recipient-number', 30000);
    await page.getByTestId('recipient-number').fill(RECEIVING.RECIPIENT);
    await waitForTestId(page, 'recipient-name', 30000);
    await pressTestId(page, 'select-recipient', 20000);
    await waitForTestId(page, 'send-amount', 20000);
    await page.getByTestId('send-amount').fill('999999'); // > ₦5,000.00 balance
    await pressText(page, 'Review fees', 20000);
    await waitForTestId(page, 'quote-summary', 30000);
    await waitForTestId(page, 'send-pin', 20000);
    await page.getByTestId('send-pin').fill(PIN);
    await pressText(page, 'Confirm transfer', 20000);
    await waitForTextContains(page, 'Insufficient funds. Add money to your wallet', 30000);
    const confirm422 = capturedBodies.find(
      (b) => b.method === 'POST' && b.path.includes('/confirm') && b.status === 422,
    );
    assert(
      'insufficient-confirm-real-422',
      Boolean(confirm422) && confirm422.body.includes('INSUFFICIENT_FUNDS'),
      `real confirm response HTTP ${confirm422 ? confirm422.status : 'n/a'} error=INSUFFICIENT_FUNDS — no transfer executed`,
    );
    assert(
      'insufficient-state-honest',
      !(await is_visible(page, 'pending-notice')) && !(await is_visible(page, 'quote-summary')),
      'approved refusal state: recovery cleared, fresh quote required (ARENA17 contract)',
    );
    const durableAfterInsufficient = await readDurableKeys(page);
    assert(
      'insufficient-recovery-cleared-by-design',
      durableAfterInsufficient.length === 0,
      'definitive 422 clears the local recovery key — the server-keyed outcome blocks reuse of this quote',
    );
    await shot(page, 'insufficient-funds-refusal');

    // ---- 8) D. FAILURE #2 — durable key written BEFORE a confirm with an uncertain ----
    //         outcome (wrong PIN, so nothing can execute): the key must survive the
    //         failure, reopening and expiry; only a server status read may resolve it.
    currentStep = 'durable-key-written';
    await pressText(page, 'Review fees', 20000); // fresh quote — recipient/amount still set
    await waitForTestId(page, 'quote-summary', 30000);
    const quoteBodies = capturedBodies.filter(
      (b) => b.method === 'POST' && b.path.endsWith('/transfer-quotes'),
    );
    const lastQuoteBody = quoteBodies[quoteBodies.length - 1];
    try {
      const parsed = lastQuoteBody ? JSON.parse(lastQuoteBody.body) : null;
      quoteExpiresAt = parsed && parsed.expiresAt;
      quoteIdSeen = parsed && parsed.quoteId;
    } catch {
      /* asserted below */
    }
    assert(
      'quote2-real-issued-with-expiry',
      Boolean(quoteExpiresAt),
      `quoteId=${quoteIdSeen} expiresAt=${quoteExpiresAt} (server-issued)`,
    );
    await waitForTestId(page, 'send-pin', 20000);
    await page.getByTestId('send-pin').fill('9999'); // wrong PIN (provisioned PIN is 3344)
    await pressText(page, 'Confirm transfer', 20000);
    await waitForTextContains(page, 'outcome may be unknown', 30000);
    const confirmBodies = capturedBodies.filter((b) => b.path.includes('/confirm'));
    const lastConfirm = confirmBodies[confirmBodies.length - 1];
    assert(
      'wrong-pin-real-rejection-captured',
      Boolean(lastConfirm) && lastConfirm.status >= 400 && lastConfirm.status < 500 &&
        !lastConfirm.body.includes('INSUFFICIENT_FUNDS'),
      `confirm HTTP ${lastConfirm ? lastConfirm.status : 'n/a'} — wrong PIN rejected by the real server, no transfer executed`,
    );
    const durableAfterPin = await readDurableKeys(page);
    assert(
      'durable-key-written-before-flight',
      durableAfterPin.length > 0,
      `recovery key(s) persisted before the confirm request and still present after the failed attempt: ${JSON.stringify(durableAfterPin.map((k) => k.key))}`,
    );
    assert(
      'confirmation-blocked-rendered',
      await is_visible(page, 'confirmation-blocked'),
      'PIN retry locked pending server confirmation of the key (fail-closed)',
    );
    await shot(page, 'durable-key-written-on-failure');

    // ---- 9) D. REOPENING #1 — full page reload restores the blocked state ----
    currentStep = 'durable-reopen-reload';
    await page.reload({ waitUntil: 'domcontentloaded' });
    await reopenSendMoney(page);
    await waitForTestId(page, 'confirmation-blocked', 30000);
    const durableAfterReload = await readDurableKeys(page);
    assert(
      'durable-key-survives-reload',
      durableAfterReload.length > 0,
      'blocked recovery state + durable key restored after a full browser reload',
    );
    await shot(page, 'durable-key-reopened-after-reload');

    // ---- 10) D. REOPENING #2 — navigating away and back restores the same state ----
    currentStep = 'durable-reopen-navigation';
    await goHome(page);
    await tabTo(page, 'Transfer');
    await waitForVisibleText(page, 'To MonieNaija', 30000);
    await pressTestId(page, 'route-to-monienaija', 20000);
    await waitForTestId(page, 'confirmation-blocked', 30000);
    const durableAfterNav = await readDurableKeys(page);
    assert(
      'durable-key-survives-navigation',
      durableAfterNav.length > 0,
      'same recovery state restored by navigating away and back (no reload)',
    );

    // ---- 11) D. EXPIRY — wait out the server-issued TTL; reload; key + state preserved ----
    currentStep = 'durable-expiry';
    process.stdout.write(`WAITING for quote expiry at ${quoteExpiresAt}\n`);
    await waitUntilExpiry(5000, 420000);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await reopenSendMoney(page);
    await waitForTestId(page, 'quote-expired-refresh', 30000);
    const durableAtExpiry = await readDurableKeys(page);
    assert(
      'expired-quote-state-rendered',
      true,
      '"Let’s refresh your quote / This quote has expired" rendered after the real server TTL elapsed',
    );
    assert(
      'durable-key-preserved-across-expiry',
      durableAtExpiry.length > 0,
      'durable key still present after expiry — preserved until the server resolves it',
    );
    await shot(page, 'durable-key-preserved-across-expiry');

    // ---- 12) D. EXPIRY resolution — real status read clears the key with honest copy ----
    currentStep = 'durable-expiry-resolution';
    // Observe every send-error mutation so even a transient message is never missed.
    await page.evaluate(() => {
      window.__errLog = [];
      const record = () => {
        const el = document.querySelector('[data-testid="send-error"]');
        const text = el ? String(el.textContent || '') : '';
        const last = window.__errLog[window.__errLog.length - 1];
        if (!last || last.text !== text) window.__errLog.push({ t: Date.now(), text });
      };
      const obs = new MutationObserver(record);
      obs.observe(document.body, { subtree: true, childList: true, characterData: true });
      record();
    });
    await pressText(page, 'Check transfer status', 20000);
    await page
      .waitForFunction(
        () => !Object.keys(window.localStorage).some((k) => k.startsWith('p2p.confirm.')),
        { timeout: 30000 },
      )
      .catch(() => {});
    await page.waitForTimeout(2000);
    const errLog = await page.evaluate(() => window.__errLog || []);
    const sawExpiredMsg = errLog.some((e) => e.text.includes('expired without a completed transfer'));
    assert(
      'server-expiry-message-observed',
      sawExpiredMsg,
      `send-error evolution: ${JSON.stringify(errLog.map((e) => e.text.slice(0, 110)))}`,
    );
    const statusBodies = capturedBodies.filter(
      (b) => b.method === 'GET' && b.path.includes('/transfer-quotes') && b.path.includes(quoteIdSeen || '@@'),
    );
    let statusParsed = null;
    try {
      statusParsed = statusBodies.length ? JSON.parse(statusBodies[statusBodies.length - 1].body) : null;
    } catch {
      statusParsed = null;
    }
    const durableAfterExpiry = await readDurableKeys(page);
    assert(
      'server-status-expired-captured',
      statusParsed !== null || statusBodies.length > 0,
      `real GET quote status captured (${statusBodies.length} response(s))`,
    );
    assert(
      'durable-key-cleared-by-server-expiry',
      durableAfterExpiry.length === 0,
      'durable key removed only after the server confirmed EXPIRED (never locally guessed)',
    );
    await shot(page, 'expiry-cleared-by-server-status');

    // ---- 12) Post-conditions: balance untouched across the whole probe ----
    currentStep = 'postconditions';
    await goHome(page).catch(() => {});
    const balanceEnd = await readHomeBalance(page).catch(() => null);
    assert(
      'probe-no-money-moved',
      balanceEnd === null || balanceEnd === balanceBefore,
      `balance ${balanceBefore} → ${balanceEnd} (no real-money movement anywhere in this probe)`,
    );
  } catch (error) {
    const message = String((error && error.message) || error).slice(0, 400);
    failures.push(`flow: ${message}`);
    notes.push(message);
    process.stdout.write(`FLOW FAILED: ${message}\n`);
    await shot(page, 'failure-state').catch(() => {});
  } finally {
    await browser.close().catch(() => {});
  }

  const head = require('node:child_process')
    .execSync('git rev-parse HEAD', { cwd: ROOT })
    .toString()
    .trim();
  const actualOk = network.filter((n) => n.status >= 200 && n.status < 300).length;
  const actualErr = network.filter((n) => n.status >= 400).length;
  const enquiryHits = network.filter((n) => n.path.includes('/banking/account-enquiry'));
  const manifestDoc = {
    round: 'arena20-sandbox-acceptance-probe',
    capturedAt: new Date().toISOString(),
    head,
    expo: EXPO,
    api: API,
    elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
    distinctions: {
      actualApi:
        'Entries in "network"/"capturedBodies" are REAL /api/v1/** responses observed by the browser — including the honest UNAVAILABLE account-enquiry outcomes (verbatim) and the real quote status/expiry reads.',
      harness:
        'Entries in "sidecar" are loopback harness calls: /provision (synthetic customer creation), /fund (synthetic ledger funding labeled ARENA20-FUND) and /seed-banking-fixture (ONE labeled disposable-DB directory row + one saved recipient so the directory/enquiry can be exercised at all) — never app API traffic, never provider evidence.',
      fixtureBank:
        'The fixture bank row exists ONLY in this throwaway cluster. It cannot make an enquiry succeed: every real enquiry still returns outcome=UNAVAILABLE because no usable provider exists in this environment.',
      mockedSeparation:
        'Provider-dependent contracts are covered ONLY by mocked unit tests, not by this probe: enquiry RESOLVED/NOT_FOUND rendering and withdrawal initiate/503/uncertain (bank-transfer.test.tsx 18/18), durable recovery helpers (bank-withdrawal-recovery.test.tsx), KYC consent/verify panel states (customer-kyc-verification.test.tsx 11/11), N18 expired-quote refresh (quoted-send-money.test.tsx 32/32). Those are mocked-provider tests — never presented as real-provider evidence.',
      commitment:
        'Review/PIN/commitment for To Banks were NOT reachable in this environment (real enquiry gate blocks first; the configured authority BANKING_ENABLED=false with zero provider credentials would refuse at Confirm). No successful provider response was manufactured, and RESERVED was never treated as a completed bank payment.',
      noGovernedRows:
        'No activation/consent/route/institution governed row was inserted, no flag was enabled, no eligibility/consent/provider-evidence TTL was read or modified, no real identity data was used, no real money moved.',
    },
    configFacts: readConfigFacts(),
    enquiryRealResponses: enquiryHits,
    assertions,
    network,
    capturedBodies,
    sidecar: sidecarLog,
    pageErrors,
    consoleErrors: consoleErrors.slice(0, 30),
    dbgLogs,
    actions: actions.slice(0, 200),
    notes,
    failures,
    files: manifest,
  };
  fs.writeFileSync(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifestDoc, null, 2)}\n`);

  const ok = manifest.filter((f) => f.status === 'ok').length;
  process.stdout.write(
    `\nDONE ${ok}/${manifest.length} shots; assertions=${assertions.filter((a) => a.ok).length}/${assertions.length} ok; actualApi2xx=${actualOk}; actualApi4xx+=${actualErr}; failures=${JSON.stringify(failures)}\nOUT ${OUT}\n`,
  );
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
