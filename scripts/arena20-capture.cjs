#!/usr/bin/env node
'use strict';

/**
 * ARENA 20 — full-page browser captures of the customer-mobile build, driven end to end
 * against the real Expo web bundle and the real API (scripts/arena20-boot-api.cjs).
 *
 * Two kinds of real flow, both through the product UI:
 *   1. a UI registration walkthrough (synthetic identity → onboarding-only customer),
 *      captured step by step and ending signed out;
 *   2. financially real customers provisioned by the API's loopback /provision sidecar
 *      (ACTIVE + KYC-approved + governed wallet — the wallet-statement recipe), logged in
 *      through the ordinary Login screen so every authenticated screen runs on real data.
 *
 * Everything is synthetic: disposable customers, OTP codes mirrored to
 * /tmp/arena20-notifications.json, funding through the loopback sidecar on :55445.
 *
 * Run (LD_LIBRARY_PATH is required for the bundled Chromium):
 *   LD_LIBRARY_PATH=/tmp/al2023/lib node scripts/arena20-capture.cjs
 *
 * Output: numbered PNGs + manifest.json under docs/arena20/evidence/browser/ (override with
 * ARENA20_CAPTURE_OUT; the handoff run writes to docs/arena20/handoff/browser so the
 * historical evidence directory is never overwritten).
 */
const fs = require('node:fs');
const path = require('node:path');

const EXPO = process.env.ARENA20_EXPO_ORIGIN || 'http://127.0.0.1:8081';
const SIDECAR = process.env.ARENA20_SIDECAR || 'http://127.0.0.1:55445';
const NOTIFICATIONS = '/tmp/arena20-notifications.json';
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(
  process.env.ARENA20_CAPTURE_OUT || path.join(ROOT, 'docs/arena20/evidence/browser'),
);

const PHONES = { A: '08011111111', B: '08022222222', C: '08033333333', D: '08044444444' };
const PASSCODE = '112233';
const PIN = '334455';
// The synthetic fixture only matches firstName 'synthetic', lastName 'person',
// dob 2000-01-01 (RegistrationSyntheticProvider); each identifier is single-claim.
const WALKTHROUGH_IDENTIFIER = '00000000002';
const FIXTURE_LABEL = { first: 'Synthetic', last: 'Person' };

const manifest = [];
let shotIndex = 0;
const failures = [];
// Soft problems (a continuation or optional state that could not be captured) — reported
// honestly in the manifest instead of aborting the walkthrough.
const notes = [];

function record(file, page, board, status, detail) {
  manifest.push({ file, page, board, status, detail: detail || '' });
  process.stdout.write(
    `${status === 'ok' ? 'SHOT' : status.toUpperCase()} ${file} :: ${page}${detail ? ` (${detail})` : ''}\n`,
  );
}

async function rawShot(page, name, board) {
  shotIndex += 1;
  const nn = String(shotIndex).padStart(2, '0');
  const file = `${nn}-${name}.png`;
  try {
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(OUT, file), fullPage: true });
    record(file, name, board, 'ok');
    return file;
  } catch (error) {
    record(file, name, board, 'fail', String(error && error.message).slice(0, 160));
    failures.push(name);
    return null;
  }
}

/**
 * Full-page continuation: RN ScrollView pages render inside a bounded viewport, so a fullPage
 * screenshot stops at the fold. After every frame, scroll any bounded inner scroller (or the
 * window itself) to its end, shoot `<name>-cont<n>`, then restore scroll so the walkthrough
 * continues from the top. Best-effort — never throws into the flow.
 */
async function shootContinuations(page, name, board) {
  try {
    let index = 0;
    for (let pass = 0; pass < 2; pass += 1) {
      const moved = await page.evaluate(() => {
        const cands = [];
        const walk = (el) => {
          if (
            el.scrollHeight > el.clientHeight + 80 &&
            /(auto|scroll)/.test(getComputedStyle(el).overflowY)
          ) {
            cands.push(el);
          }
          for (const child of el.children) walk(child);
        };
        walk(document.body);
        const doc = document.scrollingElement;
        if (doc && doc.scrollHeight > doc.clientHeight + 80) cands.push(doc);
        const target = cands.find((el) => el.scrollTop + el.clientHeight < el.scrollHeight - 60);
        if (!target) return false;
        target.scrollTop = target.scrollHeight;
        return true;
      });
      if (!moved) break;
      await page.waitForTimeout(550);
      index += 1;
      await rawShot(page, `${name}-cont${index}`, `${board} (continued — scrolled to end)`);
    }
    await page.evaluate(() => {
      const walk = (el) => {
        if (el.scrollTop) el.scrollTop = 0;
        for (const child of el.children) walk(child);
      };
      walk(document.body);
      if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
      window.scrollTo(0, 0);
    });
  } catch (error) {
    notes.push(`continuations ${name}: ${String(error && error.message).slice(0, 160)}`);
  }
}

async function shot(page, name, board) {
  const file = await rawShot(page, name, board);
  if (file) await shootContinuations(page, name, board);
  return file;
}

/** Element-level close-up (used where a full-page frame would duplicate another shot). */
async function shotElement(locator, name, board) {
  shotIndex += 1;
  const nn = String(shotIndex).padStart(2, '0');
  const file = `${nn}-${name}.png`;
  try {
    await locator.waitFor({ state: 'visible', timeout: 10000 });
    await locator.screenshot({ path: path.join(OUT, file) });
    record(file, name, board, 'ok');
    return file;
  } catch (error) {
    record(file, name, board, 'fail', String(error && error.message).slice(0, 160));
    failures.push(name);
    return null;
  }
}

/**
 * Sanitized handoff: the support ticket reference embeds an internal UUID. Mask it in the DOM
 * immediately before any frame that would show it, so no internal identifier reaches an
 * exported image. React re-renders can restore the text, so call this before every such shot.
 */
async function maskTicketRefs(page) {
  await page.evaluate(() => {
    const mask = (node) => {
      if (node.nodeType === 3) {
        const text = node.textContent || '';
        const replaced = text.replace(
          /SUP-[0-9a-f]{8}-[0-9a-f-]{14,}/gi,
          (match) => `SUP-${'•'.repeat(Math.min(match.length - 4, 30))}`,
        );
        if (replaced !== text) node.textContent = replaced;
        return;
      }
      for (const child of [...node.childNodes]) mask(child);
    };
    mask(document.body);
  });
}

function readNotifications() {
  try {
    return JSON.parse(fs.readFileSync(NOTIFICATIONS, 'utf8'));
  } catch {
    return [];
  }
}

async function latestOtp(phone, since) {
  const digits = phone.replace(/\D/g, '').slice(-10);
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const entries = readNotifications().filter((entry) => {
      const at = Date.parse(entry.at || 0);
      const destination = String(entry.destination || '').replace(/\D/g, '');
      return at >= since && (!destination || destination.includes(digits));
    });
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const match =
        /code is (\d{6})/.exec(entries[i].message || '') ||
        /\b(\d{6})\b/.exec(entries[i].message || '');
      if (match) return match[1];
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`no OTP observed for ${phone}`);
}

/**
 * Polls for a VISIBLE field with the given placeholder. React Navigation keeps prior screens
 * mounted (hidden), so a bare locator can resolve to several elements — strict mode then fails
 * the wait even though only one of them is on screen.
 */
async function waitForVisiblePlaceholder(page, placeholder, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const matches = page.getByPlaceholder(placeholder);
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

async function pressText(page, text, timeout = 20000) {
  // React Navigation keeps prior screens mounted but hidden — click the first VISIBLE match.
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const matches = page.getByText(text, { exact: true });
    const count = await matches.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const candidate = matches.nth(i);
      if (await candidate.isVisible().catch(() => false)) {
        await candidate.click();
        return;
      }
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`no visible element with text ${JSON.stringify(text)}`);
}

/**
 * Waits until a VISIBLE element carries the exact text. Hidden React Navigation screens keep
 * their own copies of shared strings (e.g. Home's recent-activity row also renders
 * "Nothing debited"), so `.first()` alone can latch onto a hidden match forever.
 */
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

/**
 * Clicks the stack header's back control (aria-label "Go back" — @react-navigation/elements
 * HeaderBackButton). Browser-level `page.goBack()` is unusable after login: React Navigation
 * does not own browser history here, so a browser back reloads the page and the web session
 * (memory-backed) is lost.
 */
async function inAppBack(page, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const matches = page.locator('[aria-label]');
    const count = await matches.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const candidate = matches.nth(i);
      const label = (await candidate.getAttribute('aria-label').catch(() => '')) || '';
      if (!/^(go back|back|[^,]+, back)$/i.test(label)) continue;
      if (!(await candidate.isVisible().catch(() => false))) continue;
      await candidate.click();
      return;
    }
    await page.waitForTimeout(250);
  }
  throw new Error('no visible in-app back control');
}

/**
 * Walks back to Home with in-app pops only. A full page reload while authenticated drops the
 * session on web (the session token lives in a memory-backed store there), so mid-flow
 * `page.goto` and browser `goBack` are never used after login.
 */
async function goBackToHome(page) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (
      await page
        .getByLabel('Open settings')
        .isVisible()
        .catch(() => false)
    )
      return;
    await inAppBack(page, 8000);
    await page.waitForTimeout(450);
  }
  if (
    !(await page
      .getByLabel('Open settings')
      .isVisible()
      .catch(() => false))
  )
    throw new Error('could not navigate back to Home in-app');
}

async function sidecar(pathname, payload) {
  const response = await fetch(`${SIDECAR}${pathname}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${pathname} failed: ${text}`);
  return JSON.parse(text);
}

/**
 * Provisioning is idempotent for re-runs against a live disposable database: a duplicate
 * key means the fixture already exists, so resolve its ids from the database instead of
 * failing (the sidecar's insert-only recipe cannot answer a repeat call).
 */
async function ensureProvisioned(payload) {
  try {
    return await sidecar('/provision', payload);
  } catch (error) {
    if (!String(error && error.message).includes('duplicate key')) throw error;
    const { Client } = require(path.join(ROOT, 'node_modules/pg'));
    // Locate the live embedded cluster: the postgres process started by arena20-boot-api.
    let socketDir = null;
    for (const pid of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(pid)) continue;
      let cmd = '';
      try {
        // cmdline entries are NUL-separated; normalize before matching.
        cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
      } catch {
        continue;
      }
      const match = cmd.match(/-D\s+(\/tmp\/arena20-kyc-[A-Za-z0-9]+)\/pgdata/);
      if (match) {
        socketDir = `${match[1]}/socket`;
        break;
      }
    }
    if (!socketDir) throw error;
    let cluster = {};
    try {
      cluster = JSON.parse(
        fs.readFileSync(path.join(socketDir, '..', 'cluster.json'), 'utf8'),
      );
    } catch {
      /* port comes from the cmdline when cluster.json is unreadable */
    }
    const port = cluster.port || Number((cmd.match(/-p\s+(\d+)/) || [])[1]);
    const client = new Client({
      host: socketDir,
      port,
      user: cluster.role || 'kyc_synthetic',
      database: 'postgres',
    });
    await client.connect();
    let dbName = null;
    try {
      const dbs = await client.query(
        "SELECT datname FROM pg_database WHERE datname LIKE 'kyc_batch2_%'",
      );
      dbName = dbs.rows[0] && dbs.rows[0].datname;
    } finally {
      await client.end();
    }
    if (!dbName) throw error;
    const dbClient = new Client({
      host: socketDir,
      port,
      user: cluster.role || 'kyc_synthetic',
      database: dbName,
    });
    await dbClient.connect();
    try {
      const customers = await dbClient.query(
        'SELECT id FROM customers WHERE reference = $1 AND deleted_at IS NULL',
        [payload.reference],
      );
      const customerId = customers.rows[0] && customers.rows[0].id;
      if (!customerId) throw error;
      const wallets = await dbClient.query(
        "SELECT id FROM wallet_accounts WHERE customer_id = $1 AND currency = 'NGN' LIMIT 1",
        [customerId],
      );
      return {
        customerId,
        walletId: wallets.rows[0] && wallets.rows[0].id,
        reference: payload.reference,
        reused: true,
      };
    } finally {
      await dbClient.end();
    }
  }
}

/**
 * Drives the real registration UI end to end for capture, then signs the onboarding-only
 * customer out and lands on the Login screen. Never used for authenticated screens — the
 * synthetic customer is DRAFT/onboarding-only by design.
 */
async function registerWalkthrough(page, phone, capture) {
  await page.goto(EXPO, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await pressText(page, 'Create account', 90000);
  await waitForVisiblePlaceholder(page, 'e.g. 08012345678');
  if (capture) {
    const bar = await page.evaluate(
      () => document.querySelector('[role="progressbar"]')?.textContent ?? 'NONE',
    );
    const bundleState = await page.evaluate(async () => {
      const src = [...document.querySelectorAll('script[src]')]
        .map((s) => s.src)
        .find((s) => s.includes('AppEntry'));
      if (!src) return 'no-script';
      const text = await (await fetch(src)).text();
      if (text.includes('Step 4 of 5: Synthetic identity')) return 'fresh';
      if (text.includes('Step 4 of 4: Synthetic identity')) return 'STALE';
      return 'unknown';
    });
    process.stdout.write(`STEPPER ${bar} BUNDLE ${bundleState}\n`);
    await shot(page, 'registration-phone', '01 Registration (phone)');
  }

  await fillByPlaceholder(page, 'e.g. 08012345678', phone);
  const requestedAt = Date.now();
  await pressText(page, 'Send Verification Code');
  await page.getByPlaceholder('123456').waitFor({ state: 'visible', timeout: 30000 });
  const code = await latestOtp(phone, requestedAt);
  // Sanitized handoff: shoot the code step BEFORE entering the live OTP — an entered code is
  // a verification code and must never appear in exported evidence.
  if (capture) {
    await shot(
      page,
      'registration-verify-phone',
      '01 Registration (code entry — code not entered)',
    );
  }
  await fillByPlaceholder(page, '123456', code);
  await pressText(page, 'Verify Code');

  await page.getByTestId('first-name').waitFor({ state: 'visible', timeout: 30000 });
  await page.getByTestId('first-name').fill(FIXTURE_LABEL.first);
  await page.getByTestId('last-name').fill(FIXTURE_LABEL.last);
  await page.getByTestId('date-of-birth').fill('2000-01-01');
  if (capture) await shot(page, 'registration-details', '01 Registration (details)');
  await pressText(page, 'Continue');

  await page.getByTestId('test-identifier').waitFor({ state: 'visible', timeout: 30000 });
  await page.getByTestId('test-identifier').fill(WALKTHROUGH_IDENTIFIER);
  if (capture) await shot(page, 'registration-synthetic', '01 Registration (synthetic identity)');
  await pressText(page, 'Accept synthetic test consent');
  await pressText(page, 'Verify test identity');
  await pressText(page, 'Create test draft', 30000);
  await page.getByTestId('test-passcode').waitFor({ state: 'visible', timeout: 30000 });
  await page.getByTestId('test-passcode').fill(PASSCODE);
  await page.getByTestId('test-passcode-confirm').fill(PASSCODE);
  await page.getByTestId('test-pin').fill(PIN);
  await page.getByTestId('test-pin-confirm').fill(PIN);
  if (capture) await shot(page, 'registration-credentials', '01 Registration (credentials)');
  await pressText(page, 'Save test credentials');

  // RESULT → handoff → ONBOARDING_LOGIN → ONBOARDING_AUTHENTICATED (onboarding only).
  const handoffDeadline = Date.now() + 30000;
  while (Date.now() < handoffDeadline) {
    let clicked = false;
    for (const label of [
      'Continue to onboarding sign in',
      'Go to sign in',
      'Sign in with temporary password',
    ]) {
      const matches = page.getByText(label, { exact: true });
      const count = await matches.count().catch(() => 0);
      for (let i = 0; i < count; i += 1) {
        const candidate = matches.nth(i);
        if (await candidate.isVisible().catch(() => false)) {
          await candidate.click();
          clicked = true;
          break;
        }
      }
      if (clicked) break;
    }
    if (clicked) break;
    await page.waitForTimeout(300);
  }
  const onboarding = page.getByTestId('onboarding-passcode');
  await onboarding.waitFor({ state: 'visible', timeout: 30000 });
  await onboarding.fill(PASSCODE);
  // Diagnostic: log every onboarding KYC status read so a failing normal flow is attributable.
  page.on('response', (response) => {
    if (response.url().includes('customer-kyc/status')) {
      process.stdout.write(`KYC_STATUS_RESPONSE ${response.status()}\n`);
    }
  });
  await pressText(page, 'Sign in to onboarding', 15000).catch(async () => {
    await pressText(page, 'Sign in', 5000);
  });
  const signOut = page.getByText('Sign out of onboarding', { exact: true });
  await signOut.waitFor({ state: 'visible', timeout: 30000 });

  // Finding 3: the NORMAL onboarding-only state requires the status read to succeed — wait for
  // the loaded panel (synthetic accounts get the honest "verification not enabled" note from a
  // successful status read) and fail loudly if only the error/retry state ever rendered.
  const kycPanelForm = page.getByText(
    'Identity verification is not currently enabled. No identity number will be collected or sent.',
    { exact: true },
  );
  const kycStatusError = page.getByText(
    'KYC status could not be loaded. Retry before submitting any information.',
    { exact: true },
  );
  const settleDeadline = Date.now() + 30000;
  let kycLoaded = false;
  while (Date.now() < settleDeadline) {
    if (await kycPanelForm.isVisible().catch(() => false)) {
      kycLoaded = true;
      break;
    }
    if (await kycStatusError.isVisible().catch(() => false)) break;
    await page.waitForTimeout(250);
  }
  if (!kycLoaded) {
    throw new Error(
      'ONBOARDING_KYC_STATUS_FAILED: the normal onboarding-only status read did not succeed',
    );
  }
  if (capture) await shot(page, 'onboarding-only', '01 Onboarding-only state (synthetic customer)');

  // Finding 3 (failure/retry state, captured separately): force the status read to fail, shoot
  // the error + retry affordance, then restore the live read for the rest of the walkthrough.
  let statusRouteHits = 0;
  await page.route('**/customer-kyc/status*', (route) => {
    statusRouteHits += 1;
    return route.abort();
  });
  await pressText(page, 'Refresh verification status', 10000);
  try {
    await waitForVisibleText(
      page,
      'KYC status could not be loaded. Retry before submitting any information.',
      15000,
    );
  } catch (error) {
    const visible = await page.evaluate(() => {
      const out = [];
      const walk = (n) => {
        if (n.nodeType === 3 && n.textContent.trim()) out.push(n.textContent.trim().slice(0, 90));
        for (const c of n.childNodes) walk(c);
      };
      walk(document.body);
      return out;
    });
    throw new Error(
      `KYC_ERROR_STATE_FAILED hits=${statusRouteHits} texts=${JSON.stringify(visible.slice(0, 30))}`,
    );
  }
  if (capture) {
    await shot(
      page,
      'onboarding-kyc-error',
      '01b Onboarding-only KYC status failure (retry state)',
    );
  }
  await page.unroute('**/customer-kyc/status*');
  await pressText(page, 'Refresh verification status', 10000).catch(() => {});
  await kycPanelForm.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
  await signOut.click();

  // Registration phone step again → back to the Login screen.
  await pressText(page, 'Back to Sign In', 30000);
  await page.getByTestId('login-submit').waitFor({ state: 'visible', timeout: 30000 });
}

/** Signs a provisioned customer in through the ordinary Login screen. */
async function login(page, phone) {
  await page.goto(EXPO, { waitUntil: 'domcontentloaded', timeout: 90000 });
  const signIn = page.getByText('Sign in', { exact: true });
  if (
    !(await page
      .getByTestId('login-submit')
      .isVisible()
      .catch(() => false))
  ) {
    await pressText(page, 'Sign in', 60000);
    void signIn;
  }
  await fillByPlaceholder(page, 'e.g. 08012345678', phone);
  await page.getByPlaceholder('••••••').fill(PASSCODE);
  await page.getByTestId('login-submit').click();
  await page.getByText('To MonieNaija', { exact: true }).first().waitFor({ timeout: 45000 });
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const stale of fs.readdirSync(OUT)) {
    if (stale.endsWith('.png') || stale === 'manifest.json' || stale.startsWith('_')) {
      fs.unlinkSync(path.join(OUT, stale));
    }
  }

  // Financially real customers (ACTIVE + KYC-approved + governed NGN wallet + passcode/PIN).
  const customers = {};
  customers.A = await ensureProvisioned({
    phone: PHONES.A,
    displayName: 'Amaka Obi',
    passcode: PASSCODE,
    pin: PIN,
    reference: 'mn-8011111111',
  });
  customers.B = await ensureProvisioned({
    phone: PHONES.B,
    displayName: 'Chidi Okeke',
    passcode: PASSCODE,
    pin: PIN,
    reference: 'mn-8022222222',
  });
  customers.D = await ensureProvisioned({
    phone: PHONES.D,
    displayName: 'Ngozi Eze',
    passcode: PASSCODE,
    pin: PIN,
    reference: 'mn-8044444444',
  });
  process.stdout.write(`PROVISIONED ${JSON.stringify(customers)}\n`);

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

  // Capture every transfer-quote confirm response (unfunded-transfer verification evidence).
  const confirmResponses = [];
  page.on('response', async (response) => {
    if (response.url().includes('/transfer-quotes/') && response.url().includes('/confirm')) {
      let bodyText = '';
      try {
        bodyText = await response.text();
      } catch {
        /* ignore */
      }
      confirmResponses.push({ status: response.status(), body: bodyText });
      fs.writeFileSync(
        '/tmp/arena20-confirm-responses.json',
        JSON.stringify(confirmResponses, null, 2),
      );
    }
  });

  try {
    /* ── signed-out pages ─────────────────────────────────────────── */
    await page.goto(EXPO, { waitUntil: 'commit', timeout: 90000 });
    await page.waitForTimeout(600);
    await shot(page, 'startup', '06 Startup (approved loader)');
    // Wait for the Welcome call to action before shooting it — otherwise the shot races the
    // Splash → Welcome transition (and a post-click shot would capture Registration instead).
    await page.getByText('Create account', { exact: true }).first().waitFor({ timeout: 30000 });
    await shot(page, 'welcome', '01 Welcome');
    await pressText(page, 'Create account', 90000);
    await page.goto(EXPO, { waitUntil: 'domcontentloaded' });
    await pressText(page, 'Sign in', 60000);
    await waitForVisiblePlaceholder(page, 'e.g. 08012345678');
    await shot(page, 'sign-in', '01 Sign in');
    // Meaningful state: submitting empty credentials renders the sign-in validation banner.
    await page.getByTestId('login-submit').click();
    await waitForVisibleText(page, 'Check your details');
    await shot(page, 'login-validation-error', '01 Sign in (validation error)');

    /* ── registration walkthrough (captures the steps; onboarding-only) ── */
    await registerWalkthrough(page, PHONES.C, true);

    /* ── sign in as the provisioned customer A ────────────────────── */
    await login(page, PHONES.A);

    /* ── transfer: initial, match, search, review, unfunded attempt ─ */
    await pressText(page, 'To MonieNaija');
    await page.getByTestId('recipient-number').waitFor({ timeout: 30000 });
    await shot(page, 'transfer-initial', '03 Transfer (10-digit field + recipients)');

    await page.getByTestId('recipient-number').fill(PHONES.B.replace(/^0/, ''));
    // ARENA 20 F01 — the lookup is automatic; F02 — the holder is explicitly selected.
    await page.getByTestId('recipient-name').waitFor({ timeout: 30000 });
    await pressText(page, 'Use this recipient');
    await shot(page, 'transfer-match', '03 Transfer (verified match: icon, name, masked number)');

    // Confirmed no-match: valid10-digit canonical shape (starts7–9), no such customer.
    await page.getByTestId('recipient-number').fill('7055555555');
    await page
      .getByText('No MonieNaija account found', { exact: true })
      .waitFor({ timeout: 30000 });
    await shot(page, 'transfer-no-match', '03 Transfer (confirmed no-match)');

    // Back to the match for the rest of the flow.
    await page.getByTestId('recipient-number').fill(PHONES.B.replace(/^0/, ''));
    await page.getByTestId('recipient-name').waitFor({ timeout: 30000 });
    await pressText(page, 'Use this recipient');
    await pressText(page, 'Save recipient');
    await page
      .getByText(/Saved: /)
      .first()
      .waitFor({ timeout: 30000 });
    await page.getByTestId('beneficiary-search').fill('chidi');
    await page.waitForTimeout(600);
    await shot(page, 'transfer-beneficiary-search', '03 Transfer (beneficiary search)');
    await page.getByTestId('beneficiary-search').fill('');

    await page.getByTestId('send-amount').fill('500.00');
    await pressText(page, 'Review fees');
    await page.getByTestId('quote-summary').waitFor({ timeout: 30000 });
    await shot(page, 'transfer-review', '03 Transfer (fee review)');

    // Customer A holds no balance yet → the real unfunded-transfer response. After the
    // correction the client recognises the definitive 422 rejection: nothing was debited.
    await page.getByTestId('send-pin').fill(PIN);
    await pressText(page, 'Confirm transfer');
    await page
      .getByText(/rejected: your wallet does not have enough money/i)
      .waitFor({ timeout: 30000 });
    await shot(
      page,
      'transfer-unfunded-rejection',
      '03 Transfer (unfunded — definitive rejection)',
    );

    /* ── fund A, then send again with a fresh quote → completed ──── */
    await sidecar('/fund', { walletId: customers.A.walletId, amountMinor: '500000' });
    await pressText(page, 'Review fees');
    await page.getByTestId('quote-summary').waitFor({ timeout: 30000 });
    await page.getByTestId('send-pin').fill(PIN);
    await pressText(page, 'Confirm transfer');
    await page.getByTestId('transfer-receipt').waitFor({ timeout: 45000 });
    await shot(page, 'transfer-receipt', '02 Receipt (after completed transfer)');

    /* ── history, detail, receipt ─────────────────────────────────── */
    await pressText(page, 'Transaction history', 30000);
    const historySearch = page.getByTestId('transaction-search');
    await historySearch.waitFor({ timeout: 30000 });
    // The rejected row already renders as an unsigned attempt with the explicit caption here.
    await waitForVisibleText(page, 'Nothing debited');
    await shot(page, 'history', '02 Transaction history');
    await historySearch.fill('Example');
    await page.getByText('No matching transactions', { exact: true }).waitFor({ timeout: 30000 });
    await shot(page, 'history-no-match', '02 History (no results)');
    await historySearch.fill('');
    await page.waitForTimeout(600);

    // Open the newest row → detail → receipt. Rows expose their aria-label as
    // "<narration> · <status> · <date>".
    const row = page.locator('[aria-label*=" · "]').first();
    if (!(await row.isVisible().catch(() => false))) throw new Error('history row not found');
    await row.click();
    // Rows also carry a "Get help" link, so wait for the detail-only Receipt action instead.
    const receiptBtn = page.getByTestId('open-transaction-receipt');
    await receiptBtn.waitFor({ timeout: 30000 });
    await shot(page, 'transaction-detail', '02 Transaction details');
    if (await receiptBtn.isVisible().catch(() => false)) {
      await receiptBtn.click();
      await page.getByTestId('share-receipt').waitFor({ timeout: 30000 });
      await shot(page, 'receipt', '02 Receipt');
    }
    // Back out to the history list (Receipt → Detail → History, or already there).
    for (let i = 0; i < 4; i += 1) {
      if (await historySearch.isVisible().catch(() => false)) break;
      await inAppBack(page, 8000);
      await page.waitForTimeout(400);
    }
    if (!(await historySearch.isVisible().catch(() => false)))
      throw new Error('could not return to transaction history');

    /* ── Home (funded) + cards + add money ────────────────────────── */
    await goBackToHome(page);
    // ARENA 20 finding 2: returning to Home must refetch the dashboard — funded wallet shows
    // the known balance (₦5,000 funded − ₦500 sent = ₦4,500) and recent activity, never the
    // pre-activity ₦0.00 / "No transactions yet" state captured on the first run.
    await waitForVisibleText(page, '₦4,500.00');
    if (
      await page
        .getByText('No transactions yet', { exact: true })
        .first()
        .isVisible()
        .catch(() => false)
    ) {
      throw new Error('Home still shows the empty activity state after funding');
    }
    await page.getByText('Recent activity', { exact: true }).waitFor({ timeout: 30000 });
    await page.locator('[aria-label*=" · "]').first().waitFor({ timeout: 30000 });
    await page.waitForTimeout(600);
    await shot(page, 'home', '02 Home (funded balance + recent activity)');

    /* ── reopen History from Home: rejected row = attempt, nothing debited ── */
    const historyTile = page.getByLabel('Open transaction history');
    await historyTile.waitFor({ timeout: 30000 });
    await historyTile.click();
    await page.getByTestId('transaction-search').waitFor({ timeout: 30000 });
    // ARENA 20 finding 1: the definitive rejection renders the attempted amount unsigned with
    // an explicit "Nothing debited" caption; the settled transfer keeps its debit sign.
    // Hidden screens (Home's recent list) share these strings, so every wait is visibility-aware.
    await waitForVisibleText(page, 'Nothing debited');
    await waitForVisibleText(page, '₦500.00');
    await waitForVisibleText(page, '-₦500.00');
    await page.waitForTimeout(400);

    const failedRowMatches = page.locator('[aria-label*=" · Failed · "]');
    let failedRow = null;
    for (let i = 0; i < (await failedRowMatches.count()); i += 1) {
      const candidate = failedRowMatches.nth(i);
      if (await candidate.isVisible().catch(() => false)) {
        failedRow = candidate;
        break;
      }
    }
    if (!failedRow) throw new Error('failed transfer row not found in reopened history');
    // Close-up of the rejected row: a full-page frame here rendered byte-identical to the
    // plain history shot, so capture the state itself (the row) instead of a duplicate page.
    await shotElement(
      failedRow,
      'history-reopened-failed-row',
      '02 History (reopened — rejected row, close-up)',
    );
    await failedRow.click();
    await waitForVisibleText(page, 'Attempted amount');
    await waitForVisibleText(page, 'Nothing debited');
    await page.waitForTimeout(400);
    await shot(page, 'transaction-detail-failed', '02 Transaction details (rejected)');
    await inAppBack(page, 8000);
    await page.getByTestId('transaction-search').waitFor({ timeout: 30000 });
    await goBackToHome(page);

    await pressText(page, 'Cards', 15000);
    await page.getByText('No cards yet', { exact: true }).waitFor({ timeout: 30000 });
    await shot(page, 'cards-empty', '02 Cards (empty)');
    await inAppBack(page);

    await pressText(page, 'Add money');
    await page.getByText('Receiving number', { exact: true }).waitFor({ timeout: 30000 });
    await shot(page, 'add-money', '04 Add money (receiving number + Copy/Share)');
    try {
      const copyBtn = page.getByLabel('Copy receiving number');
      let copyClicked = false;
      for (let i = 0; i < (await copyBtn.count().catch(() => 0)); i += 1) {
        const candidate = copyBtn.nth(i);
        if (await candidate.isVisible().catch(() => false)) {
          await candidate.click();
          copyClicked = true;
          break;
        }
      }
      if (!copyClicked) throw new Error('copy button not visible');
      await page.waitForTimeout(500);
      await shot(page, 'add-money-copied', '04 Add money (copied confirmation state)');
    } catch (error) {
      notes.push(`add-money-copied: ${String(error && error.message).slice(0, 160)}`);
    }
    await inAppBack(page);

    /* ── profile / verification / PIN / support ───────────────────── */
    const settings = page.getByLabel('Open settings');
    await settings.first().waitFor({ timeout: 30000 });
    await settings.first().click();
    await page.getByText('Account type', { exact: true }).waitFor({ timeout: 30000 });
    await shot(page, 'profile', '05 Profile');

    await pressText(page, 'Verification & limits');
    await page.getByText('Transaction limits', { exact: true }).waitFor({ timeout: 30000 });
    await shot(page, 'verification', '04 Verify identity');
    await inAppBack(page, 8000).catch(() => {});

    // Visible-aware: hidden prior screens (Home) also carry a "Transaction PIN" label.
    await pressText(page, 'Transaction PIN', 15000);
    await page
      .getByText(/Your Transaction PIN authorizes every Wallet-to-Wallet transfer/)
      .first()
      .waitFor({ timeout: 30000 });
    await shot(page, 'transaction-pin', '04 Transaction PIN');
    await inAppBack(page, 8000);

    await pressText(page, 'Support', 30000);
    await page.getByText('Your cases', { exact: true }).waitFor({ timeout: 30000 });
    await shot(page, 'support', '05 Help and support');

    await pressText(page, 'Report a problem', 15000).catch(() => {});
    await page.getByPlaceholder('Brief summary of the issue').waitFor({ timeout: 15000 });
    await shot(page, 'report-a-problem', '05 Report a problem');

    // File the ticket → submit returns to Support with the new case → open its detail.
    await page.getByPlaceholder('Brief summary of the issue').fill('Transfer receipt question');
    const categoryChip = page.getByTestId('support-category-OTHER');
    if (await categoryChip.isVisible().catch(() => false)) {
      await categoryChip.click();
    } else {
      const anyChip = page.locator('[data-testid^="support-category-"]').first();
      if (await anyChip.isVisible().catch(() => false)) await anyChip.click();
    }
    await page
      .getByPlaceholder('Describe what happened, including dates/amounts if relevant')
      .fill('I need a copy of my completed transfer receipt for my records.');
    await page.getByTestId('support-submit-button').click();
    await page.getByText('Your cases', { exact: true }).waitFor({ timeout: 30000 });
    await waitForVisibleText(page, 'Transfer receipt question');
    await maskTicketRefs(page);
    await shot(page, 'support-list-with-case', '05 Help and support (one case listed)');
    await pressText(page, 'Transfer receipt question', 20000);
    await page.getByText('Add follow-up', { exact: true }).waitFor({ timeout: 30000 });
    await maskTicketRefs(page);
    await shot(page, 'support-ticket-detail', '05 Support ticket detail (reference masked)');
    try {
      // Conversation presentation: a real customer reply through the existing reply endpoint.
      await page
        .getByTestId('support-reply-input')
        .fill('Please send a copy of the completed transfer receipt to the email on my profile.');
      await pressText(page, 'Reply', 15000);
      await waitForVisibleText(
        page,
        'Please send a copy of the completed transfer receipt to the email on my profile.',
        20000,
      );
      await maskTicketRefs(page);
      await shot(
        page,
        'support-ticket-conversation',
        '05 Support ticket conversation (customer reply)',
      );
    } catch (error) {
      notes.push(`support-ticket-conversation: ${String(error && error.message).slice(0, 160)}`);
    }
    await inAppBack(page, 8000).catch(() => {}); // detail → Support
    await inAppBack(page, 8000).catch(() => {}); // Support → Profile

    /* ── pending recovery: interrupt a confirm mid-flight (designed state) ── */
    try {
      await goBackToHome(page);
      await pressText(page, 'To MonieNaija', 15000);
      await page.getByTestId('recipient-number').waitFor({ timeout: 30000 });
      await page.getByTestId('recipient-number').fill(PHONES.B.replace(/^0/, ''));
      await page.getByTestId('recipient-name').waitFor({ timeout: 30000 });
      await pressText(page, 'Use this recipient');
      await page.getByTestId('send-amount').fill('250.00');
      await pressText(page, 'Review fees');
      await page.getByTestId('quote-summary').waitFor({ timeout: 30000 });
      await page.getByTestId('send-pin').fill(PIN);
      await page.route('**/transfer-quotes/*/confirm', (route) => route.abort('connectionfailed'));
      await pressText(page, 'Confirm transfer');
      await page
        .getByText(/The outcome may be unknown\. Check status or retry this exact confirmation/)
        .first()
        .waitFor({ timeout: 30000 });
      await page.unroute('**/transfer-quotes/*/confirm');
      await page
        .getByText(/A transfer needs recovery/)
        .first()
        .waitFor({ timeout: 15000 });
      await shot(
        page,
        'transfer-pending-recovery',
        '03 Transfer (pending recovery after interrupted confirm)',
      );
      try {
        await pressText(page, 'Check transfer status', 15000);
        await page.waitForTimeout(1800);
        await shot(
          page,
          'transfer-pending-status',
          '03 Transfer (pending recovery — status check)',
        );
      } catch (error) {
        notes.push(`transfer-pending-status: ${String(error && error.message).slice(0, 160)}`);
      }
    } catch (error) {
      notes.push(`transfer-pending-recovery: ${String(error && error.message).slice(0, 160)}`);
      await page.unroute('**/transfer-quotes/*/confirm').catch(() => {});
    }

    /* ── signed out: recovery + rotation ──────────────────────────── */
    await goBackToHome(page);
    await settings.first().click();
    await page.getByText('Account type', { exact: true }).waitFor({ timeout: 30000 });
    const logout = page.getByText('Log Out of Session', { exact: true });
    await logout.waitFor({ timeout: 30000 });
    await logout.click();
    await page.getByText('Create account', { exact: true }).waitFor({ timeout: 30000 });

    await pressText(page, 'Sign in');
    await waitForVisiblePlaceholder(page, 'e.g. 08012345678');
    await pressText(page, 'Forgot your login passcode?');
    await page.getByText('Send recovery code', { exact: true }).waitFor({ timeout: 30000 });
    await shot(page, 'credential-recovery', '01 Recovery');

    // Continuations of the recovery flow: the code step (code NOT entered) and the
    // choose-new-passcode step (empty fields). Exported evidence never contains a live
    // verification code or a chosen credential.
    try {
      await fillByPlaceholder(page, 'e.g. 08012345678', PHONES.A);
      const recoveryRequestedAt = Date.now();
      await pressText(page, 'Send recovery code', 15000);
      await waitForVisiblePlaceholder(page, '123456', 30000);
      await shot(page, 'credential-recovery-verify', '01 Recovery (code step — code not entered)');
      const recoveryCode = await latestOtp(PHONES.A, recoveryRequestedAt);
      await fillByPlaceholder(page, '123456', recoveryCode);
      await pressText(page, 'Verify code', 15000);
      await waitForVisiblePlaceholder(page, 'Enter six digits', 20000);
      await shot(
        page,
        'credential-recovery-set-password',
        '01 Recovery (choose new passcode — empty)',
      );
    } catch (error) {
      notes.push(`credential-recovery-steps: ${String(error && error.message).slice(0, 160)}`);
    }
    // Back out to the Login screen (its "Forgot your login passcode?" block is Login-only).
    for (let i = 0; i < 5; i += 1) {
      const loginRecovery = page.getByText('Forgot your login passcode?', { exact: true });
      let onLogin = false;
      const loginRecoveryCount = await loginRecovery.count().catch(() => 0);
      for (let j = 0; j < loginRecoveryCount; j += 1) {
        if (
          await loginRecovery
            .nth(j)
            .isVisible()
            .catch(() => false)
        ) {
          onLogin = true;
          break;
        }
      }
      if (onLogin) break;
      await inAppBack(page, 6000).catch(() => {});
      await page.waitForTimeout(300);
    }
    await waitForVisibleText(page, 'Forgot your login passcode?');
    await pressText(page, 'Forgot your transaction PIN?', 15000);
    await page.getByText('Reset your transaction PIN', { exact: true }).waitFor({ timeout: 30000 });
    await shot(page, 'credential-recovery-pin', '01 Recovery (transaction PIN purpose)');
    await inAppBack(page, 8000).catch(() => {});
    await waitForVisiblePlaceholder(page, 'e.g. 08012345678');

    /* ── secondary customer D: zero balance + empty history ───────── */
    const contextB = await browser.newContext({
      viewport: { width: 412, height: 915 },
      deviceScaleFactor: 2,
    });
    const pageB = await contextB.newPage();
    pageB.setDefaultTimeout(20000);
    await login(pageB, PHONES.D);
    await pageB.waitForTimeout(600);
    await shot(pageB, 'home-secondary-empty', '02 Home (secondary, no activity)');
    const historyTileB = pageB.getByLabel('Open transaction history');
    await historyTileB.waitFor({ timeout: 30000 });
    await historyTileB.click();
    await pageB
      .getByText('No transaction records found.', { exact: true })
      .waitFor({ timeout: 30000 });
    await shot(pageB, 'history-empty', '02 History (empty state)');
    await contextB.close();

    /* ── first-login rotation: D's credential becomes a temporary one ─ */
    const TEMP_PASSWORD = 'TempPass2026!';
    await sidecar('/rotate', { customerId: customers.D.customerId, tempPassword: TEMP_PASSWORD });
    await fillByPlaceholder(page, 'e.g. 08012345678', PHONES.D);
    (await waitForVisiblePlaceholder(page, '••••••', 20000)).fill(TEMP_PASSWORD);
    await page.getByTestId('login-submit').click();
    // While the login request is in flight AppNavigator swaps to Splash; when it settles the
    // unauthenticated stack remounts at Welcome with `rotationRequired` still held in the store.
    await page.getByText('Sign in', { exact: true }).first().waitFor({ timeout: 30000 });
    await page.waitForTimeout(1200);
    await pressText(page, 'Sign in', 20000);
    await waitForVisiblePlaceholder(page, 'e.g. 08012345678');
    await page
      .getByText('Change my temporary password', { exact: true })
      .first()
      .waitFor({ timeout: 30000 });
    await pressText(page, 'Change my temporary password');
    // O05 rotation copy (six-digit passcode contract): heading is "Set login passcode".
    await page
      .getByText('Set login passcode', { exact: true })
      .first()
      .waitFor({ timeout: 30000 });
    await shot(page, 'credential-rotation', '01 Rotation (first login with temporary password)');

    await context.close();
  } catch (error) {
    failures.push(`flow: ${String(error && error.message).slice(0, 200)}`);
    try {
      const text = await page.innerText('body');
      fs.writeFileSync(
        path.join(OUT, '_flow-failure.txt'),
        `${String(error)}\n\n${text.slice(0, 4000)}`,
      );
    } catch {
      /* ignore */
    }
    record('_flow', 'walkthrough', '', 'fail', String(error && error.message).slice(0, 200));
  }

  fs.writeFileSync(
    path.join(OUT, 'manifest.json'),
    JSON.stringify({ manifest, failures, notes, confirmResponses }, null, 2),
  );
  await browser.close();
  process.stdout.write(
    `CAPTURE_DONE shots=${manifest.filter((m) => m.status === 'ok').length} failures=${failures.length}\n`,
  );
  if (failures.length) process.stdout.write(`${JSON.stringify(failures, null, 2)}\n`);
}

main().catch((error) => {
  console.error('CAPTURE_FAILED', error);
  process.exit(1);
});
