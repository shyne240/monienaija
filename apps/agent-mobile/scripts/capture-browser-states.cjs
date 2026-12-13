/**
 * Browser capture — Agent App, real web build against the real server.
 *
 * Renders the production bundle (the app's own entry, not the fixture harness) with a synthetic
 * Agent on a disposable scratch database, then drives the real navigation and screenshots the
 * states that previously had no live capture.
 *
 * Masking: a stylesheet is injected at capture time that blurs the identifiers we never publish
 * (Agent UUID, Agent reference). No application source, build output or financial policy is
 * changed, and the blur is applied in the DOM only for the lifetime of the screenshot.
 *
 * Honesty rules baked in:
 *  - Every step records the URL hash, visible testids and the on-screen text beside the image, so a
 *    reviewer can tell what was actually rendered rather than trusting the file name.
 *  - A step whose expected marker is absent is recorded as MISS rather than silently kept.
 *  - Nothing here asserts server behaviour. A capture proves what the UI renders.
 */
const { chromium } = require('/home/user/monienaija/node_modules/playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.A22_WEB || 'http://127.0.0.1:8117';
const OUTDIR = process.env.A22_SHOTS || '/tmp/a22-shots';
const AGENT_ID = process.env.A22_AGENT || '6a48c827-642c-4f11-98e1-a9d43c71de2f';
const PASSCODE = process.env.A22_PIN || '246813';

const MASK_CSS = `
  [data-testid="agent-reference"], [data-testid="account-reference"],
  [data-testid="account-agent-id"], [data-testid="agent-id"],
  [data-testid="account-class"] { filter: blur(5px) !important; }
`;

(async () => {
  fs.mkdirSync(OUTDIR, { recursive: true });
  const browser = await chromium.launch({
    executablePath: '/tmp/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    env: { ...process.env, LD_LIBRARY_PATH: '/tmp/al2023/lib' },
  });
  const page = await browser.newPage({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2 });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));

  const results = [];
  const shot = async (name, expect) => {
    await page.waitForTimeout(1200);
    const text = await page.evaluate(() => document.body.innerText);
    const ids = await page.evaluate(() =>
      Array.from(document.querySelectorAll('[data-testid]')).map((e) => e.getAttribute('data-testid')),
    );
    const file = path.join(OUTDIR, `${name}.png`);
    await page.screenshot({ path: file });
    const found = expect ? ids.includes(expect) || text.includes(expect) : true;
    results.push({
      step: name,
      expected: expect ?? null,
      matched: found,
      testids: ids.length,
      textHead: text.replace(/\s+/g, ' ').slice(0, 500),
      file: path.basename(file),
    });
    console.log(`  ${found ? 'OK  ' : 'MISS'} ${name}${expect ? ` (want ${expect})` : ''}`);
  };

  // Stack screens hide the tab bar, and the header back arrow carries no testid or aria-label on
  // the web target. It is at a fixed position in this viewport, so go back the way a user would:
  // by pressing it. Verified: returns to "Agent workspace".
  const back = async () => {
    await page.mouse.click(24, 32);
    await page.waitForTimeout(2600);
  };

  // The web build keeps a hidden duplicate of the tab bar behind the visible one, so selecting
  // `.first()` can resolve to an element that is never visible. Always take the visible node.
  const tap = async (id) => {
    await page.locator(`[data-testid="${id}"]:visible`).first().click({ timeout: 20000 });
    await page.waitForTimeout(2200);
  };
  const tab = (id) => tap(id);

  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 180000 });

  // ── A001: the startup screen is the FIRST paint on a cold load and is gone in ~26ms, so it is
  // captured immediately rather than after the bundle settles. If the marker is not on screen at
  // that instant the step records MISS; the capture is not faked by holding the splash open.
  let splashSeen = false;
  for (let i = 0; i < 40; i += 1) {
    const t = await page.evaluate(() => document.body.innerText).catch(() => '');
    if (t.includes('Opening MonieNaija Agent')) { splashSeen = true; break; }
    await page.waitForTimeout(100);
  }
  await shot('A001-startup-cold-launch', 'Opening MonieNaija Agent');
  if (!splashSeen) console.log('  note: splash was not on screen during polling; capture may show sign-in');
  await page.waitForTimeout(11000);

  await page.locator('input').nth(0).fill(AGENT_ID);
  await page.locator('input').nth(1).fill(PASSCODE);
  await shot('A015-login-filled-synthetic-agent');
  await page.getByText('Sign in', { exact: true }).last().click();
  await page.waitForTimeout(15000);

  await page.addStyleTag({ content: MASK_CSS });
  await shot('H1-home-default-provisioned', 'Agent workspace');

  // ── Cash → Wallet: recipient validation / not found / verified ───────────────────────────────
  await tap('nav-cash-to-wallet');
  await shot('A014-c2w-recipient-validation', 'recipient-input');
  await page.locator('[data-testid="recipient-verify-button"]').first().click();
  await page.waitForTimeout(2500);
  await shot('A014b-c2w-validation-error');
  await page.locator('[data-testid="recipient-input"]').first().fill('08099999999');
  await page.locator('[data-testid="recipient-verify-button"]').first().click();
  await page.waitForTimeout(4000);
  await shot('A015-c2w-recipient-not-found');

  // ── Wallet → Cash: the storage guard (A033) ──────────────────────────────────────────────────
  await back();
  await tap('nav-wallet-to-cash');
  await shot('A026-w2c-recipient-empty', 'w2c-recipient-input');
  await page.locator('[data-testid="w2c-recipient-input"]').first().fill('08031234567');
  await page.locator('[data-testid="w2c-recipient-verify-button"]').first().click();
  await page.waitForTimeout(4500);
  await shot('A027-w2c-recipient-not-found');

  // ── Cash → Cash ─────────────────────────────────────────────────────────────────────────────
  await back();
  await tap('nav-cash-to-cash');
  await shot('A036-c2c-recipient-empty', 'beneficiary-phone-input');
  await page.locator('[data-testid="beneficiary-phone-input"]').first().fill('08099999999');
  await page.locator('[data-testid="beneficiary-verify-button"]').first().click();
  await page.waitForTimeout(4500);
  await shot('A037-c2c-recipient-not-found');

  // ── Transactions / history ──────────────────────────────────────────────────────────────────
  await back();
  await tap('nav-transactions');
  await shot('A060-transactions-empty', 'No transactions');
  await back();
  await tab('tab-history');
  await shot('A060b-history-tab', 'History');

  // ── Support: empty / create validation / filled ─────────────────────────────────────────────
  await tab('tab-support');
  await shot('A089-support-empty');
  const createIds = await page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-testid]')).map((e) => e.getAttribute('data-testid')),
  );
  console.log('  support testids:', JSON.stringify(createIds.filter((i) => i.includes('support'))));

  // ── A072/A073: support request form — validation, then a filled form. Both are pure UI states
  // on the real screen; nothing is submitted, so no support ticket is created.
  await tap('support-new-ticket-button');
  await shot('A072-support-create-empty', 'support-input-subject');
  await tap('support-submit-button');
  await shot('A072b-support-create-validation', 'support-input-subject');
  await page.locator('[data-testid="support-input-subject"]').first().fill('Synthetic verification request');
  await page.locator('[data-testid="support-input-description"]').first().fill(
    'Synthetic capture on a disposable scratch database. No customer impact; no ticket is submitted by this step.',
  );
  await shot('A073-support-create-filled', 'support-input-subject');
  await back();

  // ── Account: PIN, services, outlets, contact ────────────────────────────────────────────────
  await tab('tab-account');
  await shot('ACCOUNT-overview', 'account-profile-card');
  await tap('account-section-security');
  await shot('A067-account-security');
  await tap('nav-transaction-pin');
  await shot('A068-transaction-pin-manage');
  await back();
  await tap('account-section-services');
  await shot('ACCOUNT-services-limits');
  await back();
  await tap('account-section-network');
  await shot('ACCOUNT-outlets-terminals');
  await back();
  await tap('account-section-contact');
  await shot('ACCOUNT-contact-details');

  fs.writeFileSync(
    path.join(OUTDIR, 'capture-manifest.json'),
    JSON.stringify({ base: BASE, capturedAt: new Date().toISOString(), pageErrors, results }, null, 2),
  );
  const misses = results.filter((r) => !r.matched);
  console.log(`\n  ${results.length - misses.length}/${results.length} matched expected marker`);
  if (misses.length) console.log('  MISSES:', JSON.stringify(misses.map((m) => m.step)));
  console.log('  manifest:', path.join(OUTDIR, 'capture-manifest.json'));
  await browser.close();
})();
