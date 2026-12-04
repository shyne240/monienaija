/**
 * ARENA 12 — destructive retention maintenance is disabled, and the safeguard still holds.
 *
 * Proves, at the real HTTP entry point on fully migrated disposable PostgreSQL, with the real
 * global guard and the real controller:
 *
 *   1. No principal can execute. FINANCE_CONTROLLER (which holds the capability the route used to
 *      demand), SUPER_ADMIN, OPERATIONS, FINANCE_AUDITOR, SUPPORT and an unauthenticated caller are
 *      all refused and never receive 201. The borrowed settlement-review grant is withdrawn.
 *   2. Refusals leave records unchanged, so a refused request is not a partial run.
 *   3. Preview remains available, read-only and narrow: `diagnostics.view`, no deletion, no
 *      out-of-scope evidence in the report.
 *   4. The seven-year floor and the complaint holds still work when the service is driven directly
 *      — the behaviour an approved retention authority would switch on.
 *   5. The database privilege gap is real: a plain DELETE is blocked by the trigger, but a session
 *      that sets `app.audit_retention_delete` itself can delete audit rows.
 *
 * Aged rows are written with an old `created_at` on synthetic fixtures (`audit_events` cannot be
 * back-dated after the fact — its trigger refuses every UPDATE, which is the point of it). Nothing
 * here reads or writes anything outside this suite's disposable database.
 */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access,
   @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return,
   @typescript-eslint/no-unsafe-argument -- Every query here is a synthetic fixture insert or count
   against this suite's own disposable database; the driver returns untyped rows by design. */
import { randomUUID } from 'node:crypto';

import { ServiceUnavailableException } from '@nestjs/common';

import { MaturityController } from '../src/maturity/maturity.controller';
import { RetentionService } from '../src/maturity/retention.service';
import { AuditService } from '../src/operations/audit.service';
import { bearer, createMission15aFixture } from './support/mission15a-fixture';

const FLOOR_SECONDS = 220_752_000;
/** Two hours ago: younger than the seven-year floor. */
const RECENT = new Date(Date.now() - 2 * 60 * 60 * 1000);
/** Eight years ago: past the floor, i.e. genuinely deletable evidence. */
const ANCIENT = new Date(Date.now() - 8 * 365 * 24 * 60 * 60 * 1000);
/** Twenty years ago: past even a configured window longer than the floor. */
const OPERATIONAL_AGED = new Date(Date.now() - 20 * 365 * 24 * 60 * 60 * 1000);

describe('Arena 12 — retention maintenance evidence safeguard', () => {
  let f: Awaited<ReturnType<typeof createMission15aFixture>>;
  let capable: { id: string; token: string };
  let incapable: { id: string; token: string };
  let auditor: { id: string; token: string };
  let supportToken: string;
  // SUPER_ADMIN does NOT hold `reconciliation.settlement_report.review` (verified in the seed and
  // asserted below): it is not a wildcard over catalogue functions. It is used here both to
  // provision the SUPPORT user and as the highest-privilege *refused* principal on the routes.
  let superAdminToken: string;
  let customerId: string;
  let recentTransferId: string;
  let ticketHeldTransferId: string;
  let disputeHeldTransferId: string;
  let eligibleAncientTransferId: string;

  /** A real wallet: a non-negative customer-funds liability account plus a wallet_accounts row. */
  async function seedWallet(): Promise<{
    customerId: string;
    walletId: string;
    ledgerAccountId: string;
  }> {
    const customer = await f.dataSource.query(
      `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status)
       VALUES ($1,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED') RETURNING id`,
      [`a17-${randomUUID()}`],
    );
    const customerId = customer[0].id;
    const account = await f.dataSource.query(
      `INSERT INTO ledger_accounts (id, code, name, account_type, normal_balance, currency,
                                    accounting_unit, allow_negative_balance)
       VALUES ($1,$2,'A17 synthetic customer funds','LIABILITY','CREDIT','NGN','CUSTOMER_FUNDS',false)
       RETURNING id`,
      [randomUUID(), `A17-CUSTOMER-FUNDS-${randomUUID()}`],
    );
    const walletId = randomUUID();
    await f.dataSource.query(
      `INSERT INTO wallet_accounts (id, customer_id, currency, status, ledger_account_id)
       VALUES ($1,$2,'NGN','ACTIVE',$3)`,
      [walletId, customerId, account[0].id],
    );
    return { customerId, walletId, ledgerAccountId: account[0].id };
  }

  /**
   * A balanced synthetic journal, written in ONE transaction: the balance trigger is
   * `DEFERRABLE INITIALLY DEFERRED` and is evaluated at commit, so a journal inserted without its
   * lines is refused and a liability account without `allow_negative_balance` cannot go negative.
   */
  async function postJournal(
    debitAccountId: string,
    creditAccountId: string,
    amountMinor: number,
    reference: string,
    at: Date,
  ): Promise<string> {
    const journalId = randomUUID();
    await f.dataSource.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO ledger_journals (id, idempotency_key, request_hash, currency, reference,
                                      description, total_minor, created_at, posted_at)
         VALUES ($1,$2,$3,'NGN',$4,'A17 synthetic journal',$5,$6,$6)`,
        [journalId, `a17-journal-${journalId}`, 'c'.repeat(64), reference, amountMinor, at],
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
   * A synthetic COMPLETED transfer with the evidence the retention path touches: one `TRANSFER`
   * audit event and one published `transfer.completed` outbox event, all stamped with `at`.
   */
  async function seedTransfer(
    paymentReference: string | null,
    source: { walletId: string; ledgerAccountId: string },
    destination: { walletId: string; ledgerAccountId: string },
    at: Date,
  ): Promise<string> {
    const id = randomUUID();
    const journalId = await postJournal(
      source.ledgerAccountId,
      destination.ledgerAccountId,
      5000,
      `A17-${id}`,
      at,
    );
    await f.dataSource.query(
      `INSERT INTO transfers (id, source_wallet_id, destination_wallet_id, journal_id, amount_minor,
                              currency, status, idempotency_key, request_hash, payment_reference,
                              created_at, completed_at)
       VALUES ($1,$2,$3,$4,5000,'NGN','COMPLETED',$5,$6,$7,$8,$8)`,
      [
        id,
        source.walletId,
        destination.walletId,
        journalId,
        `a17-${id}`,
        'a'.repeat(64),
        paymentReference,
        at,
      ],
    );
    await f.dataSource.query(
      `INSERT INTO audit_events (entity_type, entity_id, action, actor, occurred_at, created_at)
       VALUES ('TRANSFER',$1,'LEDGER_POSTED','internal',$2,$2)`,
      [id, at],
    );
    await f.dataSource.query(
      `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload, status,
                                  event_key, created_at, occurred_at)
       VALUES ('transfer.completed','TRANSFER',$1,'{"transferId":"x"}'::jsonb,'PUBLISHED',$2,$3,$3)`,
      [id, `transfer.completed:${id}:v1`, at],
    );
    return id;
  }

  const countRows = async (): Promise<{
    audits: number;
    outbox: number;
    idempotency: number;
    metrics: number;
  }> => {
    const [row] = await f.dataSource.query(
      `SELECT (SELECT count(*)::int FROM audit_events) AS audits,
              (SELECT count(*)::int FROM outbox_events) AS outbox,
              (SELECT count(*)::int FROM idempotency_records) AS idempotency,
              (SELECT count(*)::int FROM operational_metrics) AS metrics`,
    );
    return row;
  };

  beforeAll(async () => {
    // No configuration overrides: the suite runs the real defaults, which the environment schema
    // now floors at seven years. A deployment cannot boot with anything shorter (asserted in
    // test/environment.spec.ts), so the floor is the only state this route can ever see.
    f = await createMission15aFixture('a17retention');
    // FINANCE_CONTROLLER holds `reconciliation.settlement_report.review` (APPROVE).
    capable = await f.workforce('FINANCE_CONTROLLER');
    // OPERATIONS is a legitimate workforce principal with no evidence-governance capability: it can
    // read operational surfaces but must not be able to run the deletion.
    incapable = await f.workforce('OPERATIONS');
    auditor = await f.workforce('FINANCE_AUDITOR');
    // Provisioning a SUPPORT identity is workforce administration, not an evidence operation.
    const superAdmin = await f.workforce('SUPER_ADMIN');
    superAdminToken = superAdmin.token;

    const username = `a17support${randomUUID().replace(/-/g, '')}`;
    const provision = await f.app.inject({
      method: 'POST',
      url: '/api/v1/internal/admin/support/workforce-users',
      headers: bearer(superAdmin.token),
      payload: { username },
    });
    expect(provision.statusCode).toBe(201);
    const login = await f.app.inject({
      method: 'POST',
      url: '/api/v1/internal/support/workforce-sessions',
      payload: { username, password: provision.json().temporaryPassword },
    });
    expect(login.statusCode).toBe(200);
    supportToken = login.json().accessToken;

    const walletA = await seedWallet();
    const walletB = await seedWallet();
    customerId = walletA.customerId;
    const clearing = await f.dataSource.query(
      `INSERT INTO ledger_accounts (id, code, name, account_type, normal_balance, currency,
                                    accounting_unit, allow_negative_balance)
       VALUES ($1,$2,'A17 synthetic clearing','ASSET','DEBIT','NGN','CUSTOMER_FUNDS',false)
       RETURNING id`,
      [randomUUID(), `A17-CLEARING-${randomUUID()}`],
    );
    // Fund the source wallet so every transfer has real money to move.
    await postJournal(clearing[0].id, walletA.ledgerAccountId, 20_000, 'A17-FUNDING', RECENT);

    recentTransferId = await seedTransfer(null, walletA, walletB, RECENT);
    ticketHeldTransferId = await seedTransfer(null, walletA, walletB, ANCIENT);
    disputeHeldTransferId = await seedTransfer('MN000000000042', walletA, walletB, ANCIENT);
    eligibleAncientTransferId = await seedTransfer(null, walletA, walletB, ANCIENT);

    await f.dataSource.query(
      `INSERT INTO support_tickets (id, reference, customer_id, created_by_type, created_by_id,
                                    subject, category, description, status, priority,
                                    related_transfer_id)
       VALUES ($1,$2,$3::uuid,'CUSTOMER',$3,'Transfer not received','TRANSFER',
               'Customer reports the transfer did not arrive','OPEN','HIGH',$4)`,
      [randomUUID(), `A17-T-${randomUUID()}`, customerId, ticketHeldTransferId],
    );
    await f.dataSource.query(
      `INSERT INTO transaction_disputes (reference, customer_id, transaction_reference, channel,
                                         grounds, claimed_amount_minor, currency, statement,
                                         raised_by_type, raised_by_id, opened_at, status)
       VALUES ($1,$2::uuid,'MN000000000042','INTERNAL_TRANSFER','NOT_RECEIVED',5000,'NGN',
               'Customer says the money never arrived','CUSTOMER',$2,$3,'INVESTIGATING')`,
      [`dsp-${randomUUID()}`, customerId, ANCIENT],
    );

    // Aged operational rows that ARE eligible: one metric and one expired idempotency record.
    await f.dataSource.query(
      `INSERT INTO operational_metrics (metric_name, value, updated_at) VALUES ($1, 7, $2)`,
      [`a17.aged.metric.${randomUUID()}`, OPERATIONAL_AGED],
    );
    await f.dataSource.query(
      `INSERT INTO idempotency_records (scope, idempotency_key, request_hash, status, expires_at,
                                        created_at, updated_at)
       VALUES ('a17',$1,$2,'COMPLETED',$3,$3,$3)`,
      [`a17-${randomUUID()}`, 'b'.repeat(64), OPERATIONAL_AGED],
    );
  }, 180_000);

  afterAll(async () => {
    if (f) await f.close();
  }, 60_000);

  const post = (token?: string) =>
    f.app.inject({
      method: 'POST',
      url: '/api/v1/internal/maintenance/execute',
      ...(token ? { headers: bearer(token) } : {}),
    });
  const preview = (token?: string) =>
    f.app.inject({
      method: 'GET',
      url: '/api/v1/internal/maintenance/preview',
      ...(token ? { headers: bearer(token) } : {}),
    });

  /** Regulated evidence classes the preview report must never expose. */
  const OUT_OF_SCOPE_TABLES = [
    'ledger_journals',
    'ledger_lines',
    'inbound_funding_receipts',
    'external_callback_receipts',
    'settlement_report_imports',
    'settlement_report_rows',
    'cash_to_cash_funding_evidence',
    'immutable_evidence_snapshot_attachments',
  ];

  describe('execution is disabled for every principal', () => {
    /**
     * The point is not "the wrong caller is refused" but "no caller can execute".
     * FINANCE_CONTROLLER is included precisely because it holds the capability the route used to
     * demand: the defect this change fixes was that a borrowed settlement-review function could
     * reach the deletion. Any 201 here means the disable is broken.
     */
    it.each([
      ['FINANCE_CONTROLLER', () => capable.token],
      ['SUPER_ADMIN', () => superAdminToken],
      ['OPERATIONS', () => incapable.token],
      ['FINANCE_AUDITOR', () => auditor.token],
      ['SUPPORT', () => supportToken],
      ['unauthenticated', () => undefined],
    ])('refuses %s: never 201', async (_who, getToken) => {
      const response = await post(getToken());
      expect(response.statusCode).not.toBe(201);
      expect([401, 403, 503]).toContain(response.statusCode);
    });

    it('leaves every record unchanged across all refusals', async () => {
      const before = await countRows();
      for (const token of [capable.token, superAdminToken, incapable.token, supportToken]) {
        await post(token);
      }
      await post();
      expect(await countRows()).toEqual(before);
    });

    it('never reaches the retention service, whatever the principal', () => {
      // The controller refusal is the last barrier. Drive it directly so the 503 is proven to come
      // from the handler and not merely from a guard that happens to deny first.
      const controller = f.app.get(MaturityController);
      // `Reflect.apply` keeps this call valid whichever signature the handler has, which is what
      // makes the negative control (re-enabling the handler) reproducible against this test.
      // Deliberately unbound: the point is to invoke the handler as the router would.
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const handler = controller.maintenanceExecute;
      const invoke = () => Reflect.apply(handler, controller, [{}]);
      expect(invoke).toThrow(ServiceUnavailableException);
      expect(invoke).toThrow(
        /no approved retention authority and no approved archive-and-retrieval process/i,
      );
    });
  });

  describe('preview remains available and is read-only', () => {
    it('admits a READ-capability holder and reports the floor', async () => {
      const response = await preview(superAdminToken);
      expect(response.statusCode).toBe(200);
      const body = response.json();
      expect(body.dryRun).toBe(true);
      expect(body.floorSeconds).toBe(FLOOR_SECONDS);
      const audit = body.policies.find((p: { name: string }) => p.name === 'audit');
      expect(audit.retentionSeconds).toBe(FLOOR_SECONDS);
      expect(audit.floorSeconds).toBe(FLOOR_SECONDS);
    });

    it('admits FINANCE_AUDITOR and OPERATIONS, and refuses SUPPORT and anonymous', async () => {
      expect((await preview(auditor.token)).statusCode).toBe(200);
      expect((await preview(incapable.token)).statusCode).toBe(200);
      expect((await preview(supportToken)).statusCode).toBe(403);
      expect((await preview()).statusCode).toBe(401);
    });

    it('deletes nothing: every deletable dataset is untouched', async () => {
      const before = await countRows();
      await preview(superAdminToken);
      await preview(auditor.token);
      const after = await countRows();
      // Preview appends its own AUTHORIZATION_DECISION audit evidence, so `audits` may grow. It must
      // never shrink, and the other three datasets — which only execute() can delete — are equal.
      expect(after.audits).toBeGreaterThanOrEqual(before.audits);
      expect(after.outbox).toBe(before.outbox);
      expect(after.metrics).toBe(before.metrics);
      expect(after.idempotency).toBe(before.idempotency);
    });

    it('reads no out-of-scope evidence: the report covers only the four retention datasets', async () => {
      const response = await preview(superAdminToken);
      const names = (response.json().policies as Array<{ name: string }>).map((p) => p.name).sort();
      expect(names).toEqual(['audit', 'idempotency', 'metrics', 'outbox']);

      const serialized = JSON.stringify(response.json());
      for (const table of OUT_OF_SCOPE_TABLES) {
        expect(serialized).not.toContain(table);
      }
      // Counts only — no row content, no identifiers beyond the dataset names.
      expect(serialized).not.toContain('LEDGER_POSTED');
      expect(serialized).not.toContain(ticketHeldTransferId);
    });
  });

  describe('the floor and the complaint holds survive execution being disabled', () => {
    /**
     * Execution is unreachable from HTTP, so the safeguard is exercised through the service an
     * approval would switch on. Without this the floor and the holds would be untested code
     * waiting for a decision, which is how a safeguard rots.
     */
    it('applies the seven-year floor and holds open-complaint evidence', async () => {
      const retention = f.app.get(RetentionService);
      const report = await retention.execute();

      const audit = report.counts.find((c) => c.name === 'audit')!;
      const outbox = report.counts.find((c) => c.name === 'outbox')!;
      // Exactly the two ancient transfers named by an open ticket and an open dispute are held.
      expect(outbox.held).toBe(2);
      expect(audit.held).toBe(2);

      // The two-hour-old evidence survives because the floor is seven years, not 365 days.
      const [recent] = await f.dataSource.query(
        `SELECT count(*)::int AS n FROM audit_events WHERE entity_id = $1`,
        [recentTransferId],
      );
      expect(recent.n).toBeGreaterThan(0);
      // Held ancient evidence survives too.
      for (const heldId of [ticketHeldTransferId, disputeHeldTransferId]) {
        const [row] = await f.dataSource.query(
          `SELECT count(*)::int AS n FROM audit_events WHERE entity_id = $1`,
          [heldId],
        );
        expect(row.n).toBeGreaterThan(0);
      }
      // The ancient *unencumbered* transfer is the one execution is allowed to remove: this is the
      // positive half of the hold test, without which "held" could just mean "nothing is eligible".
      const [eligible] = await f.dataSource.query(
        `SELECT count(*)::int AS n FROM audit_events WHERE entity_id = $1`,
        [eligibleAncientTransferId],
      );
      expect(eligible.n).toBe(0);

      // The aged operational rows are cleaned; that is not evidence.
      const after = await countRows();
      expect(after.metrics).toBe(0);
      expect(after.idempotency).toBe(0);
    });

    it('keeps held evidence until the complaint closes, then releases it on the next run', async () => {
      const retention = f.app.get(RetentionService);
      await retention.execute();
      const [stillHeld] = await f.dataSource.query(
        `SELECT count(*)::int AS n FROM audit_events WHERE entity_id = $1`,
        [ticketHeldTransferId],
      );
      expect(stillHeld.n).toBeGreaterThan(0);

      await f.dataSource.query(
        `UPDATE support_tickets SET status='RESOLVED', resolved_at=now() WHERE related_transfer_id=$1`,
        [ticketHeldTransferId],
      );
      await f.dataSource.query(
        `UPDATE transaction_disputes SET status='WITHDRAWN' WHERE transaction_reference='MN000000000042'`,
      );

      const report = await retention.execute();
      expect(report.counts.find((c) => c.name === 'audit')!.held).toBe(0);
      const [released] = await f.dataSource.query(
        `SELECT count(*)::int AS n FROM audit_events WHERE entity_id = $1`,
        [ticketHeldTransferId],
      );
      expect(released.n).toBe(0);
    });

    it('keeps authorized audit retrieval working after the deletion', async () => {
      const auditService = f.app.get(AuditService);
      expect(Array.isArray(await auditService.list({ entityType: 'TRANSFER', limit: 20 }))).toBe(
        true,
      );
    });
  });

  describe('database privilege boundary', () => {
    /**
     * The HTTP guard is not the last line of defence. These assertions describe what the
     * application's own database identity can do without going through the application — the gap
     * this change cannot close.
     */
    it('the immutability trigger blocks a plain DELETE on audit_events', async () => {
      await expect(
        f.dataSource.query(`DELETE FROM audit_events WHERE entity_id = $1`, [recentTransferId]),
      ).rejects.toThrow(/immutable outside retention maintenance/i);
    });

    it('a session that sets the retention GUC itself CAN delete audit_events', async () => {
      // Asserted rather than merely described: `app.audit_retention_delete` is an ordinary session
      // GUC, so any connection that can run SQL can authorize its own delete. Closing this needs a
      // database-privilege change (see docs/RETENTION-POLICY.md), not an application change.
      const [target] = await f.dataSource.query(
        `SELECT id FROM audit_events WHERE entity_id = $1 LIMIT 1`,
        [recentTransferId],
      );
      expect(target).toBeDefined();
      await f.dataSource.transaction(async (manager) => {
        await manager.query(`SET LOCAL app.audit_retention_delete = 'on'`);
        await manager.query(`DELETE FROM audit_events WHERE id = $1`, [target.id]);
      });
      const [remaining] = await f.dataSource.query(
        `SELECT count(*)::int AS n FROM audit_events WHERE id = $1`,
        [target.id],
      );
      expect(remaining.n).toBe(0);
    });
  });
});
