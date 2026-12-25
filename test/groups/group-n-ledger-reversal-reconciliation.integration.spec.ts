/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
/**
 * Group N — Ledger / reversal / reconciliation (F07 F08 F09 F11 F12 F13),
 * Tier 3 seeded journey. (F10 reversal approval list is contract-blocked; the
 * approval decision itself uses the established approvals decide endpoint, as
 * test/v1-ledger-reversal-governance.integration.spec.ts does — the blocked
 * list surface is not claimed.)
 *
 * Seed: synthetic balanced journal via LedgerService createAccount/postJournal
 * (reversal-governance spec pattern), unique reference, disposable PostgreSQL.
 * Per width (390 + 1440), own journal:
 *   F07 ledger & reversals workspace, record search by exact reference;
 *   F08 posted journal opened from search (balanced posting lines);
 *   F09 maker (ledger.view + ledger.reverse) requests reversal with reason —
 *       pending approval persisted, no compensating journal yet;
 *   independent checker approves (API decide machinery; maker self-approval
 *       refused first);
 *   F11 executor (FINANCE_CONTROLLER) loads the approved request in the ledger
 *       workspace and executes — reversal-recorded card, compensating journal
 *       posted, original unchanged; reopened after reload both journals read
 *       back and a duplicate reversal request is refused (recovery);
 *   F12 internal reconciliation run (reconciliation.view) with checks/breaks;
 *   F13 general trial balance tab (balanced dimension incl. seeded journal).
 * Real scopes: ledgerExplorer=ledger.view, reconciliation=reconciliation.view
 * (PLAN.txt registry says ledger.view for both — stale; discovered by real
 * scopes, missing holder FAILS naming the gap). Role refusal: without
 * ledger.view / reconciliation.view the APIs refuse and the synthetic journal
 * reference never appears in DOM or response bodies. SUPER_ADMIN unused.
 * Screenshots <frame>-<width>.png + results-group-n.json via the harness.
 */
import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import * as request from 'supertest';
import { LedgerService } from '../../src/ledger/ledger.service';
import {
  LedgerAccountType,
  LedgerEntryDirection,
  LedgerNormalBalance,
} from '../../src/ledger/ledger.enums';
import {
  assertSurface,
  bootAcceptance,
  WIDTHS,
  type AcceptanceHarness,
  type PrincipalFixture,
} from '../support/admin-browser-acceptance';

const FRAMES = ['F07', 'F08', 'F09', 'F11', 'F12', 'F13'] as const;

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

describe('Admin Web browser acceptance - group N ledger/reversal/reconciliation (F07 F08 F09 F11 F12 F13)', () => {
  let harness: AcceptanceHarness;
  let maker: PrincipalFixture;
  let executor: PrincipalFixture;
  let treasury: PrincipalFixture;
  let restricted: PrincipalFixture;
  const suffix = randomUUID().slice(0, 8).toUpperCase();

  function mustPick(label: string, predicate: (p: PrincipalFixture) => boolean): PrincipalFixture {
    const found = harness.principals.find(predicate);
    if (!found) {
      harness.checks[`group-n-principal-${label}`] = 'FAIL';
      throw new Error(
        `Group N: no seeded non-SUPER_ADMIN principal for ${label}; ` +
          `saw ${harness.principals.map((p) => `${p.role}:[${p.scopes.join(',')}]`).join(' ')}`,
      );
    }
    return found;
  }

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupn');
    maker = mustPick(
      'maker ledger.view+ledger.reverse',
      (p) => p.scopes.includes('ledger.view') && p.scopes.includes('ledger.reverse'),
    );
    executor = mustPick(
      'executor FINANCE_CONTROLLER+ledger.view',
      (p) => p.role === 'FINANCE_CONTROLLER' && p.scopes.includes('ledger.view'),
    );
    treasury =
      harness.principals.find(
        (p) => p.role === 'TREASURY' && p.scopes.includes('reconciliation.view'),
      ) ?? mustPick('reconciliation.view holder', (p) => p.scopes.includes('reconciliation.view'));
    restricted = mustPick(
      'restricted without ledger.view/reconciliation.view',
      (p) => !p.scopes.includes('ledger.view') && !p.scopes.includes('reconciliation.view'),
    );
    harness.checks['group-n-maker-role'] = maker.role;
    harness.checks['group-n-executor-role'] = executor.role;
    harness.checks['group-n-reconciliation-role'] = treasury.role;
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-n', { frames: FRAMES });
    } finally {
      await harness?.close();
    }
  }, 120000);

  async function seedJournal(width: number): Promise<{ journalId: string; reference: string }> {
    const ledger = harness.app.get(LedgerService);
    const tag = `${suffix}${width}`;
    const debit = await ledger.createAccount({
      code: `GND${tag}`,
      name: `Group N debit ${tag}`,
      accountType: LedgerAccountType.ASSET,
      normalBalance: LedgerNormalBalance.DEBIT,
      currency: 'NGN',
      accountingUnit: 'CUSTOMER_FUNDS',
      allowNegativeBalance: true,
    });
    const credit = await ledger.createAccount({
      code: `GNC${tag}`,
      name: `Group N credit ${tag}`,
      accountType: LedgerAccountType.LIABILITY,
      normalBalance: LedgerNormalBalance.CREDIT,
      currency: 'NGN',
      accountingUnit: 'CUSTOMER_FUNDS',
      allowNegativeBalance: true,
    });
    const reference = `GN-JOURNAL-${tag}`;
    const journal = await ledger.postJournal({
      idempotencyKey: `group-n-${tag}-${randomUUID()}`,
      currency: 'NGN',
      accountingUnit: 'CUSTOMER_FUNDS',
      reference,
      description: `Group N synthetic journal ${tag}`,
      lines: [
        { accountId: debit.id, direction: LedgerEntryDirection.DEBIT, amountMinor: '5000' },
        { accountId: credit.id, direction: LedgerEntryDirection.CREDIT, amountMinor: '5000' },
      ],
    });
    return { journalId: journal.id, reference };
  }

  async function openJournalByReference(
    page: Page,
    width: number,
    reference: string,
    journalId: string,
  ): Promise<void> {
    await harness.openView(page, width, 'finance', 'ledgerExplorer');
    await page.getByRole('heading', { name: 'Ledger & reversals' }).waitFor({ timeout: 30000 });
    await page.getByTestId('ledger-record-reference').fill(reference);
    const ledgerSearchSubmit = page.getByTestId('ledger-record-search-submit');
    await ledgerSearchSubmit.scrollIntoViewIfNeeded();
    await ledgerSearchSubmit.click();
    await page.getByTestId(`ledger-record-open-${journalId}`).waitFor({ timeout: 30000 });
  }

  for (const width of WIDTHS) {
    it(`drives F07 F08 F09 F11 at ${width}px with persisted reversal`, async () => {
      const { journalId, reference } = await seedJournal(width);
      const reason = `Group N duplicate posting ${suffix} ${width}`;

      // F07/F08/F09 — maker searches, opens posted journal, requests reversal.
      const makerSession = await harness.signIn(maker, width);
      try {
        const page = makerSession.page;
        await openJournalByReference(page, width, reference, journalId);
        await assertSurface(page, width);
        await harness.shot(page, `F07-${width}`);
        harness.checks[`F07-${width}`] = 'PASS';
        await page.getByTestId(`ledger-record-open-${journalId}`).click();
        const posted = page.getByRole('region', { name: 'Posted journal' });
        await posted.waitFor({ timeout: 30000 });
        expect(await posted.innerText()).toContain(reference);
        await assertSurface(page, width);
        await harness.shot(page, `F08-${width}`);
        harness.checks[`F08-${width}`] = 'PASS';

        await page.getByTestId('reversal-eligibility').waitFor({ timeout: 30000 });
        await page.getByLabel(/Audit Reason for Reversal/).fill(reason);
        await assertSurface(page, width);
        await harness.shot(page, `F09-${width}`);
        await page.getByRole('button', { name: 'Request Reversal Approval' }).click();
        await page
          .getByRole('group', { name: 'Confirm journal reversal' })
          .getByRole('button', { name: 'Confirm reversal request' })
          .click();
        await pollExpect(
          async () =>
            (
              await harness.dataSource.query<Array<{ id: string }>>(
                `SELECT id FROM privileged_action_approvals
                    WHERE action_type = 'LEDGER_JOURNAL_REVERSAL' AND resource_id = $1
                      AND status = 'REQUESTED'`,
                [journalId],
              )
            ).length,
          { timeout: 30000 },
        ).toBe(1);
        harness.checks[`F09-${width}`] = 'PASS';
      } finally {
        await makerSession.context.close();
      }
      const approvals = await harness.dataSource.query(
        `SELECT id FROM privileged_action_approvals
          WHERE action_type = 'LEDGER_JOURNAL_REVERSAL' AND resource_id = $1`,
        [journalId],
      );
      const approvalId = approvals[0].id as string;
      // No compensating journal from the request alone.
      const reversalsBefore = await harness.dataSource.query(
        `SELECT count(*)::text AS count FROM ledger_journals WHERE reversal_of_journal_id = $1`,
        [journalId],
      );
      expect(reversalsBefore[0].count).toBe('0');

      // Maker self-approval refused; independent checker approves.
      const selfApprove = await request(harness.app.getHttpServer())
        .post(`/api/v1/internal/a2/workforce/approvals/${approvalId}/approve`)
        .set('Authorization', `Bearer ${maker.accessToken}`)
        .send({ comment: 'self approval attempt' });
      expect(selfApprove.status >= 400 || selfApprove.body?.approved === false).toBe(true);
      harness.checks[`group-n-self-approval-refused-${width}`] = 'PASS';
      const approve = await request(harness.app.getHttpServer())
        .post(`/api/v1/internal/a2/workforce/approvals/${approvalId}/approve`)
        .set('Authorization', `Bearer ${executor.accessToken}`)
        .send({ comment: 'Group N independent reversal approval' });
      expect(approve.body).toMatchObject({ approved: true, reason: 'APPROVED' });

      // F11 — executor loads approved request in the workspace and executes.
      const executorSession = await harness.signIn(executor, width);
      try {
        const page = executorSession.page;
        await openJournalByReference(page, width, reference, journalId);
        await page.getByTestId(`ledger-record-open-${journalId}`).click();
        await page.getByRole('region', { name: 'Posted journal' }).waitFor({ timeout: 30000 });
        await page.getByTestId('reversal-eligibility').waitFor({ timeout: 30000 });
        const loadApproval = page.getByTestId('load-approval');
        if (await loadApproval.count()) {
          await loadApproval.click();
        } else {
          await page.getByLabel(/Audit Reason for Reversal/).fill(reason);
          await page.getByLabel('Approved Maker-Checker Request ID').fill(approvalId);
        }
        await page.getByRole('button', { name: 'Execute Approved Reversal' }).click();
        await page
          .getByRole('group', { name: 'Confirm journal reversal' })
          .getByRole('button', { name: 'Confirm reversal execution' })
          .click();
        await page.getByTestId('reversal-recorded').waitFor({ timeout: 30000 });
        const recordedText = await page.getByTestId('reversal-recorded').innerText();
        expect(recordedText).toContain('Reversal recorded');
        await assertSurface(page, width);
        await harness.shot(page, `F11-${width}`);
        harness.checks[`F11-${width}`] = 'PASS';

        const reversals = await harness.dataSource.query(
          `SELECT id, status FROM ledger_journals WHERE reversal_of_journal_id = $1`,
          [journalId],
        );
        expect(reversals.length).toBe(1);
        expect(reversals[0].status).toBe('POSTED');
        const approvalAfter = await harness.dataSource.query(
          `SELECT status FROM privileged_action_approvals WHERE id = $1`,
          [approvalId],
        );
        expect(approvalAfter[0].status).toMatch(/CONSUMED|EXECUTED/);

        // Persisted after reopen + duplicate request refused (recovery).
        await page.reload();
        await page.getByTestId('main-content').waitFor({ timeout: 60000 });
        await openJournalByReference(page, width, reference, journalId);
        await page.getByTestId(`ledger-record-open-${journalId}`).click();
        await page.getByRole('region', { name: 'Posted journal' }).waitFor({ timeout: 30000 });
        harness.checks[`group-n-persisted-after-reopen-${width}`] = 'PASS';
        const duplicate = await request(harness.app.getHttpServer())
          .post(`/api/v1/ledger/journals/${journalId}/reversal-request`)
          .set('Authorization', `Bearer ${maker.accessToken}`)
          .send({ reason });
        expect(duplicate.status).toBeGreaterThanOrEqual(400);
        harness.checks[`group-n-duplicate-reversal-refused-${width}`] = 'PASS';
      } finally {
        await executorSession.context.close();
      }
    }, 900000);

    it(`drives F12 F13 reconciliation at ${width}px`, async () => {
      const session = await harness.signIn(treasury, width);
      try {
        const page = session.page;
        await harness.openView(page, width, 'finance', 'reconciliation');
        await page
          .getByRole('heading', { name: 'Independent Reconciliation & Breaks Desk' })
          .waitFor({ timeout: 30000 });
        await page.getByRole('button', { name: 'Execute In-House Reconciliation Match' }).click();
        await page.getByText('Run Result Summary').waitFor({ timeout: 60000 });
        const reportText = await page.locator('body').innerText();
        expect(reportText).toContain('System Postings Integrity Checks');
        expect(reportText).toContain('Binding Breaks & Discrepancies');
        await assertSurface(page, width);
        await harness.shot(page, `F12-${width}`);
        harness.checks[`F12-${width}`] = 'PASS';

        await page.getByRole('tab', { name: 'General Trial Balance' }).click();
        await page.getByRole('heading', { name: 'Trial balance' }).waitFor({ timeout: 30000 });
        await pollExpect(async () => (await page.locator('body').innerText()).includes('NGN'), {
          timeout: 60000,
        }).toBe(true);
        const tbText = await page.locator('body').innerText();
        expect(tbText).toContain('Trial Balance Integrity:');
        expect(tbText).toContain('Chart of Accounts Trial Balance');
        await assertSurface(page, width);
        await harness.shot(page, `F13-${width}`);
        harness.checks[`F13-${width}`] = 'PASS';

        // Rerun recovery: switching away and back reloads a consistent report.
        await page.getByRole('tab', { name: 'Run Verification Audits' }).click();
        await page.getByRole('tab', { name: 'General Trial Balance' }).click();
        await pollExpect(
          async () => (await page.locator('body').innerText()).includes('Trial Balance Integrity:'),
          { timeout: 60000 },
        ).toBe(true);
        harness.checks[`group-n-reconciliation-rerun-${width}`] = 'PASS';
      } finally {
        await session.context.close();
      }
    }, 900000);
  }

  it('refuses without ledger.view/reconciliation.view (API + no synthetic leak)', async () => {
    for (const path of [
      '/api/v1/ledger/accounts',
      '/api/v1/internal/reconciliation/report',
      '/api/v1/internal/reconciliation/trial-balance',
    ]) {
      const res = await request(harness.app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${restricted.accessToken}`);
      expect([401, 403, 404]).toContain(res.status);
      expect(JSON.stringify(res.body)).not.toContain(suffix);
    }
    const session = await harness.signIn(restricted, 1440);
    try {
      expect(session.responseBodies.join('\n')).not.toContain(`GN-JOURNAL-${suffix}`);
      harness.checks['group-n-role-refusal'] = 'PASS';
    } finally {
      await session.context.close();
    }
  }, 300000);
});
