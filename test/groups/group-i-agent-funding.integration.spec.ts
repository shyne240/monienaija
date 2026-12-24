/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
/**
 * Group I — Agent funding / defunding (G12 G13 G16 G18 G19), Tier 3 seeded journey.
 *
 * Real Chromium -> Admin Web (Vite 5173) -> API on 3099 -> disposable PostgreSQL,
 * via test/support/admin-browser-acceptance.ts. Synthetic Agent seeded through the
 * product class/application/lifecycle/wallet services exactly as
 * test/g01-g02-agent-record-browser.integration.spec.ts seeds its Agent; the wallet
 * is pre-funded with one balanced ledger journal so defunding has a real balance.
 *
 * Journey per width (390 + 1440), each with its own instruction:
 *   G16 maker (AGENT_NETWORK_MANAGER + agent.defund) prepares a defunding in the
 *       funding panel form; G19 the review step with its three attestations;
 *   G12 independent checker (FINANCE_CONTROLLER + agent.fund/agent.defund) approves
 *       a funding instruction — approved, awaiting execution, nothing posted yet;
 *   G13 checker executes; journal receipt shown; reopened after reload the same
 *       instruction reads EXECUTED/CONSUMED and "Recover posted result" replays
 *       without a second journal (recovery);
 *   G18 a second instruction is rejected by the checker with a reason and stays
 *       REJECTED after reopen, with no execute control.
 * Maker self-approval is refused by the API; a principal without agent.fund /
 * agent.defund is refused by API and never sees the synthetic reason in DOM or
 * response bodies. SUPER_ADMIN is never used; principals are discovered by real
 * role + scopes and a missing holder FAILS naming the gap (grant decision, not a
 * skip). Local seeded sessions carry MFA assurance
 * (src/local-admin-authentication), which the funding panel requires.
 * Screenshots <frame>-<width>.png + results-group-i.json via the harness.
 */
import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import * as request from 'supertest';
import { AgentClassService } from '../../src/agent/agent-class.service';
import { AgentApplicationService } from '../../src/agent/agent-application.service';
import { AgentLifecycleService } from '../../src/agent/agent-lifecycle.service';
import { AgentStatus } from '../../src/agent/agent.enums';
import { WalletService } from '../../src/wallet/wallet.service';
import { LedgerService } from '../../src/ledger/ledger.service';
import { LedgerEntryDirection } from '../../src/ledger/ledger.enums';
import {
  assertSurface,
  bootAcceptance,
  WIDTHS,
  type AcceptanceHarness,
  type PrincipalFixture,
} from '../support/admin-browser-acceptance';

const FRAMES = ['G12', 'G13', 'G16', 'G18', 'G19'] as const;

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

describe('Admin Web browser acceptance - group I agent funding (G12 G13 G16 G18 G19)', () => {
  let harness: AcceptanceHarness;
  let maker: PrincipalFixture;
  let checker: PrincipalFixture;
  let restricted: PrincipalFixture;
  const suffix = randomUUID().slice(0, 8);
  let agentId = '';
  let walletLedgerId = '';
  const openingMinor = 100000n;

  const api = (fixture: PrincipalFixture) => ({
    get: (path: string) =>
      request(harness.app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${fixture.accessToken}`),
    post: (path: string, body: unknown) =>
      request(harness.app.getHttpServer())
        .post(path)
        .set('Authorization', `Bearer ${fixture.accessToken}`)
        .send(body as object),
  });

  function mustPick(label: string, predicate: (p: PrincipalFixture) => boolean): PrincipalFixture {
    const found = harness.principals.find(predicate);
    if (!found) {
      harness.checks[`group-i-principal-${label}`] = 'FAIL';
      throw new Error(
        `Group I: no seeded non-SUPER_ADMIN principal for ${label}; ` +
          `saw ${harness.principals.map((p) => `${p.role}:[${p.scopes.join(',')}]`).join(' ')}`,
      );
    }
    return found;
  }

  async function walletBalance(): Promise<bigint> {
    const rows: Array<{ balance: string }> = await harness.dataSource.query(
      `SELECT COALESCE(SUM(CASE WHEN l.direction = a.normal_balance THEN l.amount_minor ELSE -l.amount_minor END),0)::text AS balance
         FROM ledger_lines l JOIN ledger_accounts a ON a.id = l.ledger_account_id
        WHERE l.ledger_account_id = $1`,
      [walletLedgerId],
    );
    return BigInt(rows[0]!.balance);
  }

  interface FundingRequestRow {
    id: string;
    direction: string;
    status: string;
    amount_minor: string;
    journal_id: string | null;
    reference: string;
  }

  async function requestRow(reason: string): Promise<FundingRequestRow | null> {
    // agent_funding_requests has no reason column (entity: description +
    // metadata only); the maker's business reason is stored on the linked
    // privileged_action_approvals row (reason), joined via approval_id -
    // the same join AgentFundingService uses for approval_reason.
    const rows: FundingRequestRow[] = await harness.dataSource.query(
      `SELECT r.id, r.direction, r.status, r.amount_minor::text AS amount_minor,
              r.journal_id, r.reference
         FROM agent_funding_requests r
         JOIN privileged_action_approvals a ON a.id = r.approval_id
        WHERE r.agent_id = $1 AND a.reason = $2
        ORDER BY r.created_at DESC LIMIT 1`,
      [agentId, reason],
    );
    return rows[0] ?? null;
  }

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupi');
    maker = mustPick(
      'maker AGENT_NETWORK_MANAGER+agent.fund+agent.defund',
      (p) =>
        p.role === 'AGENT_NETWORK_MANAGER' &&
        p.scopes.includes('agent.fund') &&
        p.scopes.includes('agent.defund'),
    );
    checker = mustPick(
      'checker FINANCE_CONTROLLER+agent.fund+agent.defund',
      (p) =>
        p.role === 'FINANCE_CONTROLLER' &&
        p.scopes.includes('agent.fund') &&
        p.scopes.includes('agent.defund'),
    );
    restricted = mustPick(
      'restricted without agent.fund/agent.defund',
      (p) => !p.scopes.includes('agent.fund') && !p.scopes.includes('agent.defund'),
    );
    harness.checks['group-i-maker-role'] = maker.role;
    harness.checks['group-i-checker-role'] = checker.role;
    harness.checks['group-i-restricted-role'] = restricted.role;

    // Synthetic Agent through product services (g01-g02 pattern).
    const app = harness.app;
    const cls = await app.get(AgentClassService).create({
      reference: `cls-groupi-${suffix}`,
      code: `GI-${suffix.toUpperCase()}`,
      name: 'Group I Synthetic Class',
      isActive: true,
      applicableServices: ['AGENT_FUNDING', 'AGENT_DEFUNDING'] as any,
      actor: 'group-i-fixture',
    });
    const application = await app.get(AgentApplicationService).create({
      agentClassId: cls.id,
      applicantReference: `GI-AGT-${suffix}`,
      businessName: `Group I Synthetic Agent ${suffix}`,
      contactEmail: `group-i-${suffix}@example.invalid`,
      actor: 'group-i-fixture',
    });
    await app.get(AgentApplicationService).submit(application.id, 'group-i-fixture');
    // Approval is a governed multi-actor flow; g01-g02/history fixtures use the same
    // direct status transition in their disposable databases.
    await harness.dataSource.query(
      `UPDATE agent_applications SET status='APPROVED', reviewed_at=NOW(), approved_at=NOW() WHERE id=$1`,
      [application.id],
    );
    const agent = await app
      .get(AgentLifecycleService)
      .activateFromApplication(application.id, 'group-i-fixture');
    expect(agent.status).toBe(AgentStatus.ACTIVE);
    agentId = agent.id;
    const wallet = await app.get(WalletService).createWallet({
      customerId: agent.id,
      currency: 'NGN',
      idempotencyKey: `group-i-wallet-${agent.id}-${randomUUID()}`,
    });
    const walletRows: Array<{ ledger_account_id: string }> = await harness.dataSource.query(
      `SELECT ledger_account_id FROM wallet_accounts WHERE id=$1 LIMIT 1`,
      [wallet.id],
    );
    walletLedgerId = walletRows[0]!.ledger_account_id;
    const assetRows: Array<{ id: string }> = await harness.dataSource.query(
      `SELECT id FROM ledger_accounts WHERE code='PAYMENT-SETTLEMENT_ASSET-NGN' LIMIT 1`,
    );
    expect(assetRows[0]?.id).toBeTruthy();
    await app.get(LedgerService).postJournal({
      idempotencyKey: `group-i-opening-${randomUUID()}`,
      currency: 'NGN',
      accountingUnit: 'CUSTOMER_FUNDS',
      reference: `GI-OPENING-${suffix}`,
      description: `Group I synthetic opening float ${suffix}`,
      lines: [
        {
          accountId: assetRows[0]!.id,
          direction: LedgerEntryDirection.DEBIT,
          amountMinor: openingMinor.toString(),
        },
        {
          accountId: walletLedgerId,
          direction: LedgerEntryDirection.CREDIT,
          amountMinor: openingMinor.toString(),
        },
      ],
    });
    expect(await walletBalance()).toBe(openingMinor);
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-i', { frames: FRAMES });
    } finally {
      await harness?.close();
    }
  }, 120000);

  async function openFundingPanel(page: Page, width: number): Promise<void> {
    page.on('dialog', (dialog) => void dialog.accept());
    await harness.openView(page, width, 'agents', 'agents');
    await page.getByRole('region', { name: 'Agent funding workflow' }).waitFor({ timeout: 30000 });
  }

  /** Maker prepares one instruction in the UI; returns after submission receipt. */
  async function makerSubmit(
    page: Page,
    width: number,
    direction: 'FUND' | 'DEFUND',
    amountNaira: string,
    reason: string,
    frames: { prepare?: string; review?: string },
  ): Promise<void> {
    // Direct Agent entry (picker is name-based; the disclosed direct field is the
    // deterministic path for a known synthetic Agent, as the panel comment states).
    const summary = page.getByText('Enter an Agent reference or ID directly');
    if (await summary.count()) await summary.first().click();
    await page.getByLabel('Funding Agent ID').fill(agentId);
    await page
      .getByRole('button', { name: /Load funding instructions|Reload funding instructions/ })
      .click();
    await page.waitForTimeout(750);
    await page
      .getByRole('radio', { name: direction === 'FUND' ? /Fund the Agent/ : /Defund the Agent/ })
      .check();
    await page.getByLabel('Funding amount in naira').fill(amountNaira);
    await page.getByLabel('Funding reason').fill(reason);
    if (frames.prepare) {
      await assertSurface(page, width);
      await harness.shot(page, `${frames.prepare}-${width}`);
      harness.checks[`${frames.prepare}-${width}`] = 'PASS';
    }
    await page.getByRole('button', { name: 'Review request' }).click();
    await page.getByRole('group', { name: 'Review before submitting' }).waitFor({ timeout: 30000 });
    // The review must show the exact instruction before any attestation.
    const reviewText = await page
      .getByRole('group', { name: 'Review before submitting' })
      .innerText();
    expect(reviewText).toContain(reason);
    if (frames.review) {
      await assertSurface(page, width);
      await harness.shot(page, `${frames.review}-${width}`);
      harness.checks[`${frames.review}-${width}`] = 'PASS';
    }
    for (const label of [
      'I checked the Agent is the business I mean, not a similarly named one.',
      'The amount is the amount I intend, in naira, not kobo.',
      'The reason states the operational need, so an independent Controller can judge it.',
    ]) {
      await page.getByLabel(label).check();
    }
    await page.getByRole('button', { name: 'Submit for independent approval' }).click();
    await pollExpect(async () => (await requestRow(reason))?.status, { timeout: 30000 }).toBe(
      'PENDING',
    );
  }

  /** Checker loads the Agent's instructions and selects the row for `reason`. */
  async function checkerSelect(page: Page, reason: string): Promise<FundingRequestRow | null> {
    const row = await requestRow(reason);
    expect(row?.id).toBeTruthy();
    await page.getByLabel('Checker handoff token').fill(agentId);
    await page.getByRole('button', { name: 'Apply handoff & load' }).click();
    const item = page.getByRole('button', { name: new RegExp(row!.id) });
    await item.waitFor({ timeout: 30000 });
    await item.click();
    await pollExpect(async () => (await page.locator('body').innerText()).includes(reason), {
      timeout: 30000,
    }).toBe(true);
    return row;
  }

  async function checkerReviewed(page: Page): Promise<void> {
    await page.getByLabel('I reviewed this Agent, amount, direction and business reason').check();
  }

  for (const width of WIDTHS) {
    it(`drives G16 G19 G12 G13 G18 at ${width}px with persisted reopen and recovery`, async () => {
      const balanceBefore = await walletBalance();
      const fundReason = `Group I funding ${suffix} ${width}`;
      const defundReason = `Group I defunding ${suffix} ${width}`;
      const rejectReason = `Group I rejected funding ${suffix} ${width}`;

      // ── Maker: G16 prepare defunding, G19 review, submit. Then a funding and a
      //    to-be-rejected funding instruction (same maker session).
      const makerSession = await harness.signIn(maker, width);
      try {
        await openFundingPanel(makerSession.page, width);
        await makerSubmit(makerSession.page, width, 'DEFUND', '10.00', defundReason, {
          prepare: 'G16',
          review: 'G19',
        });
        // Submitted card replaces the form; prepare the next instruction.
        const another = makerSession.page.getByRole('button', { name: /Prepare another/ });
        if (await another.count()) await another.first().click();
        await makerSubmit(makerSession.page, width, 'FUND', '25.00', fundReason, {});
        const another2 = makerSession.page.getByRole('button', { name: /Prepare another/ });
        if (await another2.count()) await another2.first().click();
        await makerSubmit(makerSession.page, width, 'FUND', '5.00', rejectReason, {});
      } finally {
        await makerSession.context.close();
      }
      // Nothing posted by submission alone.
      expect(await walletBalance()).toBe(balanceBefore);

      // Maker self-approval refused by the API (separation of duties).
      const fundRow = await requestRow(fundReason);
      const approvalRows = await harness.dataSource.query(
        `SELECT approval_id FROM agent_funding_requests WHERE id = $1`,
        [fundRow!.id],
      );
      const selfApprove = await api(maker).post(
        `/api/v1/internal/a2/workforce/approvals/${approvalRows[0].approval_id}/approve`,
        { comment: 'self approval attempt' },
      );
      expect(selfApprove.status >= 400 || selfApprove.body?.approved === false).toBe(true);
      harness.checks[`group-i-self-approval-refused-${width}`] = 'PASS';

      // ── Checker: approve funding (G12), execute (G13), defund, reject (G18).
      const checkerSession = await harness.signIn(checker, width);
      try {
        const page = checkerSession.page;
        await openFundingPanel(page, width);
        await checkerSelect(page, fundReason);
        await checkerReviewed(page);
        await page.getByRole('button', { name: 'Approve funding instruction' }).click();
        await pollExpect(
          async () => (await page.locator('body').innerText()).includes('APPROVED'),
          {
            timeout: 30000,
          },
        ).toBe(true);
        // G12: approved, awaiting execution — balance unchanged, execute offered.
        expect(await walletBalance()).toBe(balanceBefore);
        await page
          .getByRole('button', { name: 'Execute approved instruction' })
          .waitFor({ timeout: 30000 });
        await assertSurface(page, width);
        await harness.shot(page, `G12-${width}`);
        harness.checks[`G12-${width}`] = 'PASS';

        await checkerReviewed(page);
        await page.getByRole('button', { name: 'Execute approved instruction' }).click();
        await page.getByTestId('funding-journal-receipt').waitFor({ timeout: 30000 });
        await pollExpect(async () => (await requestRow(fundReason))?.status, {
          timeout: 30000,
        }).toBe('EXECUTED');
        const executed = await requestRow(fundReason);
        expect(executed!.journal_id).toBeTruthy();
        expect(await walletBalance()).toBe(balanceBefore + 2500n);
        await assertSurface(page, width);
        await harness.shot(page, `G13-${width}`);
        harness.checks[`G13-${width}`] = 'PASS';

        // Recovery: replaying the posted result must not post a second journal.
        const journalsBefore = await harness.dataSource.query(
          `SELECT count(*)::text AS count FROM ledger_journals WHERE id = $1`,
          [executed!.journal_id],
        );
        const recover = page.getByRole('button', { name: 'Recover posted result' });
        if (await recover.count()) {
          await checkerReviewed(page);
          await recover.click();
          await page.waitForTimeout(1000);
          const journalsAfter = await harness.dataSource.query(
            `SELECT count(*)::text AS count FROM ledger_journals WHERE id = $1`,
            [executed!.journal_id],
          );
          expect(journalsAfter[0].count).toBe(journalsBefore[0].count);
          expect(await walletBalance()).toBe(balanceBefore + 2500n);
          harness.checks[`group-i-execute-replay-recovery-${width}`] = 'PASS';
        } else {
          harness.checks[`group-i-execute-replay-recovery-${width}`] =
            'NOT-DRIVEN: Recover posted result not offered after execution in this session';
        }

        // Persisted after reopen: reload, reload instructions, same terminal state.
        await page.reload();
        await page.getByTestId('main-content').waitFor({ timeout: 60000 });
        await openFundingPanel(page, width);
        await checkerSelect(page, fundReason);
        const reopenedText = await page.locator('body').innerText();
        expect(reopenedText).toContain('EXECUTED');
        expect(reopenedText).toContain('CONSUMED');
        harness.checks[`group-i-persisted-after-reopen-${width}`] = 'PASS';

        // Defunding approval + execution (the G16/G19 instruction).
        await checkerSelect(page, defundReason);
        await checkerReviewed(page);
        await page.getByRole('button', { name: 'Approve funding instruction' }).click();
        await page
          .getByRole('button', { name: 'Execute approved instruction' })
          .waitFor({ timeout: 30000 });
        await checkerReviewed(page);
        await page.getByRole('button', { name: 'Execute approved instruction' }).click();
        await pollExpect(async () => (await requestRow(defundReason))?.status, {
          timeout: 30000,
        }).toBe('EXECUTED');
        expect(await walletBalance()).toBe(balanceBefore + 2500n - 1000n);
        harness.checks[`group-i-defund-executed-${width}`] = 'PASS';

        // G18: rejection with reason, persisted, no execute control afterwards.
        await checkerSelect(page, rejectReason);
        await checkerReviewed(page);
        await page
          .getByLabel('Funding rejection reason')
          .fill(`Group I synthetic rejection ${width}`);
        await page.getByRole('button', { name: 'Reject funding instruction' }).click();
        await pollExpect(async () => (await requestRow(rejectReason))?.status, {
          timeout: 30000,
        }).toBe('REJECTED');
        await assertSurface(page, width);
        await harness.shot(page, `G18-${width}`);
        harness.checks[`G18-${width}`] = 'PASS';
        await page.reload();
        await page.getByTestId('main-content').waitFor({ timeout: 60000 });
        await openFundingPanel(page, width);
        await checkerSelect(page, rejectReason);
        expect(await page.locator('body').innerText()).toContain('REJECTED');
        expect(
          await page.getByRole('button', { name: 'Execute approved instruction' }).count(),
        ).toBe(0);
        harness.checks[`group-i-rejection-persisted-${width}`] = 'PASS';
      } finally {
        await checkerSession.context.close();
      }
    }, 900000);
  }

  it('refuses a principal without agent.fund/agent.defund (API + no synthetic leak)', async () => {
    const create = await api(restricted).post(`/api/v1/internal/agents/${agentId}/fund-request`, {
      amountMinor: '1000',
      currency: 'NGN',
      idempotencyKey: `group-i-restricted-${randomUUID()}`,
      reason: 'restricted attempt',
    });
    expect([401, 403, 404]).toContain(create.status);
    const list = await api(restricted).get(`/api/v1/internal/agents/${agentId}/funding-requests`);
    expect([401, 403, 404]).toContain(list.status);
    expect(JSON.stringify(list.body)).not.toContain(suffix);

    const session = await harness.signIn(restricted, 1440);
    try {
      const prefix = '';
      const nav = session.page.getByTestId(`${prefix}nav-agents`);
      if (await nav.count()) {
        await harness.openView(session.page, 1440, 'agents', 'agents');
        const text = await session.page.locator('body').innerText();
        expect(text).not.toContain(`Group I funding ${suffix}`);
        expect(text).not.toContain(`Group I defunding ${suffix}`);
      }
      expect(session.responseBodies.join('\n')).not.toContain(`Group I funding ${suffix}`);
      harness.checks['group-i-role-refusal'] = 'PASS';
    } finally {
      await session.context.close();
    }
  }, 300000);
});
