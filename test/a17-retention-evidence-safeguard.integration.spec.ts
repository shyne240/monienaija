/**
 * ARENA 12 — retention maintenance cannot delete evidence that is still needed.
 *
 * Proves, at the real HTTP entry point (`POST/GET /api/v1/internal/maintenance/*`) on fully
 * migrated disposable PostgreSQL, with the real global guard and the real controller gate:
 *
 *   1. the execution route is REFUSED (403) to an authenticated workforce principal that does not
 *      hold `reconciliation.settlement_report.review`, and to a SUPPORT principal; before this
 *      task it had no check beyond a valid session;
 *   2. with that capability, evidence younger than seven years survives — the effective retention
 *      is the floor, not the configured default that used to be 365/30 days; aged-out operational
 *      metrics and idempotency records are still cleaned;
 *   3. a transfer named by an OPEN support ticket, and a transfer named by an OPEN dispute through
 *      its `MN…` payment reference, keep their audit and outbox evidence even though the rows are
 *      past the cutoff — and releasing the complaint makes them eligible on the next run;
 *   4. `GET /internal/maintenance/preview` reports the same decision the execution makes: held rows
 *      are counted as held, never as candidates;
 *   5. the maintenance run's own authorization decision survives, i.e. authorized retrieval still
 *      works after the deletion.
 *
 * Aged rows are produced by writing the evidence with an old `created_at` on synthetic fixtures
 * (`audit_events` cannot be back-dated after the fact — its trigger refuses every UPDATE, which is
 * the point of it). Nothing here reads or writes anything outside this suite's disposable database.
 */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access,
   @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return,
   @typescript-eslint/no-unsafe-argument -- Every query here is a synthetic fixture insert or count
   against this suite's own disposable database; the driver returns untyped rows by design. */
import { randomUUID } from 'node:crypto';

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

  it('refuses the destructive route to an authenticated workforce principal without the capability', async () => {
    const response = await post(incapable.token);
    expect(response.statusCode).toBe(403);
    expect(response.json().message).toMatch(/Authorization denied/);
    // The denial itself is recorded: the refusal is evidence, not a silent no-op.
    const [denials] = await f.dataSource.query(
      `SELECT count(*)::int AS n FROM audit_events
        WHERE entity_type = 'AUTHORIZATION_DECISION'
          AND action = 'DENIED'
          AND new_values->>'resourceType' = 'internal-maintenance-execute'`,
    );
    expect(denials.n).toBeGreaterThan(0);
  });

  it('refuses the destructive route to SUPPORT, to a read-only auditor, and to no caller at all', async () => {
    expect((await post(supportToken)).statusCode).toBe(403);
    // FINANCE_AUDITOR is OPERATOR-typed (so it passes the principal-type gate) but is `read_only`,
    // so the guard's read-only boundary refuses the unsafe method.
    expect((await post(auditor.token)).statusCode).toBe(403);
    expect((await post()).statusCode).toBe(401);
    expect((await preview(supportToken)).statusCode).toBe(403);
  });

  it('reports the floor and holds in preview without deleting anything', async () => {
    const before = await countRows();
    const response = await preview(capable.token);
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.dryRun).toBe(true);
    expect(body.floorSeconds).toBe(FLOOR_SECONDS);
    for (const name of ['audit', 'outbox']) {
      const policy = body.policies.find((p: { name: string }) => p.name === name);
      expect(policy.retentionSeconds).toBe(FLOOR_SECONDS);
      expect(policy.floorSeconds).toBe(FLOOR_SECONDS);
      // The default now equals the floor, so nothing was overridden: the honest report says the
      // applied window is the floor without claiming configuration was corrected.
      expect(policy.floorApplied).toBe(false);
    }
    // Operational datasets keep their own windows and declare no floor.
    for (const name of ['metrics', 'idempotency']) {
      const policy = body.policies.find((p: { name: string }) => p.name === name);
      expect(policy.floorSeconds).toBeNull();
      expect(policy.floorApplied).toBe(false);
    }
    // A preview deletes nothing. It does append its own AUTHORIZATION_DECISION audit row, which is
    // the point: the read of a destructive capability is itself recorded.
    const after = await countRows();
    expect(after.outbox).toBe(before.outbox);
    expect(after.idempotency).toBe(before.idempotency);
    expect(after.metrics).toBe(before.metrics);
    expect(after.audits).toBeGreaterThanOrEqual(before.audits);
  });

  it('previews held and eligible evidence separately, so "nothing deleted" is never "nothing to delete"', async () => {
    const response = await preview(capable.token);
    expect(response.statusCode).toBe(200);
    const counts = response.json().counts;
    const outbox = counts.find((c: { name: string }) => c.name === 'outbox');
    const audit = counts.find((c: { name: string }) => c.name === 'audit');
    // Four transfers: the recent one is inside the floor (not a candidate), three are ancient; of
    // those, two are named by an unresolved complaint/dispute and one is unencumbered.
    expect(outbox.held).toBe(2);
    expect(outbox.candidates).toBe(1);
    expect(audit.held).toBe(2);
    expect(audit.candidates).toBe(1);
  });

  it('deletes only what is eligible: aged operational rows and unencumbered ancient evidence', async () => {
    const before = await countRows();
    const response = await post(capable.token);
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body.dryRun).toBe(false);
    expect(body.floorSeconds).toBe(FLOOR_SECONDS);

    const after = await countRows();
    // Operational, non-evidence data ages out.
    expect(after.idempotency).toBe(before.idempotency - 1);
    expect(after.metrics).toBe(before.metrics - 1);

    // The recent transfer's evidence is retained: the cutoff is seven years back, not one.
    const [recent] = await f.dataSource.query(
      `SELECT (SELECT count(*)::int FROM outbox_events WHERE aggregate_id = $1) AS outbox,
              (SELECT count(*)::int FROM audit_events WHERE entity_id = $1) AS audits`,
      [recentTransferId],
    );
    expect(recent.outbox).toBe(1);
    expect(recent.audits).toBeGreaterThan(0);

    // Of the three ancient transfers, only the unencumbered one lost its evidence.
    const remaining = await f.dataSource.query(
      `SELECT DISTINCT aggregate_id::text AS id FROM outbox_events WHERE aggregate_id = ANY($1::uuid[])`,
      [[ticketHeldTransferId, disputeHeldTransferId, eligibleAncientTransferId]],
    );
    expect(remaining.map((row: { id: string }) => row.id).sort()).toEqual(
      [ticketHeldTransferId, disputeHeldTransferId].sort(),
    );
    const auditRemaining = await f.dataSource.query(
      `SELECT DISTINCT entity_id::text AS id FROM audit_events WHERE entity_id = ANY($1::uuid[])`,
      [[ticketHeldTransferId, disputeHeldTransferId, eligibleAncientTransferId]],
    );
    const auditIds = auditRemaining.map((row: { id: string }) => row.id);
    expect(auditIds).toContain(ticketHeldTransferId);
    expect(auditIds).toContain(disputeHeldTransferId);
    expect(auditIds).not.toContain(eligibleAncientTransferId);
  });

  it('releases a held record only when the complaint is resolved, and only on the next run', async () => {
    await f.dataSource.query(
      `UPDATE support_tickets SET status = 'RESOLVED', resolved_at = now()
        WHERE related_transfer_id = $1`,
      [ticketHeldTransferId],
    );
    await f.dataSource.query(
      `UPDATE transaction_disputes SET status = 'WITHDRAWN', outcome = 'WITHDRAWN',
              awarded_amount_minor = 0, decided_by = 'a17-test', decided_at = now(),
              decision_rationale = 'Customer withdrew the claim'
        WHERE transaction_reference = 'MN000000000042'`,
    );

    const released = await preview(capable.token);
    const outbox = released.json().counts.find((c: { name: string }) => c.name === 'outbox');
    expect(outbox.held).toBe(0);
    expect(outbox.candidates).toBe(2);
    // A preview releases nothing; the evidence is still there.
    const [stillThere] = await f.dataSource.query(
      `SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id = ANY($1::uuid[])`,
      [[ticketHeldTransferId, disputeHeldTransferId]],
    );
    expect(stillThere.n).toBe(2);

    const execution = await post(capable.token);
    expect(execution.statusCode).toBe(201);
    const [afterRun] = await f.dataSource.query(
      `SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id = ANY($1::uuid[])`,
      [[ticketHeldTransferId, disputeHeldTransferId]],
    );
    expect(afterRun.n).toBe(0);
  });

  it('keeps authorized audit retrieval working after the deletion', async () => {
    const auditService = f.moduleRef.get(AuditService);
    const rows = await auditService.list({ entityType: 'TRANSFER', limit: 50 });
    expect(rows.length).toBeGreaterThan(0);
    // Every maintenance decision is readable through the same surface.
    const decisions = await f.dataSource.query(
      `SELECT count(*)::int AS n FROM audit_events
        WHERE entity_type = 'AUTHORIZATION_DECISION'
          AND new_values->>'resourceType' LIKE 'internal-maintenance-%'`,
    );
    expect(decisions[0].n).toBeGreaterThan(0);
  });

  /**
   * The permitted side of the gate, and the exclusivity of the permission.
   *
   * A refusal test alone cannot distinguish "the capability is required" from "the route refuses
   * everyone", so the holder is exercised on both routes. The negative half of this test is the
   * more important one: SUPER_ADMIN is *refused*, because SUPER_ADMIN is not a wildcard over
   * catalogue functions and does not hold `reconciliation.settlement_report.review`. That makes
   * FINANCE_CONTROLLER the only seeded role able to run retention maintenance, which is recorded
   * as an open policy decision in `RETENTION_MAINTENANCE_CAPABILITY` and
   * `docs/RETENTION-POLICY.md` rather than papered over here.
   */
  it('admits FINANCE_CONTROLLER to both routes, and refuses SUPER_ADMIN the same routes', async () => {
    const admittedPreview = await preview(capable.token);
    expect([admittedPreview.statusCode, admittedPreview.json().message ?? 'ok']).toEqual([
      200,
      'ok',
    ]);
    const admittedExecute = await post(capable.token);
    expect([admittedExecute.statusCode, admittedExecute.json().message ?? 'ok']).toEqual([
      201,
      'ok',
    ]);

    // SUPER_ADMIN: authenticated, MFA'd, OPERATOR-typed — but holds no settlement-review function.
    const deniedPreview = await preview(superAdminToken);
    expect(deniedPreview.statusCode).toBe(403);
    expect(deniedPreview.json().message).toMatch(/FUNCTION_MISSING/);
    const deniedExecute = await post(superAdminToken);
    expect(deniedExecute.statusCode).toBe(403);
    expect(deniedExecute.json().message).toMatch(/FUNCTION_MISSING/);
  });
});
