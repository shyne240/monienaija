// Pricing editor/detail batch (finance-preparer, normal navigation). Opens editors without submitting.
// Each frame: navigate -> open trigger -> assert state labels -> align heading to top -> capture.
// A frame that fails its assertion is rejected individually; others continue. Credentials from env only.
const fs = require('fs');
const path = require('path');

function loadDriver() {
  if (fs.existsSync('/tmp/ui/lib.cjs')) return require('/tmp/ui/lib.cjs');
  const { chromium } = require('playwright');
  const baseUrl = process.env.ADMIN_WEB_URL || 'http://127.0.0.1:4173';
  const executablePath = process.env.CHROME_PATH || undefined;
  return {
    open: async () => {
      const b = await chromium.launch({
        executablePath,
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      });
      const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
      const p = await ctx.newPage();
      const writes = [];
      p.on('request', (req) => {
        if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method()) && !req.url().includes('/auth/')) {
          writes.push({ method: req.method(), url: req.url() });
        }
      });
      await p.goto(baseUrl, { waitUntil: 'networkidle' });
      return { b, p, writes };
    },
    login: async (p, email, password) => {
      await p.getByLabel(/Email/i).fill(email);
      await p.locator('#admin-login-password').fill(password);
      await p.getByRole('button', { name: /Sign in/i }).click();
      await p.locator('[data-testid="desktop-nav"]').waitFor({ timeout: 20000 });
    },
  };
}

const { open, login } = loadDriver();

const pw = process.env.MN_PREPARER_PASSWORD || '';
if (!pw) throw new Error('set MN_PREPARER_PASSWORD');
const tag = process.argv[2] || 'after';
const outDir = process.env.OUT_DIR || path.join('/tmp/vis3', 'pricing-' + tag);
fs.mkdirSync(outDir, { recursive: true });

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

async function gotoPricing(p, leafName) {
  // Click the first VISIBLE nav match with exact label; expand the Pricing group only when no leaf is visible.
  const exact = new RegExp('^\\s*' + leafName.replace(/[&]/g, '\\&') + '\\s*$');
  const clickVisibleLeaf = async () => {
    const cands = p.locator('[data-testid="desktop-nav"] button', { hasText: exact });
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
    await p.locator('[data-testid="desktop-nav"] button', { hasText: /^\s*Products & pricing\s*$/ }).first().click();
    await p.waitForTimeout(500);
    if (!(await clickVisibleLeaf())) throw new Error('nav leaf not visible: ' + leafName);
  }
  await p.waitForTimeout(1200);
}

(async () => {
  const s = await open();
  const p = s.p;
  await login(p, 'finance-preparer@monienaija.local', pw);
  await p.waitForTimeout(1200);
  const results = [];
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
      // Surface gate: the page region or dialog for THIS frame must be open. List text alone must not pass.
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
      // Close without submitting: use the page Back/Close button if present, else Escape.
      const closeBtn = p.getByRole('button', { name: /^(Close|Back to fee rules|Back to products|Back to rules)$/ }).first();
      if (await closeBtn.isVisible().catch(() => false)) await closeBtn.click();
      else await p.keyboard.press('Escape').catch(() => {});
      await p.waitForTimeout(600);
    } catch (e) {
      rec.status = 'rejected-or-failed';
      rec.error = String(e.message || e).slice(0, 220);
    }
    results.push(rec);
  }
  fs.writeFileSync(`${outDir}/manifest.json`, JSON.stringify({ tag, results, writes: s.writes }, null, 1));
  console.log(JSON.stringify(results, null, 1));
  console.log('writes', JSON.stringify(s.writes));
  await s.b.close();
})().catch((e) => {
  console.error('ERR', e.message.slice(0, 300));
  process.exit(1);
});
