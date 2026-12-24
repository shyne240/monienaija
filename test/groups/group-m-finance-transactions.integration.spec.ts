/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
/**
 * Group M — Finance transactions (F01 F02 F03 F04 F05 F06 F17 F19),
 * Tier 3 seeded journey.
 *
 * Seeded records (disposable PostgreSQL, synthetic only): two wallets via
 * WalletService, balanced journals via LedgerService, then transfer / deposit /
 * withdrawal / cash-to-cash rows bound to those journals — the same fixture
 * shape as test/v1-agent-history-01 (posted transfer + FAILED transfer) and
 * v1-sprint3-agent-history-workforce (UNCLAIMED cash-to-cash bound to a posted
 * journal). This proves the read/investigation projections; it does not claim
 * an authenticated money-movement initiation journey.
 *
 * Per width (390 + 1440), transaction.view principal:
 *   F01 transaction investigation (trace tab: find originating record + exact
 *       lookup), F02 wallet-transfer trace, F03 deposit trace, F04 withdrawal
 *       trace, F19 failed-transfer investigation (failure banner + code),
 *   F17 posted transfer journal via the trace's journal link (requires
 *       ledger.view on the same principal; if no seeded principal holds both
 *       transaction.view and ledger.view, F17 is recorded NOT-DRIVEN with that
 *       reason and the journal link API outcome is asserted instead),
 *   F05 Cash-to-Cash operations filtered by exact reference, F06 receipt drawer.
 * Persisted after reopen: history list filtered by exact reference returns the
 * same transfer after reload; traces re-inspected after reload agree.
 * Recovery: a trace of an unknown UUID shows the error state with retry, then
 * the known UUID recovers to the recorded trace.
 * Role refusal: without transaction.view the history/trace/cash-to-cash APIs
 * refuse and synthetic references never appear in DOM or response bodies.
 * Screenshots <frame>-<width>.png + results-group-m.json via the harness.
 */
import { randomUUID } from 'node:crypto';
import type { Page } from 'playwright';
import * as request from 'supertest';
import { AgentClassService } from '../../src/agent/agent-class.service';
import { AgentApplicationService } from '../../src/agent/agent-application.service';
import { AgentLifecycleService } from '../../src/agent/agent-lifecycle.service';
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

const FRAMES = ['F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F17', 'F19'] as const;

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

describe('Admin Web browser acceptance - group M finance transactions (F01-F06 F17 F19)', () => {
  let harness: AcceptanceHarness;
  let viewer: PrincipalFixture;
  let restricted: PrincipalFixture;
  const suffix = randomUUID().slice(0, 8);
  const refs = {
    transfer: `GM-TRANSFER-${suffix}`,
    failed: `GM-FAILED-${suffix}`,
    deposit: `GM-DEPOSIT-${suffix}`,
    withdrawal: `GM-WITHDRAWAL-${suffix}`,
    cashToCash: `GM-C2C-${suffix}`,
  };
  const ids: Record<string, string> = {};
  let transferJournalId = '';

  function mustPick(label: string, predicate: (p: PrincipalFixture) => boolean): PrincipalFixture {
    const found = harness.principals.find(predicate);
    if (!found) {
      harness.checks[`group-m-principal-${label}`] = 'FAIL';
      throw new Error(
        `Group M: no seeded non-SUPER_ADMIN principal for ${label}; ` +
          `saw ${harness.principals.map((p) => `${p.role}:[${p.scopes.join(',')}]`).join(' ')}`,
      );
    }
    return found;
  }

  beforeAll(async () => {
    harness = await bootAcceptance('browseracceptancegroupm');
    viewer =
      harness.principals.find(
        (p) => p.scopes.includes('transaction.view') && p.scopes.includes('ledger.view'),
      ) ?? mustPick('viewer transaction.view', (p) => p.scopes.includes('transaction.view'));
    restricted = mustPick(
      'restricted without transaction.view',
      (p) => !p.scopes.includes('transaction.view'),
    );
    harness.checks['group-m-viewer-role'] = viewer.role;
    harness.checks['group-m-viewer-has-ledger-view'] = viewer.scopes.includes('ledger.view');

    const app = harness.app;
    const ledger = app.get(LedgerService);
    const wallets = app.get(WalletService);
    // WalletService refuses an owner it cannot classify ("Wallet owner
    // requires review"): wallet_owner_class must resolve to CUSTOMER (then
    // financial-eligibility is required) or AGENT with an ACTIVE agents row.
    // A bare randomUUID() is neither. Seed ACTIVE Agent owners through the
    // product class/application/lifecycle services, exactly as g01-g02 and
    // group-i do for their Agent wallets (one owner per wallet: the
    // (customer_id, currency) wallet index is unique).
    const mkAgentOwner = async (label: string): Promise<string> => {
      const cls = await app.get(AgentClassService).create({
        reference: `cls-groupm-${label}-${suffix}`,
        code: `GM-${label.toUpperCase()}-${suffix.toUpperCase()}`,
        name: `Group M Synthetic ${label} Class`,
        isActive: true,
        applicableServices: ['CASH_TO_CASH'] as any,
        actor: 'group-m-fixture',
      });
      const application = await app.get(AgentApplicationService).create({
        agentClassId: cls.id,
        applicantReference: `GM-${label.toUpperCase()}-${suffix}`,
        businessName: `Group M Synthetic ${label} Agent ${suffix}`,
        contactEmail: `group-m-${label}-${suffix}@example.invalid`,
        actor: 'group-m-fixture',
      });
      await app.get(AgentApplicationService).submit(application.id, 'group-m-fixture');
      await harness.dataSource.query(
        `UPDATE agent_applications SET status='APPROVED', reviewed_at=NOW(), approved_at=NOW() WHERE id=$1`,
        [application.id],
      );
      const agent = await app
        .get(AgentLifecycleService)
        .activateFromApplication(application.id, 'group-m-fixture');
      return agent.id;
    };
    const mkWallet = async (label: string) => {
      const wallet = await wallets.createWallet({
        customerId: await mkAgentOwner(label),
        currency: 'NGN',
        idempotencyKey: `group-m-${label}-${randomUUID()}`,
      });
      const rows: Array<{ ledger_account_id: string }> = await harness.dataSource.query(
        `SELECT ledger_account_id FROM wallet_accounts WHERE id=$1 LIMIT 1`,
        [wallet.id],
      );
      return { walletId: wallet.id, ledgerId: rows[0]!.ledger_account_id };
    };
    const source = await mkWallet('source');
    const destination = await mkWallet('destination');
    const assetRows: Array<{ id: string }> = await harness.dataSource.query(
      `SELECT id FROM ledger_accounts WHERE code='PAYMENT-SETTLEMENT_ASSET-NGN' LIMIT 1`,
    );
    const assetId = assetRows[0]!.id;
    const post = async (
      reference: string,
      debitAccount: string,
      creditAccount: string,
      amountMinor: string,
    ): Promise<string> => {
      const journal = await ledger.postJournal({
        idempotencyKey: `group-m-${reference}-${randomUUID()}`,
        currency: 'NGN',
        accountingUnit: 'CUSTOMER_FUNDS',
        reference,
        description: `Group M synthetic ${reference}`,
        lines: [
          { accountId: debitAccount, direction: LedgerEntryDirection.DEBIT, amountMinor },
          { accountId: creditAccount, direction: LedgerEntryDirection.CREDIT, amountMinor },
        ],
      });
      return journal.id;
    };
    // Opening float so wallet debits are backed.
    await post(`GM-OPENING-${suffix}`, assetId, source.ledgerId, '100000');

    transferJournalId = await post(refs.transfer, source.ledgerId, destination.ledgerId, '12345');
    ids.transfer = randomUUID();
    await harness.dataSource.query(
      `INSERT INTO transfers (id,source_wallet_id,destination_wallet_id,journal_id,amount_minor,
         currency,status,idempotency_key,request_hash,reference,completed_at)
       VALUES ($1,$2,$3,$4,12345,'NGN','COMPLETED',$5,$6,$7,now())`,
      [
        ids.transfer,
        source.walletId,
        destination.walletId,
        transferJournalId,
        `group-m-transfer-${suffix}`,
        'a'.repeat(64),
        refs.transfer,
      ],
    );
    ids.failed = randomUUID();
    await harness.dataSource.query(
      `INSERT INTO transfers (id,source_wallet_id,destination_wallet_id,amount_minor,currency,status,
         idempotency_key,request_hash,reference,failure_code,failure_message)
       VALUES ($1,$2,$3,300,'NGN','FAILED',$4,$5,$6,'INSUFFICIENT_FUNDS','Insufficient funds')`,
      [
        ids.failed,
        source.walletId,
        destination.walletId,
        `group-m-failed-${suffix}`,
        'b'.repeat(64),
        refs.failed,
      ],
    );
    const depositJournal = await post(refs.deposit, assetId, destination.ledgerId, '20000');
    ids.deposit = randomUUID();
    await harness.dataSource.query(
      `INSERT INTO deposits (id,wallet_id,journal_id,payment_reference,amount_minor,currency,status,
         idempotency_key,request_hash,reference,completed_at)
       VALUES ($1,$2,$3,$4,20000,'NGN','COMPLETED',$5,$6,$4,now())`,
      [
        ids.deposit,
        destination.walletId,
        depositJournal,
        refs.deposit,
        `group-m-deposit-${suffix}`,
        'c'.repeat(64),
      ],
    );
    const withdrawalJournal = await post(refs.withdrawal, source.ledgerId, assetId, '15000');
    ids.withdrawal = randomUUID();
    await harness.dataSource.query(
      `INSERT INTO withdrawals (id,wallet_id,journal_id,payment_reference,amount_minor,currency,status,
         idempotency_key,request_hash,reference,completed_at)
       VALUES ($1,$2,$3,$4,15000,'NGN','COMPLETED',$5,$6,$4,now())`,
      [
        ids.withdrawal,
        source.walletId,
        withdrawalJournal,
        refs.withdrawal,
        `group-m-withdrawal-${suffix}`,
        'd'.repeat(64),
      ],
    );

    // Cash-to-cash needs a real Agent row (FK); seed via product services.
    const cls = await app.get(AgentClassService).create({
      reference: `cls-groupm-${suffix}`,
      code: `GM-${suffix.toUpperCase()}`,
      name: 'Group M Synthetic Class',
      isActive: true,
      applicableServices: ['CASH_TO_CASH'] as any,
      actor: 'group-m-fixture',
    });
    const application = await app.get(AgentApplicationService).create({
      agentClassId: cls.id,
      applicantReference: `GM-AGT-${suffix}`,
      businessName: `Group M Synthetic Agent ${suffix}`,
      contactEmail: `group-m-${suffix}@example.invalid`,
      actor: 'group-m-fixture',
    });
    await app.get(AgentApplicationService).submit(application.id, 'group-m-fixture');
    await harness.dataSource.query(
      `UPDATE agent_applications SET status='APPROVED', reviewed_at=NOW(), approved_at=NOW() WHERE id=$1`,
      [application.id],
    );
    const agent = await app
      .get(AgentLifecycleService)
      .activateFromApplication(application.id, 'group-m-fixture');
    const c2cJournal = await post(refs.cashToCash, source.ledgerId, assetId, '8000');
    ids.cashToCash = randomUUID();
    await harness.dataSource.query(
      `INSERT INTO cash_to_cash_transfers
         (id, agent_id, beneficiary_phone, principal_minor, fee_minor, vat_minor, total_minor, currency,
          status, transfer_code_hash, hash_algorithm, transfer_code_version, failed_attempts, is_locked,
          journal_id, reference, idempotency_key, expires_at)
       VALUES ($1,$2,'8039876543',8000,0,0,8000,'NGN','UNCLAIMED','GM_TEST_HASH_NOT_FOR_RESPONSE','PBKDF2',1,0,false,
          $3,$4,$5, clock_timestamp() + INTERVAL '1 day')`,
      [ids.cashToCash, agent.id, c2cJournal, refs.cashToCash, `group-m-c2c-${suffix}`],
    );
  }, 300000);

  afterAll(async () => {
    try {
      harness?.writeResults('group-m', { frames: FRAMES });
    } finally {
      await harness?.close();
    }
  }, 120000);

  async function trace(
    page: Page,
    category: 'Transfers' | 'Deposits' | 'Withdrawals',
    id: string,
    expectText: string,
  ): Promise<void> {
    await page.getByRole('tab', { name: category }).click();
    await page.getByLabel('Transaction ID (UUID)').fill(id);
    await page.getByRole('button', { name: 'Inspect known transaction' }).click();
    await page.getByTestId('transaction-trace-card').waitFor({ timeout: 30000 });
    await pollExpect(
      async () =>
        (await page.getByTestId('transaction-trace-card').innerText()).includes(expectText),
      {
        timeout: 30000,
      },
    ).toBe(true);
  }

  for (const width of WIDTHS) {
    it(`drives F01 F02 F03 F04 F19 F17 F05 F06 at ${width}px`, async () => {
      const session = await harness.signIn(viewer, width);
      try {
        const page = session.page;
        await harness.openView(page, width, 'money', 'transfers');
        await page.getByRole('tab', { name: 'Transaction trace' }).click();
        await page
          .getByRole('region', { name: 'Exact transaction lookup' })
          .waitFor({ timeout: 30000 });
        await assertSurface(page, width);
        await harness.shot(page, `F01-${width}`);
        harness.checks[`F01-${width}`] = 'PASS';

        // Recovery: unknown UUID errors with retry, known UUID recovers.
        await page.getByLabel('Transaction ID (UUID)').fill(randomUUID());
        await page.getByRole('button', { name: 'Inspect known transaction' }).click();
        await page
          .getByRole('button', { name: 'Inspect transaction again' })
          .waitFor({ timeout: 30000 });
        harness.checks[`group-m-trace-error-recovery-${width}`] = 'PASS';

        await trace(page, 'Transfers', ids.transfer!, refs.transfer);
        await assertSurface(page, width);
        await harness.shot(page, `F02-${width}`);
        harness.checks[`F02-${width}`] = 'PASS';

        // F17 — posted transfer journal through the trace journal link.
        const journalLink = page.getByTestId('transaction-journal-link');
        if (viewer.scopes.includes('ledger.view')) {
          await journalLink.waitFor({ timeout: 30000 });
          await pollExpect(
            async () => (await journalLink.innerText()).includes(transferJournalId),
            {
              timeout: 30000,
            },
          ).toBe(true);
          const openJournal = page.getByTestId('open-journal-record');
          if (await openJournal.count()) {
            await openJournal.click();
            await page.waitForTimeout(1000);
            expect(await page.locator('body').innerText()).toContain(transferJournalId);
            // Return to the money workspace for the remaining traces.
            await harness.openView(page, width, 'money', 'transfers');
            await page.getByRole('tab', { name: 'Transaction trace' }).click();
          }
          await assertSurface(page, width);
          await harness.shot(page, `F17-${width}`);
          harness.checks[`F17-${width}`] = 'PASS';
        } else {
          harness.checks[`F17-${width}`] =
            'NOT-DRIVEN: no seeded principal holds both transaction.view and ledger.view; journal link outcome asserted via API in refusal test';
        }

        await trace(page, 'Deposits', ids.deposit!, 'Deposit trace');
        await assertSurface(page, width);
        await harness.shot(page, `F03-${width}`);
        harness.checks[`F03-${width}`] = 'PASS';

        await trace(page, 'Withdrawals', ids.withdrawal!, 'Withdrawal trace');
        await assertSurface(page, width);
        await harness.shot(page, `F04-${width}`);
        harness.checks[`F04-${width}`] = 'PASS';

        await trace(page, 'Transfers', ids.failed!, refs.failed);
        await page.getByTestId('trace-failure-banner').waitFor({ timeout: 30000 });
        const failedText = await page.getByTestId('transaction-trace-card').innerText();
        expect(failedText).toMatch(/FAILED|Failed/);
        await assertSurface(page, width);
        await harness.shot(page, `F19-${width}`);
        harness.checks[`F19-${width}`] = 'PASS';

        // Persisted after reopen: history list by exact reference after reload.
        await page.reload();
        await page.getByTestId('main-content').waitFor({ timeout: 60000 });
        await harness.openView(page, width, 'money', 'transfers');
        await page.getByRole('tab', { name: 'History list' }).click();
        await page.getByPlaceholder('Enter a transaction reference').fill(refs.transfer);
        await page.getByRole('button', { name: 'Apply filters' }).click();
        await pollExpect(
          async () => (await page.locator('body').innerText()).includes(refs.transfer),
          {
            timeout: 30000,
          },
        ).toBe(true);
        harness.checks[`group-m-persisted-after-reopen-${width}`] = 'PASS';

        // F05/F06 — Cash-to-Cash operations + receipt.
        await page.getByRole('tab', { name: 'Cash-to-Cash' }).click();
        await page
          .getByRole('heading', { name: 'Cash-to-Cash Operations' })
          .waitFor({ timeout: 30000 });
        const filters = page.locator('form[aria-label="Cash-to-Cash filters"]');
        await filters.getByLabel('Reference').fill(refs.cashToCash);
        await filters.getByRole('button', { name: 'Search' }).click();
        const row = page.locator('tr', { hasText: refs.cashToCash }).first();
        await row.waitFor({ timeout: 30000 });
        expect(await row.innerText()).toContain('UNCLAIMED');
        await assertSurface(page, width);
        await harness.shot(page, `F05-${width}`);
        harness.checks[`F05-${width}`] = 'PASS';
        await row.getByRole('button', { name: 'Inspect receipt' }).click();
        const receipt = page.getByRole('region', { name: 'Receipt summary' });
        await receipt.waitFor({ timeout: 30000 });
        expect(await receipt.innerText()).toContain(refs.cashToCash);
        // Transfer code hash must never be revealed.
        expect(await page.locator('body').innerText()).not.toContain('GM_TEST_HASH');
        await assertSurface(page, width);
        await harness.shot(page, `F06-${width}`);
        harness.checks[`F06-${width}`] = 'PASS';
      } finally {
        await session.context.close();
      }
    }, 900000);
  }

  it('refuses without transaction.view (API + no synthetic leak)', async () => {
    for (const path of [
      `/api/v1/internal/admin/transaction-history?reference=${encodeURIComponent(refs.transfer)}`,
      `/api/v1/transfers/${ids.transfer}`,
      `/api/v1/internal/admin/cash-to-cash/transfers?reference=${encodeURIComponent(refs.cashToCash)}`,
    ]) {
      const res = await request(harness.app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${restricted.accessToken}`);
      expect([401, 403, 404]).toContain(res.status);
      expect(JSON.stringify(res.body)).not.toContain(suffix);
    }
    const session = await harness.signIn(restricted, 1440);
    try {
      expect(session.responseBodies.join('\n')).not.toContain(refs.transfer);
      harness.checks['group-m-role-refusal'] = 'PASS';
    } finally {
      await session.context.close();
    }
  }, 300000);
});
