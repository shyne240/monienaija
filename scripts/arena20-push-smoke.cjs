#!/usr/bin/env node
'use strict';

/**
 * ARENA 20 bounded push closeout — focused real-browser smoke from normal navigation:
 *
 *   sign-in → Home → notification history → permitted destination → logout
 *
 * Runs against the real Expo web bundle (:8081) and the real API (arena20-boot-api.cjs,
 * disposable socket-only embedded PostgreSQL). Every /api/v1/** response the page receives
 * is recorded with its status code (actual API traffic); the single notification row shown
 * in the history is a SEEDED FIXTURE inserted directly into the disposable database and is
 * labeled as such — no push was received by this browser, and browser evidence does not
 * prove native registration or delivery.
 *
 * Output: numbered PNGs + manifest.json (with the network log) under
 * docs/arena20/evidence/push-smoke/ (override with ARENA20_SMOKE_OUT).
 *
 * Run (LD_LIBRARY_PATH is required for the bundled Chromium):
 *   LD_LIBRARY_PATH=/tmp/al2023/lib node scripts/arena20-push-smoke.cjs
 */
const fs = require('node:fs');
const path = require('node:path');

const EXPO = process.env.ARENA20_EXPO_ORIGIN || 'http://127.0.0.1:8081';
const SIDECAR = process.env.ARENA20_SIDECAR || 'http://127.0.0.1:55445';
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(
  process.env.ARENA20_SMOKE_OUT || path.join(ROOT, 'docs/arena20/evidence/push-smoke'),
);

const PHONE = '08033333333';
const PASSCODE = '112233';
const PIN = '334455';
const REFERENCE = 'mn-8033333333';

const manifest = [];
const network = [];
const assertions = [];
const failures = [];
const notes = [];
let shotIndex = 0;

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
        /* visible but not clickable right now — next match */
      }
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`no clickable footer tab ${JSON.stringify(label)}`);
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

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const stale of fs.readdirSync(OUT)) {
    if (stale.endsWith('.png') || stale === 'manifest.json') {
      fs.unlinkSync(path.join(OUT, stale));
    }
  }

  // 1) Real provisioning through the loopback sidecar (ACTIVE + KYC + wallet + passcode/PIN).
  const provisioned = await sidecar('/provision', {
    phone: PHONE,
    displayName: 'Sade Closeout',
    passcode: PASSCODE,
    pin: PIN,
    reference: REFERENCE,
  });
  process.stdout.write(`PROVISIONED ${JSON.stringify(provisioned)}\n`);
  const customerId = provisioned.customerId;

  // 2) Seeded FIXTURE notification row — inserted straight into the disposable database.
  //    Clearly labeled; no push was received and none is claimed.
  const db = await connectDb();
  const fixtureKey = `closeout-smoke-${Date.now()}`;
  await db.query(
    `INSERT INTO notification_deliveries
       (event_type, event_key, aggregate_type, recipient_type, recipient_id, channel,
        destination, payload, message, status, attempts)
     VALUES ('transfer.completed', $1, 'TRANSFER', 'CUSTOMER', $2, 'PUSH',
             'inbox',
             '{"reference":"SMOKE-REF-001","fixture":true}',
             'Fixture row for the closeout smoke — no push was delivered to this browser.',
             'SENT', 0)`,
    [fixtureKey, customerId],
  );
  process.stdout.write(`FIXTURE notification seeded for customer ${customerId}\n`);
  await db.end();

  // 3) Browser with an actual-API network log.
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
    // --- sign-in ---
    await page.goto(EXPO, { waitUntil: 'domcontentloaded', timeout: 120000 });
    // Best-effort startup frame (the approved brand GIF shows while the session hydrates).
    await shot(page, 'startup-gif-best-effort');
    await waitForVisibleText(page, 'Create account', 90000);
    await pressText(page, 'Sign in', 60000);
    const sixDigit = await waitForVisiblePlaceholder(page, '••••••', 30000);
    assert(
      'login-six-digit-surface',
      Boolean(sixDigit),
      'approved six-digit login passcode field visible',
    );
    await shot(page, 'login-six-digit');
    await fillByPlaceholder(page, 'e.g. 08012345678', PHONE);
    await (await waitForVisiblePlaceholder(page, '••••••', 20000)).fill(PASSCODE);
    await waitForTestId(page, 'login-submit', 20000);
    await page.getByTestId('login-submit').click();
    await waitForVisibleText(page, 'To MonieNaija', 60000);
    assert('home-rendered', true, "'To MonieNaija' home visible after sign-in");
    await shot(page, 'home');

    // --- notification history ---
    await tabTo(page, 'Profile');
    const profileMarks = await Promise.all(
      ['Notifications', 'Log Out of Session', 'Transaction PIN'].map((label) =>
        page
          .getByText(label, { exact: true })
          .first()
          .isVisible()
          .catch(() => false),
      ),
    );
    assert(
      'profile-approved-actions',
      profileMarks.every(Boolean),
      `Notifications/Log Out/Transaction PIN visible: ${JSON.stringify(profileMarks)}`,
    );
    await shot(page, 'profile');
    await pressText(page, 'Notifications', 30000);
    await waitForVisibleText(page, 'Notifications', 30000);
    await waitForVisibleText(page, 'Transfer Completed', 30000);
    assert(
      'history-shows-seeded-fixture',
      true,
      "'Transfer Completed' is the SEEDED FIXTURE row (no push received)",
    );
    await shot(page, 'notification-history');

    // --- permitted destination (approved footer navigation to History) ---
    await inAppBack(page, 20000);
    await waitForVisibleText(page, 'Log Out of Session', 20000);
    await tabTo(page, 'History');
    await waitForVisiblePlaceholder(page, 'Search recipients, reference or amount', 30000);
    assert(
      'permitted-destination-history',
      true,
      'Transactions (History) rendered via approved TabBar navigation',
    );
    await shot(page, 'permitted-destination-history');

    // --- logout ---
    await tabTo(page, 'Profile');
    await waitForVisibleText(page, 'Log Out of Session', 20000);
    await pressText(page, 'Log Out of Session', 30000);
    await waitForVisibleText(page, 'Create account', 30000);
    await pressText(page, 'Sign in', 30000);
    const sixDigitAfter = await waitForVisiblePlaceholder(page, '••••••', 30000);
    assert(
      'logout-returns-to-six-digit-sign-in',
      Boolean(sixDigitAfter),
      'signed out; six-digit sign-in surface intact',
    );
    await shot(page, 'logout-signed-out');
  } catch (error) {
    const message = String((error && error.message) || error).slice(0, 300);
    process.stdout.write(`FLOW FAILED: ${message}\n`);
    failures.push(`flow: ${message}`);
    notes.push(message);
    await shot(page, 'failure-state').catch(() => {});
  } finally {
    await browser.close().catch(() => {});
  }

  const head = require('node:child_process')
    .execSync('git rev-parse HEAD', { cwd: ROOT })
    .toString()
    .trim();
  const actualApiCalls = network.filter((n) => n.status >= 200 && n.status < 400).length;
  const manifestDoc = {
    round: 'arena20-push-closeout-smoke',
    capturedAt: new Date().toISOString(),
    head,
    expo: EXPO,
    elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
    distinctions: {
      actualApi:
        'Every entry in "network" is a real /api/v1/** response observed by the browser (method, path, status).',
      fixture:
        'The single notification row ("Transfer Completed", reference SMOKE-REF-001) was INSERTed into the disposable database as a labeled fixture; it was not produced by a push.',
      native:
        'Browser evidence does not prove native registration or delivery. No push was sent; no device was involved.',
    },
    fixture: {
      table: 'notification_deliveries',
      event_type: 'transfer.completed',
      event_key: fixtureKey,
      recipient: customerId,
      reference: 'SMOKE-REF-001',
    },
    assertions,
    network,
    notes,
    failures,
    files: manifest,
  };
  fs.writeFileSync(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifestDoc, null, 2)}\n`);

  const ok = manifest.filter((f) => f.status === 'ok').length;
  process.stdout.write(
    `\nDONE ${ok}/${manifest.length} shots; assertions=${assertions.filter((a) => a.ok).length}/${assertions.length} ok; actualApiCalls=${actualApiCalls}; failures=${JSON.stringify(failures)}\nOUT ${OUT}\n`,
  );
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
