/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
/**
 * Group K — Pricing change / editors (P04 P05 P06 P07 P17 P18 P19),
 * Tier 3 seeded journey.
 *
 * Maker -> independent checker -> executor, all in the real Admin Web against a
 * disposable PostgreSQL (harness boot; products auto-seed at bootstrap, rules
 * start empty). Per width (390 + 1440) with its own proposal:
 *   P04 maker prepares a fee change (Studio form + maker review; proposal writes
 *       no rule), P05 checker reviews the exact proposal in the Approvals inbox
 *       and approves, P06 executor applies the approved change from the
 *       "Apply approved commercial change" panel on the fee registry (if that
 *       panel is not offered to the checker session, P06 is recorded NOT-DRIVEN
 *       with the reason and execution falls back to the inbox so P07 still
 *       proves application — never silently relabelled), P07 applied
 *       confirmation + persisted rule reopened from the registry after reload.
 *   P17/P18/P19 commission / reward / product editor pages: filled, submitted as
 *       governed proposals, approval rows persisted; nothing applied by submit.
 * Checker independence: the maker is not offered the approvals workspace and
 * self-approval via API is refused; replaying execution is refused. A principal
 * without fee_rule.create cannot author (API refusal, no synthetic leak).
 * Principals discovered by real scopes; missing holder FAILS naming the gap.
 * Screenshots <frame>-<width>.png + results-group-k.json via the harness.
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

const FRAMES = ['P04', 'P05', 'P06', 'P07', 'P17', 'P18', 'P19'] as const;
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

describe('Admin Web browser acceptance - group K pricing change (P04 P05 P06 P07 P17 P18 P19)', () => {
  let harness: AcceptanceHarness;
  let maker: PrincipalFixture;
  let checker: PrincipalFixture;
  let restricted: PrincipalFixture;
  const suffix = randomUUID().slice(0, 8);

  function mustPick(label: string, predicate: (p: PrincipalFixture) => boolean): PrincipalFixture {
    const found = harness.principals.find(predicate);
    if (!found) {
      harness.checks[`group-k-principal-${label}`] = 'FAIL';
      throw new Error(
        `Group K: no seeded non-SUPER_ADMIN principal for ${label}; ` +
          `saw ${harness.principals.map((p) => `${p.role}:[${p.scopes.join(',')}]`).join(' ')}`,
      );
    }
    return found;
  }

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupk');
    maker = mustPick(
      'maker fee_rule.create+commission_rule.create+reward_rule.create+product.modify',
      (p) =>
        p.scopes.includes('fee_rule.create') &&
        p.scopes.includes('commission_rule.create') &&
        p.scopes.includes('reward_rule.create') &&
        p.scopes.includes('product.modify'),
    );
    checker = mustPick(
      'checker FINANCE_CONTROLLER+privileged:approve',
      (p) => p.role === 'FINANCE_CONTROLLER' && p.scopes.includes('privileged:approve'),
    );
    restricted = mustPick(
      'restricted without fee_rule.create',
      (p) => !p.scopes.includes('fee_rule.create'),
    );
    harness.checks['group-k-maker-role'] = maker.role;
    harness.checks['group-k-checker-role'] = checker.role;
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-k', { frames: FRAMES });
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

  async function approvalByReason(
    reason: string,
  ): Promise<{ id: string; status: string; action_type: string } | null> {
    // privileged_action_approvals has no request_details column: the
    // authoring reason is the reason column, and the governed request
    // details are stored inside the policy jsonb as policy.requestDetails
    // (CommercialRuleGovernanceService). Match either, exactly.
    const rows: Array<{ id: string; status: string; action_type: string }> =
      await harness.dataSource.query(
        `SELECT id, status, action_type FROM privileged_action_approvals
        WHERE reason = $1 OR policy -> 'requestDetails' ->> 'reason' = $1
        ORDER BY created_at DESC LIMIT 1`,
        [reason],
      );
    return rows[0] ?? null;
  }

  for (const width of WIDTHS) {
    it(`drives P04 P05 P06 P07 fee change at ${width}px`, async () => {
      const reason = `Group K fee change ${suffix} ${width}`;
      const flatMinor = width === 390 ? '110' : '120';
      const rulesBefore = await harness.dataSource.query(
        `SELECT count(*)::text AS count FROM fee_rules WHERE product_code = $1`,
        [PRODUCT],
      );

      // P04 — maker prepares; proposal alone writes nothing.
      const makerSession = await harness.signIn(maker, width);
      try {
        const page = makerSession.page;
        await harness.openView(page, width, 'commercial', 'feeRules');
        await page.getByRole('tab', { name: 'Fees' }).click();
        await page.getByRole('button', { name: 'Create fee rule' }).click();
        const form = page.locator('form[aria-label="Fee rule create form"]');
        await form.waitFor({ timeout: 30000 });
        await fillField(page, 'authoring-reason', reason);
        await fillField(page, 'authoring-productCode', PRODUCT);
        await fillField(page, 'authoring-currency', 'NGN');
        await fillField(page, 'authoring-flatFeeMinor', width === 390 ? '1.10' : '1.20');
        await fillField(page, 'authoring-percentageBps', '0');
        await fillField(page, 'authoring-priority', String(width));
        await fillField(page, 'authoring-effectiveFrom', '2026-01-01T00:00');
        await assertSurface(page, width);
        await harness.shot(page, `P04-${width}`);
        harness.checks[`P04-${width}`] = 'PASS';
        await form.getByRole('button', { name: 'Review fee proposal' }).click();
        await page
          .getByRole('region', { name: 'Maker review' })
          .getByRole('button', { name: 'Submit for approval' })
          .click();
        await page.getByRole('region', { name: 'Maker receipt' }).waitFor({ timeout: 30000 });
        // Separation of duties in the client: no checker workspace for the maker.
        expect(await page.locator('[data-testid$="nav-approvalsInbox"]').count()).toBe(0);
      } finally {
        await makerSession.context.close();
      }
      const rulesAfterProposal = await harness.dataSource.query(
        `SELECT count(*)::text AS count FROM fee_rules WHERE product_code = $1`,
        [PRODUCT],
      );
      expect(rulesAfterProposal[0].count).toBe(rulesBefore[0].count);
      const approval = await approvalByReason(reason);
      expect(approval?.status).toBe('REQUESTED');

      // Maker self-approval refused.
      const selfApprove = await request(harness.app.getHttpServer())
        .post(`/api/v1/internal/a2/workforce/approvals/${approval!.id}/approve`)
        .set('Authorization', `Bearer ${maker.accessToken}`)
        .send({ comment: 'self approval attempt' });
      expect(selfApprove.status >= 400 || selfApprove.body?.approved === false).toBe(true);
      harness.checks[`group-k-self-approval-refused-${width}`] = 'PASS';

      // P05 — checker reviews the exact proposal in the inbox and approves.
      const checkerSession = await harness.signIn(checker, width);
      try {
        const page = checkerSession.page;
        await harness.openView(page, width, 'platform', 'approvalsInbox');
        const inbox = page.locator(
          'section[aria-label="Commercial and Governance Approval Inbox"]',
        );
        await inbox.waitFor({ timeout: 30000 });
        await page.locator('select[aria-label="Filter by status"]').selectOption('REQUESTED');
        const filter = page.getByLabel('Filter by action');
        if (!(await filter.isVisible())) await inbox.getByText('Technical filters').click();
        await filter.fill('FEE_RULE_CREATE');
        await inbox.getByRole('button', { name: /^Refresh/ }).click();
        const card = inbox.locator(`[data-approval-id="${approval!.id}"]`);
        await card.waitFor({ timeout: 30000 });
        await assertSurface(page, width);
        await harness.shot(page, `P05-${width}`);
        harness.checks[`P05-${width}`] = 'PASS';
        await card.getByRole('button', { name: 'Approve', exact: true }).click();
        await pollExpect(async () => (await approvalByReason(reason))?.status, {
          timeout: 30000,
        }).toBe('APPROVED');

        // P06 — apply from the registry apply panel when offered to this session.
        await harness.openView(page, width, 'commercial', 'feeRules');
        await page.getByRole('tab', { name: 'Fees' }).click();
        const panel = page.getByRole('region', { name: 'Apply approved commercial change' });
        const panelOffered = (await panel.count()) > 0;
        if (panelOffered) {
          await panel.waitFor({ timeout: 30000 });
          const item = panel
            .locator('li, button')
            .filter({ hasText: /FEE|Fee/ })
            .first();
          if (await item.count()) await item.click().catch(() => undefined);
          await assertSurface(page, width);
          await harness.shot(page, `P06-${width}`);
          const apply = panel.getByRole('button', { name: 'Apply approved change' });
          await apply.waitFor({ timeout: 30000 });
          await apply.click();
          await pollExpect(async () => (await approvalByReason(reason))?.status, {
            timeout: 30000,
          }).toMatch(/CONSUMED|EXECUTED/);
          harness.checks[`P06-${width}`] = 'PASS';
        } else {
          harness.checks[`P06-${width}`] =
            'NOT-DRIVEN: Apply approved commercial change panel not offered to the checker session; executed via Approvals inbox instead';
          await harness.openView(page, width, 'platform', 'approvalsInbox');
          await page.locator('select[aria-label="Filter by status"]').selectOption('APPROVED');
          const filter2 = page.getByLabel('Filter by action');
          if (!(await filter2.isVisible())) await inbox.getByText('Technical filters').click();
          await filter2.fill('FEE_RULE_CREATE');
          await inbox.getByRole('button', { name: /^Refresh/ }).click();
          const approvedCard = inbox.locator(`[data-approval-id="${approval!.id}"]`);
          await approvedCard.waitFor({ timeout: 30000 });
          await approvedCard
            .getByRole('button', { name: /^(Apply approved fee|Execute approved change)$/ })
            .click();
          await pollExpect(async () => (await approvalByReason(reason))?.status, {
            timeout: 30000,
          }).toMatch(/CONSUMED|EXECUTED/);
        }

        // P07 — applied rule persisted; reopened from the registry after reload.
        const applied = await harness.dataSource.query(
          `SELECT id, flat_fee_minor::text AS flat_fee_minor FROM fee_rules
            WHERE product_code = $1 AND flat_fee_minor = $2 ORDER BY created_at DESC LIMIT 1`,
          [PRODUCT, flatMinor],
        );
        expect(applied[0]?.id).toBeTruthy();
        await page.reload();
        await page.getByTestId('main-content').waitFor({ timeout: 60000 });
        await harness.openView(page, width, 'commercial', 'feeRules');
        await page.getByRole('tab', { name: 'Fees' }).click();
        await pollExpect(async () => (await page.locator('body').innerText()).includes(PRODUCT), {
          timeout: 30000,
        }).toBe(true);
        await assertSurface(page, width);
        await harness.shot(page, `P07-${width}`);
        harness.checks[`P07-${width}`] = 'PASS';

        // Replay: executing the consumed approval again must be refused.
        const replay = await request(harness.app.getHttpServer())
          .post(`/api/v1/internal/fee-rules/changes/${approval!.id}/execute-create`)
          .set('Authorization', `Bearer ${checker.accessToken}`)
          .send({ reason, productCode: PRODUCT, currency: 'NGN', flatFeeMinor: flatMinor });
        expect(replay.status).toBeGreaterThanOrEqual(400);
        harness.checks[`group-k-execute-replay-refused-${width}`] = 'PASS';
      } finally {
        await checkerSession.context.close();
      }
    }, 900000);

    it(`drives P17 P18 P19 editors at ${width}px (proposals persisted, nothing applied)`, async () => {
      const editors: Array<{
        frame: string;
        view: string;
        tab: string;
        create: RegExp;
        title: string;
        form: string;
        review: string | null;
        fields: Array<[string, string]>;
        table: string;
      }> = [
        {
          frame: 'P17',
          view: 'commissionRules',
          tab: 'Commissions',
          create: /Propose a new commission rule/,
          title: 'Commission rule editor',
          form: 'Commission rule create form',
          review: 'Review commission proposal',
          fields: [
            ['authoring-reason', `Group K commission editor ${suffix} ${width}`],
            ['authoring-productCode', PRODUCT],
            ['authoring-currency', 'NGN'],
            ['authoring-recipientType', 'AGENT'],
            ['authoring-calculationModel', 'FIXED'],
            ['authoring-calculationBasis', 'PRINCIPAL'],
            ['authoring-flatCommissionMinor', '60'],
            ['authoring-effectiveFrom', '2026-01-01T00:00'],
          ],
          table: 'commission_rules',
        },
        {
          frame: 'P18',
          view: 'rewardRules',
          tab: 'Rewards',
          create: /Propose a new reward rule/,
          title: 'Reward rule editor',
          form: 'Reward rule create form',
          review: 'Review reward proposal',
          fields: [
            ['authoring-reason', `Group K reward editor ${suffix} ${width}`],
            ['authoring-productCode', PRODUCT],
            ['authoring-currency', 'NGN'],
            ['authoring-beneficiaryType', 'CUSTOMER'],
            ['authoring-rewardType', 'CASHBACK'],
            ['authoring-calculationModel', 'FIXED'],
            ['authoring-calculationBasis', 'PRINCIPAL'],
            ['authoring-flatRewardMinor', '0.60'],
            ['authoring-effectiveFrom', '2026-01-01T00:00'],
          ],
          table: 'reward_rules',
        },
        {
          frame: 'P19',
          view: 'productCatalogue',
          tab: 'Products',
          create: /Propose a new product/,
          title: 'Product configuration editor',
          form: 'Product create form',
          review: null,
          fields: [
            ['authoring-reason', `Group K product editor ${suffix} ${width}`],
            ['authoring-code', `GK_${suffix.toUpperCase()}_${width}`],
            ['authoring-name', `Group K synthetic product ${width}`],
            ['authoring-domain', 'CUSTOMER'],
            ['authoring-currency', 'NGN'],
            ['authoring-productScope', 'V1'],
            ['authoring-status', 'ACTIVE'],
            ['authoring-configurationStatus', 'CONFIGURED'],
          ],
          table: 'products',
        },
      ];
      const session = await harness.signIn(maker, width);
      try {
        const page = session.page;
        for (const editor of editors) {
          const before = await harness.dataSource.query(
            `SELECT count(*)::text AS count FROM ${editor.table}`,
          );
          await harness.openView(page, width, 'commercial', editor.view);
          await page.getByRole('tab', { name: editor.tab }).click();
          await page.getByRole('button', { name: editor.create }).first().click();
          await page.getByRole('heading', { name: editor.title }).waitFor({ timeout: 30000 });
          const form = page.locator(`form[aria-label="${editor.form}"]`);
          await form.waitFor({ timeout: 30000 });
          for (const [id, value] of editor.fields) await fillField(page, id, value);
          await assertSurface(page, width);
          await harness.shot(page, `${editor.frame}-${width}`);
          if (editor.review) {
            await form.getByRole('button', { name: editor.review }).click();
            await page
              .getByRole('region', { name: 'Maker review' })
              .getByRole('button', { name: 'Submit for approval' })
              .click();
            await page.getByRole('region', { name: 'Maker receipt' }).waitFor({ timeout: 30000 });
          } else {
            await form.getByRole('button', { name: 'Submit for approval' }).click();
            await page.getByText('Proposal recorded').first().waitFor({ timeout: 30000 });
          }
          const reason = editor.fields[0]![1];
          await pollExpect(async () => (await approvalByReason(reason))?.status, {
            timeout: 30000,
          }).toBe('REQUESTED');
          const after = await harness.dataSource.query(
            `SELECT count(*)::text AS count FROM ${editor.table}`,
          );
          expect(after[0].count).toBe(before[0].count);
          harness.checks[`${editor.frame}-${width}`] = 'PASS';
          const back = page.getByRole('button', { name: /Back to (rules|products)/ }).first();
          if (await back.count()) await back.click();
        }
      } finally {
        await session.context.close();
      }
    }, 900000);
  }

  it('refuses authoring without fee_rule.create (API + no synthetic leak)', async () => {
    const res = await request(harness.app.getHttpServer())
      .post('/api/v1/internal/fee-rules')
      .set('Authorization', `Bearer ${restricted.accessToken}`)
      .send({
        reason: 'restricted authoring attempt',
        productCode: PRODUCT,
        currency: 'NGN',
        flatFeeMinor: '100',
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      });
    expect([401, 403]).toContain(res.status);
    expect(JSON.stringify(res.body)).not.toContain(suffix);
    harness.checks['group-k-role-refusal'] = 'PASS';
  }, 300000);
});
