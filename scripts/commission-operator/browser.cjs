/** Use preview.sh --verify-commission. The business journey uses the app. A final reach control changes only the disposable fixture. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');
const { emailFor, passwordFor } = require('../local-dev-seed-11-roles.js');
const { connect } = require('../fee-operator/fixture.cjs');
const origin = `http://127.0.0.1:${Number(process.env.B9_PREVIEW_PORT)}`;
const out = path.resolve(process.env.FEE_EVIDENCE_DIR);
const product = 'Cash to Wallet',
  business = 'Demo Kofar Wambai Kiosk',
  reason = 'Verify the agent cash-in rate';
const start = '2026-01-15T11:00:00.000Z';
const button = (p, name) => p.getByRole('button', { name, exact: true });
const region = (p, name) => p.getByRole('region', { name, exact: true });
const field = (p, key) => p.locator('#authoring-' + key);
async function login(browser, role, zone = 'Africa/Lagos') {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 1080 },
    timezoneId: zone,
    locale: 'en-GB',
    serviceWorkers: 'block',
  });
  await ctx.route('**/*', (r) =>
    new URL(r.request().url()).origin === origin ? r.continue() : r.abort(),
  );
  const p = await ctx.newPage();
  p.setDefaultTimeout(12000);
  await p.goto(origin);
  await p.fill('#admin-login-email', emailFor(role));
  await p.fill('#admin-login-password', passwordFor(role));
  const [res] = await Promise.all([
    p.waitForResponse((r) => r.url().endsWith('/local-admin-sessions')),
    p.click('button[type=submit]'),
  ]);
  assert.equal(res.status(), 201);
  const { principal } = await res.json();
  assert.deepEqual(principal.roles, [role]);
  assert.equal(principal.assuranceLevel, 'MFA');
  return { ctx, p, principal };
}
async function menu(p, key) {
  const nav = p.getByTestId('desktop-nav'),
    item = nav.getByTestId('nav-' + key);
  if (!(await item.isVisible()))
    await button(
      nav,
      `Open ${key === 'approvalsInbox' ? 'Administration' : 'Products & pricing'} navigation`,
    ).click();
  await item.click();
}
async function facts(el) {
  const facts = el.locator('dl.fee-facts');
  for (const [label, text] of Object.entries({
    Product: product,
    'Recipient type': 'Agent',
    Target: business,
    Calculation: 'Percentage',
    'Calculation basis': 'Transaction amount (before fees)',
    'Commission rate': '1.25%',
    Priority: '0',
    Currency: 'NGN',
    Active: 'Yes',
  })) {
    const cell = facts
      .locator('div')
      .filter({ has: el.page().getByText(label, { exact: true }) })
      .locator('dd');
    await cell.filter({ hasText: text }).waitFor();
    assert.equal(await cell.innerText(), text);
  }
  assert.match(await el.innerText(), /2026-01-15 12:00 WAT/);
  assert.match(await el.innerText(), /2026-01-15 11:00 UTC/);
}
async function shot(el, n) {
  await el.page().evaluate(() => document.fonts.ready);
  await el.screenshot({ animations: 'disabled', path: path.join(out, n + '.png') });
}
const link = (p, name) => p.getByRole('link', { name, exact: true });
async function read(p, endpoint) {
  return p.evaluate(async (endpoint) => {
    const r = await fetch('/api/v1/internal/' + endpoint, {
      headers: { authorization: 'Bearer ' + localStorage.getItem('admin_workforce_token') },
    });
    return { status: r.status, data: await r.json() };
  }, endpoint);
}
async function main() {
  fs.mkdirSync(out, { recursive: true });
  const db = await connect();
  const b = await chromium.launch({ executablePath: process.env.FEE_CHROMIUM_PATH });
  try {
    const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
    const state = async (id) =>
      (await rows('select status,version from privileged_action_approvals where id=$1', [id]))[0];
    const count = async () =>
      Number(
        (await rows("select count(*) from commission_rules where product_code='CASH_TO_WALLET'"))[0]
          .count,
      );
    const financial = async () =>
      (
        await rows(
          'select (select count(*) from ledger_journals) as journals, (select count(*) from commercial_decision_snapshots) as snapshots,(select count(*) from external_settlements) as settlements',
        )
      )[0];
    assert.equal(await count(), 0, 'fresh disposable database required');
    const before = await financial();
    const report = {
      commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
      clean: !execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim(),
      chromium: b.version(),
      postgres: (await rows('show server_version'))[0].server_version,
      stages: [],
    };
    const maker = await login(b, 'FINANCE_PREPARER');
    assert.equal(maker.principal.scopes.includes('agent.view'), false);
    assert.ok(maker.principal.scopes.includes('product.view'));
    let p = maker.p;
    await menu(p, 'commissionRules');
    await button(p, 'Propose a new commission rule').click();
    const form = p.getByRole('form', { name: 'Commission rule create form' });
    await field(form, 'productCode').selectOption({ label: product });
    await field(form, 'recipientType').selectOption({ label: 'Agent' });
    await form.getByLabel('Apply this rule to').selectOption({ label: 'One agent' });
    await form.getByLabel('Search agent businesses').fill('Kofar');
    await form.getByLabel('Agent business *').selectOption({ label: business });
    const agent = await field(form, 'agentId').inputValue();
    await shot(field(form, 'productCode').locator('..'), '00-product');
    await shot(field(form, 'agentId').locator('..'), '00-agent');
    await field(form, 'calculationBasis').selectOption({
      label: 'Transaction amount (before fees)',
    });
    await field(form, 'effectiveFrom').fill('2026-01-15T12:00');
    await field(form, 'priority').fill('0');
    await field(form, 'reason').fill(reason);
    // Verify the alternate NGN control without submitting or claiming a second configured rule.
    await field(form, 'calculationModel').selectOption({ label: 'Fixed amount' });
    await form.getByLabel('Fixed amount (₦)', { exact: false }).fill('50.25');
    await button(form, 'Review commission proposal').click();
    const review = region(p, 'Maker review');
    await review.getByText('₦50.25', { exact: true }).waitFor();
    assert.equal(await count(), 0);
    await shot(review, '00-fixed-draft');
    await button(review, 'Back to editing').click();
    await field(form, 'calculationModel').selectOption({ label: 'Percentage' });
    await form.getByLabel('Commission rate (%)', { exact: false }).fill('1.25');
    await button(form, 'Review commission proposal').click();
    await facts(review);
    await shot(review, '01-review');
    const [req] = await Promise.all([
      p.waitForResponse(
        (r) => r.request().method() === 'POST' && r.url().endsWith('/commission-rules'),
      ),
      button(review, 'Submit for approval').click(),
    ]);
    assert.equal(req.status(), 201);
    const proposal = (await req.json()).approvalId;
    const d = req.request().postDataJSON();
    assert.deepEqual(d, {
      productCode: 'CASH_TO_WALLET',
      currency: 'NGN',
      recipientType: 'AGENT',
      calculationModel: 'PERCENTAGE',
      calculationBasis: 'PRINCIPAL',
      percentageBps: 125,
      priority: 0,
      agentId: agent,
      isActive: true,
      effectiveFrom: start,
      reason,
    });
    const receipt = region(p, 'Maker receipt');
    await facts(receipt);
    const proposalRef = await link(receipt, 'Open proposal for checker').getAttribute('href');
    assert.equal(proposalRef, '#commission/proposal/' + proposal);
    await shot(receipt, '02-requested');
    assert.deepEqual(await state(proposal), { status: 'REQUESTED', version: 1 });
    assert.equal(await count(), 0);
    report.stages.push('REQUESTED · no saved rule');
    const makerRef = await maker.ctx.newPage();
    await makerRef.goto(origin + '/' + proposalRef);
    await makerRef.getByRole('alert').filter({ hasText: 'independent checker' }).waitFor();
    assert.equal((await read(p, `commission-rules/changes/${proposal}/presentation`)).status, 404);
    await maker.ctx.close();
    const checker = await login(b, 'FINANCE_CONTROLLER', 'UTC');
    assert.notEqual(maker.principal.principalId, checker.principal.principalId);
    p = checker.p;
    await menu(p, 'approvalsInbox');
    const inbox = region(p, 'Commercial and Governance Approval Inbox');
    const card = inbox
      .locator('[data-approval-id]')
      .filter({ hasText: business })
      .filter({ hasText: product });
    await facts(card);
    assert.equal(await card.getAttribute('data-approval-id'), proposal);
    await shot(card, '03-reviewer');
    await button(card, 'Approve').click();
    await button(card, 'Apply approved commission').waitFor();
    await facts(card);
    assert.deepEqual(await state(proposal), { status: 'APPROVED', version: 2 });
    assert.equal(await count(), 0);
    await shot(card, '04-approved');
    report.stages.push('APPROVED · no saved rule');
    const [applied] = await Promise.all([
      p.waitForResponse((r) => r.url().endsWith('/' + proposal + '/execute-create')),
      button(card, 'Apply approved commission').click(),
    ]);
    assert.equal(applied.status(), 201);
    const saved = await applied.json();
    const id = saved.id;
    const result = region(p, 'Applied commission receipt');
    await facts(result);
    assert.equal(
      await link(result, 'Open saved commission rule').getAttribute('href'),
      '#commission/rule/' + id,
    );
    await shot(result, '05-applied');
    assert.deepEqual(await state(proposal), { status: 'CONSUMED', version: 3 });
    assert.equal(await count(), 1);
    const [stored] = await rows(
      'select id,version,product_code,recipient_type,agent_id,percentage_bps,priority,calculation_basis,effective_from from commission_rules where id=$1',
      [id],
    );
    assert.deepEqual(stored, {
      id,
      version: 1,
      product_code: 'CASH_TO_WALLET',
      recipient_type: 'AGENT',
      agent_id: agent,
      percentage_bps: 125,
      priority: 0,
      calculation_basis: 'PRINCIPAL',
      effective_from: new Date(start),
    });
    report.stages.push('CONSUMED · one saved v1');
    await checker.ctx.close();
    // New, empty browser profiles: do not carry a result URL or choose a rule by row order or guessed ID.
    const fresh = await login(b, 'FINANCE_CONTROLLER', 'UTC');
    assert.notEqual(fresh.principal.sessionId, checker.principal.sessionId);
    p = fresh.p;
    await menu(p, 'approvalsInbox');
    const history = region(p, 'Commercial and Governance Approval Inbox');
    await history.getByLabel('Filter by status').selectOption('CONSUMED');
    const consumed = history
      .locator('[data-approval-id]')
      .filter({ hasText: business })
      .filter({ hasText: '1.25%' });
    await facts(consumed);
    const open = link(consumed, 'Open saved commission rule');
    assert.equal(await open.getAttribute('href'), '#commission/rule/' + id);
    const [got] = await Promise.all([
      p.waitForResponse(
        (r) => r.request().method() === 'GET' && r.url().endsWith('/commission-rules/' + id),
      ),
      open.click(),
    ]);
    assert.equal(got.status(), 200);
    assert.equal((await got.json()).id, id);
    const exact = region(p, 'Authoritative commission reference');
    await facts(exact);
    await shot(p.locator('main.fee-ref-page'), '06-reopened');
    await fresh.ctx.close();
    const staff = await login(b, 'FINANCE_PREPARER');
    p = staff.p;
    await menu(p, 'commissionRules');
    const row = p.getByRole('row').filter({ hasText: business }).filter({ hasText: product });
    await button(row, 'View details').click();
    const detail = p.getByRole('dialog').last();
    await facts(detail);
    assert.equal(
      await link(detail, 'Open saved commission rule').getAttribute('href'),
      '#commission/rule/' + id,
    );
    await button(detail, 'Propose a governed change').click();
    const edit = p.getByRole('form', { name: 'Commission rule modify form' });
    assert.equal(
      await edit.getByLabel('Commission rate (%)', { exact: false }).inputValue(),
      '1.25',
    );
    assert.equal(await field(edit, 'priority').inputValue(), '0');
    await shot(field(edit, 'percentageBps').locator('..'), '07-edit-rate');
    await shot(field(edit, 'priority').locator('..'), '07-edit-priority');
    await button(p.getByRole('dialog').last(), 'Close').click();
    await button(p.getByRole('dialog').last(), 'Close').click();
    await p.getByRole('tab', { name: 'Preview', exact: true }).click();
    const inputs = p.getByRole('form', { name: 'Effective configuration preview inputs' });
    await inputs.getByLabel('Preview product code').fill('CASH_TO_WALLET');
    await inputs.getByLabel('Preview principal type').selectOption('AGENT');
    await inputs.getByLabel('Preview principal id').fill(agent);
    await inputs.getByLabel('Preview amount in minor units').fill('1000000');
    const [preview] = await Promise.all([
      p.waitForResponse((r) => r.url().includes('/commercial-configuration/effective-preview?')),
      button(inputs, 'Evaluate configuration').click(),
    ]);
    assert.equal(preview.status(), 200);
    const evaluated = (await preview.json()).commission;
    const alloc = evaluated.allocations.find((a) => a.ruleId === id);
    assert.ok(alloc);
    assert.deepEqual(
      [
        alloc.ruleVersion,
        alloc.recipientId,
        alloc.amountMinor,
        alloc.baseAmountMinor,
        evaluated.accrualPosted,
      ],
      [1, agent, '12500', '1000000', false],
    );
    const section = p
      .locator('section.commercial-preview__section')
      .filter({ has: p.getByRole('heading', { name: 'Applicable commission rule' }) });
    await section.getByText(/Estimated allocation.*₦125\.00/).waitFor();
    await shot(section, '08-estimate');
    assert.deepEqual(await financial(), before);
    const auditor = await login(b, 'FINANCE_AUDITOR');
    assert.equal((await read(auditor.p, 'commission-rules/options/agents?q=Kofar')).status, 403);
    await auditor.ctx.close();
    // Narrow an existing session's reach in this disposable fixture, without granting a new role or function.
    const a = await rows(
      "insert into workforce_institution_assignments(principal_id,institution_id,granted_by) select $1,id,'commission-scope-control' from financial_institutions where reference='DEMO-MMO-001' returning id",
      [staff.principal.principalId],
    );
    assert.equal(a.length, 1);
    try {
      const choices = await read(p, 'commission-rules/options/agents?q=Kofar');
      assert.deepEqual([choices.status, choices.data.items], [200, []]);
      const record = await read(p, 'commission-rules/' + id);
      assert.equal(record.status, 200);
      assert.equal(record.data.names.agent, null);
    } finally {
      await db.query(
        'delete from workforce_institution_assignments where id=$1 and granted_by=$2',
        [a[0].id, 'commission-scope-control'],
      );
    }
    await staff.ctx.close();
    Object.assign(report, {
      product,
      business,
      proposal,
      rule: id,
      ruleVersion: 1,
      ratePercent: '1.25',
      storedBps: 125,
      priority: 0,
      start,
      estimate: {
        exampleNaira: '10000.00',
        allocatedNaira: '125.00',
        status: evaluated.status,
        accrualPosted: false,
      },
      before,
      after: await financial(),
      fresh: [
        'controller → applied proposal → exact saved rule',
        'preparer → named registry row → unchanged edit form',
      ],
      scopeChecks: [
        'maker cannot open checker presentation',
        'auditor cannot search maker picker',
        'scoped maker cannot discover direct agent name by search or rule read',
      ],
    });
    fs.writeFileSync(path.join(out, 'walkthrough.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(
      'Passed: named commission proposal, independent decision, explicit application, fresh exact read, edit controls and read-only estimate.',
    );
  } finally {
    await b.close();
    await db.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
