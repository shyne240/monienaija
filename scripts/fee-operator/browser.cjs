/** Real browser walkthrough. Run via preview.sh --verify on a new seeded, disposable PG. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const { emailFor, passwordFor } = require('../local-dev-seed-11-roles.js');
const { connect, email, negativeControlRole } = require('./fixture.cjs');
const origin = `http://127.0.0.1:${Number(process.env.B9_PREVIEW_PORT)}`;
const output = path.resolve(process.env.FEE_EVIDENCE_DIR || 'data/validation/fee-operator');
const start = '2026-12-15T11:00:00.000Z',
  end = '2027-01-01T11:00:04.007Z';
const reason = 'Synthetic NGN 50 Wallet Transfer fee for Standard';
const report = {
  kind: 'Synthetic Chromium / real workforce API / disposable PostgreSQL',
  clock: { maker: 'Africa/Lagos', checker: 'UTC' },
  checks: {},
};
const btn = (p, name) => p.getByRole('button', { name, exact: true });
const field = (p, key) => p.locator('#authoring-' + key);
const shot = (p, file) => p.screenshot({ path: path.join(output, file + '.png') });
async function nav(page, key) {
  const menu = page.getByTestId('desktop-nav');
  const item = menu.getByTestId('nav-' + key);
  if (!(await item.isVisible()))
    await btn(
      menu,
      `Open ${key === 'approvalsInbox' ? 'Administration' : 'Products & pricing'} navigation`,
    ).click();
  await item.click();
}
function clocks(text) {
  assert.match(text, /2026-12-15 12:00 WAT/);
  assert.match(text, /2026-12-15 11:00 UTC/);
  assert.match(text, /2027-01-01 12:00:04\.007 WAT/);
  assert.match(text, /₦50\.00/);
  assert.match(text, /0\.00%/);
}
async function login(browser, zone, account, password, url = origin) {
  const ctx = await browser.newContext({
    timezoneId: zone,
    viewport: { width: 1440, height: 1060 },
    locale: 'en-GB',
    serviceWorkers: 'block',
  });
  await ctx.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  await p.goto(url);
  await p.fill('#admin-login-email', account);
  await p.fill('#admin-login-password', password);
  const [resp] = await Promise.all([
    p.waitForResponse((r) => r.url().endsWith('/local-admin-sessions')),
    p.click('button[type=submit]'),
  ]);
  assert.equal(resp.status(), 201);
  const login = await resp.json();
  assert.equal(await p.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), zone);
  return { p, ctx, who: login.principal };
}
async function submitFee(page) {
  await btn(page, 'Review fee proposal').click();
  const review = page.getByRole('region', { name: 'Maker review' });
  await review.waitFor();
  await btn(review, 'Submit for approval').click();
  const receipt = page.getByRole('region', { name: 'Maker receipt' });
  await receipt.waitFor();
  return { receipt, href: await receipt.getByRole('link').evaluate((el) => el.href) };
}
async function negativePost(page, pathname, body) {
  return page.evaluate(
    async ({ pathname, body }) => {
      const r = await fetch('/api/v1/internal/' + pathname, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + localStorage.getItem('admin_workforce_token'),
        },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      return { status: r.status, reason: data.reason || data.message, approved: data.approved };
    },
    { pathname, body },
  );
}
async function main() {
  fs.mkdirSync(output, { recursive: true });
  const db = await connect();
  const browser = await chromium.launch({ executablePath: process.env.FEE_CHROMIUM_PATH });
  try {
    report.chromium = browser.version();
    report.postgres = (await db.query('show server_version')).rows[0].server_version;
    // Identify the actual production assets for a replay after commit. No credentials, tokens or local filesystem paths.
    const assets = path.resolve('apps/admin-web/dist/assets');
    report.assets = Object.fromEntries(
      fs
        .readdirSync(assets)
        .filter((name) => /\.(?:css|js)$/.test(name))
        .sort()
        .map((name) => [
          name,
          createHash('sha256')
            .update(fs.readFileSync(path.join(assets, name)))
            .digest('hex'),
        ]),
    );
    const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
    const feeCount = async () =>
      Number(
        (
          await rows(
            "select count(*) from fee_rules where product_code='WALLET_TRANSFER' and deleted_at is null",
          )
        )[0].count,
      );
    const state = async (id) =>
      (await rows('select status,version from privileged_action_approvals where id=$1', [id]))[0];
    assert.equal(await feeCount(), 0, 'Use a new synthetic cluster');
    const [seed] = await rows(
      "select id,percentage_bps,priority,version,effective_from::text as instant from fee_rules where product_code='CASH_TO_WALLET' and created_by='demo-seed'",
    );
    assert.equal(seed.percentage_bps, 50);
    assert.equal(seed.priority, 0);
    const maker = await login(browser, 'Africa/Lagos', email, passwordFor('FINANCE_PREPARER'));
    assert.ok(maker.who.roles.includes('FINANCE_PREPARER'));
    assert.ok(!maker.who.roles.includes('FINANCE_CONTROLLER'));
    assert.ok(maker.who.scopes.includes('customer.view'));
    await nav(maker.p, 'feeRules');
    await btn(maker.p, 'Propose a new fee rule').click();
    const form = maker.p.getByRole('form', { name: 'Fee rule create form' });
    await field(form, 'productCode').selectOption({ label: 'Wallet Transfer · WALLET_TRANSFER' });
    await field(form, 'customerClassCode').selectOption({
      label: 'Standard · CUSTOMER-CLASS-STANDARD',
    });
    await field(form, 'flatFeeMinor').fill('50.00');
    await field(form, 'vatBps').fill('0');
    await field(form, 'priority').fill('0');
    await field(form, 'effectiveFrom').fill('2026-12-15T12:00');
    await field(form, 'effectiveTo').fill('2027-01-01T12:00:04.007');
    await field(form, 'reason').fill(reason);
    await form.locator('#fee-zone').selectOption('UTC');
    assert.equal(await field(form, 'effectiveFrom').inputValue(), '2026-12-15T11:00');
    await form.locator('#fee-zone').selectOption('Africa/Lagos');
    assert.equal(await field(form, 'effectiveTo').inputValue(), '2027-01-01T12:00:04.007');
    report.choices = {
      product: await field(form, 'productCode').locator('option:checked').innerText(),
      customerClass: await field(form, 'customerClassCode').locator('option:checked').innerText(),
    };
    const { receipt, href } = await submitFee(maker.p);
    clocks(await receipt.innerText());
    await shot(receipt, '01-maker-detail');
    await shot(maker.p, '01-maker');
    const id = new URL(href).hash.split('/').pop();
    assert.equal((await state(id)).status, 'REQUESTED');
    assert.equal(await feeCount(), 0);
    report.proposalId = id;
    report.checks.awaitingReview = { approval: await state(id), matchingRules: 0 };
    const normalRefusal = await negativePost(maker.p, `a2/workforce/approvals/${id}/approve`, {
      expectedVersion: 1,
    });
    assert.equal(normalRefusal.status, 403);
    report.checks.makerRoleDenied = normalRefusal.status;
    // Stronger self test: same fixture person legitimately resolving a checker session after a
    // fixture-only change of role. No client role/token injection or production authority changes.
    await negativeControlRole(db, 'FINANCE_PREPARER', 'FINANCE_CONTROLLER');
    try {
      const self = await login(
        browser,
        'Africa/Lagos',
        email,
        passwordFor('FINANCE_PREPARER'),
        href,
      );
      assert.equal(self.who.principalId, maker.who.principalId);
      assert.ok(self.who.roles.includes('FINANCE_CONTROLLER'));
      const own = self.p.locator(`[data-approval-id="${id}"]`);
      await own.getByText('Self-approval forbidden').waitFor();
      assert.ok(await btn(own, 'Approve').isDisabled());
      const denied = await negativePost(self.p, `a2/workforce/approvals/${id}/approve`, {
        expectedVersion: 1,
      });
      assert.equal(denied.approved, false);
      assert.equal(denied.reason, 'SELF_APPROVAL_FORBIDDEN');
      assert.equal((await state(id)).status, 'REQUESTED');
      report.checks.samePersonCheckerRefusal = denied;
      await self.ctx.close();
    } finally {
      await negativeControlRole(db, 'FINANCE_CONTROLLER', 'FINANCE_PREPARER');
    }
    await maker.ctx.close();
    const checker = await login(
      browser,
      'UTC',
      emailFor('FINANCE_CONTROLLER'),
      passwordFor('FINANCE_CONTROLLER'),
    );
    assert.notEqual(checker.who.principalId, maker.who.principalId);
    await nav(checker.p, 'approvalsInbox');
    const listed = checker.p.locator(`[data-approval-id="${id}"]`);
    await listed.waitFor();
    const link = listed.getByRole('link', { name: id, exact: true });
    assert.equal(await link.evaluate((el) => el.href), href);
    const [cp] = await Promise.all([checker.ctx.waitForEvent('page'), link.click()]);
    const card = cp.locator(`[data-approval-id="${id}"]`);
    await card.waitFor();
    assert.match(await card.innerText(), /Awaiting review/);
    clocks(await card.innerText());
    await shot(card, '02-checker-detail');
    await shot(cp, '02-checker');
    await btn(card, 'Approve').click();
    await btn(card, 'Apply approved fee').waitFor();
    assert.match(await card.innerText(), /Approved — not applied/);
    report.checks.approvedNotApplied = {
      approval: await state(id),
      matchingRules: await feeCount(),
    };
    assert.deepEqual(report.checks.approvedNotApplied, {
      approval: { status: 'APPROVED', version: 2 },
      matchingRules: 0,
    });
    await shot(card, '03-approved-not-applied');
    const saved = cp.getByRole('region', { name: 'Applied fee receipt' });
    await btn(card, 'Apply approved fee').click();
    await saved.waitFor();
    clocks(await saved.innerText());
    await shot(saved, '04-applied');
    const savedLink = await saved
      .getByRole('link', { name: 'Open saved fee rule' })
      .evaluate((el) => el.href);
    const [rule] = await rows(
      "select id,version,product_code,customer_class_code,flat_fee_minor,percentage_bps,vat_bps,minimum_fee_minor,maximum_fee_minor,priority,effective_from,effective_to from fee_rules where product_code='WALLET_TRANSFER'",
    );
    assert.deepEqual(
      {
        ...rule,
        id: undefined,
        effective_from: rule.effective_from.toISOString(),
        effective_to: rule.effective_to.toISOString(),
      },
      {
        id: undefined,
        version: 1,
        product_code: 'WALLET_TRANSFER',
        customer_class_code: 'STANDARD',
        flat_fee_minor: '5000',
        percentage_bps: null,
        vat_bps: 0,
        minimum_fee_minor: null,
        maximum_fee_minor: null,
        priority: 0,
        effective_from: start,
        effective_to: end,
      },
    );
    assert.equal((await state(id)).status, 'CONSUMED');
    assert.ok(savedLink.includes(rule.id));
    report.rule = rule;
    const fresh = await login(
      browser,
      'UTC',
      emailFor('FINANCE_PREPARER'),
      passwordFor('FINANCE_PREPARER'),
      savedLink,
    );
    assert.notEqual(fresh.who.principalId, maker.who.principalId);
    assert.notEqual(fresh.who.principalId, checker.who.principalId);
    assert.ok(!fresh.who.scopes.includes('customer.view'));
    report.checks.separatePrincipals = {
      maker: 'synthetic fee-maker (preparer + class reader)',
      checker: 'seeded FINANCE_CONTROLLER',
      reopen: 'seeded FINANCE_PREPARER',
    };
    assert.notEqual(fresh.who.sessionId, maker.who.sessionId);
    const reopened = fresh.p.getByRole('region', { name: 'Authoritative fee reference' });
    await reopened.waitFor();
    clocks(await reopened.innerText());
    assert.match(await reopened.innerText(), /Rule version 1/);
    assert.equal(
      await fresh.p
        .getByRole('link', { name: 'Open proposal reference' })
        .evaluate((el) => el.href),
      href,
    );
    await shot(fresh.p, '05-reopened-rule');
    report.checks.reopenedFromReturnedLink = true;
    await fresh.p.getByRole('link', { name: 'Return to the console' }).click();
    await nav(fresh.p, 'feeRules');
    const preview = fresh.p.getByRole('form', { name: 'Effective fee configuration preview' });
    await preview.getByLabel('Customer class code').fill('STANDARD');
    report.checks.boundaries = [];
    for (const [local, iso, status] of [
      ['2026-12-15T11:59:59.999', '2026-12-15T10:59:59.999Z', 'NOT_CONFIGURED'],
      ['2026-12-15T12:00', start, 'RESOLVED'],
      ['2027-01-01T12:00:04.006', '2027-01-01T11:00:04.006Z', 'RESOLVED'],
      ['2027-01-01T12:00:04.007', end, 'NOT_CONFIGURED'],
    ]) {
      await preview.getByLabel(/Evaluate at/).fill(local);
      const [r] = await Promise.all([
        fresh.p.waitForResponse((r) => r.url().includes('/fee-rules/resolve?')),
        btn(preview, 'Preview effective fee').click(),
      ]);
      const result = await r.json();
      assert.equal(result.evaluatedAt, iso);
      assert.equal(result.status, status);
      const visibleResult = preview.getByRole('status');
      await visibleResult.locator(`time[datetime="${iso}"]`).first().waitFor();
      assert.equal(await visibleResult.locator('strong').first().innerText(), status);
      if (status === 'RESOLVED') {
        assert.equal(result.rule.ruleId, rule.id);
        assert.equal(result.rule.ruleVersion, 1);
        assert.equal(
          await visibleResult
            .getByRole('link', { name: 'Open matched rule · v1' })
            .getAttribute('href'),
          `#fee/rule/${rule.id}`,
        );
      } else {
        assert.equal(result.rule, undefined);
        assert.equal(
          await visibleResult.getByRole('link', { name: /Open matched rule/ }).count(),
          0,
        );
      }
      report.checks.boundaries.push({
        at: iso,
        status,
        rule: result.rule?.ruleId,
        version: result.rule?.ruleVersion,
      });
    }
    const seedRow = fresh.p.getByRole('row').filter({ hasText: 'CASH_TO_WALLET' });
    await btn(seedRow, 'View details').click();
    await btn(fresh.p.getByRole('dialog').last(), 'Propose a governed change').click();
    const edit = fresh.p.getByRole('form', { name: 'Fee rule modify form' });
    assert.equal(await field(edit, 'percentageBps').inputValue(), '0.50');
    assert.equal(await field(edit, 'priority').inputValue(), '0');
    await edit.locator('#fee-zone').selectOption('UTC');
    const inputStart = await field(edit, 'effectiveFrom').inputValue();
    assert.equal(new Date(inputStart + 'Z').getTime(), new Date(seed.instant).getTime());
    await field(edit, 'isActive').uncheck();
    await field(edit, 'reason').fill('Synthetic pause; keep economics and exact start');
    const changed = await submitFee(fresh.p);
    const changeId = new URL(changed.href).hash.split('/').pop();
    await cp.goto(changed.href);
    const modify = cp.locator(`[data-approval-id="${changeId}"]`);
    await btn(modify, 'Approve').click();
    await btn(modify, 'Apply approved fee').click();
    await cp.getByRole('region', { name: 'Applied fee receipt' }).waitFor();
    const [after] = await rows(
      'select percentage_bps,priority,version,is_active,effective_from::text as instant from fee_rules where id=$1',
      [seed.id],
    );
    assert.deepEqual(after, {
      percentage_bps: 50,
      priority: 0,
      version: seed.version + 1,
      is_active: false,
      instant: seed.instant,
    });
    report.checks.savedFee = { before: seed, after };
    await btn(fresh.p.getByRole('dialog').last(), 'Close').click();
    await btn(fresh.p.getByRole('dialog').last(), 'Close').click();
    await nav(fresh.p, 'commissionRules');
    await btn(fresh.p.getByRole('tabpanel', { name: 'Commissions' }), 'View details')
      .first()
      .click();
    await btn(fresh.p.getByRole('dialog').last(), 'Propose a governed change').click();
    const commission = fresh.p.getByRole('form', { name: 'Commission rule modify form' });
    assert.equal(await field(commission, 'percentageBps').inputValue(), '25');
    assert.equal(await field(commission, 'priority').inputValue(), '0');
    const [savedCommission] = await rows(
      "select id,version,percentage_bps,priority from commission_rules where product_code='WALLET_TO_CASH' and created_by='demo-seed'",
    );
    assert.equal(savedCommission.percentage_bps, 25);
    assert.equal(savedCommission.priority, 0);
    report.checks.commission = { ...savedCommission, inputBps: '25', inputPriority: '0' };
    fs.writeFileSync(path.join(output, 'walkthrough.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(
      'Passed: real fee maker/checker/apply/reopen, both denials, four boundaries, governed seed edit and commission prefill. Evidence: ' +
        output,
    );
  } finally {
    await browser.close();
    await db.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
