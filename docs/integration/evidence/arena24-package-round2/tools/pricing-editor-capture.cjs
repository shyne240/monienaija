// Pricing editor/detail & acceptance harness (standalone Playwright; zero dependency on /tmp/ui/lib.cjs).
// Credentials are read ONLY from environment variables:
//   MN_PREPARER_PASSWORD (required)
//   MN_AUDITOR_PASSWORD  (required when --verify-auditor is passed)
// Default mode opens P15-P21 without submitting and records consoleErrors + writes.
// Flags:
//   --verify-refusals       Run zero-write client validation refusals (P18 blank, P19 reason-only & incomplete).
//   --verify-limit-refusals Run zero-write limit-rule validation refusals (Cases A/B/C, dimension mismatch, inverted window).
//   --verify-auditor        Run zero-write read-only gating checks as finance-auditor@monienaija.local.
//   --verify-product-create Opt-in synthetic complete P19 create proposal (also requires
//                           --confirm-synthetic-proposal=yes). Never approves or executes.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const args = new Set(process.argv.slice(2));
const positional = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const tag = positional[0] || 'after';
const verifyRefusals = args.has('--verify-refusals');
const verifyLimitRefusals = args.has('--verify-limit-refusals');
const verifyAuditor = args.has('--verify-auditor');
const verifyProductCreate =
  args.has('--verify-product-create') && args.has('--confirm-synthetic-proposal=yes');
const skipDefaultWalk = args.has('--skip-walk');

const baseUrl = process.env.ADMIN_WEB_URL || 'http://127.0.0.1:5173';
const outDir = process.env.OUT_DIR || path.join('/tmp/vis3', 'pricing-' + tag);
const preparerPassword = process.env.MN_PREPARER_PASSWORD || '';
const auditorPassword = process.env.MN_AUDITOR_PASSWORD || '';
if (!preparerPassword) throw new Error('set MN_PREPARER_PASSWORD');
if (verifyAuditor && !auditorPassword) throw new Error('set MN_AUDITOR_PASSWORD for --verify-auditor');
fs.mkdirSync(outDir, { recursive: true });

async function resolveExecutablePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  try {
    const sparticuz = require('@sparticuz/chromium');
    const mod = sparticuz.default || sparticuz;
    if (typeof mod.executablePath === 'function') return await mod.executablePath();
  } catch {
    // Fall back to Playwright's bundled browser.
  }
  return undefined;
}

async function openSession(email, password) {
  const executablePath = await resolveExecutablePath();
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  const consoleErrors = [];
  const writes = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(String(err)));
  page.on('response', async (res) => {
    const req = res.request();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method()) && !req.url().includes('local-admin-sessions') && !req.url().includes('/auth/')) {
      let body = null;
      try { body = await res.json(); } catch { body = await res.text().catch(() => null); }
      let reqBody = null;
      try { reqBody = JSON.parse(req.postData() || 'null'); } catch { reqBody = req.postData(); }
      writes.push({
        method: req.method(),
        url: req.url().replace(baseUrl, ''),
        status: res.status(),
        requestBody: reqBody,
        responseBody: body,
      });
    }
  });
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.getByLabel(/Email/i).fill(email);
  await page.locator('#admin-login-password').fill(password);
  await page.getByRole('button', { name: /Sign in/i }).click();
  await page.locator('[data-testid="desktop-nav"]').waitFor({ timeout: 20000 });
  await page.waitForTimeout(1000);
  return { browser, page, consoleErrors, writes };
}

const TARGETS = [
  {
    id: 'P15', nav: 'Fee rules', trigger: null, detail: true,
    regionName: 'Commercial rule details', headingRe: /^Commercial rule details$/,
    mustText: [/Fee rule · version/, /Exact API conversion/, /No policy invented/],
    mustDomText: [/Rule ID/],
  },
  {
    id: 'P16', nav: 'Limit catalogue', trigger: /Create limit profile|New limit profile/,
    regionName: 'Create limit profile', headingRe: /^Configure a limit profile$/,
    mustLabels: [/Profile name/, /Profile code/, /Profile kind/],
    mustText: [/Actual policy/, /Separate configuration and assignment/],
  },
  {
    id: 'P17', nav: 'Commission rules', trigger: /Propose a new commission rule|New commission rule/,
    regionName: 'Commission rule editor', headingRe: /^Commission rule editor$/,
    mustLabels: [/Recipient type/, /Calculation basis/, /Reason/],
    mustText: [/Rule-specific draft/, /Exact payload before approval/, /After application/],
  },
  {
    id: 'P18', nav: 'Reward rules', trigger: /Propose a new reward rule|New reward rule/,
    regionName: 'Reward rule editor', headingRe: /^Reward rule editor$/,
    mustLabels: [/Product/, /Reason/],
    mustText: [/Rule-specific draft/, /Exact payload before approval/, /After application/],
    forbidText: [/Your reward proposals/, /Approved change · apply/],
  },
  {
    id: 'P19', nav: 'Products', trigger: /Propose a new product|New product|Create product/,
    regionName: 'Product configuration editor', headingRe: /^Product configuration editor$/,
    mustLabels: [/Product name|Product code/, /Reason/],
    mustText: [/Rule-specific draft/, /Exact payload before approval/, /After application/],
    forbidText: [/Approved change · apply/],
  },
  {
    id: 'P20', nav: 'Commission rules', trigger: null, detail: true,
    regionName: 'Commission rule details', headingRe: /^Commission rule details$/,
    mustText: [/Configured commission/, /No estimated policy/, /Use recorded configuration only/],
    mustDomText: [/Rule ID/, /Open saved commission rule/],
  },
  {
    id: 'P21', nav: 'Reward rules', trigger: null, detail: true,
    regionName: 'Reward rule details', headingRe: /^Reward rule details$/,
    mustText: [/Saved reward rule/, /No estimated policy/, /Use recorded configuration only/],
    mustDomText: [/Rule ID/],
    forbidText: [/Your reward proposals/, /Approved change · apply/],
  },
];

async function gotoPricing(page, leafName) {
  const exact = new RegExp('^\\s*' + leafName.replace(/[&]/g, '\\&') + '\\s*$');
  const clickVisibleLeaf = async () => {
    const cands = page.locator('[data-testid="desktop-nav"] button', { hasText: exact });
    const n = await cands.count();
    for (let i = 0; i < n; i++) {
      const c = cands.nth(i);
      if (await c.isVisible().catch(() => false)) {
        await c.click();
        return true;
      }
    }
    return false;
  };
  if (!(await clickVisibleLeaf())) {
    await page.locator('[data-testid="desktop-nav"] button', { hasText: /^\s*Products & pricing\s*$/ }).first().click();
    await page.waitForTimeout(500);
    if (!(await clickVisibleLeaf())) throw new Error('nav leaf not visible: ' + leafName);
  }
  await page.waitForTimeout(1200);
}

async function closeActiveSurface(page) {
  const closeBtn = page.getByRole('button', { name: /^(Close|Back to fee rules|Back to products|Back to rules)$/ }).first();
  if (await closeBtn.isVisible().catch(() => false)) await closeBtn.click();
  else await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(600);
}

(async () => {
  const manifest = { tag, baseUrl, walk: [], refusals: null, limitRefusals: null, auditor: null, productCreate: null, consoleErrors: [], writes: [] };

  const prep = await openSession('finance-preparer@monienaija.local', preparerPassword);
  const p = prep.page;

  if (!skipDefaultWalk) {
    for (const t of TARGETS) {
      const rec = { id: t.id, tag, status: 'pending' };
      try {
        await gotoPricing(p, t.nav);
        if (t.detail) {
          await p.getByRole('button', { name: 'View details' }).first().click();
          await p.waitForTimeout(1000);
        } else {
          const btn = p.getByRole('button', { name: t.trigger }).first();
          if ((await btn.count()) === 0) throw new Error('trigger not found: ' + t.trigger);
          if (!(await btn.isEnabled())) throw new Error('trigger disabled for this role');
          await btn.click();
          await p.waitForTimeout(1300);
        }
        const surface = t.regionName
          ? p.getByRole('region', { name: t.regionName })
          : p.locator('h1, h2, h3').filter({ hasText: t.headingRe });
        if (!(await surface.first().isVisible().catch(() => false))) throw new Error('surface not open: ' + (t.regionName || 'dialog'));
        const body = (await p.locator('body').innerText()).replace(/\s+/g, ' ');
        const domText = (await p.locator('body').evaluate((el) => el.textContent || '')).replace(/\s+/g, ' ');
        const labels = (await p.locator('label, legend, dt').allInnerTexts()).map((x) => x.trim());
        const h1 = (await p.locator('h1, h2, h3').allInnerTexts()).map((x) => x.trim());
        rec.h1 = h1.slice(0, 6);
        const missingLabels = (t.mustLabels || []).filter((re) => !labels.some((l) => re.test(l)));
        const missingText = (t.mustText || []).filter((re) => !re.test(body));
        const missingDomText = (t.mustDomText || []).filter((re) => !re.test(domText));
        const forbiddenPresent = (t.forbidText || []).filter((re) => re.test(body));
        rec.missing = {
          labels: missingLabels.map(String),
          text: missingText.map(String),
          domText: missingDomText.map(String),
          forbidden: forbiddenPresent.map(String),
        };
        if (!h1.some((x) => t.headingRe.test(x))) throw new Error('heading state failed: ' + JSON.stringify(h1.slice(0, 4)));
        if (missingLabels.length || missingText.length || missingDomText.length || forbiddenPresent.length) {
          throw new Error('content state failed: ' + JSON.stringify(rec.missing));
        }
        await p.evaluate(() => window.scrollTo(0, 0));
        await p.waitForTimeout(400);
        const file = `${outDir}/${t.id}-${tag}-1440x1000.png`;
        await p.screenshot({ path: file });
        rec.status = 'captured';
        rec.file = file;
        await closeActiveSurface(p);
      } catch (e) {
        rec.status = 'rejected-or-failed';
        rec.error = String(e.message || e).slice(0, 220);
      }
      manifest.walk.push(rec);
    }
  }

  if (verifyRefusals) {
    const refusals = {};

    // P18 blank review refusal
    await gotoPricing(p, 'Reward rules');
    await p.getByRole('button', { name: /Propose a new reward rule|New reward rule/i }).first().click();
    const rewPage = p.getByRole('region', { name: 'Reward rule editor' });
    await rewPage.waitFor({ timeout: 10000 });
    const wRew = prep.writes.length;
    await rewPage.getByRole('button', { name: /Review reward proposal/i }).click();
    await p.waitForTimeout(500);
    const rewAlerts = await rewPage.locator('[role="alert"]').allInnerTexts();
    await rewPage.locator('[role="alert"]').first().scrollIntoViewIfNeeded().catch(() => {});
    await p.waitForTimeout(200);
    await p.screenshot({ path: `${outDir}/P18-${tag}-refusal-1440x1000.png` });
    refusals.p18Blank = { alerts: rewAlerts, writes: prep.writes.slice(wRew) };
    await closeActiveSurface(p);

    // P19 blank (reason-only) create refusal — Arena21 F1 regression gate
    await gotoPricing(p, 'Products');
    await p.getByRole('button', { name: /Propose a new product|New product/i }).first().click();
    const prodPage = p.getByRole('region', { name: 'Product configuration editor' });
    await prodPage.waitFor({ timeout: 10000 });
    await prodPage.getByLabel(/Reason/i).fill('SYN F1 VERIFY reason-only blank create attempt');
    const wProd1 = prep.writes.length;
    await prodPage.getByRole('button', { name: 'Submit for approval' }).click();
    await p.waitForTimeout(500);
    const prodBlankAlerts = await prodPage.locator('[role="alert"]').allInnerTexts();
    const invalidFields = await prodPage.locator('[aria-invalid="true"]').evaluateAll((els) =>
      els.map((el) => el.getAttribute('name') || el.id),
    );
    await prodPage.locator('[role="alert"]').first().scrollIntoViewIfNeeded().catch(() => {});
    await p.waitForTimeout(200);
    await p.screenshot({ path: `${outDir}/P19-${tag}-blank-refusal-1440x1000.png` });
    refusals.p19ReasonOnly = {
      alerts: prodBlankAlerts,
      invalidFields,
      receiptVisible: await prodPage.getByRole('heading', { name: 'Proposal recorded' }).isVisible().catch(() => false),
      writes: prep.writes.slice(wProd1),
    };

    // P19 incomplete/invalid create refusal
    await prodPage.getByLabel(/Product code/i).fill('ab-1');
    await prodPage.getByLabel(/Product name/i).fill('Incomplete check');
    await prodPage.getByLabel(/^Currency/i).fill('NG');
    const wProd2 = prep.writes.length;
    await prodPage.getByRole('button', { name: 'Submit for approval' }).click();
    await p.waitForTimeout(500);
    const prodPartialAlerts = await prodPage.locator('[role="alert"]').allInnerTexts();
    refusals.p19Incomplete = {
      alerts: prodPartialAlerts,
      invalidFields: await prodPage.locator('[aria-invalid="true"]').evaluateAll((els) =>
        els.map((el) => el.getAttribute('name') || el.id),
      ),
      writes: prep.writes.slice(wProd2),
    };
    await closeActiveSurface(p);
    manifest.refusals = refusals;
  }

  if (verifyLimitRefusals) {
    const limitRefusals = {};
    await gotoPricing(p, 'Limit catalogue');
    const trigger = p.getByRole('button', { name: /Propose a new limit rule|New limit rule/i }).first();
    await trigger.waitFor({ timeout: 10000 });
    await trigger.click();
    const drawer = p.getByRole('dialog', { name: /Limit rule authoring/i });
    await drawer.waitFor({ timeout: 10000 });

    const collectState = async (startWrites) => {
      await p.waitForTimeout(400);
      const alerts = await drawer.locator('[role="alert"]').allInnerTexts();
      const fieldErrors = await drawer.locator('.commercial-authoring__field-error').allInnerTexts();
      const invalidFields = await drawer.locator('[aria-invalid="true"]').evaluateAll((els) =>
        els.map((el) => el.getAttribute('name') || el.id),
      );
      return {
        alerts,
        fieldErrors,
        invalidFields,
        receiptVisible: await drawer.getByRole('heading', { name: 'Proposal recorded' }).isVisible().catch(() => false),
        writes: prep.writes.slice(startWrites),
      };
    };

    // Case A: all required fields blank + reason only
    await drawer.getByLabel(/Reason for this change/i).fill('SYN R10 LIMIT CASE A blank fields');
    let w = prep.writes.length;
    await drawer.getByRole('button', { name: 'Submit for approval' }).click();
    limitRefusals.caseA = await collectState(w);
    await drawer.locator('.commercial-authoring__field-error').first().scrollIntoViewIfNeeded().catch(() => {});
    await p.waitForTimeout(200);
    await p.screenshot({ path: `${outDir}/LIMIT-RULE-${tag}-caseA-blank-refusal-1440x1000.png` });

    // Case B: profile code + reason only (product, currency, dimension, effectiveFrom blank)
    await drawer.getByLabel(/Limit profile code/i).fill('SYN_NONEXISTENT_PROFILE');
    w = prep.writes.length;
    await drawer.getByRole('button', { name: 'Submit for approval' }).click();
    limitRefusals.caseB = await collectState(w);
    await drawer.locator('[role="alert"]').first().scrollIntoViewIfNeeded().catch(() => {});
    await p.waitForTimeout(200);
    await p.screenshot({ path: `${outDir}/LIMIT-RULE-${tag}-caseB-profile-only-refusal-1440x1000.png` });

    // Case C: profile + product + currency + dimension + amount + reason, blank effectiveFrom
    await drawer.getByLabel(/^Product/i).fill('WALLET_TRANSFER');
    await drawer.getByLabel(/Currency/i).fill('NGN');
    await drawer.getByLabel(/Dimension/i).selectOption('DAILY_AMOUNT');
    await drawer.getByLabel(/Amount limit/i).fill('500000');
    w = prep.writes.length;
    await drawer.getByRole('button', { name: 'Submit for approval' }).click();
    limitRefusals.caseC = await collectState(w);
    await drawer.locator('#authoring-effectiveFrom').scrollIntoViewIfNeeded().catch(() => {});
    await p.waitForTimeout(200);
    await p.screenshot({ path: `${outDir}/LIMIT-RULE-${tag}-caseC-missing-effectiveFrom-1440x1000.png` });

    // Dimension mismatch: count dimension with amount limit + inverted effective window
    await drawer.getByLabel(/Dimension/i).selectOption('DAILY_COUNT');
    await drawer.getByLabel(/Effective from/i).fill('2026-06-01T12:00');
    await drawer.getByLabel(/Effective until/i).fill('2026-06-01T12:00');
    w = prep.writes.length;
    await drawer.getByRole('button', { name: 'Submit for approval' }).click();
    limitRefusals.mismatchAndWindow = await collectState(w);
    await drawer.locator('#authoring-limitValueMinor').scrollIntoViewIfNeeded().catch(() => {});
    await p.waitForTimeout(200);
    await p.screenshot({ path: `${outDir}/LIMIT-RULE-${tag}-mismatch-refusal-1440x1000.png` });

    // Also verify modify drawer on an existing limit rule opens cleanly without breaking partial edits (no submit)
    await drawer.getByRole('button', { name: 'Close' }).click();
    await p.waitForTimeout(600);
    const rulesHeading = p.getByRole('heading', { name: 'Limit rules' });
    await rulesHeading.scrollIntoViewIfNeeded().catch(() => {});
    const detailButtons = p.locator('section', { has: rulesHeading }).getByRole('button', { name: 'View details' });
    if ((await detailButtons.count()) > 0) {
      await detailButtons.first().click();
      await p.waitForTimeout(800);
      const modifyBtn = p.getByRole('button', { name: /Propose a governed change/i }).first();
      if ((await modifyBtn.count()) > 0 && (await modifyBtn.isEnabled().catch(() => false))) {
        await modifyBtn.click();
        await p.waitForTimeout(600);
        const modDrawer = p.getByRole('dialog', { name: /Limit rule authoring/i });
        const profileDisabled = await modDrawer.getByLabel(/Limit profile code/i).isDisabled().catch(() => false);
        const productValue = await modDrawer.getByLabel(/^Product/i).inputValue().catch(() => '');
        // Clear reason and verify submit refuses with reason-only error (zero writes)
        w = prep.writes.length;
        await modDrawer.getByRole('button', { name: 'Submit for approval' }).click();
        await p.waitForTimeout(400);
        limitRefusals.modifyMissingReason = {
          profileDisabled,
          productValue,
          invalidFields: await modDrawer.locator('[aria-invalid="true"]').evaluateAll((els) =>
            els.map((el) => el.getAttribute('name') || el.id),
          ),
          writes: prep.writes.slice(w),
        };
        await p.screenshot({ path: `${outDir}/LIMIT-RULE-${tag}-modify-missing-reason-1440x1000.png` });
        await modDrawer.getByRole('button', { name: 'Close' }).click();
        await p.waitForTimeout(300);
      }
      await closeActiveSurface(p).catch(() => {});
    }

    manifest.limitRefusals = limitRefusals;
  }

  if (verifyProductCreate) {
    const code = process.env.SYN_PRODUCT_CODE || 'SYN_F1_COMPLETE_CHECK';
    await gotoPricing(p, 'Products');
    await p.getByRole('button', { name: /Propose a new product|New product/i }).first().click();
    const prodPage = p.getByRole('region', { name: 'Product configuration editor' });
    await prodPage.waitFor({ timeout: 10000 });
    await prodPage.getByLabel(/Product code/i).fill(code);
    await prodPage.getByLabel(/Product name/i).fill('Synthetic F1 Complete Check');
    await prodPage.getByLabel(/^Description/i).fill('Complete synthetic proposal; do not approve or execute.');
    await prodPage.getByLabel(/^Domain/i).selectOption('CUSTOMER');
    await prodPage.getByLabel(/^Currency/i).fill('NGN');
    await prodPage.getByLabel(/Product scope/i).selectOption('V1');
    await prodPage.getByLabel(/Lifecycle status/i).selectOption('DISABLED');
    await prodPage.getByLabel(/Configuration status/i).selectOption('NOT_CONFIGURED');
    await prodPage.getByLabel(/Reason/i).fill('SYN F1 COMPLETE CHECK: verify valid create proposal still submits (do not approve)');
    const wCreate = prep.writes.length;
    await prodPage.getByRole('button', { name: 'Submit for approval' }).click();
    await p.waitForTimeout(1500);
    const receiptVisible = await prodPage.getByRole('heading', { name: 'Proposal recorded' }).isVisible().catch(() => false);
    await p.screenshot({ path: `${outDir}/P19-${tag}-complete-create-receipt-1440x1000.png` });
    await prodPage.getByRole('button', { name: 'Back to products' }).click();
    await p.waitForTimeout(1000);
    const banner = p.getByTestId('last-subpage-proposal');
    const bannerText = (await banner.innerText().catch(() => '')).replace(/\s+/g, ' ');
    await p.screenshot({ path: `${outDir}/P19-${tag}-complete-create-after-back-1440x1000.png` });
    manifest.productCreate = {
      code,
      receiptVisible,
      bannerText,
      containsUnavailableNotice: /Registry confirmation is unavailable/i.test(bannerText),
      containsConfirmedInHistory: /Confirmed in change history/i.test(bannerText),
      writes: prep.writes.slice(wCreate),
    };
  }

  manifest.consoleErrors.push(...prep.consoleErrors);
  manifest.writes.push(...prep.writes);
  await prep.browser.close();

  if (verifyAuditor) {
    const aud = await openSession('finance-auditor@monienaija.local', auditorPassword);
    const ap = aud.page;
    const auditor = {};

    for (const [key, leaf, createRe] of [
      ['P15', 'Fee rules', /^Create fee rule$/i],
      ['P20', 'Commission rules', /^Propose a new commission rule$/i],
      ['P21', 'Reward rules', /^Propose a new reward rule$/i],
      ['P19', 'Products', /^Propose a new product$/i],
    ]) {
      await gotoPricing(ap, leaf);
      const createBtn = ap.getByRole('button', { name: createRe }).first();
      const createDisabled = (await createBtn.count()) > 0 ? await createBtn.isDisabled() : null;
      await ap.getByRole('button', { name: 'View details' }).first().click();
      await ap.waitForTimeout(800);
      const proposeBtn = ap.getByRole('button', { name: 'Propose a governed change' }).first();
      const proposeDisabled = (await proposeBtn.count()) > 0 ? await proposeBtn.isDisabled() : null;
      auditor[key] = { createDisabled, proposeDisabled };
      await closeActiveSurface(ap);
    }
    await gotoPricing(ap, 'Limit catalogue');
    const createProfileCount = await ap.getByRole('button', { name: /Create limit profile|New limit profile/i }).count();
    auditor.P16 = { createProfileCount };
    auditor.writes = aud.writes;
    auditor.consoleErrors = aud.consoleErrors;
    manifest.auditor = auditor;
    manifest.consoleErrors.push(...aud.consoleErrors);
    manifest.writes.push(...aud.writes);
    await aud.browser.close();
  }

  fs.writeFileSync(`${outDir}/manifest.json`, JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify(manifest, null, 2));
})().catch((e) => {
  console.error('ERR', String(e.message || e).slice(0, 400));
  process.exit(1);
});
