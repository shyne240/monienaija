/** Real browser walkthrough. Run via preview.sh --verify on a new seeded, disposable PG. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const { emailFor, passwordFor } = require('../local-dev-seed-11-roles.js');
const {
  connect,
  email,
  hiddenClass,
  negativeControlRole,
  withAssignedChecker,
} = require('./fixture.cjs');
const origin = `http://127.0.0.1:${Number(process.env.B9_PREVIEW_PORT)}`;
const output = path.resolve(process.env.FEE_EVIDENCE_DIR || 'data/validation/fee-operator');
const start = '2026-12-15T11:00:00.000Z',
  end = '2027-01-01T11:00:04.007Z';
const reason = 'Test fee for December transfers';
// Both cards deliberately have the same economics, dates AND reason. Only the target differs.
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
// Assert visible formatted facts, not a match in the proposal reason or a hidden code.
async function businessTerms(region, institution = 'All institutions') {
  await region
    .getByText(/Create fee rule/)
    .first()
    .waitFor();
  const facts = region.locator('dl.fee-facts');
  for (const [label, value] of [
    ['Product', 'Wallet Transfer'],
    ['Customer class', 'Standard'],
    ['Institution', institution],
    ['Flat fee', '₦50.00'],
    ['VAT', '0.00%'],
    ['Priority', '0'],
  ]) {
    const fact = facts
      .locator('div')
      .filter({ has: region.page().getByText(label, { exact: true }) })
      .locator('dd');
    await fact.filter({ hasText: value }).waitFor();
    assert.equal(await fact.innerText(), value);
  }
  assert.equal(await region.locator('details[open]').count(), 0);
  clocks(await region.innerText());
}
function appliedCard(inbox, institution) {
  let card = inbox.getByRole('article', { name: 'Applied fee proposal' });
  for (const term of [
    'Wallet Transfer',
    'Standard',
    institution,
    '2026-12-15 12:00 WAT (Lagos)',
    '2026-12-15 11:00 UTC',
  ])
    card = card.filter({ has: inbox.page().getByText(term, { exact: true }) });
  return card;
}
async function appliedInbox(page) {
  await nav(page, 'approvalsInbox');
  const inbox = page.getByRole('region', { name: 'Commercial and Governance Approval Inbox' });
  await btn(inbox, 'Applied fee rules').click();
  return inbox;
}
// Start with a new signed-out browser profile at the normal home page. No pasted IDs, receipt
// URLs, cached rule or local storage from the maker/checker. Choose by visible business terms, not reason, row order, timestamps or UUID.
async function recoverFromMenu(browser, institution, expectedId, expectedRule, prefix) {
  const staff = await login(
    browser,
    'UTC',
    emailFor('FINANCE_CONTROLLER'),
    passwordFor('FINANCE_CONTROLLER'),
  );
  const inbox = await appliedInbox(staff.p);
  if (prefix === '07-recovered') await shot(staff.p.locator('#one-desktop-navigation'), '07-menu');
  const item = appliedCard(inbox, institution);
  await item.getByText('Create fee rule', { exact: true }).waitFor();
  await item.getByText(/Applied · proposal v3/).waitFor();
  assert.equal(await item.getAttribute('data-approval-id'), expectedId);
  if (prefix) await shot(inbox, prefix + '-history');
  const [opened] = await Promise.all([
    staff.ctx.waitForEvent('page'),
    item.getByRole('link', { name: 'Open fee proposal' }).click(),
  ]);
  const detail = opened.locator('[data-approval-id]');
  await businessTerms(detail, institution);
  if (prefix) await shot(detail, prefix + '-proposal');
  const [readback] = await Promise.all([
    opened.waitForResponse(
      (r) =>
        new URL(r.url()).pathname.endsWith('/fee-rules/' + expectedRule) &&
        r.request().method() === 'GET',
    ),
    detail.getByRole('link', { name: 'Open saved fee rule' }).click(),
  ]);
  assert.equal(readback.status(), 200);
  const row = await readback.json();
  assert.equal(row.id, expectedRule);
  assert.equal(row.creationProposalId, expectedId);
  assert.equal(row.version, 1);
  const saved = opened.getByRole('region', { name: 'Authoritative fee reference' });
  await businessTerms(saved, institution);
  await saved.getByText('Create fee rule', { exact: true }).waitFor();
  if (prefix) await shot(opened.locator('main.fee-ref-page'), prefix + '-rule');
  await staff.ctx.close();
  return {
    from: 'Administration → Approvals → Applied fee rules',
    freshSignIn: true,
    selectedBy: ['Wallet Transfer', 'Standard', institution, '2026-12-15 12:00 WAT (Lagos)'],
    openedProposal: expectedId,
    savedRule: row.id,
    version: row.version,
  };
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
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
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
async function submitFee(page, captureReview = false) {
  await btn(page, 'Review fee proposal').click();
  const review = page.getByRole('region', { name: 'Maker review' });
  await review.waitFor();
  if (captureReview) {
    await businessTerms(review);
    await shot(review, '01-maker-review');
  }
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
    const git = require('node:child_process').spawnSync;
    const head = git('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' });
    if (head.status === 0)
      report.revision = {
        commit: head.stdout.trim(),
        clean: git('git', ['status', '--porcelain'], { encoding: 'utf8' }).stdout === '',
      };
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
    const pickerPath = 'fee-rules/target-options/customer-classes';
    const read = async (p, endpoint) =>
      p.evaluate(async (path) => {
        const r = await fetch('/api/v1/internal/' + path, {
          headers: { authorization: 'Bearer ' + localStorage.getItem('admin_workforce_token') },
        });
        return { status: r.status, data: await r.json() };
      }, endpoint);
    const maker = await login(
      browser,
      'Africa/Lagos',
      emailFor('FINANCE_PREPARER'),
      passwordFor('FINANCE_PREPARER'),
    );
    assert.deepEqual(maker.who.roles, ['FINANCE_PREPARER']);
    assert.ok(maker.who.scopes.includes('fee_rule.create'));
    assert.ok(!maker.who.scopes.includes('customer.view'));
    assert.ok(!maker.who.scopes.includes('institution.attribution.view'));
    const issued = async () =>
      Number(
        (
          await rows(
            "select count(*) from privileged_action_approvals where action_type='FEE_RULE_CREATE'",
          )
        )[0].count,
      );
    const directoryCalls = [];
    maker.p.on('request', (r) => {
      if (
        new URL(r.url()).pathname.endsWith('/customer-classes') &&
        !r.url().includes('/target-options/')
      )
        directoryCalls.push(r.method());
    });
    await nav(maker.p, 'feeRules');
    const [picker] = await Promise.all([
      maker.p.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/' + pickerPath)),
      btn(maker.p, 'Create fee rule').click(),
    ]);
    assert.equal(picker.status(), 200);
    const opts = await picker.json();
    assert.ok(opts.items.some((c) => c.code === 'STANDARD'));
    assert.ok(!opts.items.some((c) => c.code === hiddenClass));
    for (const c of opts.items)
      assert.deepEqual(Object.keys(c).sort(), ['code', 'name', 'reference']);
    const form = maker.p.getByRole('form', { name: 'Fee rule create form' });
    await field(form, 'productCode').selectOption({ label: 'Wallet Transfer' });
    const hidden = await read(maker.p, pickerPath + '?q=' + hiddenClass);
    assert.deepEqual(hidden, { status: 200, data: { items: [], hasMore: false } });
    const search = form.getByRole('searchbox', { name: 'Filter class choices' });
    await search.fill('Retired fixture class');
    await form.getByText('No matching fee class choices.').waitFor();
    await shot(maker.p, '00-no-matching-class');
    await search.fill('Standard');
    await field(form, 'customerClassCode').selectOption({
      label: 'Standard',
    });
    await field(form, 'customerClassCode').scrollIntoViewIfNeeded();
    assert.deepEqual(directoryCalls, [], 'The fee drawer must not call the general directory');
    const deniedDirectory = await read(maker.p, 'customer-classes');
    assert.equal(deniedDirectory.status, 403);
    const inst = (
      await rows(
        "select id from financial_institutions where reference='DEMO-MMO-001' and deleted_at is null",
      )
    )[0].id;
    const unknown = '00000000-0000-4000-8000-000000000123';
    assert.equal(
      (
        await rows(
          "select count(*)::int as n from workforce_institution_assignments where principal_id=$1 and status='ACTIVE'",
          [maker.who.principalId],
        )
      )[0].n,
      0,
    );
    const absentContext = await read(maker.p, pickerPath + '?institutionId=' + unknown),
      foreign = await read(maker.p, pickerPath + '?institutionId=' + inst);
    assert.equal(foreign.status, 404);
    assert.deepEqual(absentContext, foreign);
    assert.ok(!JSON.stringify(foreign.data).includes('Standard'));
    const candidate = {
      productCode: 'WALLET_TRANSFER',
      currency: 'NGN',
      effectiveFrom: start,
      flatFeeMinor: '5000',
      customerClassCode: 'STANDARD',
      reason: 'Scope refusal control',
    };
    const before = await issued();
    const notTargetable = await negativePost(maker.p, 'fee-rules', {
      ...candidate,
      customerClassCode: hiddenClass,
    });
    const unknownClass = await negativePost(maker.p, 'fee-rules', {
      ...candidate,
      customerClassCode: 'UNKNOWN_CLASS',
    });
    assert.deepEqual(notTargetable, unknownClass);
    assert.equal(notTargetable.status, 404);
    const foreignWrite = await negativePost(maker.p, 'fee-rules', {
      ...candidate,
      institutionId: inst,
    });
    const missingWrite = await negativePost(maker.p, 'fee-rules', {
      ...candidate,
      institutionId: unknown,
    });
    assert.equal(foreignWrite.status, 404);
    assert.deepEqual(missingWrite, foreignWrite);
    assert.equal(await issued(), before);
    assert.equal(await feeCount(), 0);
    report.checks.targetPicker = {
      makerRoles: maker.who.roles,
      customerView: false,
      fullDirectoryHttp: deniedDirectory.status,
      drawerDirectoryRequests: 0,
      fields: Object.keys(opts.items[0]).sort(),
      hiddenCodeDiscovery: hidden.data,
      hiddenCodeSubmission: notTargetable.status,
      unknownSameResponse: true,
      foreignContextDiscovery: foreign.status,
      foreignContextSubmission: foreignWrite.status,
      unscopedStockAssignments: 0,
      approvalsCreatedByRefusals: 0,
    };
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
    await field(form, 'customerClassCode').scrollIntoViewIfNeeded();
    await shot(maker.p, '00-stock-selection');
    const { receipt, href } = await submitFee(maker.p, true);
    await businessTerms(receipt);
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
    await maker.ctx.close();
    const checker = await login(
      browser,
      'UTC',
      emailFor('FINANCE_CONTROLLER'),
      passwordFor('FINANCE_CONTROLLER'),
    );
    assert.notEqual(checker.who.principalId, maker.who.principalId);
    assert.deepEqual(checker.who.roles, ['FINANCE_CONTROLLER']);
    assert.ok(checker.who.scopes.includes('fee_rule.create'));
    const checkerChoices = await read(checker.p, pickerPath);
    assert.equal(checkerChoices.status, 403);
    report.checks.targetPicker.checkerCannotUseMakerLookup = 403;
    await nav(checker.p, 'approvalsInbox');
    const listed = checker.p.locator(`[data-approval-id="${id}"]`);
    await listed.waitFor();
    const link = listed.getByRole('link', { name: 'Open fee proposal', exact: true });
    assert.equal(await link.evaluate((el) => el.href), href);
    let [cp] = await Promise.all([checker.ctx.waitForEvent('page'), link.click()]);
    const card = cp.locator(`[data-approval-id="${id}"]`);
    await card.waitFor();
    assert.match(await card.innerText(), /Awaiting review/);
    await businessTerms(card);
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
    const [writeResponse] = await Promise.all([
      cp.waitForResponse((r) => r.url().endsWith('/' + id + '/execute-create')),
      btn(card, 'Apply approved fee').click(),
    ]);
    const returned = await writeResponse.json();
    assert.equal(writeResponse.status(), 201);
    await saved.waitFor();
    await businessTerms(saved);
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
    report.checks.applied = { approval: await state(id), matchingRules: await feeCount() };
    assert.equal(report.checks.applied.approval.status, 'CONSUMED');
    assert.equal(report.checks.applied.matchingRules, 1);
    assert.ok(savedLink.includes(rule.id));
    report.rule = rule;
    assert.equal(returned.id, rule.id);
    await btn(saved, 'Dismiss receipt').click();
    await saved.waitFor({ state: 'detached' });
    await checker.ctx.close();
    report.checks.lostReceipt = await recoverFromMenu(
      browser,
      'All institutions',
      id,
      returned.id,
      '07-recovered',
    );

    const fresh = await login(
      browser,
      'UTC',
      emailFor('FINANCE_AUDITOR'),
      passwordFor('FINANCE_AUDITOR'),
      savedLink,
    );
    assert.notEqual(fresh.who.principalId, maker.who.principalId);
    assert.notEqual(fresh.who.principalId, checker.who.principalId);
    assert.deepEqual(fresh.who.roles, ['FINANCE_AUDITOR']);
    report.checks.separatePrincipals = {
      maker: 'stock FINANCE_PREPARER',
      checker: 'seeded FINANCE_CONTROLLER',
      reopen: 'stock FINANCE_AUDITOR',
    };
    assert.notEqual(fresh.who.sessionId, maker.who.sessionId);
    const reopened = fresh.p.getByRole('region', { name: 'Authoritative fee reference' });
    await reopened.waitFor();
    await businessTerms(reopened);
    assert.match(await reopened.innerText(), /Rule version 1/);
    // A fee reader gets the rule, not a fabricated or checker-only approval backlink.
    assert.equal(await fresh.p.getByRole('link', { name: 'Open proposal reference' }).count(), 0);
    await fresh.p.getByText('Only an authorized checker can open the original proposal.').waitFor();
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
    // Extra regression controls use a separate identity with ONLY the preparer role. Its
    // disposable assignment can change; the stock maker roles, grants and assignments never do.
    const control = await login(browser, 'UTC', email, passwordFor('FINANCE_PREPARER'));
    assert.deepEqual(control.who.roles, ['FINANCE_PREPARER']);
    assert.ok(!control.who.scopes.includes('customer.view'));
    const inScope = await read(control.p, pickerPath + '?institutionId=' + inst);
    assert.equal(inScope.status, 200);
    assert.ok(inScope.data.items.some((c) => c.code === 'STANDARD'));
    report.checks.targetPicker.assignedControlLookup = inScope.status;
    await nav(control.p, 'feeRules');
    // A second proposal has identical economics and dates, but a real institution target.
    // Only the separately assigned fixture preparer is used here; the stock account stays unassigned.
    await btn(control.p, 'Create fee rule').click();
    const scoped = control.p.getByRole('form', { name: 'Fee rule create form' });
    await field(scoped, 'productCode').selectOption({ label: 'Wallet Transfer' });
    await field(scoped, 'institutionId').selectOption({ label: 'Demo MMO' });
    await field(scoped, 'customerClassCode').selectOption({ label: 'Standard' });
    for (const [key, value] of Object.entries({
      flatFeeMinor: '50.00',
      vatBps: '0',
      priority: '0',
      effectiveFrom: '2026-12-15T12:00',
      effectiveTo: '2027-01-01T12:00:04.007',
      reason,
    }))
      await field(scoped, key).fill(value);
    await btn(scoped, 'Review fee proposal').click();
    const review = control.p.getByRole('region', { name: 'Maker review' });
    await businessTerms(review, 'Demo MMO');
    await shot(review, '08-institution-review');
    await btn(review, 'Submit for approval').click();
    const made = control.p.getByRole('region', { name: 'Maker receipt' });
    await businessTerms(made, 'Demo MMO');
    const scopedId = new URL(await made.getByRole('link').evaluate((el) => el.href)).hash
      .split('/')
      .pop();
    await btn(control.p.getByRole('dialog'), 'Close').click();
    const second = await login(
      browser,
      'UTC',
      emailFor('FINANCE_CONTROLLER'),
      passwordFor('FINANCE_CONTROLLER'),
    );
    assert.notEqual(second.who.principalId, control.who.principalId);
    await nav(second.p, 'approvalsInbox');
    const candidateCard = second.p
      .locator('[data-approval-id]')
      .filter({ has: second.p.getByText(reason, { exact: true }) });
    const [scopedPage] = await Promise.all([
      second.ctx.waitForEvent('page'),
      candidateCard.getByRole('link', { name: 'Open fee proposal' }).click(),
    ]);
    const scopedCard = scopedPage.locator('[data-approval-id]');
    await businessTerms(scopedCard, 'Demo MMO');
    await shot(scopedCard, '08-institution-checker');
    await btn(scopedCard, 'Approve').click();
    await btn(scopedCard, 'Apply approved fee').waitFor();
    assert.equal((await state(scopedId)).status, 'APPROVED');
    assert.equal(await feeCount(), 1);
    const [scopedWrite] = await Promise.all([
      scopedPage.waitForResponse((r) => r.url().endsWith('/' + scopedId + '/execute-create')),
      btn(scopedCard, 'Apply approved fee').click(),
    ]);
    const appliedScoped = await scopedWrite.json();
    assert.equal(scopedWrite.status(), 201);
    assert.notEqual(appliedScoped.id, rule.id);
    assert.equal(appliedScoped.institutionId, inst);
    const receipt2 = scopedPage.getByRole('region', { name: 'Applied fee receipt' });
    await businessTerms(receipt2, 'Demo MMO');
    await shot(receipt2, '08-institution-applied');
    const scopedUrl = await receipt2
      .getByRole('link', { name: 'Open saved fee rule' })
      .evaluate((el) => el.href);
    await btn(receipt2, 'Dismiss receipt').click();
    await receipt2.waitFor({ state: 'detached' });
    await second.ctx.close();
    report.checks.institutionRecovery = await recoverFromMenu(
      browser,
      'Demo MMO',
      scopedId,
      appliedScoped.id,
      '09-institution',
    );
    report.checks.notLatestRow = await recoverFromMenu(browser, 'All institutions', id, rule.id);
    assert.equal(await feeCount(), 2);
    // Hold checker identity and functions constant across revocation: the only change between
    // the allowed and denied reads is its ACTIVE Demo MMO assignment in the disposable DB.
    await withAssignedChecker(db, second.who.principalId, inst, async (revoke) => {
      const signIn = () =>
        login(browser, 'UTC', emailFor('FINANCE_CONTROLLER'), passwordFor('FINANCE_CONTROLLER'));
      const staff = await signIn();
      assert.deepEqual(staff.who.roles, ['FINANCE_CONTROLLER']);
      assert.equal(staff.who.principalId, second.who.principalId);
      assert.ok(!staff.who.scopes.includes('institution.attribution.view'));
      const inbox = await appliedInbox(staff.p);
      const named = appliedCard(inbox, 'Demo MMO');
      await named.waitFor();
      await appliedCard(inbox, 'All institutions').waitFor();
      const link = await named
        .getByRole('link', { name: 'Open fee proposal' })
        .evaluate((el) => el.href);
      assert.equal(new URL(link).hash, '#fee/proposal/' + scopedId);
      const history = 'fee-rules/changes/applied';
      const proposal = 'a2/workforce/approvals/' + scopedId;
      const presentation = 'fee-rules/changes/' + scopedId + '/presentation';
      const rulePath = 'fee-rules/' + appliedScoped.id;
      const before = await read(staff.p, history);
      assert.equal(before.status, 200);
      assert.equal(before.data.total, 2);
      assert.ok(!JSON.stringify(before.data).includes(appliedScoped.id));
      assert.equal((await read(staff.p, presentation)).data.ruleId, appliedScoped.id);
      assert.equal((await read(staff.p, rulePath)).status, 200);
      await revoke();
      const [refresh] = await Promise.all([
        staff.p.waitForResponse((r) => r.url().endsWith('/' + history)),
        btn(inbox, 'Refresh').click(),
      ]);
      assert.equal(refresh.status(), 200);
      const after = await refresh.json();
      assert.deepEqual(
        after.items.map((c) => c.id),
        [id],
      );
      assert.equal(after.total, 1);
      for (const value of [inst, scopedId, appliedScoped.id, 'Demo MMO'])
        assert.ok(!JSON.stringify(after).includes(value));
      await appliedCard(inbox, 'All institutions').waitFor();
      assert.equal(await inbox.getByRole('article').count(), 1);
      assert.equal(
        await inbox.getByRole('link', { name: 'Open fee proposal' }).getAttribute('href'),
        '#fee/proposal/' + id,
      );
      await shot(inbox, '11-revoked-history');
      for (const path of [proposal, presentation, rulePath]) {
        const denied = await read(staff.p, path);
        assert.equal(denied.status, 404);
        for (const text of ['Wallet Transfer', 'Demo MMO', 'Standard', start])
          assert.ok(!JSON.stringify(denied.data).includes(text));
      }
      await staff.ctx.close();
      const freshStaff = await signIn();
      const afterInbox = await appliedInbox(freshStaff.p);
      await appliedCard(afterInbox, 'All institutions').waitFor();
      assert.equal(await afterInbox.getByRole('article').count(), 1);
      await freshStaff.p.goto(link);
      const refused = freshStaff.p.locator('main.fee-ref-page');
      await refused.getByRole('alert').waitFor();
      assert.doesNotMatch(
        await refused.innerText(),
        /Wallet Transfer|Demo MMO|Standard|2026-12-15/,
      );
      assert.equal(await refused.getByRole('link', { name: 'Open saved fee rule' }).count(), 0);
      await shot(refused, '11-revoked-proposal');
      await freshStaff.p.goto(scopedUrl);
      await refused.getByText('Saved fee rule', { exact: true }).waitFor();
      await refused.getByRole('alert').waitFor();
      assert.equal(
        await refused.getByRole('region', { name: 'Authoritative fee reference' }).count(),
        0,
      );
      await shot(refused, '11-revoked-rule');
      await freshStaff.ctx.close();
      report.checks.appliedCardRevocation = {
        cardsBefore: 2,
        cardsAfter: after.total,
        remainingProposal: id,
        scopedProposal: 404,
        presentation: 404,
        savedRule: 404,
        freshLoginRefused: true,
      };
    });
    const assigned = await read(control.p, 'fee-rules/' + appliedScoped.id);
    assert.equal(assigned.status, 200);
    assert.equal(assigned.data.names.institution, 'Demo MMO');
    // Simulate an assignment revoked AFTER a genuine selection and maker review, before POST.
    // Only the disposable *control* user's tagged institution assignment changes, never the stock maker's.
    await btn(control.p, 'Create fee rule').click();
    const scopedForm = control.p.getByRole('form', { name: 'Fee rule create form' });
    await field(scopedForm, 'productCode').selectOption('WALLET_TRANSFER');
    await field(scopedForm, 'customerClassCode').selectOption('STANDARD');
    await field(scopedForm, 'institutionId').selectOption(inst);
    await scopedForm
      .getByRole('option', { name: 'Choose again for this institution' })
      .waitFor({ state: 'attached' });
    await field(scopedForm, 'customerClassCode').selectOption('STANDARD');
    await field(scopedForm, 'flatFeeMinor').fill('50.00');
    await field(scopedForm, 'effectiveFrom').fill('2026-12-15T12:00');
    await field(scopedForm, 'reason').fill(
      'Recheck the institution scope before accepting the proposal',
    );
    await btn(scopedForm, 'Review fee proposal').click();
    const reviewed = control.p.getByRole('region', { name: 'Maker review' });
    await reviewed.waitFor();
    const revocation = await db.query(
      `UPDATE workforce_institution_assignments SET status='REVOKED',revoked_at=now(),revoked_by='fixture' WHERE principal_id=$1 AND institution_id=$2 AND granted_by='synthetic-fee-walk' AND status='ACTIVE'`,
      [control.who.principalId, inst],
    );
    assert.equal(revocation.rowCount, 1);
    const refusedRead = await read(control.p, 'fee-rules/' + appliedScoped.id);
    assert.equal(refusedRead.status, 404);
    assert.ok(!JSON.stringify(refusedRead.data).includes('Demo MMO'));
    const refusedList = await read(control.p, 'fee-rules');
    assert.equal(refusedList.status, 200);
    assert.ok(!refusedList.data.data.some((r) => r.id === appliedScoped.id));
    const deniedViewer = await login(
      browser,
      'UTC',
      email,
      passwordFor('FINANCE_PREPARER'),
      scopedUrl,
    );
    await deniedViewer.p
      .getByRole('alert')
      .filter({ hasText: /could not be loaded/ })
      .waitFor();
    assert.equal(
      await deniedViewer.p.getByRole('region', { name: 'Authoritative fee reference' }).count(),
      0,
    );
    await shot(deniedViewer.p.locator('main.fee-ref-page'), '10-revoked-reopen');
    await deniedViewer.ctx.close();
    report.checks.revokedRuleRead = {
      before: assigned.status,
      after: refusedRead.status,
      listed: false,
      freshLoginRefused: true,
    };
    const countAtReview = await issued();
    const [refusal] = await Promise.all([
      control.p.waitForResponse(
        (r) => r.url().endsWith('/internal/fee-rules') && r.request().method() === 'POST',
      ),
      btn(reviewed, 'Submit for approval').click(),
    ]);
    assert.equal(refusal.status(), 404);
    await reviewed.getByRole('alert').waitFor();
    assert.match(await reviewed.getByRole('alert').innerText(), /No proposal was recorded/);
    assert.ok(await btn(reviewed, 'Submit for approval').isDisabled());
    assert.equal(await control.p.getByRole('region', { name: 'Maker receipt' }).count(), 0);
    assert.equal(await issued(), countAtReview);
    await shot(control.p, '06-scope-revoked');
    assert.deepEqual(await read(control.p, pickerPath + '?institutionId=' + inst), foreign);
    report.checks.targetPicker.revokedAfterReview = {
      submission: refusal.status(),
      optionsAfterRevocation: 404,
      approvalsCreated: 0,
    };
    await btn(reviewed, 'Back to editing').click();
    await scopedForm
      .getByText('Previous institution unavailable — choose again')
      .waitFor({ state: 'attached' });
    await scopedForm
      .getByRole('alert')
      .filter({ hasText: 'Class choices could not be loaded' })
      .waitFor();
    await field(scopedForm, 'institutionId').selectOption('');
    await field(scopedForm, 'customerClassCode').selectOption({
      label: 'Standard',
    });
    assert.equal(await issued(), countAtReview);
    await btn(control.p.getByRole('dialog'), 'Close').click();
    const seedRow = control.p.getByRole('row').filter({ hasText: 'CASH_TO_WALLET' });
    await btn(seedRow, 'View details').click();
    await btn(control.p.getByRole('dialog').last(), 'Propose a governed change').click();
    const edit = control.p.getByRole('form', { name: 'Fee rule modify form' });
    assert.equal(await field(edit, 'percentageBps').inputValue(), '0.50');
    assert.equal(await field(edit, 'priority').inputValue(), '0');
    await edit.locator('#fee-zone').selectOption('UTC');
    const inputStart = await field(edit, 'effectiveFrom').inputValue();
    assert.equal(new Date(inputStart + 'Z').getTime(), new Date(seed.instant).getTime());
    await field(edit, 'isActive').uncheck();
    await field(edit, 'reason').fill('Synthetic pause; keep economics and exact start');
    const changed = await submitFee(control.p);
    const changeId = new URL(changed.href).hash.split('/').pop();
    // Stronger self test: same fixture person legitimately resolving a checker session after a
    // fixture-only change of role. No client role/token injection or production authority changes.
    await negativeControlRole(db, 'FINANCE_PREPARER', 'FINANCE_CONTROLLER');
    try {
      const self = await login(
        browser,
        'Africa/Lagos',
        email,
        passwordFor('FINANCE_PREPARER'),
        changed.href,
      );
      assert.equal(self.who.principalId, control.who.principalId);
      assert.ok(self.who.roles.includes('FINANCE_CONTROLLER'));
      const own = self.p.locator(`[data-approval-id="${changeId}"]`);
      await own.getByText('Self-approval forbidden').waitFor();
      assert.ok(await btn(own, 'Approve').isDisabled());
      const denied = await negativePost(self.p, `a2/workforce/approvals/${changeId}/approve`, {
        expectedVersion: 1,
      });
      assert.equal(denied.approved, false);
      assert.equal(denied.reason, 'SELF_APPROVAL_FORBIDDEN');
      assert.equal((await state(changeId)).status, 'REQUESTED');
      report.checks.samePersonCheckerRefusal = denied;
      await self.ctx.close();
    } finally {
      await negativeControlRole(db, 'FINANCE_CONTROLLER', 'FINANCE_PREPARER');
    }
    const modifyChecker = await login(
      browser,
      'UTC',
      emailFor('FINANCE_CONTROLLER'),
      passwordFor('FINANCE_CONTROLLER'),
      changed.href,
    );
    cp = modifyChecker.p;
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
    await btn(control.p.getByRole('dialog').last(), 'Close').click();
    await btn(control.p.getByRole('dialog').last(), 'Close').click();
    await nav(control.p, 'commissionRules');
    await btn(control.p.getByRole('tabpanel', { name: 'Commissions' }), 'View details')
      .first()
      .click();
    await btn(control.p.getByRole('dialog').last(), 'Propose a governed change').click();
    const commission = control.p.getByRole('form', { name: 'Commission rule modify form' });
    assert.equal(await field(commission, 'percentageBps').inputValue(), '0.25');
    assert.equal(await field(commission, 'priority').inputValue(), '0');
    const [savedCommission] = await rows(
      "select id,version,percentage_bps,priority from commission_rules where product_code='WALLET_TO_CASH' and created_by='demo-seed'",
    );
    assert.equal(savedCommission.percentage_bps, 25);
    assert.equal(savedCommission.priority, 0);
    report.checks.commission = { ...savedCommission, inputPercent: '0.25', inputPriority: '0' };
    fs.writeFileSync(path.join(output, 'walkthrough.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(
      'Passed: named fee terms, independent review/apply, fresh Approvals recovery of two distinct rules, scope revocation, boundaries and edit regressions. Evidence: ' +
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
