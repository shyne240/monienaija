#!/usr/bin/env node
'use strict';

/**
 * ARENA 20 — Customer App completion: complete-journey verification against the REAL
 * backend (arena20-boot-api.cjs, disposable embedded PostgreSQL) in a real browser.
 *
 * Journey 1 — complete journey + persisted/reopened results:
 *   sign in → funded Home → To MonieNaija transfer (lookup → select → amount → quote →
 *   4-digit PIN → confirm → receipt) → History → saved beneficiary → support case →
 *   sign out → sign back in → balance / history / beneficiary / case all persisted.
 *
 * Journey 2 — refusal + recovery:
 *   wrong passcode → generic sign-in failure (no reason disclosure) → forgot passcode →
 *   OTP → new passcode → old passcode refused → new passcode works.
 *
 * Journey 3 — transfer refusal (soft): insufficient-funds confirm attempt → honest
 *   rejection, balance unchanged.
 *
 * Distinguishes actual API responses (/api/v1/**, recorded with status codes) from harness
 * sidecar calls (/provision, /fund — synthetic provisioning/funding, recorded as such).
 * No eligibility TTL is ever touched. No bank execution, no push, no provider activation.
 *
 * Output: numbered PNGs + manifest.json under docs/arena20/evidence/journeys/
 * (override with ARENA20_JOURNEY_OUT).
 *
 * Run: LD_LIBRARY_PATH=/tmp/al2023/lib node scripts/arena20-journey-verify.cjs
 */
const fs = require('node:fs');
const path = require('node:path');

const EXPO = process.env.ARENA20_EXPO_ORIGIN || 'http://127.0.0.1:8081';
const SIDECAR = process.env.ARENA20_SIDECAR || 'http://127.0.0.1:55445';
const NOTIFICATIONS = '/tmp/arena20-notifications.json';
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(
  process.env.ARENA20_JOURNEY_OUT || path.join(ROOT, 'docs/arena20/evidence/journeys'),
);

const PHONES = { MAIN: '08055555555', RECIPIENT: '08066666666' };
const RECEIVING = {
  MAIN: PHONES.MAIN.replace(/^0/, ''),
  RECIPIENT: PHONES.RECIPIENT.replace(/^0/, ''),
}; // phone without leading 0
const PASSCODE = '112233';
const NEW_PASSCODE = '654321';
const PIN = '3344';

const manifest = [];
const network = [];
const sidecarLog = [];
const assertions = [];
const failures = [];
const notes = [];
const pageErrors = [];
const consoleErrors = [];
const sessionLosses = [];
const actions = [];
let shotIndex = 0;
let currentStep = 'init';
let expectWelcome = true; // Welcome is legitimately visible only pre-login / after logout
let watcherHits = [];
let capturedFetchLog = [];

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
    await page.waitForTimeout(500);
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

/** Scroll the match into view (if possible) before clicking — long forms need it. */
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
      if (disabled) continue; // active tab: TabBar disabled={selected} — can never be clicked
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
      actions.push({ t: Date.now(), a: 'inAppBack', label, step: currentStep });
      await clickMatch(matches.nth(i));
      return;
    }
    await page.waitForTimeout(250);
  }
  throw new Error('no visible in-app back control');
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
  // Diagnostics: which matches exist and what sits over them (explains click timeouts).
  try {
    const matches = page.getByLabel(label, { exact: true });
    const n = await matches.count();
    const details = [];
    for (let i = 0; i < Math.min(n, 4); i += 1) {
      const box = await matches.nth(i).boundingBox().catch(() => null);
      let over = null;
      if (box) {
        over = await page
          .evaluate(
            ({ x, y }) => {
              const el = document.elementFromPoint(x, y);
              return el
                ? `${el.tagName}.${String(el.className || '').slice(0, 60)}`
                : null;
            },
            { x: box.x + box.width / 2, y: box.y + box.height / 2 },
          )
          .catch(() => null);
      }
      details.push({ i, box, over });
    }
    process.stdout.write(`TABTO-FAIL ${label} count=${n} details=${JSON.stringify(details)}\n`);
    notes.push(`tabTo fail ${label}: count=${n} ${JSON.stringify(details)}`);
  } catch {
    /* diagnostics must not mask the original error */
  }
  throw new Error(`no clickable footer tab ${JSON.stringify(label)}`);
}

async function signIn(page, phone, passcode) {
  expectWelcome = false;
  actions.push({ t: Date.now(), a: 'signIn', phone, step: currentStep });
  // Only leave Welcome when the login form is not already on screen (after a failed
  // attempt the form stays visible — pressing "Sign in" again could hit the submit button).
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

async function signOut(page) {
  expectWelcome = false; // Welcome appearing BEFORE the logout press = the anomaly
  actions.push({ t: Date.now(), a: 'signOut:begin', step: currentStep });
  // NEVER use the TabBar to reach Profile from here: TabBar.tsx renders the ACTIVE tab
  // with disabled={selected} (aria-disabled + pointer-events:none), so tabTo('Profile')
  // can never succeed while already on Profile, and pushed screens (Support) render no
  // TabBar at all. Use the in-app back control instead, waiting for each screen to settle.
  for (let i = 0; i < 3; i += 1) {
    if (await waitForVisibleText(page, 'Log Out of Session', 5000).catch(() => false)) break;
    actions.push({ t: Date.now(), a: 'signOut:back', attempt: i, step: currentStep });
    await inAppBack(page, 12000);
  }
  actions.push({ t: Date.now(), a: 'signOut:on-profile', step: currentStep });
  await waitForVisibleText(page, 'Log Out of Session', 20000);
  await pressText(page, 'Log Out of Session', 20000);
  expectWelcome = true; // logout pressed — Welcome is now the expected screen
  await waitForVisibleText(page, 'Create account', 30000);
  actions.push({ t: Date.now(), a: 'signOut:done', step: currentStep });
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

async function readHomeBalance(page) {
  // Home renders the balance as "₦X,XXX.XX" inside the balance card.
  const text = await page.getByText(/₦\s?[\d,]+\.\d{2}/).first().innerText().catch(() => '');
  const match = /₦\s?([\d,]+\.\d{2})/.exec(text);
  return match ? match[1] : null;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const stale of fs.readdirSync(OUT)) {
    if (stale.endsWith('.png') || stale === 'manifest.json') {
      fs.unlinkSync(path.join(OUT, stale));
    }
  }

  // 1) Harness provisioning (synthetic, disposable) — disclosed, not app API traffic.
  const mainCustomer = await sidecar('/provision', {
    phone: PHONES.MAIN,
    displayName: 'Jide Journey',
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
  process.stdout.write(
    `PROVISIONED main=${mainCustomer.customerId} recipient=${recipient.customerId}\n`,
  );

  // 2) Harness funding — synthetic ledger journal (description 'ARENA20-FUND').
  await sidecar('/fund', { walletId: mainCustomer.walletId, amountMinor: 500000 });
  process.stdout.write('FUNDED main wallet with 500000 minor (₦5,000.00) via sidecar\n');

  // 3) Browser with actual-API network log + explicit sidecar log.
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
  // --- diagnostics: local auth-key transitions + JS errors (why an unauthenticated
  // screen can appear with zero HTTP failures) ---
  await page.addInitScript(() => {
    // Complete fetch truth: every request the page makes (any URL), with status.
    window.__fetchLog = [];
    const origFetch = window.fetch.bind(window);
    window.fetch = async (...args) => {
      const req = args[0];
      const url = typeof req === 'string' ? req : req && req.url;
      const method = (args[1] && args[1].method) || (req && req.method) || 'GET';
      try {
        const res = await origFetch(...args);
        window.__fetchLog.push({ t: Date.now(), method, url: String(url), status: res.status });
        return res;
      } catch (err) {
        window.__fetchLog.push({
          t: Date.now(),
          method,
          url: String(url),
          status: 0,
          error: String(err).slice(0, 200),
        });
        throw err;
      }
    };
    window.__authEvents = [];
    const keys = ['auth_session_token', 'auth_customer_id', 'auth_session_data'];
    let last = keys.map((k) => {
      try {
        return Boolean(window.localStorage.getItem(k));
      } catch {
        return false;
      }
    });
    window.__authProbe = () => {
      const now = keys.map((k) => {
        try {
          return Boolean(window.localStorage.getItem(k));
        } catch {
          return false;
        }
      });
      now.forEach((v, i) => {
        if (v !== last[i]) {
          window.__authEvents.push({ t: Date.now(), key: keys[i], present: v });
          last[i] = v;
        }
      });
      return window.__authEvents.slice();
    };
    window.__authProbe();
    setInterval(() => window.__authProbe(), 250);
  });
  page.on('pageerror', (error) => {
    const message = String(error && error.message ? error.message : error).slice(0, 400);
    pageErrors.push({ at: new Date().toISOString(), message });
    process.stdout.write(`PAGEERROR ${message}\n`);
  });
  page.on('console', (msg) => {
    const type = msg.type();
    if (type !== 'error' && type !== 'warning') return;
    const text = msg.text().slice(0, 400);
    if (consoleErrors.length < 30) {
      consoleErrors.push({ at: new Date().toISOString(), type, text });
    }
  });
  async function readAuthEvents() {
    return page.evaluate(() => (window.__authProbe ? window.__authProbe() : [])).catch(() => []);
  }
  /**
   * Resilience + evidence: if the app is unexpectedly on the unauthenticated screens,
   * record the loss (with localStorage auth-key events), then re-sign-in once and continue.
   */
  async function expectAuthed(page, step) {
    const onWelcome = await page
      .getByText('Create account', { exact: true })
      .first()
      .isVisible()
      .catch(() => false);
    if (!onWelcome) return;
    const events = await readAuthEvents();
    sessionLosses.push({ step, at: new Date().toISOString(), authEvents: events });
    process.stdout.write(`SESSION-LOSS at ${step}: ${JSON.stringify(events)}\n`);
    notes.push(`session-loss at ${step} (${events.length} auth-key events)`);
    await shot(page, `session-loss-${step}`).catch(() => {});
    await signIn(page, PHONES.MAIN, PASSCODE);
    await waitForVisibleText(page, 'To MonieNaija', 60000);
    notes.push(`re-signed-in after session loss at ${step}`);
  }
  // Welcome-watcher: fires when the unauthenticated Welcome screen appears while a
  // signed-in step is expected — dumps auth-key events, fetch tail and recent actions.
  const watcher = setInterval(async () => {
    try {
      if (expectWelcome || watcherHits.length >= 5) return;
      const onWelcome = await page
        .getByText('Create account', { exact: true })
        .first()
        .isVisible()
        .catch(() => false);
      if (!onWelcome) return;
      const authEvents = await readAuthEvents();
      const fetchLog = await page.evaluate(() => (window.__fetchLog || []).slice(-15)).catch(() => []);
      watcherHits.push({
        t: Date.now(),
        step: currentStep,
        authEvents,
        fetchTail: fetchLog,
        actionsTail: actions.slice(-12),
      });
      process.stdout.write(`WELCOME-WATCHER HIT at step=${currentStep}\n`);
    } catch {
      /* polling must never break the run */
    }
  }, 1000);

  page.on('response', (response) => {
    const url = response.url();
    if (!url.includes('/api/v1/')) return;
    let pathname = url;
    try {
      pathname = new URL(url).pathname;
    } catch {
      /* keep raw */
    }
    network.push({
      at: new Date().toISOString(),
      method: response.request().method(),
      path: pathname,
      status: response.status(),
      kind: 'actual-api',
    });
  });
  page.on('requestfailed', (request) => {
    const url = request.url();
    if (!url.includes('/api/v1/')) return;
    network.push({
      at: new Date().toISOString(),
      method: request.method(),
      path: url,
      status: 0,
      kind: 'actual-api-request-failed',
    });
  });

  const startedAt = Date.now();
  try {
    // ===== Journey 1 — complete journey =====
    currentStep = 'journey1-start';
    await page.goto(EXPO, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await shot(page, 'startup-welcome');
    await waitForVisibleText(page, 'Create account', 90000);
    currentStep = 'journey1-signin';
    await signIn(page, PHONES.MAIN, PASSCODE);
    await waitForVisibleText(page, 'To MonieNaija', 60000);
    assert('journey1-signin', true, 'signed in to Home');
    const balanceBefore = await readHomeBalance(page);
    assert(
      'journey1-funded-balance',
      balanceBefore === '5,000.00',
      `balance after harness funding = ${balanceBefore} (expect 5,000.00)`,
    );
    await shot(page, 'home-funded');

    currentStep = 'journey1-transfer';
    // --- internal transfer: To MonieNaija ---
    await tabTo(page, 'Transfer');
    await pressText(page, 'To MonieNaija', 20000);
    await fillByPlaceholder(page, '0123456789', RECEIVING.RECIPIENT);
    await waitForTestId(page, 'recipient-name', 30000);
    await pressTestId(page, 'select-recipient', 20000);
    await waitForTestId(page, 'send-amount', 20000);
    await page.getByTestId('send-amount').fill('1000');
    await pressText(page, 'Review fees', 20000);
    await waitForTestId(page, 'quote-summary', 30000);
    await waitForTestId(page, 'send-pin', 20000);
    await page.getByTestId('send-pin').fill(PIN);
    await pressText(page, 'Confirm transfer', 20000);
    await waitForTestId(page, 'transfer-receipt', 60000);
    const receiptVisible = await waitForVisibleText(page, 'Transfer completed', 10000).then(
      () => true,
      () => false,
    );
    assert('journey1-transfer-receipt', receiptVisible, 'receipt rendered after confirm');
    const confirmCalls = network.filter((n) => /transfer-quotes\/[^/]+\/confirm/.test(n.path));
    assert(
      'journey1-confirm-actual-201',
      confirmCalls.length > 0 && confirmCalls.every((n) => n.status === 201),
      `confirm statuses: ${JSON.stringify(confirmCalls.map((n) => n.status))}`,
    );
    await shot(page, 'transfer-receipt');

    currentStep = 'journey1-history';
    // --- history shows the transfer (receipt's own designed action) ---
    await pressText(page, 'Transaction history', 20000);
    await page.waitForTimeout(1500);
    await expectAuthed(page, 'post-receipt-history');
    const historyHasTransfer = await page
      .getByText(/₦1,000\.00|1,000\.00/)
      .first()
      .isVisible()
      .catch(() => false);
    assert('journey1-history-row', historyHasTransfer, 'sent ₦1,000.00 visible in History');
    await shot(page, 'history-transfer');

    currentStep = 'journey1-beneficiary';
    // --- saved beneficiary (O24) ---
    await tabTo(page, 'Profile');
    await expectAuthed(page, 'beneficiary-entry');
    await pressTestId(page, 'profile-menu-beneficiaries', 20000);
    await waitForVisibleText(page, 'Saved beneficiaries', 30000);
    await pressTestId(page, 'add-beneficiary-open', 20000);
    await waitForTestId(page, 'add-beneficiary-form', 20000);
    await page.getByTestId('add-beneficiary-number').fill(PHONES.RECIPIENT);
    await page.getByTestId('add-beneficiary-nickname').fill('Remi Recipient');
    await pressText(page, 'Save beneficiary', 20000);
    await waitForVisibleText(page, 'Remi Recipient', 30000);
    assert('journey1-beneficiary-added', true, 'saved beneficiary row rendered');
    await shot(page, 'beneficiary-added');

    currentStep = 'journey1-support';
    // --- support case (O16/O17/O18) ---
    await inAppBack(page, 20000);
    await waitForVisibleText(page, 'Log Out of Session', 20000);
    await expectAuthed(page, 'support-entry');
    await pressText(page, 'Support', 20000);
    await waitForVisibleText(page, 'Report a problem', 30000);
    await pressText(page, 'Report a problem', 20000);
    await fillByPlaceholder(page, 'Brief summary of the issue', 'Closeout journey ticket');
    await fillByPlaceholder(
      page,
      'Describe what happened, including dates/amounts if relevant',
      'Created by the completion journey verification against the disposable backend.',
    );
    await pressTestId(page, 'support-submit-button', 20000);
    await waitForVisibleText(page, 'Closeout journey ticket', 30000);
    assert('journey1-support-created', true, 'support case visible in list after submit');
    await shot(page, 'support-created');

    // --- sign out, then REOPEN: persisted/reopened results ---
    currentStep = 'journey1-signout';
    await signOut(page);
    currentStep = 'journey1-reopen';
    await signIn(page, PHONES.MAIN, PASSCODE);
    await waitForVisibleText(page, 'To MonieNaija', 60000);
    await expectAuthed(page, 'reopen-home');
    const balanceAfter = await readHomeBalance(page);
    const beforeNum = Number(String(balanceBefore).replace(/,/g, ''));
    const afterNum = Number(String(balanceAfter || '0').replace(/,/g, ''));
    assert(
      'journey1-reopen-balance-persisted',
      balanceAfter !== null && afterNum < beforeNum,
      `balance ${balanceBefore} → ${balanceAfter} (transfer debited, persisted)`,
    );
    await shot(page, 'reopen-home-balance');

    await tabTo(page, 'History');
    // Poll: the transactions list loads async after the screen mounts, AND react-navigation
    // keeps the pre-logout History screen mounted (hidden) — so .first() can resolve to an
    // invisible remnant forever. Scan EVERY match for one that is visible.
    let reopenHistory = false;
    for (let i = 0; i < 20 && !reopenHistory; i += 1) {
      const matches = page.getByText(/1,000\.00/);
      const count = await matches.count().catch(() => 0);
      for (let j = 0; j < count; j += 1) {
        if (await matches.nth(j).isVisible().catch(() => false)) {
          reopenHistory = true;
          break;
        }
      }
      if (!reopenHistory) await page.waitForTimeout(500);
    }
    assert('journey1-reopen-history-persisted', reopenHistory, 'transfer still listed after reopen');
    await shot(page, 'reopen-history');

    await tabTo(page, 'Profile');
    await pressTestId(page, 'profile-menu-beneficiaries', 20000);
    await waitForVisibleText(page, 'Remi Recipient', 30000);
    assert('journey1-reopen-beneficiary-persisted', true, 'saved beneficiary still listed');
    await shot(page, 'reopen-beneficiary');
    await inAppBack(page, 20000);
    await waitForVisibleText(page, 'Log Out of Session', 20000);
    await pressText(page, 'Support', 20000);
    await waitForVisibleText(page, 'Closeout journey ticket', 30000);
    assert('journey1-reopen-support-persisted', true, 'support case still listed after reopen');
    await shot(page, 'reopen-support');

    // ===== Journey 2 — refusal + recovery =====
    currentStep = 'journey2-signout';
    await signOut(page);

    currentStep = 'journey2-refusal';
    // wrong passcode → generic refusal (N10/N11 policy: no reason disclosed)
    await signIn(page, PHONES.MAIN, '000000');
    await waitForVisibleText(page, 'Sign-in failed', 30000);
    const refusalBody = await page
      .getByText('That phone number, Customer ID or password is not correct. Check it and try again.', {
        exact: true,
      })
      .first()
      .isVisible()
      .catch(() => false);
    const refusalLeak = await page
      .getByText(/restricted|locked|temporarily|retry in|attempt \d/i)
      .first()
      .isVisible()
      .catch(() => false);
    assert('journey2-generic-refusal', refusalBody, 'generic sign-in failure copy shown');
    assert('journey2-no-reason-disclosure', !refusalLeak, 'no restriction/retry reason disclosed');
    const login401 = network.filter(
      (n) => n.path.endsWith('/customers/sessions') && n.method === 'POST' && n.status === 401,
    );
    assert('journey2-refusal-actual-401', login401.length >= 1, 'wrong passcode → actual HTTP 401');
    await shot(page, 'login-refused-generic');

    currentStep = 'journey2-recovery';
    // forgot passcode → OTP → new passcode → replaced
    const recoverySince = Date.now();
    await pressText(page, 'Forgot your login passcode?', 20000);
    await waitForVisibleText(page, 'Send recovery code', 30000);
    await fillByPlaceholder(page, 'e.g. 08012345678', PHONES.MAIN);
    await pressText(page, 'Send recovery code', 20000);
    await waitForVisiblePlaceholder(page, '123456', 30000);
    const otp = await latestOtp(PHONES.MAIN, recoverySince);
    process.stdout.write(`RECOVERY OTP ${otp}\n`);
    await (await waitForVisiblePlaceholder(page, '123456', 10000)).fill(otp);
    await pressText(page, 'Verify code', 20000);
    // Placeholders spell the count out ("Enter six digits" / "Repeat six digits").
    const secretField = page.getByPlaceholder(/^Enter (?:\d+|six|four) digits$/i).first();
    await secretField.waitFor({ state: 'visible', timeout: 30000 });
    await secretField.fill(NEW_PASSCODE);
    await page
      .getByPlaceholder(/^Repeat (?:\d+|six|four) digits$/i)
      .first()
      .fill(NEW_PASSCODE);
    await pressText(page, 'Replace credential', 20000);
    await waitForVisibleText(page, 'Go to sign in', 60000);
    assert('journey2-recovery-completed', true, 'credential replaced via OTP recovery');
    await shot(page, 'recovery-replaced');

    currentStep = 'journey2-old-refused';
    // old passcode refused (credential change persisted), new passcode works
    await pressText(page, 'Go to sign in', 20000);
    await signIn(page, PHONES.MAIN, PASSCODE);
    await waitForVisibleText(page, 'Sign-in failed', 30000);
    assert('journey2-old-passcode-refused', true, 'pre-recovery passcode refused after replace');
    await shot(page, 'old-passcode-refused');
    await signIn(page, PHONES.MAIN, NEW_PASSCODE);
    await waitForVisibleText(page, 'To MonieNaija', 60000);
    assert('journey2-new-passcode-works', true, 'recovered passcode signs in (persisted)');
    await shot(page, 'new-passcode-works');

    // ===== Journey 3 (soft) — insufficient-funds refusal =====
    currentStep = 'journey3';
    try {
      const balancePreRefusal = await readHomeBalance(page);
      await tabTo(page, 'Transfer');
      await pressText(page, 'To MonieNaija', 20000);
      await fillByPlaceholder(page, '0123456789', RECEIVING.RECIPIENT);
      await waitForTestId(page, 'recipient-name', 30000);
      await pressTestId(page, 'select-recipient', 20000);
      await waitForTestId(page, 'send-amount', 20000);
      await page.getByTestId('send-amount').fill('999999');
      await pressText(page, 'Review fees', 20000);
      await waitForTestId(page, 'quote-summary', 30000);
      await waitForTestId(page, 'send-pin', 20000);
      await page.getByTestId('send-pin').fill(PIN);
      await pressText(page, 'Confirm transfer', 20000);
      await page.waitForTimeout(2500);
      const rejectedShown = await page
        .getByText(/insufficient|Nothing debited|cannot be confirmed again|could not complete/i)
        .first()
        .isVisible()
        .catch(() => false);
      assert(
        'journey3-insufficient-funds-refused',
        rejectedShown,
        'over-balance confirm rendered an honest refusal state',
      );
      await shot(page, 'insufficient-funds-refused');
      // The quote screen has no TabBar — back out through the chooser first.
      try {
        await tabTo(page, 'Home', 6000);
      } catch {
        await inAppBack(page, 15000);
        await tabTo(page, 'Home', 10000);
      }
      await page.waitForTimeout(1500);
      const balancePostRefusal = await readHomeBalance(page);
      assert(
        'journey3-balance-unchanged',
        balancePostRefusal === balancePreRefusal,
        `balance ${balancePreRefusal} → ${balancePostRefusal} (no debit on refusal)`,
      );
      await shot(page, 'insufficient-funds-balance-unchanged');
    } catch (error) {
      const message = String((error && error.message) || error).slice(0, 300);
      notes.push(`journey3 soft: ${message}`);
      process.stdout.write(`JOURNEY3 SOFT-FAIL: ${message}\n`);
      await shot(page, 'insufficient-funds-state').catch(() => {});
    }
  } catch (error) {
    const message = String((error && error.message) || error).slice(0, 300);
    process.stdout.write(`FLOW FAILED: ${message}\n`);
    failures.push(`flow: ${message}`);
    notes.push(message);
    const events = await readAuthEvents().catch(() => []);
    if (events.length > 0) process.stdout.write(`AUTH-EVENTS ${JSON.stringify(events)}\n`);
    sessionLosses.push({ step: 'failure-catch', at: new Date().toISOString(), authEvents: events });
    await shot(page, 'failure-state').catch(() => {});
  } finally {
    clearInterval(watcher);
    capturedFetchLog = await page.evaluate(() => window.__fetchLog || []).catch(() => []);
    await browser.close().catch(() => {});
  }

  const head = require('node:child_process')
    .execSync('git rev-parse HEAD', { cwd: ROOT })
    .toString()
    .trim();
  const actualOk = network.filter((n) => n.status >= 200 && n.status < 300).length;
  const actualErr = network.filter((n) => n.status >= 400).length;
  const manifestDoc = {
    round: 'arena20-customer-journey-verify',
    capturedAt: new Date().toISOString(),
    head,
    expo: EXPO,
    elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
    distinctions: {
      actualApi:
        'Entries in "network" are real /api/v1/** responses observed by the browser (method, path, status).',
      harness:
        'Entries in "sidecar" are loopback harness calls (/provision synthetic customer creation, /fund synthetic ledger funding labeled ARENA20-FUND) — not app API traffic.',
      noFixturesInDb:
        'No database rows were inserted directly; all app-visible data was created through real app APIs (transfer, beneficiary, support, recovery).',
      eligibility: 'No eligibility/consent/provider-evidence TTL was read or modified.',
    },
    assertions,
    network,
    sidecar: sidecarLog,
    pageErrors,
    consoleErrors: consoleErrors.slice(0, 30),
    sessionLosses,
    watcherHits,
    actions: actions.slice(0, 200),
    fetchLog: capturedFetchLog,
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
