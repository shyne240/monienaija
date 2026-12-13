#!/usr/bin/env node
'use strict';

/**
 * ARENA 20 round 3 — browser captures of the eight Partial design states, driven end to end
 * against the real Expo web bundle and the real API (scripts/arena20-boot-api.cjs).
 *
 * Captured states (evidence/round3/, never touching evidence/browser/):
 *   N40  connection-unavailable      login transport failure → dedicated reconnect state (v8 p65)
 *   N39  session-ended               revoked session → honest sign-in-again banner   (v8 p64)
 *   O24  saved-beneficiaries list + Manage mode (v8 p13)
 *   N26  verification-unavailable    KYC projection load failure                     (v8 p51)
 *   N18  quote-expired               past-expiresAt quote never confirmable          (v8 p43)
 *   N35  recovery-expired            aged challenge + elapsed client lifetime        (v8 p60)
 *   N07  claim entry + progress-saved  claim walkthrough to access-pending result    (v8 p34)
 *
 * O11 (Track transfer) is deliberately NOT captured here: the customer app has no entry to
 * BankWithdrawal/TransferStatus (approved launch-scope correction 19505b27 kept the route
 * entry-less; To Banks execution is fixture-disabled pending the bank identity proposal).
 * Per user decision this round: 7 integrated captures + O11 documented as blocked.
 *
 * Everything is synthetic: disposable customers, OTP codes mirrored to
 * /tmp/arena20-notifications.json, funding through the loopback sidecar on :55445.
 *
 * Run (LD_LIBRARY_PATH is required for the bundled Chromium):
 *   LD_LIBRARY_PATH=/tmp/al2023/lib node scripts/arena20-round3-capture.cjs
 *
 * Output: numbered PNGs + manifest.json under docs/arena20/evidence/round3/
 * (override with ARENA20_ROUND3_OUT).
 */
const fs = require('node:fs');
const path = require('node:path');

const EXPO = process.env.ARENA20_EXPO_ORIGIN || 'http://127.0.0.1:8081';
const SIDECAR = process.env.ARENA20_SIDECAR || 'http://127.0.0.1:55445';
const NOTIFICATIONS = '/tmp/arena20-notifications.json';
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(
  process.env.ARENA20_ROUND3_OUT || path.join(ROOT, 'docs/arena20/evidence/round3'),
);

const PHONES = { A: '08011111111', B: '08022222222', D: '08044444444' };
const PASSCODE = '112233';
const PIN = '334455';

// Fresh claimable customers for N07 (staff-created DRAFT + claim evidence, activate:false).
// Each is single-use for a claim walkthrough, so candidates are tried in order.
const CLAIM_CANDIDATES = [
  { phone: '08099999999', bvn: '99000000005' },
  { phone: '08101010101', bvn: '99000000006' },
  { phone: '08121212121', bvn: '99000000007' },
  { phone: '08131313131', bvn: '99000000008' },
  { phone: '08141414141', bvn: '99000000009' },
  { phone: '08151515151', bvn: '99000000010' },
  { phone: '08161616161', bvn: '99000000011' },
  { phone: '08171717171', bvn: '99000000012' },
];

const manifest = [];
let shotIndex = 0;
const failures = [];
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
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(OUT, file), fullPage: true });
    record(file, name, board, 'ok');
    return file;
  } catch (error) {
    record(file, name, board, 'fail', String(error && error.message).slice(0, 160));
    failures.push(name);
    return null;
  }
}

/** Scroll bounded inner scrollers to their end for continuation frames (RN ScrollView pages). */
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

async function waitForVisiblePlaceholder(page, placeholder, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    // exact:true — '123456' must never substring-match the phone placeholder
    // 'e.g. 08012345678' (which contains the digits 123456).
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

async function pressText(page, text, timeout = 20000) {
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

async function waitForTestId(page, testId, timeout = 30000) {
  await page.getByTestId(testId).waitFor({ state: 'visible', timeout });
}

async function inAppBack(page, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const matches = page.locator('[aria-label]');
    const count = await matches.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const label = (await matches.nth(i).getAttribute('aria-label').catch(() => '')) || '';
      if (!/^(go back|back|[^,]+, back)$/i.test(label)) continue;
      if (!(await matches.nth(i).isVisible().catch(() => false))) continue;
      await matches.nth(i).click();
      return;
    }
    await page.waitForTimeout(250);
  }
  throw new Error('no visible in-app back control');
}

/**
 * Navigate via the footer TabBar. Targets the touchable's aria-label (the TabBar sets
 * accessibilityLabel={label}) — clicking the bare label text can hang when another element
 * intercepts pointer events over the text node.
 */
async function tabTo(page, label) {
  const tabs = page.getByLabel(label, { exact: true });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const count = await tabs.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const tab = tabs.nth(i);
      if (!(await tab.isVisible().catch(() => false))) continue;
      try {
        await tab.click({ timeout: 6000 });
        await page.waitForTimeout(600);
        return;
      } catch {
        // Visible but not clickable right now (overlaid/animating) — try the next match.
      }
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`no clickable footer tab ${JSON.stringify(label)}`);
}

async function goBackToHome(page) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (
      await page
        .getByLabel('Open settings')
        .isVisible()
        .catch(() => false)
    ) {
      return;
    }
    try {
      await inAppBack(page, 6000);
    } catch {
      await tabTo(page, 'Home');
    }
    await page.waitForTimeout(450);
  }
  if (
    !(await page
      .getByLabel('Open settings')
      .isVisible()
      .catch(() => false))
  ) {
    throw new Error('could not navigate back to Home in-app');
  }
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

/** Provisioning (idempotent) — same recipe as arena20-capture. */
async function ensureProvisioned(payload) {
  try {
    return await sidecar('/provision', payload);
  } catch (error) {
    if (!String(error && error.message).includes('duplicate key')) throw error;
    const db = await connectDb();
    try {
      const customers = await db.query(
        'SELECT id FROM customers WHERE reference = $1 AND deleted_at IS NULL',
        [payload.reference],
      );
      const customerId = customers.rows[0] && customers.rows[0].id;
      if (!customerId) throw error;
      const wallets = await db.query(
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
      await db.end();
    }
  }
}

/** Locate the live embedded cluster started by arena20-boot-api and open the app database. */
async function connectDb() {
  const { Client } = require(path.join(ROOT, 'node_modules/pg'));
  let socketDir = null;
  let cmd = '';
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
    } catch {
      continue;
    }
    const match = cmd.match(/-D\s+(\/tmp\/arena20-kyc-[A-Za-z0-9]+)\/pgdata/);
    if (match) {
      socketDir = match[1];
      break;
    }
  }
  if (!socketDir) throw new Error('embedded postgres cluster not found');
  let cluster = {};
  try {
    cluster = JSON.parse(fs.readFileSync(path.join(socketDir, '..', 'cluster.json'), 'utf8'));
  } catch {
    /* port comes from the cmdline when cluster.json is unreadable */
  }
  const port = cluster.port || Number((cmd.match(/-p\s+(\d+)/) || [])[1]);
  const host = cluster.socketDirectory || path.join(socketDir, 'socket');
  const user = cluster.role || 'kyc_synthetic';
  const client = new Client({
    host,
    port,
    user,
    database: 'postgres',
  });
  await client.connect();
  let dbName = null;
  try {
    const dbs = await client.query("SELECT datname FROM pg_database WHERE datname LIKE 'kyc_batch2_%'");
    dbName = dbs.rows[0] && dbs.rows[0].datname;
  } finally {
    await client.end();
  }
  if (!dbName) throw new Error('kyc_batch2_* database not found');
  const dbClient = new Client({
    host,
    port,
    user,
    database: dbName,
  });
  await dbClient.connect();
  return dbClient;
}

/** True when a durable session token exists (the app will hydrate into an authenticated stack). */
async function hasStoredSession(page) {
  return page.evaluate(() => {
    try {
      return Boolean(window.localStorage.getItem('auth_session_token'));
    } catch {
      return false;
    }
  });
}

async function waitWelcomeOrHome(page, timeout = 60000) {
  const welcome = page.getByText('Create account', { exact: true }).first();
  const home = page.getByText('To MonieNaija', { exact: true }).first();
  await Promise.race([
    welcome.waitFor({ state: 'visible', timeout }),
    home.waitFor({ state: 'visible', timeout }),
  ]);
  return (await welcome.isVisible().catch(() => false)) ? 'welcome' : 'home';
}

/** Signs out through the UI when a durable session exists (clears the stored token). */
async function ensureSignedOut(page) {
  if (!(await hasStoredSession(page))) return;
  await page.goto(EXPO, { waitUntil: 'domcontentloaded', timeout: 90000 });
  const where = await waitWelcomeOrHome(page);
  if (where === 'welcome') return;
  await tabTo(page, 'Profile');
  await pressText(page, 'Log Out of Session', 30000);
  await page.getByText('Create account', { exact: true }).first().waitFor({ timeout: 30000 });
}

/*
 * ELIGIBILITY-FIXTURE POLICY (owner instruction,2026-12-13): this recipe MUST NOT extend
 * consent / provider-evidence / assessment expiry. The former `refreshEligibilityTtls()`
 * UPDATE step was removed. Captures that need eligibility beyond the provision-time +1h
 * window must either (a) re-run the authorized synthetic provisioning journey fresh, or
 * (b) run behind an explicitly labeled eligibility-mocked test adapter. Every change
 * already made is recorded, unaltered, in docs/arena20/FIXTURE-DEVIATION-RECORD.md.
 */

/**
 * Signs a provisioned customer in through the ordinary Login screen — no-op when the app is
 * already authenticated (the session persists across reloads via durable storage).
 */
async function login(page, phone) {
  await page.goto(EXPO, { waitUntil: 'domcontentloaded', timeout: 90000 });
  const where = await waitWelcomeOrHome(page, 90000);
  if (where === 'home') return;
  if (
    !(await page
      .getByTestId('login-submit')
      .isVisible()
      .catch(() => false))
  ) {
    await pressText(page, 'Sign in', 60000);
  }
  await fillByPlaceholder(page, 'e.g. 08012345678', phone);
  await (await waitForVisiblePlaceholder(page, '••••••', 20000)).fill(PASSCODE);
  await page.getByTestId('login-submit').click();
  await page.getByText('To MonieNaija', { exact: true }).first().waitFor({ timeout: 45000 });
}

/** Lands on the signed-out Welcome screen (logging out first when a session exists). */
async function openWelcome(page) {
  await ensureSignedOut(page);
  await page.goto(EXPO, { waitUntil: 'domcontentloaded', timeout: 90000 });
  const where = await waitWelcomeOrHome(page, 90000);
  if (where === 'home') {
    await tabTo(page, 'Profile');
    await pressText(page, 'Log Out of Session', 30000);
    await page.getByText('Create account', { exact: true }).first().waitFor({ timeout: 30000 });
  }
}

/* ── flows ─────────────────────────────────────────────────────────────── */

/** N40 — transport failure on sign-in renders the dedicated connection state. */
async function flowN40(page) {
  await openWelcome(page);
  await pressText(page, 'Sign in', 60000);
  await waitForVisiblePlaceholder(page, 'e.g. 08012345678');
  await page.route('**/api/v1/**', (route) => route.abort('failed'));
  try {
    await fillByPlaceholder(page, 'e.g. 08012345678', PHONES.A);
    await (await waitForVisiblePlaceholder(page, '••••••', 20000)).fill(PASSCODE);
    await page.getByTestId('login-submit').click();
    await waitForTestId(page, 'connection-unavailable', 30000);
    await shot(page, 'n40-connection-unavailable', 'N40 v8 p65 Connection unavailable (login transport failure)');
  } finally {
    await page.unroute('**/api/v1/**').catch(() => {});
  }
}

/** N39 — a server-revoked session lands on Login with the honest session-ended banner. */
async function flowN39(page, db, customerId) {
  await login(page, PHONES.A);
  // Open History FIRST while the session is still valid — clicking a footer tab after the
  // revoke races the purge (the screen can flip to Welcome mid-click). Then revoke and
  // revisit tabs: the focus/refetch fires the 401, api-client hands it to auth-store, and
  // the session purge lands on Welcome.
  await tabTo(page, 'History');
  await page.waitForTimeout(800);
  await db.query(
    `UPDATE authentication_sessions SET status = 'REVOKED', revoked_at = clock_timestamp(),
       revoke_reason = 'arena20-round3-capture', version = version + 1,
       updated_at = clock_timestamp()
     WHERE customer_id = $1 AND status = 'ACTIVE'`,
    [customerId],
  );
  await tabTo(page, 'Home');
  let where = await waitWelcomeOrHome(page, 3000);
  if (where !== 'welcome') {
    await tabTo(page, 'History');
    where = await waitWelcomeOrHome(page, 40000);
  }
  if (where === 'welcome') {
    await pressText(page, 'Sign in', 30000);
  }
  await waitForTestId(page, 'session-ended', 30000);
  await shot(page, 'n39-session-ended', 'N39 v8 p64 Session ended — sign in again banner');
}

/** O24 — saved beneficiaries list + Manage mode (rows created through the real save flow). */
async function flowO24(page) {
  await login(page, PHONES.A);
  // Create a saved beneficiary through the ordinary To MonieNaija save path.
  await pressText(page, 'To MonieNaija');
  await waitForTestId(page, 'recipient-number', 30000);
  await page.getByTestId('recipient-number').fill(PHONES.B.replace(/^0/, ''));
  await waitForTestId(page, 'recipient-name', 30000);
  await pressText(page, 'Use this recipient');
  await pressText(page, 'Save recipient');
  await page.waitForTimeout(1500);
  await goBackToHome(page);

  await tabTo(page, 'Profile');
  await waitForTestId(page, 'profile-menu-beneficiaries', 30000);
  await page.getByTestId('profile-menu-beneficiaries').click();
  await waitForTestId(page, 'beneficiary-search', 30000);
  await page.waitForTimeout(800);
  await shot(page, 'o24-saved-beneficiaries-list', 'O24 v8 p13 Saved beneficiaries (list)');
  await pressText(page, 'Manage');
  await page.waitForTimeout(500);
  await shot(page, 'o24-saved-beneficiaries-manage', 'O24 v8 p13 Saved beneficiaries (Manage mode)');
  await pressText(page, 'Done').catch(() => {});
  await inAppBack(page).catch(() => {});
}

/** N26 — the KYC projection cannot load; honest unavailable state, no fabricated dashboard. */
async function flowN26(page) {
  // The previous flow can end on a pushed screen (no footer) or signed out — make sure we
  // are on an authenticated tab root first (login no-ops when a session is already active).
  await login(page, PHONES.A);
  await tabTo(page, 'Profile');
  await waitForTestId(page, 'profile-menu-verification', 30000);
  await page.route('**/customers/me/kyc*', (route) => route.abort('failed'));
  try {
    await page.getByTestId('profile-menu-verification').click();
    await waitForVisibleText(page, "Your status couldn't load", 30000);
    await shot(page, 'n26-verification-unavailable', 'N26 v8 p51 Verification status unavailable');
  } finally {
    await page.unroute('**/customers/me/kyc*').catch(() => {});
  }
  await inAppBack(page).catch(() => {});
  await goBackToHome(page).catch(() => {});
}

/**
 * N18 — a quote whose own expiresAt has passed flips the review to the refresh state;
 * the response is a clearly labeled capture fixture (expired quote payload).
 */
async function flowN18(page, customers) {
  await pressText(page, 'To MonieNaija');
  await waitForTestId(page, 'recipient-number', 30000);
  await page.getByTestId('recipient-number').fill(PHONES.B.replace(/^0/, ''));
  await waitForTestId(page, 'recipient-name', 30000);
  await pressText(page, 'Use this recipient');
  await waitForTestId(page, 'send-amount', 30000);
  await page.getByTestId('send-amount').fill('100.50');

  const expiredQuote = {
    quoteId: 'quote-round3-expired-fixture',
    sourceWalletId: customers.A.walletId || '00000000-0000-0000-0000-000000000001',
    destinationWalletId: customers.B.walletId || '00000000-0000-0000-0000-000000000002',
    recipientType: 'CUSTOMER',
    recipientId: customers.B.customerId || '00000000-0000-0000-0000-000000000003',
    amountMinor: '10050',
    feeMinor: '100',
    vatMinor: '8',
    totalDebitMinor: '10158',
    currency: 'NGN',
    expiresAt: '2020-01-01T00:00:00.000Z',
    status: 'ACTIVE',
  };
  let intercepted = false;
  await page.route('**/customers/me/transfer-quotes', async (route) => {
    if (route.request().method() !== 'POST' || intercepted) {
      await route.continue();
      return;
    }
    intercepted = true;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(expiredQuote),
    });
  });
  try {
    await pressText(page, 'Review fees');
    await waitForTestId(page, 'quote-expired-refresh', 30000);
    await shot(page, 'n18-quote-expired', 'N18 v8 p43 Quote expired — refresh state (fixture quote payload)');
  } finally {
    await page.unroute('**/customers/me/transfer-quotes').catch(() => {});
  }
  await goBackToHome(page).catch(() => {});
}

/**
 * N35 — the recovery challenge is aged server-side (SQL) and the page clock is shifted past
 * the server-issued lifetime, so the verify 401 proves elapsed expiry (never a wrong code).
 */
async function flowN35(page, db, customerId) {
  await openWelcome(page);
  await pressText(page, 'Sign in', 60000);
  await waitForVisiblePlaceholder(page, 'e.g. 08012345678');
  await pressText(page, 'Forgot passcode?');
  await waitForVisiblePlaceholder(page, 'e.g. 08012345678', 30000);
  await fillByPlaceholder(page, 'e.g. 08012345678', PHONES.A);
  const requestedAt = Date.now();
  await pressText(page, 'Send recovery code');
  await waitForVisiblePlaceholder(page, '123456', 30000);

  // Age the server-side challenge so verify returns the honest 401 INVALID_OR_EXPIRED…
  await db.query(
    `UPDATE customer_credential_recovery_challenges
        SET expires_at = clock_timestamp() - interval '10 minutes', updated_at = clock_timestamp()
      WHERE id = (
        SELECT id FROM customer_credential_recovery_challenges
         WHERE customer_id = $1 AND purpose = 'LOGIN_PASSCODE'
         ORDER BY created_at DESC LIMIT 1
      )`,
    [customerId],
  );
  const code = await latestOtp(PHONES.A, requestedAt);
  // Fill BEFORE shifting the page clock: the +1h patch makes the screen's own lifetime tick
  // flip to the expired state (unmounting the code field), which races the fill.
  await fillByPlaceholder(page, '123456', code);
  await page.evaluate(() => {
    const realNow = Date.now.bind(Date);
    Date.now = () => realNow() + 60 * 60 * 1000;
  });
  const expiredCopy = 'Your recovery code has expired. Request a fresh code to continue.';
  const alreadyExpired = await page
    .getByText(expiredCopy, { exact: false })
    .first()
    .isVisible()
    .catch(() => false);
  if (!alreadyExpired) {
    await page.getByText('Verify code', { exact: true }).first().click({ timeout: 5000 });
  }
  await waitForVisibleText(page, expiredCopy, 30000);
  await shot(page, 'n35-recovery-expired', 'N35 v8 p60 Recovery code expired (aged challenge + elapsed lifetime)');
}

/** N07 — claim walkthrough on a staff-created DRAFT account → access-pending result (p34). */
async function flowN07(page, claim) {
  await openWelcome(page);
  await pressText(page, 'Create account', 90000);
  await waitForVisiblePlaceholder(page, 'e.g. 08012345678', 30000);
  await fillByPlaceholder(page, 'e.g. 08012345678', claim.phone);
  const requestedAt = Date.now();
  await pressText(page, 'Send Verification Code');
  await waitForVisiblePlaceholder(page, '123456', 30000);
  const code = await latestOtp(claim.phone, requestedAt).catch(async () => {
    // The first issue can be rejected by the per-phone cooldown (a leftover staff OTP);
    // the screen stays on the code step, so wait out the on-screen cooldown and resend.
    process.stdout.write('N07: no OTP yet — waiting for Resend Code and retrying\n');
    await pressText(page, 'Resend Code', 75000);
    const retryAt = Date.now();
    return latestOtp(claim.phone, retryAt);
  });
  await fillByPlaceholder(page, '123456', code);
  await pressText(page, 'Verify Code');

  await waitForTestId(page, 'claim-identifier', 45000);
  await shot(page, 'n07-claim-entry', 'N07 claim step — existing account found (identifier not entered)');
  await page.getByTestId('claim-identifier').fill(claim.bvn);
  await pressText(page, 'Match verified identifier');
  await waitForVisibleText(
    page,
    'Account matched. Choose a six-digit passcode and a separate four-digit transaction PIN.',
    45000,
  );
  await shot(page, 'n07-claim-credentials', 'N07 claim credentials step (no secrets entered)');
  await waitForTestId(page, 'test-passcode', 15000);
  await page.getByTestId('test-passcode').fill(PASSCODE);
  await page.getByTestId('test-passcode-confirm').fill(PASSCODE);
  await page.getByTestId('test-pin').fill('4488');
  await page.getByTestId('test-pin-confirm').fill('4488');
  await pressText(page, 'Save credentials');
  await waitForTestId(page, 'registration-progress-saved', 45000);
  await shot(page, 'n07-progress-saved', 'N07 v8 p34 Onboarding saved, access pending');
}

/** Staff-created DRAFT claimable for N07 (fresh phone/bvn per run). */
async function registerClaimable(db) {
  let lastError = null;
  for (const candidate of CLAIM_CANDIDATES) {
    // A previous run's walkthrough ends at "progress saved" — the customer stays a DRAFT with
    // verified claim evidence, i.e. still claimable. Reuse it instead of re-registering the
    // phone (a second registration collides on the contact method with a 409).
    try {
      const normalized = candidate.phone.replace(/^0/, '');
      const reused = await db.query(
        `SELECT c.id FROM customers c
           JOIN customer_contact_methods cm ON cm.customer_id = c.id
             AND cm.type = 'PHONE' AND cm.normalized_value = $1 AND cm.deleted_at IS NULL
          WHERE c.status = 'DRAFT' AND c.deleted_at IS NULL
            AND EXISTS (
              SELECT 1 FROM kyc_identity_claims cl
               WHERE cl.customer_id = c.id AND cl.status = 'VERIFIED'
            )
          LIMIT 1`,
        [normalized],
      );
      if (reused.rows.length > 0) {
        process.stdout.write(
          `CLAIMABLE (reused) ${candidate.phone} -> customerId ${reused.rows[0].id}\n`,
        );
        return { ...candidate, customerId: reused.rows[0].id, reused: true };
      }
    } catch (error) {
      process.stdout.write(`claimable reuse-check failed: ${String(error.message).slice(0, 100)}\n`);
    }
    try {
      const result = await sidecar('/register-claimable', {
        phone: candidate.phone,
        bvn: candidate.bvn,
        firstName: 'Chinedu',
        lastName: 'Okafor',
        dateOfBirth: '1995-04-12',
        activate: false,
      });
      process.stdout.write(`CLAIMABLE ${candidate.phone} -> ${JSON.stringify(result)}\n`);
      return { ...candidate, ...result };
    } catch (error) {
      lastError = error;
      process.stdout.write(`claimable ${candidate.phone} unavailable: ${String(error.message).slice(0, 120)}\n`);
    }
  }
  throw lastError || new Error('no claimable candidate available');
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

  const db = await connectDb();
  const claim = await registerClaimable(db);
  // The sidecar's staff OTP arms the per-phone registration cooldown (60s, capacity 1).
  // Wait it out so the browser's own OTP issue for the claimable phone is not rejected —
  // a rejected issue leaves the screen on the code step with no notification ever sent.
  // (Skip the wait when the claimable was reused — no staff OTP was issued this run.)
  if (!claim.reused) {
    process.stdout.write('Waiting out the registration OTP cooldown (65s)...\n');
    await new Promise((resolve) => setTimeout(resolve, 65000));
  }

  const head = require('node:child_process')
    .execSync('git rev-parse HEAD', { cwd: ROOT })
    .toString()
    .trim();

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

  const startedAt = Date.now();
  try {
    for (const [label, fn] of [
      ['N40', () => flowN40(page)],
      ['N39', () => flowN39(page, db, customers.A.customerId)],
      ['O24', () => flowO24(page)],
      ['N26', () => flowN26(page)],
      ['N18', () => flowN18(page, customers)],
      ['N35', () => flowN35(page, db, customers.A.customerId)],
      ['N07', () => flowN07(page, claim)],
    ]) {
      process.stdout.write(`\n=== FLOW ${label} ===\n`);
      try {
        await fn();
      } catch (error) {
        const message = String((error && error.message) || error).slice(0, 300);
        process.stdout.write(`FLOW ${label} FAILED: ${message}\n`);
        failures.push(`${label}: ${message}`);
        notes.push(`flow ${label}: ${message}`);
        // Best-effort reset to a clean signed-out page for the next flow.
        await page
          .unrouteAll({ behavior: 'ignoreErrors' })
          .catch(() => {});
        await page.goto(EXPO, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
        await page.waitForTimeout(1500);
      }
    }
  } finally {
    await browser.close().catch(() => {});
    await db.end().catch(() => {});
  }

  const manifestDoc = {
    round: 'arena20-round3',
    capturedAt: new Date().toISOString(),
    head,
    expo: EXPO,
    elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
    o11Note:
      "O11 'Track transfer' not captured: no customer entry to BankWithdrawal/TransferStatus " +
      '(approved launch-scope correction 19505b27; bank execution disabled pending the bank ' +
      'identity/saving proposal). Screen verified by unit tests + design-frame diff only; ' +
      'integrated journey acceptance remains open.',
    notes,
    failures,
    files: manifest,
  };
  fs.writeFileSync(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifestDoc, null, 2)}\n`);

  const ok = manifest.filter((f) => f.status === 'ok').length;
  process.stdout.write(
    `\nDONE ${ok}/${manifest.length} shots captured; failures=${JSON.stringify(failures)}\n` +
      `OUT ${OUT}\n`,
  );
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
