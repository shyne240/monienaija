/**
 * ARENA 20 Phase C browser probe — functional/navigation check of the completed journeys
 * on the exact working-tree revision, BEFORE any consolidated capture run:
 *
 *   1. Home shortcuts (To MonieNaija / To Banks / Add money) + footer tabs
 *   2. Transfer chooser exposes the two separate routes
 *   3. Internal automatic lookup: match (no Verify button) → explicit selection → amount;
 *      definitive no-match; incomplete input issues NO lookup request
 *   4. To Banks entry: bank picker (seeded directory), automatic enquiry states
 *      (not-found + resolved via clearly LABELED browser route fixtures), outage copy
 *   5. Fixture-labeled amount → review presentation (execution disabled)
 *   6. Footer navigation Home / History / Profile
 *
 * Route overrides in step 4/5 are browser-side fixtures — screenshots are labeled
 * "induced (route fixture)", never as live provider results.
 *
 * Usage (repo root, with boot-api + Metro web already running):
 *   LD_LIBRARY_PATH=/tmp/al2023/lib node scripts/arena20-probe-phasec.cjs
 */
const path = require('path');
const fs = require('fs');

const ROOT = process.cwd();
const EXPO = process.env.ARENA20_EXPO_ORIGIN || 'http://127.0.0.1:8081';
const SIDECAR = process.env.ARENA20_SIDECAR || 'http://127.0.0.1:55445';
const OUT = process.env.ARENA20_PROBE_OUT || 'docs/arena20/evidence/phasec-probe';
const PHONES = { A: '08011111111', B: '08022222222' };
const PASSCODE = '112233';

const results = [];
const failures = [];
let shotIndex = 0;

function record(file, name, status, detail) {
  results.push({ file, name, status, detail: detail || null });
  if (status !== 'ok') failures.push(name);
  process.stdout.write(`${status === 'ok' ? 'OK  ' : 'FAIL'} ${name}${detail ? ` :: ${detail}` : ''}\n`);
}

async function check(name, fn) {
  try {
    await fn();
    record(null, name, 'ok');
  } catch (error) {
    record(null, name, 'fail', String(error && error.message).slice(0, 200));
  }
}

async function shot(page, name) {
  shotIndex += 1;
  const file = `${String(shotIndex).padStart(2, '0')}-${name}.png`;
  try {
    await page.screenshot({ path: path.join(OUT, file), fullPage: false });
    record(file, `shot:${name}`, 'ok');
    return file;
  } catch (error) {
    record(file, `shot:${name}`, 'fail', String(error && error.message).slice(0, 160));
    return null;
  }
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

async function visibleText(page, text, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const matches = page.getByText(text, { exact: true });
    const count = await matches.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      if (await matches.nth(i).isVisible().catch(() => false)) return true;
    }
    await page.waitForTimeout(250);
  }
  return false;
}

async function requireText(page, text, timeout = 20000) {
  if (!(await visibleText(page, text, timeout))) {
    throw new Error(`text not visible: ${JSON.stringify(text)}`);
  }
}

/** Substring visibility (paragraph copy rarely equals a whole text node). */
async function requireContains(page, fragment, timeout = 20000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const matches = page.getByText(fragment);
    const count = await matches.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      if (await matches.nth(i).isVisible().catch(() => false)) return;
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`text fragment not visible: ${JSON.stringify(fragment)}`);
}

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
  throw new Error('no back control found');
}

async function goBackToHome(page) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (await page.getByLabel('Open settings').isVisible().catch(() => false)) return;
    await inAppBack(page, 8000);
    await page.waitForTimeout(450);
  }
  if (!(await page.getByLabel('Open settings').isVisible().catch(() => false))) {
    throw new Error('did not reach Home');
  }
}

async function sidecar(route, payload) {
  const res = await fetch(`${SIDECAR}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`sidecar ${route} -> ${res.status}`);
  return res.json();
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const stale of fs.readdirSync(OUT)) {
    if (stale.endsWith('.png') || stale.endsWith('.json')) fs.unlinkSync(path.join(OUT, stale));
  }

  const ensure = async (payload, label) => {
    try {
      await sidecar('/provision', payload);
      process.stdout.write(`PROVISIONED ${label}\n`);
    } catch (error) {
      // Already provisioned on this disposable cluster — reuse it.
      process.stdout.write(`PROVISION_${label}_REUSED (${String(error.message).slice(0, 60)})\n`);
    }
  };
  await ensure(
    { phone: PHONES.A, displayName: 'Amaka Obi', passcode: PASSCODE, pin: '334455', reference: 'mn-8011111111' },
    'A',
  );
  await ensure(
    { phone: PHONES.B, displayName: 'Chidi Okeke', passcode: PASSCODE, pin: '334455', reference: 'mn-8022222222' },
    'B',
  );

  const sparticuz = (
    await import(`file://${path.join(ROOT, 'arena20-tools/node_modules/@sparticuz/chromium/build/index.js')}`)
  ).default;
  const { chromium } = require(path.join(ROOT, 'node_modules/playwright-core'));
  const executablePath = await sparticuz.executablePath();
  const browser = await chromium.launch({
    executablePath,
    args: [...sparticuz.args, '--no-sandbox'],
    timeout: 60000,
  });
  const context = await browser.newContext({ viewport: { width: 412, height: 915 } });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);

  // Count internal-lookup requests so "no lookup on incomplete input" is observable.
  let recipientLookups = 0;
  await page.route('**/transfer-recipient*', (route) => {
    recipientLookups += 1;
    return route.continue();
  });

  try {
    /* ── login ─────────────────────────────────────────────────── */
    await page.goto(EXPO, { waitUntil: 'domcontentloaded', timeout: 90000 });
    if (!(await page.getByTestId('login-submit').isVisible().catch(() => false))) {
      await pressText(page, 'Sign in', 60000);
    }
    await page.getByPlaceholder('e.g. 08012345678').fill(PHONES.A);
    await page.getByPlaceholder('••••••').fill(PASSCODE);
    await page.getByTestId('login-submit').click();
    await requireText(page, 'To MonieNaija', 45000);
    record(null, 'login', 'ok');

    /* ── 1. Home shortcuts + footer ────────────────────────────── */
    await check('home: separate shortcuts + Add money', async () => {
      await requireText(page, 'To Banks');
      await requireText(page, 'Add money');
      await requireText(page, 'Home');
      await requireText(page, 'Profile');
    });
    await shot(page, 'home-shortcuts-footer');

    /* ── 2. Footer Transfer → chooser with two routes ──────────── */
    await check('footer Transfer opens the chooser (two routes, no toggle)', async () => {
      await pressText(page, 'Transfer');
      await page.getByTestId('route-to-monienaija').waitFor({ state: 'visible', timeout: 15000 });
      await page.getByTestId('route-to-banks').waitFor({ state: 'visible', timeout: 15000 });
      if (await visibleText(page, 'Mode')) throw new Error('mode toggle copy present');
    });
    await shot(page, 'transfer-chooser');

    /* ── 3. Internal automatic lookup ──────────────────────────── */
    await check('To MonieNaija: automatic match, no Verify button, explicit selection', async () => {
      await pressText(page, 'To MonieNaija');
      await page.getByTestId('recipient-number').waitFor({ state: 'visible', timeout: 30000 });
      if (await visibleText(page, 'Verify recipient', 2000)) {
        throw new Error('manual Verify button still present');
      }
      await page.getByTestId('recipient-number').fill(PHONES.B.replace(/^0/, ''));
      await page.getByTestId('recipient-name').waitFor({ state: 'visible', timeout: 30000 });
      await requireText(page, 'Use this recipient');
      await shot(page, 'internal-match-auto');
      await pressText(page, 'Use this recipient');
      await page.getByTestId('send-amount').waitFor({ state: 'visible', timeout: 15000 });
    });
    await shot(page, 'internal-match-selected');

    await check('incomplete input issues no lookup request', async () => {
      await page.getByTestId('recipient-number').fill('12345');
      await page.waitForTimeout(1200);
      if (await page.getByTestId('recipient-name').isVisible().catch(() => false)) {
        throw new Error('identity still visible for incomplete input');
      }
      if (recipientLookups > 1) {
        // one lookup already fired for the complete number above; incomplete must add none
        throw new Error(`unexpected lookup count ${recipientLookups}`);
      }
    });

    await check('definitive no-match appears automatically', async () => {
      await page.getByTestId('recipient-number').fill('7055555555');
      await requireText(page, 'No MonieNaija account found', 20000);
      if (await page.getByTestId('recipient-name').isVisible().catch(() => false)) {
        throw new Error('identity visible on no-match');
      }
    });
    await shot(page, 'internal-no-match');

    /* ── 4. To Banks entry with labeled route fixtures ─────────── */
    await check('To Banks: honest empty directory in the disposable env', async () => {
      await goBackToHome(page);
      await requireText(page, 'To MonieNaija', 15000);
      await pressText(page, 'Transfer');
      await page.getByTestId('route-to-banks').waitFor({ state: 'visible', timeout: 15000 });
      await pressText(page, 'To Banks');
      await page.getByTestId('bank-account-number').waitFor({ state: 'visible', timeout: 30000 });
      if (await visibleText(page, 'Verify recipient', 2000)) {
        throw new Error('manual Verify button present on To Banks');
      }
      // The disposable database ships no bank-directory rows (no seed migration): the picker
      // must show the honest empty state, not fabricate banks.
      await page.getByTestId('bank-picker-toggle').click();
      await requireText(page, 'No banks match your search.', 20000);
    });
    await shot(page, 'bank-directory-empty-live');

    // LABELED browser fixture: a small directory so the picker/select flow can be exercised.
    await page.route('**/banking/banks*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            { bankCode: 'GTB', bankName: 'Guaranty Trust Bank', shortName: 'GTBank', nipSupported: true, status: 'ACTIVE' },
            { bankCode: 'ZEN', bankName: 'Zenith Bank', shortName: 'Zenith', nipSupported: true, status: 'ACTIVE' },
          ],
        }),
      }),
    );

    await check('To Banks: directory select + outage state (labeled directory fixture)', async () => {
      // Re-enter so the directory refetches against the fixture.
      await goBackToHome(page);
      await requireText(page, 'To MonieNaija', 15000);
      await pressText(page, 'Transfer');
      await pressText(page, 'To Banks');
      await page.getByTestId('bank-account-number').waitFor({ state: 'visible', timeout: 30000 });
      await page.getByTestId('bank-picker-toggle').click();
      await page.getByTestId('bank-option-GTB').waitFor({ state: 'visible', timeout: 20000 });
      await pressText(page, 'Guaranty Trust Bank');
      // Live enquiry has no provider → UNAVAILABLE is the honest truth (not a no-match).
      await page.getByTestId('bank-account-number').fill('0123456789');
      await page.getByTestId('lookup-unavailable').waitFor({ state: 'visible', timeout: 20000 });
      await requireContains(page, 'does not mean the account doesn’t exist');
    });
    await shot(page, 'bank-outage-live');

    // LABELED browser fixture: definitive not-found via route override.
    await page.unroute('**/banking/account-enquiry*').catch(() => {});
    await page.route('**/banking/account-enquiry*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ outcome: 'NOT_FOUND' }),
      }),
    );
    await check('bank no-match state (route fixture)', async () => {
      await page.getByTestId('bank-account-number').fill('0123456700');
      await page.getByTestId('lookup-not-found').waitFor({ state: 'visible', timeout: 20000 });
    });
    await shot(page, 'bank-notfound-route-fixture');

    // LABELED browser fixture: resolved name → amount → review presentation.
    await page.unroute('**/banking/account-enquiry*').catch(() => {});
    await page.route('**/banking/account-enquiry*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          outcome: 'RESOLVED',
          accountName: 'Fixture Holder',
          accountNumber: '0123456789',
          accountNumberMasked: '0123****6789',
          resolverReference: 'route-fixture',
        }),
      }),
    );
    await check('verified → amount → fixture review with execution disabled', async () => {
      await page.getByTestId('bank-account-number').fill('0123456789');
      await page.getByTestId('lookup-verified').waitFor({ state: 'visible', timeout: 20000 });
      await requireText(page, 'Fixture Holder');
      await shot(page, 'bank-verified-route-fixture');
      await page.getByTestId('bank-amount').fill('100');
      await page.getByTestId('review-transfer').click();
      await page.getByTestId('fixture-review').waitFor({ state: 'visible', timeout: 15000 });
      await requireContains(page, 'Fixture preview (isolated) — not a live bank quote');
      const confirmDisabled = await page
        .getByTestId('bank-confirm')
        .evaluate((el) => el.getAttribute('aria-disabled') === 'true' || el.getAttribute('disabled') !== null || getComputedStyle(el).pointerEvents === 'none')
        .catch(() => false);
      if (!confirmDisabled) throw new Error('confirm is not visibly disabled');
    });
    await shot(page, 'bank-fixture-review');

    /* ── 6. Footer navigation ──────────────────────────────────── */
    await check('footer History and Profile navigate', async () => {
      await goBackToHome(page);
      await requireText(page, 'To MonieNaija', 15000);
      await pressText(page, 'History');
      await page.waitForTimeout(1500);
      await pressText(page, 'Profile');
      await page.waitForTimeout(1500);
      await pressText(page, 'Home');
      await requireText(page, 'To MonieNaija', 15000);
    });
    await shot(page, 'footer-cycle-home');
  } catch (error) {
    record(null, 'probe-crash', 'fail', String(error && error.message).slice(0, 300));
    await shot(page, 'crash-state').catch(() => {});
  } finally {
    await browser.close().catch(() => {});
  }

  fs.writeFileSync(path.join(OUT, 'probe-results.json'), JSON.stringify({ results, failures }, null, 2));
  process.stdout.write(
    `\nPROBE_${failures.length === 0 ? 'OK' : 'FAIL'} shots=${shotIndex} failures=${failures.length}\n`,
  );
  if (failures.length > 0) process.stdout.write(`FAILED: ${failures.join(' | ')}\n`);
  process.exit(failures.length === 0 ? 0 : 1);
}

main().catch((error) => {
  process.stderr.write(`PROBE_FATAL ${String(error && error.stack).slice(0, 800)}\n`);
  process.exit(2);
});
