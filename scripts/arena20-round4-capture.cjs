#!/usr/bin/env node
'use strict';

/**
 * ARENA 20 round 4 — browser captures for the remaining SUPPORTED Customer App
 * acceptance work, driven end to end against the real Expo web bundle and the real
 * disposable API (scripts/arena20-boot-api.cjs).
 *
 * Captured states (evidence/round4/, never touching evidence/round3|browser|journeys/):
 *   validation  login required (client)          O02 p5  — sign-in validation presentation
 *   validation  registration server banner       N08 p35 — server rejection banner
 *   N23         history empty                    p48     — fresh zero-activity account
 *   nav         Transfer chooser, exactly two routes (F05/F09 entry surface)
 *   validation  amount zero blocks Review        O21/O10 — no quote request is issued
 *   validation  bank account incomplete gating   F05 p70 — no account-enquiry is issued
 *   N14         wallet connection error          p41     — induced dashboard abort + refresh
 *   session     durable restore after reload     (supporting presentation)
 *   N09         verification code rejected       p36     — wrong code, honest rejection
 *
 * DELIBERATELY OUT OF SCOPE (never attempted here):
 *   - O11 integrated track-transfer capture — provider-dependent, stays open.
 *   - N02–N05 live identity reachability, N18/N26/N35/N39/N40/N07 — already captured
 *     in round3; rerun of `arena20-round3-capture.cjs` is prohibited.
 *   - Android/native-dependent states — no SDK/adb here.
 *   - Financial writes of ANY kind: no transfer confirm, no withdrawal commitment,
 *     no quote POST (asserted 0), no sidecar /fund.
 *   - Provider calls of ANY kind: no account-enquiry (asserted 0), no KYC submission,
 *     no OTP to any external provider (NOTIFICATION_SMS_PROVIDER=console only).
 *   - Eligibility fixture SQL: no consent/provider-evidence/assessment TTL is read or
 *     written; the only SQL in this file is NONE (see helpers: read-only connectDb).
 *
 * Run (LD_LIBRARY_PATH is required for the bundled Chromium):
 *   LD_LIBRARY_PATH=/tmp/al2023/lib node scripts/arena20-round4-capture.cjs
 *
 * Output: numbered PNGs + manifest.json under docs/arena20/evidence/round4/
 * (override with ARENA20_ROUND4_OUT).
 */
const fs = require('node:fs');
const path = require('node:path');

const EXPO = process.env.ARENA20_EXPO_ORIGIN || 'http://127.0.0.1:8081';
const SIDECAR = process.env.ARENA20_SIDECAR || 'http://127.0.0.1:55445';
const NOTIFICATIONS = '/tmp/arena20-notifications.json';
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(
  process.env.ARENA20_ROUND4_OUT || path.join(ROOT, 'docs/arena20/evidence/round4'),
);

// Fresh, all-synthetic customers. C is provisioned and NEVER funded or transacted so
// its History is genuinely empty (zero ledger writes anywhere in this run).
const PHONES = { A: '08011111111', B: '08022222222', C: '08033333333' };
// Capture-only synthetic credentials must be supplied locally, never committed or logged.
function requiredFixtureCredential(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for the disposable Round 4 capture fixture`);
  if (!/^\d{6}$/.test(value)) throw new Error(`${name} must contain exactly six digits`);
  return value;
}
const PASSCODE = requiredFixtureCredential('ARENA20_ROUND4_PASSCODE');
const PIN = requiredFixtureCredential('ARENA20_ROUND4_PIN');

const manifest = [];
const assertions = {};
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
    // exact:true — '123456' must never substring-match a phone placeholder like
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
        /code is (\d{6})/.exec(entries[i].message || '') || /\b(\d{6})\b/.exec(entries[i].message || '');
      if (match) return match[1];
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`no OTP observed for ${phone}`);
}

/** Provisioning (idempotent) — same recipe as arena20-capture/round3. NEVER calls /fund. */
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

/**
 * Locate the live embedded cluster started by arena20-boot-api and open the app
 * database. READ-ONLY usage in this round: this harness issues NO UPDATE/DELETE/INSERT
 * against the database (no session revokes, no challenge aging, no eligibility work).
 */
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
  const client = new Client({ host, port, user, database: 'postgres' });
  await client.connect();
  let dbName = null;
  try {
    const dbs = await client.query("SELECT datname FROM pg_database WHERE datname LIKE 'kyc_batch2_%'");
    dbName = dbs.rows[0] && dbs.rows[0].datname;
  } finally {
    await client.end();
  }
  if (!dbName) throw new Error('kyc_batch2_* database not found');
  const dbClient = new Client({ host, port, user, database: dbName });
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
  // 'Add money' is a Home-only shortcut (the chooser also says 'To MonieNaija').
  const home = page.getByText('Add money', { exact: true }).first();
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

/** Signs a provisioned customer in through the ordinary Login screen. */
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
  await page.getByText('Add money', { exact: true }).first().waitFor({ timeout: 45000 });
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

/* ── request counters (prove zero financial / provider writes) ─────────────── */

function installCounters(page) {
  const counters = { quotePost: 0, accountEnquiry: 0, withdrawalPost: 0, transferConfirm: 0 };
  page.on('request', (req) => {
    const url = req.url();
    const method = req.method();
    if (method === 'POST' && url.includes('/transfer-quotes')) counters.quotePost += 1;
    if (method === 'POST' && url.includes('/banking/account-enquiry')) counters.accountEnquiry += 1;
    if (method === 'POST' && url.includes('/withdrawal-commitments')) counters.withdrawalPost += 1;
    if (method === 'POST' && /\/transfers(\/|$)/.test(url)) counters.transferConfirm += 1;
  });
  return counters;
}

/* ── flows ─────────────────────────────────────────────────────────────── */

/** O02 presentation — client-side sign-in validation, no request issued. */
async function flowLoginValidation(page) {
  await openWelcome(page);
  await pressText(page, 'Sign in', 60000);
  await waitForVisiblePlaceholder(page, 'e.g. 08012345678');
  let loginRequests = 0;
  const onRequest = (req) => {
    if (req.method() === 'POST' && req.url().includes('/customers/sessions')) loginRequests += 1;
  };
  page.on('request', onRequest);
  try {
    await page.getByTestId('login-submit').click();
    await waitForVisibleText(page, 'Phone number or Customer ID is required', 20000);
    await shot(page, 'validation-login-required', 'O02 p5 Sign in — client validation (empty submit)');
  } finally {
    page.off('request', onRequest);
  }
  assertions.loginValidationRequests = loginRequests;
  if (loginRequests !== 0) throw new Error(`empty login submit issued ${loginRequests} requests`);
}

/** N08 presentation — server rejection banner on the registration phone step. */
async function flowRegistrationValidation(page) {
  await openWelcome(page);
  await pressText(page, 'Create account', 60000);
  await waitForVisiblePlaceholder(page, 'e.g. 08012345678', 30000);
  await fillByPlaceholder(page, 'e.g. 08012345678', '123');
  await pressText(page, 'Send Verification Code', 30000);
  const banner = 'We could not complete this step. Check your details or try again later.';
  await waitForVisibleText(page, banner, 30000);
  await shot(page, 'validation-registration-banner', 'N08 p35 Registration validation error (server rejection)');
  assertions.registrationBanner = banner;
  // The rejected phone never reached OTP issue — stay honest about what was observed.
  const otpIssued = readNotifications().some((e) =>
    String(e.destination || '').replace(/\D/g, '').endsWith('123'),
  );
  assertions.registrationOtpIssuedForInvalidPhone = otpIssued;
  await page.goto(EXPO, { waitUntil: 'domcontentloaded', timeout: 90000 }).catch(() => {});
  await waitWelcomeOrHome(page, 60000);
}

/** N23 — a genuinely zero-activity account renders the approved empty state. */
async function flowHistoryEmpty(page) {
  await login(page, PHONES.C);
  await tabTo(page, 'History');
  await waitForVisibleText(page, 'Your first transaction starts here', 30000);
  await shot(page, 'n23-history-empty', 'N23 p48 History empty (fresh zero-activity account)');
  assertions.historyEmptyCopy = true;
}

/** Count matches that are actually visible (react-navigation keeps hidden remnant screens in the DOM). */
async function countVisible(locator) {
  const count = await locator.count().catch(() => 0);
  let visible = 0;
  for (let i = 0; i < count; i += 1) {
    if (await locator.nth(i).isVisible().catch(() => false)) visible += 1;
  }
  return visible;
}

/** Navigation — footer cycle + the chooser exposes EXACTLY the two approved routes. */
async function flowChooserNavigation(page) {
  await openWelcome(page); // previous flow left a session as customer C — sign it out first
  await login(page, PHONES.A);
  await tabTo(page, 'Transfer');
  await waitForTestId(page, 'route-to-monienaija', 30000);
  await waitForTestId(page, 'route-to-banks', 30000);
  const routeCount = await countVisible(page.locator('[data-testid^="route-"]'));
  const withdrawText = await countVisible(page.getByText(/withdraw/i));
  const modeText = await countVisible(page.getByText(/mode/i));
  assertions.chooserRouteCount = routeCount;
  assertions.chooserWithdrawEntries = withdrawText;
  if (routeCount !== 2) throw new Error(`chooser rendered ${routeCount} route entries, expected exactly 2`);
  if (withdrawText !== 0) throw new Error(`chooser rendered ${withdrawText} withdraw entries`);
  if (modeText !== 0) throw new Error(`chooser rendered ${modeText} mode-toggle texts`);
  await shot(page, 'nav-transfer-chooser-two-routes', 'Transfer chooser — exactly two approved routes (F05/F09 entry)');

  // Footer cycle with honest root markers; the active tab must be non-re-clickable.
  await tabTo(page, 'History');
  await waitForTestId(page, 'transaction-search', 20000);
  await tabTo(page, 'Profile');
  await waitForTestId(page, 'profile-menu-beneficiaries', 20000);
  const activeDisabled = await page.locator('[aria-disabled="true"]').count();
  assertions.activeTabAriaDisabled = activeDisabled > 0;
  await tabTo(page, 'Home');
  await waitForVisibleText(page, 'Add money', 20000);
  notes.push('footer cycle Home→Transfer→History→Profile→Home verified with root markers');
}

/** Amount validation — zero amount is refused client-side; NO quote request is issued. */
async function flowAmountValidation(page) {
  await tabTo(page, 'Transfer');
  await waitForTestId(page, 'route-to-monienaija', 30000);
  await page.getByTestId('route-to-monienaija').click();
  await waitForTestId(page, 'recipient-number', 30000);
  await page.getByTestId('recipient-number').fill(PHONES.B.replace(/^0/, ''));
  await waitForTestId(page, 'recipient-name', 30000);
  await pressText(page, 'Use this recipient');
  await waitForTestId(page, 'send-amount', 30000);
  await page.getByTestId('send-amount').fill('0');
  await pressText(page, 'Review fees');
  const err = 'Enter an amount greater than zero, with at most two decimal places.';
  await waitForVisibleText(page, err, 20000);
  await shot(page, 'validation-amount-zero', 'O21/O10 amount validation — zero refused before any quote request');
  assertions.amountErrorShown = true;
  await goBackToHome(page);
}

/** F05 gating — an incomplete account number issues NO account-enquiry request. */
async function flowBankGating(page) {
  // A filtered run starts with a fresh browser context, not the earlier flows' session.
  await login(page, PHONES.A);
  await tabTo(page, 'Transfer');
  await waitForTestId(page, 'route-to-banks', 30000);
  await page.getByTestId('route-to-banks').click();
  await waitForTestId(page, 'bank-account-number', 30000);
  await page.getByTestId('bank-account-number').fill('123');
  await page.waitForTimeout(2500); // give any (incorrect) enquiry time to fire — it must not
  const checking = await page.getByTestId('lookup-checking').count();
  const verified = await page.getByTestId('lookup-verified').count();
  const notFound = await page.getByTestId('lookup-not-found').count();
  if (checking + verified + notFound !== 0) {
    throw new Error('incomplete account number rendered a lookup result card');
  }
  await shot(page, 'validation-bank-account-incomplete', 'F05 p70 To Banks — incomplete account number gated (no enquiry)');
  assertions.bankIncompleteNoLookupCard = true;
  // BankTransfer is a PUSHED stack screen — it has no footer TabBar; leave in-app.
  await goBackToHome(page);
  await waitForVisibleText(page, 'Add money', 20000);
  assertions.bankGatingReturnedHome = true;
  await shot(page, 'bank-gating-returned-home', 'F05 exit — in-app navigation returned to Home');
}

/** N14 — dashboard load failure renders the approved wallet-error state; refresh recovers. */
async function flowWalletConnectionError(page) {
  // Always start from an authenticated Home (no-op when the session is already active).
  await login(page, PHONES.A);
  await tabTo(page, 'History');
  await page.waitForTimeout(500);
  await page.route('**/customers/me/dashboard*', (route) => route.abort('failed'));
  let bannerPath = 'tab-focus-refetch';
  try {
    await tabTo(page, 'Home');
    const title = "Your wallet couldn’t load";
    let visible = await page
      .getByText(title, { exact: true })
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) {
      // Fallback: reload with the abort armed so Home's initial dashboard read fails.
      bannerPath = 'reload-initial-load';
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
      await waitWelcomeOrHome(page, 90000);
      await waitForVisibleText(page, title, 30000);
      visible = true;
    }
    if (!visible) throw new Error('wallet error banner never rendered');
    await waitForVisibleText(page, 'Refresh wallet', 10000);
    await waitForVisibleText(page, 'Get help', 10000);
    await shot(page, 'n14-wallet-connection-error', 'N14 p41 Wallet connection error (induced dashboard abort)');
    assertions.n14BannerPath = bannerPath;
  } finally {
    await page.unroute('**/customers/me/dashboard*').catch(() => {});
  }
  // Honest recovery: Refresh wallet re-issues the read and the balance returns.
  await pressText(page, 'Refresh wallet', 20000);
  await waitForVisibleText(page, 'Available balance', 30000);
  assertions.n14RefreshRecovered = true;
  notes.push('N14: Refresh wallet re-fetch restored the balance read (no fabricated value)');
}

/** Session presentation — a durable session survives reload without a forced logout. */
async function flowSessionRestore(page) {
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
  const where = await waitWelcomeOrHome(page, 90000);
  if (where !== 'home') throw new Error(`reload landed on ${where}, expected authenticated Home`);
  if (!(await hasStoredSession(page))) throw new Error('durable session token missing after reload');
  await waitForVisibleText(page, 'Add money', 30000);
  await shot(page, 'session-restore-authenticated', 'Session presentation — durable restore (supporting; pairs with WEB-AUTH-PERSISTENCE-REVIEW)');
  assertions.sessionRestoredAfterReload = true;
}

/** N09 — a wrong recovery code gets the honest rejection; the credential is untouched. */
async function flowRecoveryCodeRejected(page) {
  await openWelcome(page);
  await pressText(page, 'Sign in', 60000);
  await waitForVisiblePlaceholder(page, 'e.g. 08012345678');
  await pressText(page, 'Forgot passcode?');
  await waitForVisiblePlaceholder(page, 'e.g. 08012345678', 30000);
  await fillByPlaceholder(page, 'e.g. 08012345678', PHONES.A);
  const requestedAt = Date.now();
  await pressText(page, 'Send recovery code', 30000);
  await waitForVisiblePlaceholder(page, '123456', 30000);
  const real = await latestOtp(PHONES.A, requestedAt);
  const wrong = real === '123456' ? '000000' : '123456';
  await fillByPlaceholder(page, '123456', wrong);
  await pressText(page, 'Verify code', 30000);
  await waitForVisibleText(page, 'That code did not match', 30000);
  // Never render a typed code in an exported frame: clear the field, keep the banner.
  await (await waitForVisiblePlaceholder(page, '123456', 10000)).fill('');
  await page.waitForTimeout(300);
  await shot(page, 'n09-verification-code-rejected', 'N09 p36 Verification code rejected (wrong code, field cleared)');
  assertions.n09TitleShown = 'That code did not match';
  await pressText(page, 'Back to sign in', 20000).catch(() => {});
}

async function main() {
  // Optional flow filter (e.g. ARENA20_ROUND4_FLOWS=N14) for targeted re-captures:
  // a filtered run never cleans OUT and never re-runs the other flows.
  const flowFilter = (process.env.ARENA20_ROUND4_FLOWS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  fs.mkdirSync(OUT, { recursive: true });
  if (flowFilter.length === 0) {
    for (const stale of fs.readdirSync(OUT)) {
      if (stale.endsWith('.png') || stale === 'manifest.json' || stale.startsWith('_')) {
        fs.unlinkSync(path.join(OUT, stale));
      }
    }
  }

  // Fresh synthetic customers — provisioned only. NO /fund call, NO ledger movement.
  const customers = {};
  customers.A = await ensureProvisioned({
    phone: PHONES.A,
    displayName: 'Amaka Obi',
    passcode: PASSCODE,
    pin: PIN,
    reference: 'mn-8011111111',
  });
  if (!(flowFilter.length === 1 && flowFilter[0] === 'BANK-GATING')) {
    customers.B = await ensureProvisioned({
      phone: PHONES.B,
      displayName: 'Chidi Okeke',
      passcode: PASSCODE,
      pin: PIN,
      reference: 'mn-8022222222',
    });
    customers.C = await ensureProvisioned({
      phone: PHONES.C,
      displayName: 'Uche Nwosu',
      passcode: PASSCODE,
      pin: PIN,
      reference: 'mn-8033333333',
    });
  }
  process.stdout.write(`PROVISIONED ${JSON.stringify(customers)}\n`);

  // N23 honesty basis: customer C was provisioned this run and NEVER funded or
  // transacted (no /fund call anywhere in this harness); the History empty state can
  // only render when the server's transaction list for C comes back with zero rows
  // (a failed read renders the distinct load-error state instead).
  if (customers.C) assertions.customerCProvisionedOnly = true;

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
  const counters = installCounters(page);

  const startedAt = Date.now();
  try {
    for (const [label, fn] of [
      ['LOGIN-VALIDATION', () => flowLoginValidation(page)],
      ['REG-VALIDATION', () => flowRegistrationValidation(page)],
      ['N23', () => flowHistoryEmpty(page)],
      ['NAV-CHOOSER', () => flowChooserNavigation(page)],
      ['AMOUNT-VALIDATION', () => flowAmountValidation(page)],
      ['BANK-GATING', () => flowBankGating(page)],
      ['N14', () => flowWalletConnectionError(page)],
      ['SESSION-RESTORE', () => flowSessionRestore(page)],
      ['N09', () => flowRecoveryCodeRejected(page)],
    ]) {
      if (flowFilter.length > 0 && !flowFilter.includes(label)) continue;
      process.stdout.write(`\n=== FLOW ${label} ===\n`);
      try {
        await fn();
      } catch (error) {
        const message = String((error && error.message) || error).slice(0, 300);
        process.stdout.write(`FLOW ${label} FAILED: ${message}\n`);
        failures.push(`${label}: ${message}`);
        notes.push(`flow ${label}: ${message}`);
        await page
          .unrouteAll({ behavior: 'ignoreErrors' })
          .catch(() => {});
        await page.goto(EXPO, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
        await page.waitForTimeout(1500);
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }

  assertions.counters = counters;
  // Hard boundaries of this round — asserted, not assumed.
  if (counters.quotePost !== 0) failures.push(`boundary: ${counters.quotePost} quote POST(s) issued`);
  if (counters.accountEnquiry !== 0)
    failures.push(`boundary: ${counters.accountEnquiry} account-enquiry POST(s) issued`);
  if (counters.withdrawalPost !== 0)
    failures.push(`boundary: ${counters.withdrawalPost} withdrawal-commitment POST(s) issued`);
  if (counters.transferConfirm !== 0)
    failures.push(`boundary: ${counters.transferConfirm} transfer confirm POST(s) issued`);

  const manifestDoc = {
    round: 'arena20-round4',
    flowsFilter: flowFilter.length > 0 ? flowFilter : 'all',
    capturedAt: new Date().toISOString(),
    head,
    expo: EXPO,
    elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
    boundaries: {
      financialWrites: 'none (no quote POST, no confirm, no withdrawal commitment, no /fund)',
      providerCalls: 'none (no account-enquiry, no KYC submission, console OTP only)',
      eligibilityFixtureSql: 'none (read-only DB access; no TTL or validity is altered)',
      round3Harness: 'never rerun; round3 evidence reused as-is for design comparison',
      openProviderStates: 'O11 integrated capture + N02–N05 live reachability remain open',
      openNativeStates: 'Android playback/splash handoff remain open (no SDK/adb)',
    },
    assertions,
    notes,
    failures,
    files: manifest,
  };
  fs.writeFileSync(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifestDoc, null, 2)}\n`);

  const ok = manifest.filter((f) => f.status === 'ok').length;
  process.stdout.write(
    `\nDONE ${ok}/${manifest.length} shots captured; failures=${JSON.stringify(failures)}\n` +
      `ASSERTIONS ${JSON.stringify(assertions)}\n` +
      `OUT ${OUT}\n`,
  );
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
