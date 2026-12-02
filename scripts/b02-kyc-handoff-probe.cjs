#!/usr/bin/env node
'use strict';

/**
 * B02 handoff probe — the Customer 360 → KYC review handoff, on the COMBINED build.
 *
 * PR #64 (Arena 12, merged into the integration tip this run is verified against) rewrote the KYC
 * review workspace, the KYC evidence reader and `ApiError`. B02's Customer 360 links into that
 * workspace ("Open KYC review →") and renders the same `registration-review` projection, so this
 * probe walks the handoff in the real browser and reports what staff actually get — it does not
 * assume the link still works because the files did not overlap.
 *
 * Run against the same disposable stack as the B02 acceptance run:
 *   B02_BASE_URL=http://127.0.0.1:4501 node scripts/b02-kyc-handoff-probe.cjs
 */

const fs = require('node:fs');
const path = require('node:path');

const BASE = process.env.B02_BASE_URL || 'http://127.0.0.1:4501';
const OUT = path.resolve(process.env.B02_OUT_DIR || 'docs/integration/evidence/b02-activation');
const SHOTS = path.join(OUT, 'shots');
const ADMIN = ['admin@monienaija.local', 'MonieNaijaAdmin123!'];

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const fixture = JSON.parse(fs.readFileSync(path.join(OUT, 'fixture.json'), 'utf8'));
  const { chromium } = require('playwright');
  const Chromium = require('@sparticuz/chromium').default;
  const browser = await chromium.launch({
    executablePath: process.env.B02_CHROMIUM || (await Chromium.executablePath()),
    args: Chromium.args,
    headless: true,
  });
  const page = await (await browser.newContext({ viewport: { width: 1500, height: 1200 } })).newPage();
  const calls = [];
  const consoleErrors = [];
  page.on('pageerror', (error) => consoleErrors.push(String(error.message).slice(0, 300)));
  page.on('response', (response) => {
    if (response.url().includes('/api/v1/')) {
      calls.push(`${response.request().method()} ${response.status()} ${response.url().replace(BASE, '')}`);
    }
  });

  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => window.localStorage.clear());
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.fill('#admin-login-email', ADMIN[0]);
  await page.fill('#admin-login-password', ADMIN[1]);
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 60000 });

  // Open an activated Tier 1 record from the Customers menu, as staff would.
  const item = page.locator('[data-testid="nav-customers"]').first();
  if (!(await item.isVisible().catch(() => false))) {
    const group = page.locator('[data-testid$="section-servicing"]').first();
    if ((await group.getAttribute('aria-expanded')) === 'false') await group.click();
  }
  await item.click();
  const search = page.getByLabel('Search customers');
  await search.waitFor({ state: 'visible', timeout: 60000 });
  await search.fill(fixture.customers.tierOne.reference);
  await page.getByRole('button', { name: /Open Customer 360°/ }).first().click();
  await page.locator('.cm-profile-heading h1').first().waitFor({ state: 'visible', timeout: 60000 });
  await page.locator('[data-testid="b02-activation-state"]').first().waitFor({ state: 'visible', timeout: 60000 });

  const c360 = {
    heading: (await page.locator('.cm-profile-heading h1').innerText()).trim(),
    staffActivation: (await page.locator('[data-testid="b02-activation-state"]').innerText())
      .replace(/\s+/g, ' ')
      .trim(),
    lifecycleRow: (await page.locator('[data-testid="b02-lifecycle-status"]').innerText()).trim(),
    kycSummaryCard: (
      await page.locator('article.cm-card', { hasText: 'Verification summary' }).first().innerText()
    )
      .replace(/\s+/g, ' ')
      .trim(),
  };

  // Follow the Customer 360 handoff into the KYC review workspace.
  const handoff = page.getByRole('button', { name: /Open KYC review/i }).first();
  assert(await handoff.isVisible(), 'Customer 360 must still offer the "Open KYC review" handoff');
  await handoff.click();
  await page.locator('[data-testid="operational-kyc-queue-panel"]').first().waitFor({
    state: 'visible',
    timeout: 60000,
  });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(SHOTS, '14-kyc-handoff-from-customer-360.png'), fullPage: true });

  const kycWorkspace = {
    panelVisible: await page
      .locator('[data-testid="operational-kyc-queue-panel"]')
      .first()
      .isVisible(),
    kpisVisible: await page
      .locator('[data-testid="operational-kyc-kpis"]')
      .first()
      .isVisible()
      .catch(() => false),
    bodyText: (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 1200),
  };
  const kycCalls = calls.filter((call) => /kyc|compliance/i.test(call));
  const kycReadFailures = kycCalls.filter((call) => / (4\d\d|5\d\d) /.test(call));

  // The workspace offers a way back to the same customer: the handoff must be two-way.
  const back = page.getByRole('button', { name: /Back to customer|Open Customer 360/i }).first();
  const backVisible = await back.isVisible().catch(() => false);

  const summary = {
    task: 'B02 — Customer 360 → KYC handoff on the combined build',
    baseUrl: BASE,
    customer: fixture.customers.tierOne.reference,
    c360,
    handoff: { linkVisible: true, workspace: kycWorkspace, backToCustomerVisible: backVisible },
    kycCalls,
    kycReadFailures,
    consoleErrors,
    finishedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(OUT, 'kyc-handoff.json'), JSON.stringify(summary, null, 2));

  assert(kycWorkspace.panelVisible, 'the KYC review workspace must render after the handoff');
  assert(
    kycReadFailures.length === 0,
    `the handoff must not produce failed KYC reads: ${kycReadFailures.join(' | ')}`,
  );
  assert(consoleErrors.length === 0, `no page errors allowed, saw ${consoleErrors.join(' | ')}`);

  process.stdout.write(`PASS  Customer 360 → KYC review handoff\n      ${JSON.stringify(c360)}\n`);
  process.stdout.write(
    `PASS  KYC workspace rendered, ${kycCalls.length} KYC read(s), 0 failures, back-link visible: ${backVisible}\n`,
  );
  await browser.close();
}

main().catch((error) => {
  process.stderr.write(`B02 KYC HANDOFF PROBE FAILED\n${error.stack || error.message}\n`);
  process.exit(1);
});
