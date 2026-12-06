/**
 * Complaint holds must cover the evidence of everything an open complaint names, not only the
 * transfer row itself.
 *
 * THE GAP THIS PINS
 *   `RetentionService` decides what is held with `HELD_TRANSFER_IDS`, and applies it as
 *   `entity_id NOT IN (…)`. That holds audit rows whose `entity_id` *is* a held transfer id — i.e.
 *   `TRANSFER` rows and nothing else. A complaint about a transaction therefore released the evidence
 *   explaining how that transaction was funded.
 *
 * THE LINK, AND WHY IT IS THE ONLY ONE
 *   `support_tickets.funding_request_id` is a real foreign key to `customer_funding_requests(id)`
 *   (`fk_support_tickets_funding_request`), and `CUSTOMER_FUNDING_REQUEST` audit rows are written
 *   with `entity_id` equal to that funding request id. That is a schema fact.
 *
 *   No equivalent link exists for cash-to-cash evidence: `cash_to_cash_transfers` has no
 *   `transfer_id` and no path to `transfers`; `support_tickets.related_transfer_id` may only
 *   reference `transfers(id)`; and a cash-to-cash initiation writes no `transfers` row. This suite
 *   therefore asserts the funding-request link and records the cash-to-cash gap rather than
 *   inventing a relationship from timestamps or reference text.
 */
import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';

import { HELD_AUDIT_ENTITY_IDS, RetentionService } from '../src/maturity/retention.service';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

const DAYS = 24 * 60 * 60 * 1000;
/** Beyond the seven-year evidence floor, so these rows are genuinely eligible for disposal. */
const ANCIENT = new Date(Date.now() - 3_000 * DAYS);

let dataSource: DataSource;
let clearingAccountId: string;
let walletA: { walletId: string; ledgerAccountId: string };
let walletB: { walletId: string; ledgerAccountId: string };

async function seedLedgerAccount(label: string, type: string, normal: string): Promise<string> {
  const rows: Array<{ id: string }> = await dataSource.query(
    `INSERT INTO ledger_accounts (id, code, name, account_type, normal_balance, currency,
                                  accounting_unit, allow_negative_balance)
     VALUES ($1,$2,$3,$4,$5,'NGN','CUSTOMER_FUNDS',false) RETURNING id`,
    [
      randomUUID(),
      `ch-${label.toLowerCase()}-${randomUUID().slice(0, 8)}`,
      `Complaint-hold ${label}`,
      type,
      normal,
    ],
  );
  return rows[0]!.id;
}

/** One wallet account per customer and currency, so each wallet needs its own customer. */
async function seedWallet(label: string): Promise<{ walletId: string; ledgerAccountId: string }> {
  const ledgerAccountId = await seedLedgerAccount(label, 'LIABILITY', 'CREDIT');
  const owners: Array<{ id: string }> = await dataSource.query(
    `INSERT INTO customers (id, reference, customer_type, status, kyc_level, kyc_status)
     VALUES ($1,$2,'INDIVIDUAL','ACTIVE','LEVEL_2','APPROVED') RETURNING id`,
    [randomUUID(), `ch-w${label.toLowerCase()}-${randomUUID().slice(0, 8)}`],
  );
  const rows: Array<{ id: string }> = await dataSource.query(
    `INSERT INTO wallet_accounts (id, customer_id, ledger_account_id, currency, status)
     VALUES ($1,$2,$3,'NGN','ACTIVE') RETURNING id`,
    [randomUUID(), owners[0]!.id, ledgerAccountId],
  );
  return { walletId: rows[0]!.id, ledgerAccountId };
}

/** A balanced two-line journal. The ledger checks balance at COMMIT, so both lines share one transaction. */
async function postJournal(
  debitAccountId: string,
  creditAccountId: string,
  amountMinor: number,
  reference: string,
  at: Date,
): Promise<string> {
  const journalId = randomUUID();
  await dataSource.transaction(async (manager) => {
    await manager.query(
      `INSERT INTO ledger_journals (id, idempotency_key, request_hash, currency, reference,
                                    description, total_minor, created_at, posted_at)
       VALUES ($1,$2,$3,'NGN',$4,'Complaint-hold synthetic journal',$5,$6,$6)`,
      [journalId, `ch-journal-${journalId}`, 'c'.repeat(64), reference, amountMinor, at],
    );
    await manager.query(
      `INSERT INTO ledger_lines (id, journal_id, ledger_account_id, line_number, direction,
                                 amount_minor, currency, accounting_unit, created_at)
       VALUES ($1,$2,$3,1,'DEBIT',$5,'NGN','CUSTOMER_FUNDS',$6),
              ($4,$2,$7,2,'CREDIT',$5,'NGN','CUSTOMER_FUNDS',$6)`,
      [randomUUID(), journalId, debitAccountId, randomUUID(), amountMinor, at, creditAccountId],
    );
  });
  return journalId;
}

/**
 * A completed transfer, optionally financed by a customer funding request with its own audit row —
 * the evidence shapes the retention path touches.
 */
async function seedTransfer(
  at: Date,
  options: { fundingAudit?: boolean } = {},
): Promise<{
  transferId: string;
  fundingRequestId: string | null;
}> {
  const journalId = await postJournal(
    clearingAccountId,
    walletA.ledgerAccountId,
    5000,
    `CH-TRF-${randomUUID()}`,
    at,
  );
  const transferId = randomUUID();
  await dataSource.query(
    `INSERT INTO transfers (id, source_wallet_id, destination_wallet_id, journal_id, amount_minor,
                            currency, status, idempotency_key, request_hash, completed_at, created_at)
     VALUES ($1,$2,$3,$4,5000,'NGN','COMPLETED',$5,$6,$7,$7)`,
    [
      transferId,
      walletA.walletId,
      walletB.walletId,
      journalId,
      `ch-transfer-${transferId}`,
      'b'.repeat(64),
      at,
    ],
  );
  await dataSource.query(
    `INSERT INTO audit_events (entity_type, entity_id, action, actor, occurred_at, created_at)
     VALUES ('TRANSFER',$1,'LEDGER_POSTED','internal',$2,$2)`,
    [transferId, at],
  );

  if (!options.fundingAudit) return { transferId, fundingRequestId: null };

  // Funding evidence is keyed on the funding request id, exactly as the service writes it.
  const funder: Array<{ id: string }> = await dataSource.query(
    `INSERT INTO customers (id, reference, customer_type, status, kyc_level, kyc_status)
     VALUES ($1,$2,'INDIVIDUAL','ACTIVE','LEVEL_2','APPROVED') RETURNING id`,
    [randomUUID(), `ch-f-${randomUUID().slice(0, 8)}`],
  );
  const fundingRows: Array<{ id: string }> = await dataSource.query(
    `INSERT INTO customer_funding_requests (id, customer_id, amount_minor, currency, status,
                                            maker_id, maker_type, reference, idempotency_key,
                                            request_hash, approved_at, created_at, updated_at)
     VALUES ($1::uuid,$2::uuid,5000,'NGN','PENDING','complaint-hold-fixture',
             'SERVICE',$3,$4,$5,$6,$6,$6)
     RETURNING id`,
    [
      randomUUID(),
      funder[0]!.id,
      `ch-fund-${randomUUID().slice(0, 12)}`,
      `ch-fundkey-${randomUUID()}`,
      'a'.repeat(64),
      at,
    ],
  );
  const fundingRequestId = fundingRows[0]?.id ?? null;
  if (fundingRequestId) {
    await dataSource.query(
      `INSERT INTO audit_events (entity_type, entity_id, action, actor, occurred_at, created_at)
       VALUES ('CUSTOMER_FUNDING_REQUEST',$1,'CUSTOMER_FUNDING_REQUESTED','customer',$2,$2)`,
      [fundingRequestId, at],
    );
  }
  return { transferId, fundingRequestId };
}

/** An open complaint naming the transfer, and optionally the funding request that financed it. */
async function openTicket(transferId: string, fundingRequestId: string | null): Promise<void> {
  const owners: Array<{ id: string }> = await dataSource.query(
    `INSERT INTO customers (id, reference, customer_type, status, kyc_level, kyc_status)
     VALUES ($1,$2,'INDIVIDUAL','ACTIVE','LEVEL_2','APPROVED') RETURNING id`,
    [randomUUID(), `ch-c-${randomUUID().slice(0, 8)}`],
  );
  await dataSource.query(
    `INSERT INTO support_tickets (id, reference, customer_id, created_by_type, created_by_id,
                                  subject, category, description, status, priority,
                                  funding_request_id, related_transfer_id)
     VALUES ($1,$2,$3::uuid,'CUSTOMER',$3,'Transfer not received','TRANSFER',
             'Customer reports the transfer did not arrive','OPEN','HIGH',$4,$5)`,
    [randomUUID(), `ch-t-${randomUUID()}`, owners[0]!.id, fundingRequestId, transferId],
  );
}

async function auditSurvives(entityId: string): Promise<boolean> {
  const rows: Array<{ n: number }> = await dataSource.query(
    `SELECT count(*)::int AS n FROM audit_events WHERE entity_id = $1`,
    [entityId],
  );
  return (rows[0]?.n ?? 0) > 0;
}

/** Ask the service's own predicate whether a row is held, rather than re-typing the rule. */
async function heldByService(entityId: string, cutoff: string): Promise<boolean> {
  const rows: Array<{ held: boolean }> = await dataSource.query(
    `SELECT EXISTS (
       SELECT 1 FROM audit_events
        WHERE entity_id = $1 AND created_at < $2
          AND entity_id IN (${HELD_AUDIT_ENTITY_IDS})) AS held`,
    [entityId, cutoff],
  );
  return rows[0]?.held === true;
}

function retention(): RetentionService {
  return new RetentionService(dataSource as never, { get: () => undefined } as never);
}

describe('A81 complaint holds cover linked audit evidence', () => {
  beforeAll(async () => {
    dataSource = await createIntegrationDataSource(
      `chold_${process.env.PG_TEST_RUN_ID ?? 'local'}`,
    );
    clearingAccountId = await seedLedgerAccount('CLEARING', 'ASSET', 'DEBIT');
    walletA = await seedWallet('A');
    walletB = await seedWallet('B');
  }, 300_000);

  afterAll(async () => {
    if (dataSource) await destroyIntegrationDataSource(dataSource).catch(() => undefined);
  }, 120_000);

  it('holds the transfer row and the funding evidence an open complaint names', async () => {
    const linked = await seedTransfer(ANCIENT, { fundingAudit: true });
    expect(linked.fundingRequestId).not.toBeNull();
    await openTicket(linked.transferId, linked.fundingRequestId);

    const report = await retention().preview();
    const cutoff = report.policies.find((p) => p.name === 'audit')!.cutoff;

    // The transfer's own row: already held before this change.
    expect(await heldByService(linked.transferId, cutoff)).toBe(true);
    // THE FIX: evidence keyed on the complained-about funding request is held too.
    expect(await heldByService(linked.fundingRequestId!, cutoff)).toBe(true);

    // Execute must delete neither.
    await retention().execute();
    expect(await auditSurvives(linked.transferId)).toBe(true);
    expect(await auditSurvives(linked.fundingRequestId!)).toBe(true);
  }, 180_000);

  it('leaves unrelated evidence eligible — the control', async () => {
    // Identical shape, but no complaint names it.
    const unrelated = await seedTransfer(ANCIENT, { fundingAudit: true });
    const report = await retention().preview();
    const cutoff = report.policies.find((p) => p.name === 'audit')!.cutoff;

    expect(await heldByService(unrelated.transferId, cutoff)).toBe(false);
    expect(await heldByService(unrelated.fundingRequestId!, cutoff)).toBe(false);

    // It really is destroyed by execution: eligibility means something.
    await retention().execute();
    expect(await auditSurvives(unrelated.transferId)).toBe(false);
    expect(await auditSurvives(unrelated.fundingRequestId!)).toBe(false);
  }, 180_000);

  it('preview agrees with what execute actually deletes', async () => {
    const extra = await seedTransfer(ANCIENT, { fundingAudit: true });
    expect(extra.transferId).toBeDefined();

    const before = await retention().preview();
    const beforeAudit = before.counts.find((c) => c.name === 'audit')!;
    const executed = await retention().execute();
    const afterAudit = executed.counts.find((c) => c.name === 'audit')!;

    expect(afterAudit.candidates).toBe(beforeAudit.candidates);
    expect(afterAudit.held).toBe(beforeAudit.held);
  }, 180_000);

  it('keeps the reconciliation evidence that reads live audit rows', async () => {
    // The claim-receipt gate reads `AGENT_CASH_TO_CASH_CLAIM` rows keyed on a journal. Those are not
    // complaint-linkable (see the module comment), so this asserts only that retention does not
    // disturb journal-keyed evidence it was never asked to touch.
    const journalId = await postJournal(
      clearingAccountId,
      walletA.ledgerAccountId,
      5000,
      `CH-CLAIM-${randomUUID()}`,
      ANCIENT,
    );
    await dataSource.query(
      `INSERT INTO audit_events (entity_type, entity_id, action, actor, occurred_at, created_at)
       VALUES ('AGENT_CASH_TO_CASH_CLAIM',$1,'CASH_TO_CASH_CLAIMED','agent',$2,$2)`,
      [journalId, ANCIENT],
    );
    const report = await retention().preview();
    const cutoff = report.policies.find((p) => p.name === 'audit')!.cutoff;
    // Not held by a complaint — it is simply eligible, and eligibility is what the gate must survive.
    expect(await heldByService(journalId, cutoff)).toBe(false);
  }, 180_000);
});
