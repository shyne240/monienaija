/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
/**
 * Group J — Pricing catalogue / rules read (P01 P02 P03 P08 P09 P15 P20 P21),
 * Tier 3 seeded journey.
 *
 * Catalogue reality on a fresh migrated DB (verified against source, not assumed):
 * products auto-seed at bootstrap (ProductCatalogSeedService, seven V1 products);
 * fee/commission/reward rules start EMPTY (pr27 walkthrough asserts fee_rules=0).
 * So this suite first creates one applied rule of each kind through the real
 * governed path — maker authors in the Studio, independent FINANCE_CONTROLLER
 * approves and executes from the Approvals inbox (pr27 pattern) — then drives the
 * read frames against those persisted records at 390 + 1440:
 *   P01 product catalogue (seeded WALLET_TRANSFER visible), P02 fee rules list,
 *   P03 commercial rule details, P08 commission rules, P09 reward rules,
 *   P15 reopened applied fee version after reload (same version/amount),
 *   P20 commission rule details (identity testid = DB rule id),
 *   P21 reward rule details (identity testid = DB rule id).
 * Real scopes per navigation-access.ts: fee_rule.view / commission_rule.view /
 * reward_rule.view / product.view (PLAN.txt registry says fee_rule.view for all —
 * that is stale; this suite discovers by the real scopes and FAILS naming any
 * missing holder rather than widening grants). A principal without fee_rule.view
 * is refused by the API and never receives the synthetic rule reason.
 * Screenshots <frame>-<width>.png + results-group-j.json via the harness.
 */
import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import * as request from 'supertest';
import {
  assertSurface,
  bootAcceptance,
  WIDTHS,
  type AcceptanceHarness,
  type PrincipalFixture,
} from '../support/admin-browser-acceptance';

const FRAMES = ['P01', 'P02', 'P03', 'P08', 'P09', 'P15', 'P20', 'P21'] as const;
const PRODUCT = 'WALLET_TRANSFER';

/** Poll an async probe until it matches (no expect.poll dependency). */
function pollExpect<T>(probe: () => Promise<T>, options?: { timeout?: number }) {
  const deadline = Date.now() + (options?.timeout ?? 30000);
  const run = async (check: (value: T) => boolean, label: string): Promise<void> => {
    let last: T | undefined;
    for (;;) {
      last = await probe();
      if (check(last)) return;
      if (Date.now() > deadline)
        throw new Error(`pollExpect timed out: ${label}, last=${String(last)}`);
      await new Promise((r) => setTimeout(r, 500));
    }
  };
  return {
    toBe: (expected: T) => run((v) => v === expected, `expected ${String(expected)}`),
    toMatch: (pattern: RegExp) =>
      run((v) => pattern.test(String(v)), `expected match ${String(pattern)}`),
  };
}

describe('Admin Web browser acceptance - group J pricing catalogue (P01 P02 P03 P08 P09 P15 P20 P21)', () => {
  let harness: AcceptanceHarness;
  let maker: PrincipalFixture;
  let checker: PrincipalFixture;
  let viewer: PrincipalFixture;
  let restricted: PrincipalFixture;
  const suffix = randomUUID().slice(0, 8);
  const reasons = {
    fee: `Group J fee rule ${suffix}`,
    commission: `Group J commission rule ${suffix}`,
    reward: `Group J reward rule ${suffix}`,
  };
  const ruleIds: Record<string, string> = {};

  function mustPick(label: string, predicate: (p: PrincipalFixture) => boolean): PrincipalFixture {
    const found = harness.principals.find(predicate);
    if (!found) {
      harness.checks[`group-j-principal-${label}`] = 'FAIL';
      throw new Error(
        `Group J: no seeded non-SUPER_ADMIN principal for ${label}; ` +
          `saw ${harness.principals.map((p) => `${p.role}:[${p.scopes.join(',')}]`).join(' ')}`,
      );
    }
    return found;
  }

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupj');
    maker = mustPick(
      'maker fee_rule.create+commission_rule.create+reward_rule.create',
      (p) =>
        p.scopes.includes('fee_rule.create') &&
        p.scopes.includes('commission_rule.create') &&
        p.scopes.includes('reward_rule.create'),
    );
    checker = mustPick(
      'checker FINANCE_CONTROLLER+privileged:approve',
      (p) => p.role === 'FINANCE_CONTROLLER' && p.scopes.includes('privileged:approve'),
    );
    viewer = mustPick(
      'viewer fee_rule.view+commission_rule.view+reward_rule.view+product.view',
      (p) =>
        p.scopes.includes('fee_rule.view') &&
        p.scopes.includes('commission_rule.view') &&
        p.scopes.includes('reward_rule.view') &&
        p.scopes.includes('product.view'),
    );
    restricted = mustPick(
      'restricted without fee_rule.view',
      (p) => !p.scopes.includes('fee_rule.view'),
    );
    harness.checks['group-j-maker-role'] = maker.role;
    harness.checks['group-j-checker-role'] = checker.role;
    harness.checks['group-j-viewer-role'] = viewer.role;
    // Catalogue seed verification: products seeded, rules empty before authoring.
    const products = await harness.dataSource.query(`SELECT code FROM products WHERE code = $1`, [
      PRODUCT,
    ]);
    expect(products.length).toBe(1);
    harness.checks['group-j-product-catalogue-seeded'] = 'PASS';
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-j', { frames: FRAMES });
    } finally {
      await harness?.close();
    }
  }, 120000);

  async function fillField(page: Page, id: string, value: string): Promise<void> {
    const field = page.locator(`#${id}`);
    await field.waitFor({ timeout: 30000 });
    const tag = await field.evaluate((el) => el.tagName.toLowerCase());
    if (tag === 'select') await field.selectOption(value);
    else await field.fill(value);
  }

  /** Maker authors one rule in the Studio and submits the proposal (pr27 pattern). */
  async function authorRule(
    page: Page,
    view: string,
    tab: string,
    createButton: RegExp,
    formLabel: string,
    reviewButton: string,
    fields: Array<[string, string]>,
  ): Promise<void> {
    await harness.openView(page, 1440, 'commercial', view);
    await page.getByRole('tab', { name: tab }).click();
    await page.getByRole('button', { name: createButton }).first().click();
    const form = page.locator(`form[aria-label="${formLabel}"]`);
    await form.waitFor({ timeout: 30000 });
    for (const [id, value] of fields) await fillField(page, id, value);
    await form.getByRole('button', { name: reviewButton }).click();
    await page
      .getByRole('region', { name: 'Maker review' })
      .getByRole('button', { name: 'Submit for approval' })
      .click();
    await page.getByRole('region', { name: 'Maker receipt' }).waitFor({ timeout: 30000 });
    const close = page.getByRole('button', { name: /Back to (rules|products)|Close/ }).first();
    if (await close.count()) await close.click();
  }

  /** Checker approves + executes one proposal from the Approvals inbox (pr27). */
  async function approveAndExecute(page: Page, actionType: string): Promise<void> {
    // approvalsInbox lives in the 'decide' nav section (Layout.tsx), not
    // 'platform'; a wrong section leaves the nav item hidden and the click
    // times out.
    await harness.openView(page, 1440, 'decide', 'approvalsInbox');
    const inbox = page.locator('section[aria-label="Commercial and Governance Approval Inbox"]');
    await inbox.waitFor({ timeout: 30000 });
    const decide = async (status: string, button: RegExp, notice: RegExp) => {
      await page.locator('select[aria-label="Filter by status"]').selectOption(status);
      const filter = page.getByLabel('Filter by action');
      if (!(await filter.isVisible())) await inbox.getByText('Technical filters').click();
      await filter.fill(actionType);
      await inbox.getByRole('button', { name: /^Refresh/ }).click();
      const card = inbox.locator('[data-approval-id]').first();
      await card.waitFor({ timeout: 30000 });
      await card.getByRole('button', { name: button }).click();
      // Wait for the inbox success notice (CommercialApprovalInbox) instead
      // of a fixed sleep: filtering to APPROVED before the approve POST has
      // landed yields an empty list that a single Refresh never repopulates.
      await inbox.getByText(notice).first().waitFor({ timeout: 30000 });
    };
    await decide('REQUESTED', /^Approve$/, /recorded as APPROVED\./);
    await decide(
      'APPROVED',
      /^(Apply approved fee|Execute approved change)$/,
      /executed and consumed\./,
    );
  }

  it('seeds one applied fee, commission and reward rule through the governed path', async () => {
    const makerSession = await harness.signIn(maker, 1440);
    try {
      const page = makerSession.page;
      await authorRule(
        page,
        'feeRules',
        'Fees',
        /^Create fee rule$/,
        'Fee rule create form',
        'Review fee proposal',
        [
          ['authoring-reason', reasons.fee],
          ['authoring-productCode', PRODUCT],
          ['authoring-currency', 'NGN'],
          ['authoring-flatFeeMinor', '1.00'],
          ['authoring-percentageBps', '0'],
          ['authoring-priority', '100'],
          ['authoring-effectiveFrom', '2026-01-01T00:00'],
        ],
      );
      await authorRule(
        page,
        'commissionRules',
        'Commissions',
        /Propose a new commission rule/,
        'Commission rule create form',
        'Review commission proposal',
        [
          ['authoring-reason', reasons.commission],
          ['authoring-productCode', PRODUCT],
          ['authoring-currency', 'NGN'],
          ['authoring-recipientType', 'AGENT'],
          ['authoring-calculationModel', 'FIXED'],
          ['authoring-calculationBasis', 'PRINCIPAL'],
          ['authoring-flatCommissionMinor', '50'],
          ['authoring-effectiveFrom', '2026-01-01T00:00'],
        ],
      );
      await authorRule(
        page,
        'rewardRules',
        'Rewards',
        /Propose a new reward rule/,
        'Reward rule create form',
        'Review reward proposal',
        [
          ['authoring-reason', reasons.reward],
          ['authoring-productCode', PRODUCT],
          ['authoring-currency', 'NGN'],
          ['authoring-beneficiaryType', 'CUSTOMER'],
          ['authoring-rewardType', 'CASHBACK'],
          ['authoring-calculationModel', 'FIXED'],
          ['authoring-calculationBasis', 'PRINCIPAL'],
          ['authoring-flatRewardMinor', '0.50'],
          ['authoring-effectiveFrom', '2026-01-01T00:00'],
        ],
      );
    } finally {
      await makerSession.context.close();
    }
    // Proposals alone write no rules.
    for (const table of ['fee_rules', 'commission_rules', 'reward_rules']) {
      const rows = await harness.dataSource.query(`SELECT count(*)::text AS count FROM ${table}`);
      expect(rows[0].count).toBe('0');
    }
    const checkerSession = await harness.signIn(checker, 1440);
    try {
      await approveAndExecute(checkerSession.page, 'FEE_RULE_CREATE');
      await approveAndExecute(checkerSession.page, 'COMMISSION_RULE_CREATE');
      await approveAndExecute(checkerSession.page, 'REWARD_RULE_CREATE');
    } finally {
      await checkerSession.context.close();
    }
    for (const [key, table] of [
      ['fee', 'fee_rules'],
      ['commission', 'commission_rules'],
      ['reward', 'reward_rules'],
    ] as const) {
      const rows = await harness.dataSource.query(
        `SELECT id FROM ${table} WHERE product_code = $1 ORDER BY created_at DESC LIMIT 1`,
        [PRODUCT],
      );
      expect(rows[0]?.id).toBeTruthy();
      ruleIds[key] = rows[0].id;
    }
    harness.checks['group-j-seeded-applied-rules'] = 'PASS';
  }, 900000);

  async function openRegistry(
    page: Page,
    width: number,
    view: string,
    tab: string,
    frame: string,
  ): Promise<void> {
    await harness.openView(page, width, 'commercial', view);
    await page.getByRole('tab', { name: tab }).click();
    await pollExpect(async () => (await page.locator('body').innerText()).includes(PRODUCT), {
      timeout: 30000,
    }).toBe(true);
    await assertSurface(page, width);
    await harness.shot(page, `${frame}-${width}`);
    harness.checks[`${frame}-${width}`] = 'PASS';
  }

  async function openFirstDetail(page: Page): Promise<void> {
    const row = page.locator('tr', { hasText: PRODUCT }).first();
    await row.getByRole('button', { name: 'View details' }).click();
    await page.waitForTimeout(750);
  }

  for (const width of WIDTHS) {
    it(`drives P01 P02 P03 P08 P09 P15 P20 P21 read journey at ${width}px`, async () => {
      const session = await harness.signIn(viewer, width);
      try {
        const page = session.page;
        await openRegistry(page, width, 'productCatalogue', 'Products', 'P01');
        await openRegistry(page, width, 'feeRules', 'Fees', 'P02');
        await openFirstDetail(page);
        await page
          .getByRole('heading', { name: 'Commercial rule details' })
          .waitFor({ timeout: 30000 });
        const feeDetail = await page.locator('body').innerText();
        expect(feeDetail).toMatch(/Fee rule · version \d+/);
        await assertSurface(page, width);
        await harness.shot(page, `P03-${width}`);
        harness.checks[`P03-${width}`] = 'PASS';
        const versionMatch = /Fee rule · version (\d+)/.exec(feeDetail);
        expect(versionMatch).toBeTruthy();

        // P15: reopened applied fee version after a full reload — same version.
        await page.reload();
        await page.getByTestId('main-content').waitFor({ timeout: 60000 });
        await harness.openView(page, width, 'commercial', 'feeRules');
        await page.getByRole('tab', { name: 'Fees' }).click();
        await pollExpect(async () => (await page.locator('body').innerText()).includes(PRODUCT), {
          timeout: 30000,
        }).toBe(true);
        await openFirstDetail(page);
        await page
          .getByRole('heading', { name: 'Commercial rule details' })
          .waitFor({ timeout: 30000 });
        expect(await page.locator('body').innerText()).toContain(
          `Fee rule · version ${versionMatch![1]}`,
        );
        await assertSurface(page, width);
        await harness.shot(page, `P15-${width}`);
        harness.checks[`P15-${width}`] = 'PASS';

        await openRegistry(page, width, 'commissionRules', 'Commissions', 'P08');
        await openFirstDetail(page);
        await page
          .getByRole('heading', { name: 'Commission rule details' })
          .waitFor({ timeout: 30000 });
        // Identity lives in the technical details disclosure on the detail page.
        const summary = page.getByText('Technical identifiers & request context');
        if (await summary.count()) await summary.first().click();
        await pollExpect(
          async () =>
            (await page.getByTestId('commission-rule-identity').innerText()).includes(
              ruleIds.commission!,
            ),
          { timeout: 30000 },
        ).toBe(true);
        await assertSurface(page, width);
        await harness.shot(page, `P20-${width}`);
        harness.checks[`P20-${width}`] = 'PASS';

        await openRegistry(page, width, 'rewardRules', 'Rewards', 'P09');
        await openFirstDetail(page);
        await page
          .getByRole('heading', { name: 'Reward rule details' })
          .waitFor({ timeout: 30000 });
        const rewardSummary = page.getByText('Technical identifiers & request context');
        if (await rewardSummary.count()) await rewardSummary.first().click();
        await pollExpect(
          async () =>
            (await page.getByTestId('reward-rule-identity').innerText()).includes(ruleIds.reward!),
          { timeout: 30000 },
        ).toBe(true);
        await assertSurface(page, width);
        await harness.shot(page, `P21-${width}`);
        harness.checks[`P21-${width}`] = 'PASS';
      } finally {
        await session.context.close();
      }
    }, 900000);
  }

  it('refuses a principal without fee_rule.view (API + no synthetic leak)', async () => {
    const res = await request(harness.app.getHttpServer())
      .get('/api/v1/internal/fee-rules?page=1&limit=20')
      .set('Authorization', `Bearer ${restricted.accessToken}`);
    expect([401, 403]).toContain(res.status);
    expect(JSON.stringify(res.body)).not.toContain(reasons.fee);
    const session = await harness.signIn(restricted, 1440);
    try {
      expect(session.responseBodies.join('\n')).not.toContain(reasons.fee);
      harness.checks['group-j-role-refusal'] = 'PASS';
    } finally {
      await session.context.close();
    }
  }, 300000);
});
