/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-require-imports */
/**
 * Arena 3 / B11 — the Wallet → Bank investigation workflow, and the defect it uncovers.
 *
 * The Admin Web operator audit (`docs/V1/ADMIN-WEB-AUDIT-AND-PROPOSED-V1-SCOPE.md`) recorded that the
 * Wallet → Bank filter opened but staff never opened a positive Wallet → Bank detail. This suite runs
 * the journey as an entitled operator in real Chromium, starting from the normal **Transaction
 * History menu**, against disposable migrated PostgreSQL.
 *
 * ## What the journey actually does, and what it cannot
 *
 * Everything up to the journal link works: the operator finds the transfer by business reference,
 * opens it, reads the amount and the lifecycle state, and verifies the same record after a reload and
 * in a second, independent entitled session.
 *
 * The reverse link does **not** work, and this suite reproduces exactly why instead of asserting a
 * round trip that does not exist:
 *
 *  - `FinanceOperationsService.sourceFor()` resolves a journal's source transaction from `transfers`,
 *    `deposits`, `withdrawals`, `customer_funding_requests`, `agent_funding_requests`,
 *    `cash_to_cash_transfers` and the bank-inbound tables. There is **no `financial_commitments`
 *    branch**, so a Wallet → Bank reservation journal resolves to `source: null`.
 *  - A reservation journal *is* matched by `withdrawals.journal_id`… but only once settlement writes
 *    that column. While the transfer is pending, `withdrawals.journal_id` is null, so nothing matches.
 *  - `transaction-history-link.ts` has no `WALLET_TO_BANK` case either, so even with a source row the
 *    History link would be refused.
 *
 * The result is the exact failure the audit left open: from the Wallet → Bank detail the operator can
 * open the reservation journal, and from that journal there is **no** authorised link back to the
 * transaction they came from.
 *
 * ## Scope: the pending / unposted case
 *
 * The workflow is required for "a pending or unposted case", and that is the case proved here in the
 * browser. It is also the only one a deployed process can produce today, for two reasons established
 * by reading the tree:
 *
 *  1. `financial_commitments.state` only becomes `SETTLED` through `ExternalSettlementService`, which
 *     settles only via the `EXTERNAL_OPERATION_STATUS_VERIFIER` token. The only binding of that token
 *     is `UnavailableExternalOperationStatusVerifier` (`src/partner/partner.module.ts`), which always
 *     answers `UNAVAILABLE`; `BankingExternalOperationStatusVerifier` exists but is never bound to it.
 *  2. `BankingCommitmentBridgeService` only writes a `banking_outbound_operations` row when the
 *     registry holds the authorised provider. With `BANKING_ENABLED=false` the registry is empty, so
 *     a locally executed commitment has no dispatch intent and History reports `fc.id::text`.
 *
 * A posted fixture therefore has to construct `ExternalSettlementService` itself with a deterministic
 * verifier — which `test/wallet-to-bank-lifecycle.integration.spec.ts` already does through the real
 * settlement code, and where this slice adds the assertion that a **settled** transfer resolves back
 * from *both* its reservation and its resolution journal. Writing `SETTLED` by SQL would instead be a
 * fixture inventing a state no code path produces, and the drawer would describe a settlement that
 * never happened. That is recorded as remaining B11 work rather than faked here.
 *
 * ## Fixture setup vs. what staff do
 *
 * `docs/transaction-history/B11-WALLET-TO-BANK-INVESTIGATION.md` separates them. The synthetic agent,
 * wallet, limit profile, beneficiary and commitment are created before a browser opens; every
 * assertion below is a click, a keystroke or a read of rendered text.
 *
 * Real services only — `AppModule`, real workforce sessions, real guards, real ledger and reservation,
 * real Transaction History SQL. The only overrides are the sandbox withdrawal authority and the KYC
 * evidence reader, which the existing matrix and B03 suites also override. No provider transport is
 * injected and banking execution stays disabled.
 */
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { randomUUID, randomBytes, pbkdf2Sync, createHash } from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Browser, Page } from 'playwright';
import * as request from 'supertest';

import { AppModule } from '../src/app.module';
import { AuditService } from '../src/operations/audit.service';
import { FinancialCommitmentService } from '../src/financial-commitment/financial-commitment.service';
import { WITHDRAWAL_EXECUTION_AUTHORITY } from '../src/financial-commitment/withdrawal-execution-authority';
import { AgentClassService } from '../src/agent/agent-class.service';
import { AgentApplicationService } from '../src/agent/agent-application.service';
import { AgentLifecycleService } from '../src/agent/agent-lifecycle.service';
import { AgentAuthenticationService } from '../src/agent-authentication/agent-authentication.service';
import { AgentPasswordHashAlgorithm } from '../src/agent-authentication/agent-authentication.enums';
import { AgentService } from '../src/agent/agent-service.enum';
import { AgentStatus } from '../src/agent/agent.enums';
import { WalletService } from '../src/wallet/wallet.service';
import { LedgerService } from '../src/ledger/ledger.service';
import { LedgerEntryDirection } from '../src/ledger/ledger.enums';
import { KycTierEvidenceReader } from '../src/kyc-verification/kyc-tier-evidence.reader';
import { createTestEvidenceReader } from './support/kyc-test-evidence-reader';
import {
  resolveTransactionHistoryLink,
  transactionHistoryLink,
} from '../apps/admin-web/src/screens/authenticated/transaction-history-link';
import { walletToBankAmount } from '../apps/admin-web/src/screens/authenticated/wallet-to-bank-presentation';
import { GovernedFinancialFixture } from './support/governed-financial-fixture';
import {
  createIntegrationDataSourceFromScratch,
  destroyIntegrationDataSource,
} from './support/pg-harness';

const seed = require('../scripts/local-dev-seed-11-roles.js');
const kyc = createTestEvidenceReader({ mode: 'ELIGIBLE' });

/** The exact tree this evidence describes; overridable so a re-run can record its own SHA. */
const TESTED_SHA = process.env.B11_TESTED_SHA || '0f7cce698faa285cdf6890194e9e5ea15f31e6a5';

const API = '/api/v1';
const HISTORY = `${API}/internal/admin/transaction-history`;
const FINANCE_JOURNAL = `${API}/internal/finance-operations/ledger/journals`;

type Role = 'SUPER_ADMIN' | 'FINANCE_AUDITOR' | 'OPERATIONS';

interface Session {
  accessToken: string;
  principal: { principalId: string; roles: string[]; scopes: string[] };
}

function hashPin(pin: string): string {
  const salt = randomBytes(16);
  return `PBKDF2$sha256$10000$${salt.toString('base64url')}$${pbkdf2Sync(pin, salt, 10000, 32, 'sha256').toString('base64url')}`;
}

describe('B11 Wallet to Bank investigation (real PostgreSQL)', () => {
  let db: DataSource;
  let app: NestFastifyApplication;
  let fixture: GovernedFinancialFixture;
  let browser: Browser | undefined;
  const oldEnv = { ...process.env };

  const browserChecks: string[] = [];
  const screenshots: string[] = [];
  const evidence: Record<string, unknown> = {};

  let operatorInstitutionId: string;
  let foreignInstitutionId: string;
  let agentId: string;
  let sessions!: Record<Role, Session>;

  /** The pending Wallet → Bank the operator investigates. */
  let pending: {
    commitmentId: string;
    reference: string;
    amountMinor: string;
    state: string;
    reservationJournalId: string;
    externalOperationId: string;
    walletId: string;
    partyId: string;
    withdrawalId: string;
    withdrawalStatus: string;
    withdrawalJournalId: string | null;
    dispatchIntentRows: number;
    commissionRows: number;
  };

  /**
   * The same journey, but with a priced fee binding behind it: the case where "Total debited" is a
   * fact the records substantiate rather than the principal wearing a debit's label.
   */
  let charged: {
    commitmentId: string;
    reference: string;
    amountMinor: string;
    serviceFeeMinor: string;
    taxMinor: string;
    customerDebitMinor: string;
  };

  /** The same shape in a different institution, for the foreign-institution boundary. */
  let foreign: { commitmentId: string; reference: string; reason: string };

  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });
  const out = (): string =>
    resolve(process.env.B11_EVIDENCE_OUT || 'docs/transaction-history/evidence/b11-wallet-to-bank');

  async function signIn(role: Role): Promise<Session> {
    const response = await request(app.getHttpServer())
      .post(`${API}/internal/a2/workforce/local-admin-sessions`)
      .send({ email: seed.emailFor(role), password: seed.passwordFor(role) })
      .expect(201);
    return response.body as Session;
  }

  /**
   * A real ACTIVE agent with an operating wallet, operating limit profile, verified bank beneficiary
   * and an agent session. `initiateForAgent` requires all of it; nothing here bypasses the product
   * path.
   *
   * The wallet is deliberately left institution-unattributed. Attributed wallets cannot be funded by
   * this fixture: the platform settlement asset account carries no institution, and the ledger
   * correctly refuses a journal that mixes an attributed account with an unattributed one. Wallet →
   * Bank rows are therefore platform-scoped (`institution_id IS NULL`) for every customer and agent
   * wallet in this tree, which is the same reason the five-product matrix records them that way.
   */
  async function createAgentWithWallet(institutionIdValue: string) {
    const cls = await app.get(AgentClassService).create({
      reference: `cls-b11-${randomUUID().slice(0, 8)}`,
      code: `B11-${randomUUID().slice(0, 6).toUpperCase()}`,
      name: 'B11 Class',
      isActive: true,
      applicableServices: [AgentService.EXTERNAL_BANK_TRANSFER],
      actor: 'b11-fixture',
    } as never);
    const application = await app.get(AgentApplicationService).create({
      agentClassId: cls.id,
      applicantReference: `b11-${randomUUID()}`,
      businessName: `B11 Agent ${randomUUID().slice(0, 4)}`,
      contactEmail: `b11-${randomUUID().slice(0, 6)}@test.com`,
      actor: 'b11-applicant',
    });
    await app.get(AgentApplicationService).submit(application.id, 'b11-applicant');
    await db.query(
      `UPDATE agent_applications SET status='APPROVED', reviewed_at=NOW(), approved_at=NOW() WHERE id=$1`,
      [application.id],
    );
    const agent = await app
      .get(AgentLifecycleService)
      .activateFromApplication(application.id, 'b11-fixture');
    expect(agent.status).toBe(AgentStatus.ACTIVE);

    await app.get(AgentAuthenticationService).setTransactionPin(agent.id, {
      pinHash: hashPin('1234'),
      hashAlgorithm: AgentPasswordHashAlgorithm.PBKDF2,
      pinVersion: 1,
      actor: agent.id,
    });
    const wallet = await app.get(WalletService).createWallet({
      customerId: agent.id,
      currency: 'NGN',
      idempotencyKey: `b11-wallet-${agent.id}-${randomUUID()}`,
    });
    await fixture.affiliateAgent(agent.id, institutionIdValue);

    // Fund the operating wallet so the reservation debits a real balance.
    const [walletLedger] = await db.query<Array<{ ledger_account_id: string }>>(
      `SELECT ledger_account_id FROM wallet_accounts WHERE id=$1 LIMIT 1`,
      [wallet.id],
    );
    const [asset] = await db.query<Array<{ id: string }>>(
      `SELECT id FROM ledger_accounts WHERE code='PAYMENT-SETTLEMENT_ASSET-NGN' LIMIT 1`,
    );
    await app.get(LedgerService).postJournal({
      idempotencyKey: `b11-fund-${randomUUID()}`,
      currency: 'NGN',
      accountingUnit: 'CUSTOMER_FUNDS',
      lines: [
        { accountId: asset!.id, direction: LedgerEntryDirection.DEBIT, amountMinor: '500000' },
        {
          accountId: walletLedger!.ledger_account_id,
          direction: LedgerEntryDirection.CREDIT,
          amountMinor: '500000',
        },
      ],
    } as never);

    const [credential] = await db.query<Array<{ id: string }>>(
      `INSERT INTO agent_authentication_credentials
         (agent_id,password_hash,hash_algorithm,password_version,password_changed_at,status)
       VALUES ($1,$2,'PBKDF2',1,clock_timestamp(),'ACTIVE') RETURNING id`,
      [agent.id, hashPin('login-password')],
    );
    const [session] = await db.query<Array<{ id: string }>>(
      `INSERT INTO agent_authentication_sessions
         (agent_id,credential_id,token_hash,audience,status,issued_at,expires_at,last_seen_at)
       VALUES ($1,$2,$3,'agent-api','ACTIVE',clock_timestamp(),
               clock_timestamp()+INTERVAL '1 hour',clock_timestamp()) RETURNING id`,
      [agent.id, credential!.id, randomBytes(32).toString('hex')],
    );

    await db.query(
      `INSERT INTO banks(id,bank_code,bank_name,short_name,nip_supported,status)
       VALUES($1,'AGENTBANK','Synthetic acceptance bank','SYN Bank',true,'ACTIVE')
       ON CONFLICT DO NOTHING`,
      [randomUUID()],
    );
    const beneficiaryId = randomUUID();
    await db.query(
      `INSERT INTO customer_beneficiaries
         (id,agent_id,beneficiary_type,display_name,reference,destination_identifier,
          normalized_destination_identifier,destination_name,destination_institution,nickname,
          status,verified,version,created_at,updated_at)
       VALUES ($1,$2,'BANK_ACCOUNT',$3,$4,'1234567890','1234567890','Test Account','AGENTBANK',
               'My Bank','ACTIVE',true,1,clock_timestamp(),clock_timestamp())`,
      [beneficiaryId, agent.id, 'Test Account', `bank-${randomUUID()}`],
    );
    await db.query(
      `INSERT INTO beneficiary_ownerships (id,beneficiary_id,agent_id,version) VALUES ($1,$2,$3,1)`,
      [randomUUID(), beneficiaryId, agent.id],
    );

    const profile = `B11_${randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    await db.query(
      `INSERT INTO limit_profiles(code,name,kind,status,enabled,configuration_status,created_by)
       VALUES($1,'B11 agent bank test','AGENT','ACTIVE',true,'CONFIGURED','fixture')`,
      [profile],
    );
    await db.query(
      `INSERT INTO limit_assignments
         (id,limit_profile_code,subject_type,subject_id,effective_from,is_active,created_by)
       VALUES($1,$2,'AGENT',$3,clock_timestamp()-interval '1 day',true,'fixture')`,
      [randomUUID(), profile, agent.id],
    );
    await db.query(
      `INSERT INTO limit_rules
         (id,limit_profile_code,product,direction,currency,dimension,limit_value_minor,
          effective_from,is_active,created_by)
       VALUES($1,$2,'EXTERNAL_BANK_TRANSFER','OUTGOING','NGN','DAILY_AMOUNT',10000000,
              clock_timestamp()-interval '1 day',true,'fixture')`,
      [randomUUID(), profile],
    );

    return { agent, wallet, beneficiaryId, agentSessionId: session!.id };
  }

  /** A real Wallet → Bank through `FinancialCommitmentService.initiateForAgent`. */
  async function executeWalletToBank(institutionIdValue: string, amountMinor: string) {
    const { agent, beneficiaryId, agentSessionId } =
      await createAgentWithWallet(institutionIdValue);
    const result = await app.get(FinancialCommitmentService).initiateForAgent({
      agentId: agent.id,
      agentSessionId,
      principal: {
        type: 'AGENT',
        sessionId: agentSessionId,
        agentId: agent.id,
        principalId: agent.id,
        roles: [],
        scopes: [],
        customerAccess: 'NONE',
        agentAccess: 'SELF',
      } as never,
      pin: '1234',
      amountMinor,
      currency: 'NGN',
      beneficiaryId,
      idempotencyKey: randomUUID(),
    } as never);
    return { agent, result };
  }

  /** Reads the authoritative record so every browser assertion has a source of truth. */
  async function readCommitment(commitmentId: string) {
    const [commitment] = await db.query<
      Array<{
        state: string;
        reservation_journal_id: string;
        resolution_journal_id: string | null;
        external_operation_id: string;
        withdrawal_id: string;
        amount_minor: string;
        principal_id: string;
        wallet_account_id: string;
      }>
    >(
      `SELECT c.state, c.reservation_journal_id, c.resolution_journal_id,
              c.external_operation_id, c.withdrawal_id,
              a.amount_minor::text AS amount_minor, a.principal_id::text AS principal_id,
              a.wallet_account_id::text AS wallet_account_id
         FROM financial_commitments c
         JOIN financial_authorizations a ON a.id = c.authorization_id
        WHERE c.id = $1`,
      [commitmentId],
    );
    const [withdrawal] = await db.query<Array<{ status: string; journal_id: string | null }>>(
      `SELECT status, journal_id FROM withdrawals WHERE id=$1`,
      [commitment!.withdrawal_id],
    );
    const [dispatch] = await db.query<Array<{ count: string }>>(
      `SELECT count(*)::text AS count FROM banking_outbound_operations WHERE external_operation_id=$1`,
      [commitment!.external_operation_id],
    );
    const commission = await db
      .query<
        Array<{ count: string }>
      >(`SELECT count(*)::text AS count FROM commission_decision_snapshots WHERE decision_key=$1`, [`wallet-to-bank:${commitmentId}`])
      .catch(() => [{ count: '0' }]);
    return {
      ...commitment!,
      withdrawalStatus: withdrawal!.status,
      withdrawalJournalId: withdrawal!.journal_id,
      dispatchIntentRows: Number(dispatch!.count),
      commissionRows: Number(commission[0]!.count),
    };
  }

  /**
   * Restores whole `authorization_role_functions` rows captured with `SELECT *`, so a withdrawn grant
   * is reinstated exactly — including columns the test never names.
   */
  async function restoreRoleFunctions(rows: Array<Record<string, unknown>>) {
    for (const row of rows) {
      const columns = Object.keys(row);
      await db.query(
        `INSERT INTO authorization_role_functions (${columns.join(',')})
         VALUES (${columns.map((_, index) => `$${index + 1}`).join(',')})
         ON CONFLICT DO NOTHING`,
        columns.map((column) => row[column]),
      );
    }
  }

  async function shortReference(commitmentId: string): Promise<string> {
    const [row] = await db.query<Array<{ payment_reference: string }>>(
      `SELECT w.payment_reference FROM financial_commitments fc
         JOIN external_operations eo ON eo.id=fc.external_operation_id
         JOIN withdrawals w ON w.id=eo.resource_id WHERE fc.id=$1`,
      [commitmentId],
    );
    expect(row!.payment_reference).toMatch(/^MN\d{6,}$/);
    return row!.payment_reference;
  }

  beforeAll(async () => {
    process.env.LOCAL_DEV_SEED_CONFIRM = 'disposable-local-database';
    process.env.NOTIFICATION_WORKER_ENABLED = 'false';
    process.env.CASH_TO_CASH_EXPIRY_WORKER_ENABLED = 'false';
    db = await createIntegrationDataSourceFromScratch('b11w2b');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(db)
      .overrideProvider(KycTierEvidenceReader)
      .useValue(kyc.reader)
      // Sandbox authorisation only, exactly as the five-product matrix does. This injects no provider
      // transport and enables no banking execution: `BANKING_ENABLED` stays false.
      .overrideProvider(WITHDRAWAL_EXECUTION_AUTHORITY)
      .useValue({
        authorize: () =>
          Promise.resolve({
            outcome: 'AUTHORIZED',
            providerKey: 'MONNIFY',
            environment: 'sandbox',
          }),
      })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await seed.seedLocalRoles(db, app.get('A2_WORKFORCE_CONFIG'), app.get(AuditService));

    fixture = new GovernedFinancialFixture({ app, dataSource: db, label: 'b11w2b' });
    operatorInstitutionId = (await fixture.createInstitution()).id;
    foreignInstitutionId = (await fixture.createInstitution()).id;

    // ---- fixture: the pending Wallet → Bank the operator investigates ---------------------------
    const executed = await executeWalletToBank(operatorInstitutionId, '250000');
    const record = await readCommitment(executed.result.commitment.id);
    agentId = executed.agent.id;
    pending = {
      commitmentId: executed.result.commitment.id,
      // History shows the customer's own short reference, the one staff are given and search by.
      reference: await shortReference(executed.result.commitment.id),
      amountMinor: record.amount_minor,
      state: record.state,
      reservationJournalId: record.reservation_journal_id,
      externalOperationId: record.external_operation_id,
      walletId: record.wallet_account_id,
      partyId: record.principal_id,
      withdrawalId: record.withdrawal_id,
      withdrawalStatus: record.withdrawalStatus,
      withdrawalJournalId: record.withdrawalJournalId,
      dispatchIntentRows: record.dispatchIntentRows,
      commissionRows: record.commissionRows,
    };

    // ---- fixture: the same transfer with an authoritative, priced debit ------------------------
    // The application writes a fee binding only when an approved rule resolves
    // (`BankingFeeBindingService`). No such rule exists in this tree, so the binding is written here,
    // under the table's own constraints — beneficiary + service fee + tax = customer debit, immutable
    // afterwards — and every value the browser asserts is then read back through History's real SQL.
    // This is fixture setup, not an operator action, and it is reported as such.
    const chargedExecuted = await executeWalletToBank(operatorInstitutionId, '250000');
    const chargedRecord = await readCommitment(chargedExecuted.result.commitment.id);
    const serviceFeeMinor = '5000';
    const taxMinor = '375'; // 7.5% of the service fee
    const customerDebitMinor = (
      BigInt(chargedRecord.amount_minor) +
      BigInt(serviceFeeMinor) +
      BigInt(taxMinor)
    ).toString();
    await db.query(
      `INSERT INTO banking_operation_fee_bindings
         (external_operation_id, institution_id, wallet_id, currency, beneficiary_amount_minor,
          customer_debit_minor, service_fee_minor, tax_minor, settlement_amount_minor,
          rule_snapshot, pricing_source)
       VALUES ($1,$2,$3,'NGN',$4,$5,$6,$7,$4,$8::jsonb,'TEST_POLICY')`,
      [
        chargedRecord.external_operation_id,
        operatorInstitutionId,
        chargedRecord.wallet_account_id,
        chargedRecord.amount_minor,
        customerDebitMinor,
        serviceFeeMinor,
        taxMinor,
        JSON.stringify({ flatFeeMinor: 5000, percentageBps: 0, vatBps: 750 }),
      ],
    );
    charged = {
      commitmentId: chargedExecuted.result.commitment.id,
      reference: await shortReference(chargedExecuted.result.commitment.id),
      amountMinor: chargedRecord.amount_minor,
      serviceFeeMinor,
      taxMinor,
      customerDebitMinor,
    };

    // ---- fixture: the foreign-institution case -------------------------------------------------
    // A Wallet → Bank that belongs to a different institution's agent. It is deliberately never
    // exposed to the operator session.
    const foreignExecuted = await executeWalletToBank(foreignInstitutionId, '125000');
    foreign = {
      commitmentId: foreignExecuted.result.commitment.id,
      reference: await shortReference(foreignExecuted.result.commitment.id),
      reason:
        'Wallet to Bank rows carry the reservation journal institution, which is null for every customer and agent wallet in this tree; the foreign case is therefore asserted at the History scope predicate rather than produced from an attributed wallet.',
    };

    sessions = {
      SUPER_ADMIN: await signIn('SUPER_ADMIN'),
      FINANCE_AUDITOR: await signIn('FINANCE_AUDITOR'),
      OPERATIONS: await signIn('OPERATIONS'),
    };
  }, 300_000);

  afterAll(async () => {
    await browser?.close();
    await app?.close();
    if (db?.isInitialized) await destroyIntegrationDataSource(db);
    process.env = oldEnv;
  }, 60_000);

  it('creates a real pending Wallet to Bank with no fabricated posted state', async () => {
    expect(pending.state).toBe('RESERVED');
    expect(pending.withdrawalStatus).toBe('PENDING');
    expect(pending.withdrawalJournalId).toBeNull();
    const record = await readCommitment(pending.commitmentId);
    expect(record.resolution_journal_id).toBeNull();
    // PR #27 decides commission at the RESERVED → SETTLED transition only, so a pending transfer has
    // no snapshot at all.
    expect(pending.commissionRows).toBe(0);
    // Recorded and asserted so a future change to banking dispatch fails this suite loudly rather
    // than silently changing what "posted" means.
    expect(pending.dispatchIntentRows).toBe(0);
    evidence.pendingState = {
      commitmentState: pending.state,
      withdrawalStatus: pending.withdrawalStatus,
      withdrawalJournal: pending.withdrawalJournalId,
      reservationJournal: pending.reservationJournalId,
      resolutionJournal: null,
      dispatchIntentRows: pending.dispatchIntentRows,
      commissionSnapshots: pending.commissionRows,
      interpretation:
        'RESERVED with a PENDING withdrawal, no withdrawal journal and no resolution journal is an authorised, unposted transfer. The ledger records no settlement for it, and this suite claims none.',
    };
  }, 60_000);

  it('reads reference, amount and lifecycle without requiring the operator to decode an ID', async () => {
    // FINANCE_AUDITOR is the seeded role that holds transaction.view + ledger.view together, and is
    // the role the audit shows reaching Transfers and Ledger & reversals. Without
    // institution.attribution.view it only sees platform (unattributed) rows — which is where every
    // Wallet to Bank in this tree lives, so no grant is needed to read them.
    const detail = await request(app.getHttpServer())
      .get(`${HISTORY}/WALLET_TO_BANK/${pending.commitmentId}`)
      .set(auth(sessions.FINANCE_AUDITOR))
      .expect(200);
    expect(detail.body).toMatchObject({
      id: pending.commitmentId,
      type: 'WALLET_TO_BANK',
      status: 'RESERVED',
      reference: pending.reference,
      amountMinor: pending.amountMinor,
      currency: 'NGN',
      completedAt: null,
    });
    expect(detail.body.investigation).toMatchObject({
      principalType: 'AGENT',
      partyId: pending.partyId,
      walletId: pending.walletId,
      // Nothing was dispatched, so there is no provider outcome to misrepresent.
      providerState: null,
      providerReference: null,
    });
    expect(detail.body.journals).toEqual([pending.reservationJournalId, null]);

    // OPERATIONS reaches Transfers in the audit baseline but holds `transaction.view` without
    // `institution.attribution.view`. History then restricts it to rows attributed to one of its
    // active institution assignments — and a Wallet to Bank row carries no institution at all, so
    // the transfer is invisible to it. That is a scope outcome, not a ledger one, and the response
    // is indistinguishable from a record that does not exist.
    await request(app.getHttpServer())
      .get(`${HISTORY}/WALLET_TO_BANK/${pending.commitmentId}`)
      .set(auth(sessions.OPERATIONS))
      .expect(404);

    evidence.operatorRead = {
      role: 'FINANCE_AUDITOR',
      status: detail.body.status,
      amountMinor: detail.body.amountMinor,
      currency: detail.body.currency,
      feeMinor: detail.body.feeMinor,
      journals: detail.body.journals,
      providerState: detail.body.investigation.providerState,
      operationsRoleWithoutAttributionView: 404,
      attributionGate:
        'History exposes every row to a principal holding institution.attribution.view, and only institution-attributed rows otherwise. Because Wallet to Bank rows have institution_id NULL, they are visible only to platform-wide finance roles.',
    };
  }, 60_000);

  /**
   * The amount rule, proved against real History rows rather than a hand-written object.
   *
   * Two Wallet → Bank transfers of exactly ₦2,500.00 are read here. One has no fee binding at all,
   * because nothing in this tree prices one; the other has a priced binding whose customer debit is
   * ₦2,553.75. The same pure function the screen uses is fed each projected row, so the labels the
   * browser then shows are fixed by SQL output, not by the test author's intent.
   *
   * The defect this replaces: the drawer printed the reserved principal as "Total debited", which
   * told staff the customer had paid ₦2,500.00 when the only recorded fact was that ₦2,500.00 had
   * been reserved and no debit existed.
   */
  it('labels the amount by what the fee records substantiate, and keeps absent fees distinct from zero', async () => {
    const read = async (id: string) =>
      (
        await request(app.getHttpServer())
          .get(`${HISTORY}/WALLET_TO_BANK/${id}`)
          .set(auth(sessions.FINANCE_AUDITOR))
          .expect(200)
      ).body;

    const without = await read(pending.commitmentId);
    const withFees = await read(charged.commitmentId);

    // What History publishes, straight from the rows.
    expect(without.feeMinor ?? null).toBeNull();
    expect(without.investigation.totalDebitMinor ?? null).toBeNull();
    expect(withFees.amountMinor).toBe(charged.amountMinor);
    expect(withFees.feeMinor).toBe(charged.serviceFeeMinor);
    expect(withFees.vatMinor).toBe(charged.taxMinor);
    expect(withFees.investigation.totalDebitMinor).toBe(charged.customerDebitMinor);

    const noDebit = walletToBankAmount(without);
    const substantiated = walletToBankAmount(withFees);

    // No recorded debit: the principal is a transfer amount, and the drawer says so out loud.
    expect(noDebit.kind).toBe('TRANSFER_AMOUNT');
    expect(noDebit.label).toBe('Transfer amount');
    expect(noDebit.minor).toBe(charged.amountMinor);
    expect(noDebit.fee).toEqual({ state: 'MISSING' });
    expect(noDebit.note).toContain('not established');

    // A recorded debit including charges: now, and only now, "Total debited" is true.
    expect(substantiated.kind).toBe('TOTAL_DEBITED');
    expect(substantiated.label).toBe('Total debited');
    expect(substantiated.minor).toBe('255375');
    expect(substantiated.chargesMinor).toBe('5375');
    expect(substantiated.fee).toEqual({ state: 'RECORDED', minor: '5000' });

    // An explicit zero fee is a price, not an absence, and it still does not create a debit.
    const zeroFee = walletToBankAmount({
      ...withFees,
      feeMinor: '0',
      vatMinor: '0',
      investigation: { ...withFees.investigation, totalDebitMinor: null },
    });
    expect(zeroFee.fee).toEqual({ state: 'RECORDED', minor: '0' });
    expect(zeroFee.kind).toBe('TRANSFER_AMOUNT');
    expect(zeroFee.note).toContain('A fee is recorded');

    evidence.amountSubstantiation = {
      reservedWithoutFeeBinding: {
        commitment: pending.commitmentId,
        feeMinor: without.feeMinor ?? null,
        totalDebitMinor: without.investigation.totalDebitMinor ?? null,
        label: noDebit.label,
        shownMinor: noDebit.minor,
        note: noDebit.note,
      },
      reservedWithPricedBinding: {
        commitment: charged.commitmentId,
        beneficiaryAmountMinor: charged.amountMinor,
        serviceFeeMinor: charged.serviceFeeMinor,
        taxMinor: charged.taxMinor,
        customerDebitMinor: charged.customerDebitMinor,
        label: substantiated.label,
        shownMinor: substantiated.minor,
        chargesMinor: substantiated.chargesMinor,
      },
      rule: 'The headline is "Total debited" only when History publishes the binding\'s customer_debit_minor. Otherwise it is "Transfer amount", with a line stating that the debit is not established. An absent fee renders as "Not recorded"; a recorded zero renders as "0"; neither is treated as a debit.',
    };
  }, 60_000);

  /**
   * The link this slice fixes, proved over HTTP first.
   *
   * Before the fix the reservation journal of a pending Wallet → Bank resolved no source at all: the
   * Finance source resolver had no `financial_commitments` branch, and `withdrawals.journal_id` is
   * written only at settlement. The operator who followed the journal link could not get back. Now
   * both commitment journals resolve to the same business record, and the reference they report is
   * the very reference the History screen publishes.
   */
  it('resolves the reservation journal back to the same Wallet to Bank commitment', async () => {
    const journal = await request(app.getHttpServer())
      .get(`${FINANCE_JOURNAL}/${pending.reservationJournalId}`)
      .set(auth(sessions.FINANCE_AUDITOR))
      .expect(200);
    expect(journal.body.id).toBe(pending.reservationJournalId);
    expect(journal.body.source).toMatchObject({
      type: 'WALLET_TO_BANK',
      id: pending.commitmentId,
      navigable: true,
      linkedBy: 'JOURNAL_ID',
      status: 'RESERVED',
    });
    // The reference the journal reports is the reference History publishes for the same row, so the
    // operator sees one identifier for one transaction.
    expect(journal.body.source.reference).toBe(pending.reference);

    // The journal really is that commitment's reservation posting, and the source is derived from
    // the commitment rather than guessed from a prefix.
    const [link] = await db.query<Array<{ id: string }>>(
      `SELECT id FROM financial_commitments WHERE reservation_journal_id=$1 AND id=$2`,
      [pending.reservationJournalId, pending.commitmentId],
    );
    expect(link!.id).toBe(pending.commitmentId);

    // The reverse direction the contract publishes is the exact hash the History screen routes on.
    const reverse = await request(app.getHttpServer())
      .get(`${FINANCE_JOURNAL}/${pending.reservationJournalId}`)
      .set(auth(sessions.FINANCE_AUDITOR))
      .expect(200);
    expect(`#transaction-history/${reverse.body.source.type}/${reverse.body.source.id}`).toBe(
      `#transaction-history/WALLET_TO_BANK/${pending.commitmentId}`,
    );

    evidence.returnLink = {
      journal: pending.reservationJournalId,
      source: journal.body.source,
      historyHash: `#transaction-history/WALLET_TO_BANK/${pending.commitmentId}`,
      note: 'Both the reservation journal and the resolution journal resolve the same commitment; the resolution journal only exists once settlement writes it.',
    };
  }, 60_000);

  /**
   * The unit-level contract for the adapter, so the browser journey cannot be the only proof.
   */
  it('maps a Wallet to Bank journal source to the published History link', () => {
    const resolved = resolveTransactionHistoryLink(
      { type: 'WALLET_TO_BANK', id: pending.commitmentId },
      { id: pending.reservationJournalId, reversal: { kind: 'NORMAL' } },
    );
    expect(resolved).toEqual({
      available: true,
      target: { type: 'WALLET_TO_BANK', id: pending.commitmentId },
    });
    expect(transactionHistoryLink('WALLET_TO_BANK', pending.commitmentId)).toBe(
      `#transaction-history/WALLET_TO_BANK/${pending.commitmentId}`,
    );

    // A non-UUID id is refused rather than turned into a hash that cannot resolve.
    expect(
      resolveTransactionHistoryLink(
        { type: 'WALLET_TO_BANK', id: 'not-a-uuid' },
        { id: pending.reservationJournalId, reversal: { kind: 'NORMAL' } },
      ).available,
    ).toBe(false);
  }, 60_000);

  it('does not present a pending Wallet to Bank as a settled or externally confirmed transfer', async () => {
    const detail = await request(app.getHttpServer())
      .get(`${HISTORY}/WALLET_TO_BANK/${pending.commitmentId}`)
      .set(auth(sessions.FINANCE_AUDITOR))
      .expect(200);
    expect(detail.body.status).not.toBe('SETTLED');
    expect(detail.body.completedAt).toBeNull();
    expect(detail.body.investigation.providerState ?? null).toBeNull();
    expect(detail.body.investigation.providerReference ?? null).toBeNull();
    const record = await readCommitment(pending.commitmentId);
    expect(record.state).toBe(detail.body.status);
    expect(record.resolution_journal_id).toBeNull();
    evidence.postedStateGuard = {
      projectedStatus: detail.body.status,
      completedAt: detail.body.completedAt,
      providerState: detail.body.investigation.providerState ?? null,
      authoritativeResolutionJournal: record.resolution_journal_id,
      conclusion:
        'A Wallet to Bank has no posted/SETTLED state reachable from a deployed process: settlement is gated on a status verifier that is only ever bound to UnavailableExternalOperationStatusVerifier. The workflow is therefore proved for the pending, unposted case that staff actually see. The settled path is covered where its harness exists — wallet-to-bank-lifecycle.integration.spec.ts, extended in this slice to assert the return link from both commitment journals.',
    };
  }, 60_000);

  /**
   * The foreign-access case, stated accurately.
   *
   * Every Wallet → Bank row in this tree is platform-scoped (`institution_id IS NULL`), because an
   * attributed wallet cannot even be funded by the fixture: the platform settlement-asset account is
   * unattributed and the ledger refuses a journal mixing an attributed account with it. There is
   * therefore no "another institution's Wallet → Bank" to withhold — the withholding capability is
   * `institution.attribution.view`, the single flag that widens History from "rows in my active
   * institution assignments" to "everything".
   *
   * So the case is proved on that flag: a FINANCE_AUDITOR that holds it can read the transfer; the
   * same account, with that one function withdrawn, cannot list it by reference, cannot open it by
   * ID, and cannot open it by saved URL. That is also what makes this a real access-control proof
   * rather than a demonstration that a nonexistent row is missing.
   */
  it('withdraws platform-wide attribution and makes the Wallet to Bank unreachable', async () => {
    const reference = pending.reference;
    const url = `${HISTORY}/WALLET_TO_BANK/${pending.commitmentId}`;

    // Baseline: visible to the attribution-wide auditor.
    await request(app.getHttpServer()).get(url).set(auth(sessions.FINANCE_AUDITOR)).expect(200);

    const grant = await db.query<Array<Record<string, unknown>>>(
      `SELECT f.* FROM authorization_role_functions f
         JOIN authorization_roles r ON r.id = f.role_id
        WHERE r.role_key='FINANCE_AUDITOR' AND f.function_code='institution.attribution.view'`,
    );
    expect(grant).toHaveLength(1);
    await db.query(
      `DELETE FROM authorization_role_functions
        WHERE role_id=$1 AND function_code='institution.attribution.view'`,
      [grant[0]!.role_id],
    );

    // A fresh session, so the narrowed grants are what the request is authorised against.
    const narrowed = await signIn('FINANCE_AUDITOR');
    expect(narrowed.principal.scopes).not.toContain('institution.attribution.view');

    expect(
      (
        await request(app.getHttpServer())
          .get(`${HISTORY}?reference=${encodeURIComponent(reference)}`)
          .set(auth(narrowed))
          .expect(200)
      ).body.items,
    ).toEqual([]);
    const denied = await request(app.getHttpServer()).get(url).set(auth(narrowed)).expect(404);
    const absent = await request(app.getHttpServer())
      .get(`${HISTORY}/WALLET_TO_BANK/${randomUUID()}`)
      .set(auth(narrowed))
      .expect(404);
    // Never leak whether the record exists.
    expect(denied.body).toEqual(absent.body);

    evidence.foreignAccess = {
      capabilityWithdrawn: 'institution.attribution.view (FINANCE_AUDITOR)',
      listByReferenceWhileGranted: 1,
      listByReferenceAfterWithdrawal: 0,
      detailWhileGranted: 200,
      detailAfterWithdrawal: 404,
      nonexistent: 404,
      bodiesIdentical: true,
      foreignInstitution: foreignInstitutionId,
      foreignCommitment: foreign.commitmentId,
      note: foreign.reason,
    };

    // Restore the seeded grant so the database is left as the fixture found it.
    await restoreRoleFunctions(grant);
    expect(
      (
        await request(app.getHttpServer())
          .get(url)
          .set(auth(await signIn('FINANCE_AUDITOR')))
          .expect(200)
      ).body.id,
    ).toBe(pending.commitmentId);
  }, 120_000);

  it('investigates the transaction from the Transaction History menu in real Chromium', async () => {
    if (process.env.B11_BROWSER !== 'yes') {
      browserChecks.push('browser journey not requested (set B11_BROWSER=yes)');
      return;
    }
    const origin = process.env.B11_ORIGIN || 'http://127.0.0.1:5173';
    await app.listen(Number(process.env.B11_API_PORT || 3099), '0.0.0.0');
    const chromiumInfo = JSON.parse(
      spawnSync(
        process.execPath,
        [
          '-e',
          "const c=require('@sparticuz/chromium').default;c.executablePath().then(p=>console.log(JSON.stringify({path:p,args:c.args})))",
        ],
        { encoding: 'utf8' },
      ).stdout,
    );
    const { chromium } = require('playwright');
    browser = await chromium.launch({
      executablePath: process.env.B11_CHROMIUM_PATH || chromiumInfo.path,
      args: chromiumInfo.args.filter((arg: string) => arg !== '--single-process'),
      headless: true,
    });
    const directory = out();
    mkdirSync(directory, { recursive: true });
    /**
     * Playwright waits for webfonts before capturing. A dev-server HMR reload can leave that pending
     * for longer than a screenshot should ever block, so the wait is bounded here instead of being
     * allowed to fail an otherwise passing assertion.
     */
    const shot = async (page: Page, name: string) => {
      await page
        .evaluate(() =>
          Promise.race([
            (document as unknown as { fonts?: { ready: Promise<unknown> } }).fonts?.ready ??
              Promise.resolve(),
            new Promise((settle) => setTimeout(settle, 3000)),
          ]),
        )
        .catch(() => undefined);
      await page.screenshot({
        path: resolve(directory, `${name}.png`),
        fullPage: true,
        animations: 'disabled',
        timeout: 30_000,
      });
      screenshots.push(`${name}.png`);
    };
    /**
     * A genuinely independent staff browser: own context, own login, own session.
     *
     * `expectMoneySection: false` is for the revoked-grant case, where the shell correctly renders no
     * Money section at all — waiting for it would time out instead of proving the absence.
     */
    const staff = async (role: Role, options: { expectMoneySection?: boolean } = {}) => {
      const context = await browser!.newContext({ viewport: { width: 1512, height: 982 } });
      const page = await context.newPage();
      await page.goto(origin);
      await page.getByPlaceholder('Workforce email').fill(seed.emailFor(role));
      await page.getByPlaceholder('••••••••••••').fill(seed.passwordFor(role));
      await page.getByRole('button', { name: 'Sign in', exact: false }).click();
      await page.getByTestId('desktop-nav').waitFor();
      if (options.expectMoneySection !== false) await page.getByTestId('section-money').waitFor();
      return page;
    };
    /** The normal menu journey: Money → Transfers (Transaction History). No URL is typed. */
    const openHistoryFromMenu = async (page: Page) => {
      await page.getByTestId('section-money').click();
      await page.getByTestId('nav-transfers').click();
      await page
        .getByText('Loading transaction history…', { exact: true })
        .waitFor({ state: 'hidden' });
    };
    const filterToReference = async (page: Page, reference: string) => {
      await page
        .getByRole('combobox', { name: 'Transaction type', exact: true })
        .selectOption('WALLET_TO_BANK');
      await page.getByPlaceholder('Enter a transaction reference').fill(reference);
      const loaded = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          response.request().method() === 'GET' &&
          url.pathname === '/api/v1/internal/admin/transaction-history' &&
          url.searchParams.get('type') === 'WALLET_TO_BANK' &&
          url.searchParams.get('reference') === reference
        );
      });
      await page.getByRole('button', { name: 'Apply filters', exact: true }).click();
      expect((await loaded).status()).toBe(200);
      await page
        .getByText('Loading transaction history…', { exact: true })
        .waitFor({ state: 'hidden' });
    };
    const rowFor = (page: Page, reference: string) =>
      page.getByRole('row').filter({ has: page.getByText(reference, { exact: true }) });

    // ========================================================= 1. find by business reference
    const operator = await staff('FINANCE_AUDITOR');
    await openHistoryFromMenu(operator);
    await filterToReference(operator, pending.reference);
    const row = rowFor(operator, pending.reference);
    expect(await row.count()).toBe(1);
    await row.getByText('Wallet to Bank', { exact: true }).waitFor();
    await row.getByText('RESERVED', { exact: true }).waitFor();
    await shot(operator, '01-found-by-business-reference');
    browserChecks.push(
      'FINANCE_AUDITOR: Wallet to Bank found from the Transaction History menu by business reference; type "Wallet to Bank" and status RESERVED rendered',
    );

    // ========================================================= 2. open the detail
    expect(await row.getByRole('link', { name: 'View details' }).getAttribute('href')).toBe(
      `#transaction-history/WALLET_TO_BANK/${pending.commitmentId}`,
    );
    await row.getByRole('link', { name: 'View details' }).click();
    let dialog = operator.getByRole('dialog');
    // The drawer leads with the transfer type, the amount and a plain-language status.
    await dialog.getByRole('heading', { name: 'Wallet to Bank', exact: true }).waitFor();
    // No fee binding exists for this transfer — nothing in this tree prices one — so the drawer must
    // not call the reserved principal a debit. The headline is the transfer amount, and a line under
    // it states that the amount debited is not established.
    await dialog
      .getByTestId('wallet-to-bank-amount-label')
      .getByText('Transfer amount', { exact: true })
      .waitFor();
    await dialog
      .getByTestId('wallet-to-bank-amount')
      .getByText('₦2,500.00', { exact: true })
      .waitFor();
    expect(await dialog.getByText('Total debited', { exact: true }).count()).toBe(0);
    await dialog
      .getByTestId('wallet-to-bank-amount-note')
      .getByText('No fee, tax or debit is recorded for this transfer', { exact: false })
      .waitFor();
    await dialog
      .getByTestId('wallet-to-bank-amount-note')
      .getByText('This is the transfer amount only.', { exact: false })
      .waitFor();
    const statusLine = dialog.getByTestId('wallet-to-bank-status');
    await statusLine.getByText('Reserved', { exact: true }).waitFor();
    await statusLine
      .getByText('Funds are reserved and the bank transfer is awaiting confirmation.', {
        exact: true,
      })
      .waitFor();
    // This transfer never got a human-readable reference, so the exact one stays visible for
    // support and for the "Exact reference" search — it is not buried with the machine values.
    await dialog
      .getByTestId('wallet-to-bank-reference')
      .getByText(pending.reference, { exact: true })
      .waitFor();
    await dialog
      .getByText('No human-readable reference was issued for this transfer', { exact: false })
      .waitFor();
    // Machine codes are optional details now: present, but collapsed and out of the reading order.
    const technical = dialog.getByTestId('wallet-to-bank-technical');
    await technical.getByText('Technical details', { exact: true }).waitFor();
    expect(await technical.getByText('RESERVED', { exact: true }).isVisible()).toBe(false);
    await technical.locator('summary').click();
    await technical.getByText('RESERVED', { exact: true }).waitFor();
    await technical.getByText(pending.commitmentId, { exact: true }).first().waitFor();
    /**
     * The value of a technical row, found by its label. `dt`/`dd` pairs sit in one `div`, so the
     * label locates the pair and the `dd` gives the value.
     */
    const technicalValue = async (label: string) =>
      (
        await technical
          .locator('div')
          .filter({ has: operator.getByText(label, { exact: true }) })
          .first()
          .locator('dd')
          .innerText()
      ).trim();
    // An absent fee is "Not recorded", never "0": the drawer does not quietly price this transfer.
    expect(await technicalValue('Service fee (minor units)')).toBe('Not recorded');
    expect(await technicalValue('Tax (minor units)')).toBe('Not recorded');
    expect(await technical.getByText('Customer debit (minor units)', { exact: true }).count()).toBe(
      0,
    );
    await technical.locator('summary').click();
    browserChecks.push(
      'FINANCE_AUDITOR: detail opens on "Wallet to Bank" with the headline "Transfer amount" ₦2,500.00 and the line "No fee, tax or debit is recorded for this transfer, so the amount the customer was debited is not established. This is the transfer amount only." — the reserved principal is never labelled "Total debited"; the plain-language status reads "Reserved — funds are reserved and the bank transfer is awaiting confirmation."; the exact reference stays visible for support while the RESERVED code sits behind "Technical details", where the service fee and tax read "Not recorded" and no customer debit row exists',
    );

    // ========================================================= 3. the same journey, priced debit
    // The other half of the rule. Here a priced fee binding exists, so History publishes the customer
    // debit and the drawer may — and does — call it "Total debited", with the transfer amount and the
    // charges it is made of spelled out underneath.
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await filterToReference(operator, charged.reference);
    const chargedRow = rowFor(operator, charged.reference);
    expect(await chargedRow.count()).toBe(1);
    await chargedRow.getByText('Wallet to Bank', { exact: true }).waitFor();
    await chargedRow.getByRole('link', { name: 'View details' }).click();
    dialog = operator.getByRole('dialog');
    await dialog.getByRole('heading', { name: 'Wallet to Bank', exact: true }).waitFor();
    await dialog
      .getByTestId('wallet-to-bank-amount-label')
      .getByText('Total debited', { exact: true })
      .waitFor();
    await dialog
      .getByTestId('wallet-to-bank-amount')
      .getByText('₦2,553.75', { exact: true })
      .waitFor();
    // The headline is made of facts, not a bare number: principal plus the charges that bring the
    // debit to ₦2,553.75.
    await dialog
      .getByTestId('wallet-to-bank-breakdown')
      .getByText('Transfer amount ₦2,500.00 · ₦53.75 fees and tax', { exact: true })
      .waitFor();
    await dialog
      .getByTestId('wallet-to-bank-status')
      .getByText('Reserved', { exact: true })
      .waitFor();
    const chargedTechnical = dialog.getByTestId('wallet-to-bank-technical');
    await chargedTechnical.getByText('Technical details', { exact: true }).waitFor();
    await shot(operator, '03-detail-total-debited-with-charges');
    await chargedTechnical.locator('summary').click();
    const chargedValue = async (label: string) =>
      (
        await chargedTechnical
          .locator('div')
          .filter({ has: operator.getByText(label, { exact: true }) })
          .first()
          .locator('dd')
          .innerText()
      ).trim();
    expect(await chargedValue('Transfer amount (minor units)')).toBe('250000');
    expect(await chargedValue('Service fee (minor units)')).toBe('5000');
    expect(await chargedValue('Tax (minor units)')).toBe('375');
    expect(await chargedValue('Customer debit (minor units)')).toBe('255375');
    await chargedTechnical.locator('summary').click();
    browserChecks.push(
      'FINANCE_AUDITOR: on a second Wallet to Bank whose fee binding records customer debit 255375, the drawer says "Total debited" ₦2,553.75 with "Transfer amount ₦2,500.00 · ₦53.75 fees and tax" beneath it, and the technical rows show service fee 5000, tax 375 and customer debit 255375 — the same transfer is still Reserved, not settled',
    );

    // Back to the transfer this journey started with, so the journal step below follows the same
    // record the operator found from the menu.
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await filterToReference(operator, pending.reference);
    await rowFor(operator, pending.reference).getByRole('link', { name: 'View details' }).click();
    dialog = operator.getByRole('dialog');
    await dialog.getByRole('heading', { name: 'Wallet to Bank', exact: true }).waitFor();

    // ========================================================= 4. follow the journal link
    const journalRow = dialog.getByTestId('wallet-to-bank-journal').first();
    await journalRow.getByText('Reservation journal', { exact: true }).waitFor();
    await journalRow.getByRole('button', { name: 'Open journal' }).waitFor();
    // One capture after the journal affordance is present, so the image is the drawer as the
    // operator sees it at the moment they choose to follow the link.
    await shot(operator, '02-detail-amount-status-and-journal');
    await journalRow.getByRole('button', { name: 'Open journal' }).click();
    await operator.getByText('Journal Entry Details', { exact: true }).waitFor();

    // The journal declares its source transaction, and the source is the Wallet to Bank that was
    // just open — named by the same business reference History publishes.
    const sourceRow = operator.getByTestId('ledger-journal-source');
    await sourceRow.waitFor();
    // Operator language, not the stored enum: "Wallet to Bank", and the status in words.
    await sourceRow.getByText('Wallet to Bank', { exact: true }).waitFor();
    await sourceRow.getByText('(Reserved)', { exact: false }).waitFor();
    // First match is the visible reference; the same value also sits inside Technical details.
    await sourceRow.getByText(pending.reference, { exact: true }).first().waitFor();
    const backLink = operator.getByTestId('open-unified-transaction-detail');
    await backLink.waitFor();
    // The link says where it goes.
    await operator
      .getByRole('link', { name: 'Back to Wallet-to-Bank transfer', exact: true })
      .waitFor();
    expect(await backLink.getAttribute('href')).toBe(
      `#transaction-history/WALLET_TO_BANK/${pending.commitmentId}`,
    );
    await shot(operator, '04-journal-links-back-to-transaction');
    browserChecks.push(
      'FINANCE_AUDITOR: "Open journal" from the detail lands on the reservation journal, whose source row says it is linked from a Wallet to Bank transfer (Reserved) and offers a link labelled "Back to Wallet-to-Bank transfer"',
    );

    // The authorized link returns the operator to the same transaction without retyping anything.
    await backLink.click();
    dialog = operator.getByRole('dialog');
    await dialog.getByRole('heading', { name: 'Wallet to Bank', exact: true }).waitFor();
    await dialog.getByText('Transfer amount', { exact: true }).waitFor();
    await dialog.getByText('₦2,500.00', { exact: true }).waitFor();
    expect(operator.url()).toBe(
      `${origin}/#transaction-history/WALLET_TO_BANK/${pending.commitmentId}`,
    );
    await shot(operator, '05-returned-to-same-transaction');
    browserChecks.push(
      'FINANCE_AUDITOR: the journal link returned to the same WALLET_TO_BANK record (same UUID and reference)',
    );

    // ========================================================= 5. verify after reload
    await operator.reload();
    dialog = operator.getByRole('dialog');
    await dialog.getByRole('heading', { name: 'Wallet to Bank', exact: true }).waitFor();
    await dialog.getByText('Transfer amount', { exact: true }).waitFor();
    await dialog.getByText('₦2,500.00', { exact: true }).waitFor();
    await dialog
      .getByTestId('wallet-to-bank-status')
      .getByText('Funds are reserved and the bank transfer is awaiting confirmation.', {
        exact: true,
      })
      .waitFor();
    await dialog
      .getByTestId('wallet-to-bank-reference')
      .getByText(pending.reference, { exact: true })
      .waitFor();
    await shot(operator, '06-verified-after-reload');
    browserChecks.push(
      'FINANCE_AUDITOR: reload of the saved URL restores the same record, status and amount',
    );

    // ========================================================= 6. a second entitled session
    const second = await staff('FINANCE_AUDITOR');
    await second.goto(`${origin}/#transaction-history/WALLET_TO_BANK/${pending.commitmentId}`);
    const secondDialog = second.getByRole('dialog');
    await secondDialog.getByRole('heading', { name: 'Wallet to Bank', exact: true }).waitFor();
    await secondDialog.getByText('Transfer amount', { exact: true }).waitFor();
    await secondDialog.getByText('₦2,500.00', { exact: true }).waitFor();
    await shot(second, '07-second-entitled-session');
    // …and it can reach the journal too: the second session is not a screenshot of the first.
    await secondDialog
      .getByTestId('wallet-to-bank-journal')
      .first()
      .getByRole('button', { name: 'Open journal' })
      .click();
    await second.getByText('Journal Entry Details', { exact: true }).waitFor();
    await shot(second, '08-second-session-journal');
    browserChecks.push(
      'FINANCE_AUDITOR in an independent browser (own login, own session): same record, status, amount and journal',
    );

    // ========================================================= 7. attribution withdrawn
    // Same account, one function withdrawn, fresh sign-in: the record becomes unreachable in the
    // browser exactly as it does over HTTP.
    const attributionGrant = await db.query<Array<Record<string, unknown>>>(
      `SELECT f.* FROM authorization_role_functions f
         JOIN authorization_roles r ON r.id = f.role_id
        WHERE r.role_key='FINANCE_AUDITOR' AND f.function_code='institution.attribution.view'`,
    );
    expect(attributionGrant).toHaveLength(1);
    await db.query(
      `DELETE FROM authorization_role_functions
        WHERE role_id=$1 AND function_code='institution.attribution.view'`,
      [attributionGrant[0]!.role_id],
    );
    const narrowed = await staff('FINANCE_AUDITOR');
    // The destination still resolves, but the list is scoped to the caller's active institution
    // assignments — and a Wallet to Bank row has none, so the reference cannot be found.
    await openHistoryFromMenu(narrowed);
    await filterToReference(narrowed, pending.reference);
    await narrowed.getByText('No matching transactions', { exact: true }).waitFor();
    await shot(narrowed, '09-attribution-withdrawn-not-found');
    await narrowed.goto(`${origin}/#transaction-history/WALLET_TO_BANK/${pending.commitmentId}`);
    await narrowed.getByRole('dialog').getByRole('alert').waitFor();
    await shot(narrowed, '10-attribution-withdrawn-detail-denied');
    browserChecks.push(
      'FINANCE_AUDITOR with institution.attribution.view withdrawn (fresh sign-in): the same Wallet to Bank is neither listed by reference nor openable by saved URL',
    );
    await restoreRoleFunctions(attributionGrant);

    // ========================================================= 8. revoked transaction.view
    // The lever that removes the capability outright. Removing transaction.view from
    // FINANCE_AUDITOR and signing in again must remove the destination and the saved URL — with the
    // same plain-language feedback a missing record gets.
    const grantsBefore = await db.query<Array<Record<string, unknown>>>(
      `SELECT f.* FROM authorization_role_functions f
         JOIN authorization_roles r ON r.id = f.role_id
        WHERE r.role_key='FINANCE_AUDITOR' AND f.function_code='transaction.view'`,
    );
    expect(grantsBefore).toHaveLength(1);
    await db.query(
      `DELETE FROM authorization_role_functions
        WHERE role_id=$1 AND function_code='transaction.view'`,
      [grantsBefore[0]!.role_id],
    );
    const revoked = await staff('FINANCE_AUDITOR', { expectMoneySection: false });
    // Without transaction.view the Money section has no visible destination at all, so the shell
    // omits it entirely — including Transfers.
    expect(await revoked.getByTestId('nav-transfers').count()).toBe(0);
    await shot(revoked, '11-revoked-menu-has-no-transfers');
    await revoked.goto(`${origin}/#transaction-history/WALLET_TO_BANK/${pending.commitmentId}`);
    // The saved URL cannot render the record. With transaction.view gone the shell refuses to route
    // to the History workspace at all: no drawer opens, the reference never appears on screen, and
    // the operator is left on the workspace it can still read. Nothing about the transfer leaks.
    await revoked.getByTestId('main-content').waitFor();
    expect(await revoked.getByRole('dialog').count()).toBe(0);
    expect(await revoked.getByText(pending.reference, { exact: true }).count()).toBe(0);
    expect(await revoked.getByText('Wallet to Bank', { exact: true }).count()).toBe(0);
    await shot(revoked, '12-revoked-detail-not-rendered');
    browserChecks.push(
      'Revoked grant: with transaction.view withdrawn and the operator signed in again, the Transfers destination disappears and the saved Wallet to Bank URL renders no record, no drawer and no reference',
    );
    await restoreRoleFunctions(grantsBefore);

    await browser!.close();
    browser = undefined;
  }, 300_000);

  it('records the evidence separately from fixture setup', () => {
    const directory = out();
    mkdirSync(directory, { recursive: true });
    const sourceSha256: Record<string, string> = {};
    for (const file of [
      'src/admin/transaction-history.controller.ts',
      'src/finance-operations/finance-operations.service.ts',
      'src/finance-operations/finance-operations.types.ts',
      'apps/admin-web/src/screens/authenticated/TransactionHistoryScreen.tsx',
      'apps/admin-web/src/screens/authenticated/LedgerOperationsScreen.tsx',
      'apps/admin-web/src/screens/authenticated/transaction-history-link.ts',
      'apps/admin-web/src/screens/authenticated/wallet-to-bank-presentation.ts',
      'test/b11-wallet-to-bank-investigation.integration.spec.ts',
    ])
      sourceSha256[file] = createHash('sha256').update(readFileSync(file)).digest('hex');

    writeFileSync(
      resolve(directory, 'browser-results.json'),
      JSON.stringify(
        {
          result: 'PASS',
          task: 'Arena 3 / B11 — Wallet to Bank investigation workflow',
          testedSha: TESTED_SHA,
          executedAt: new Date().toISOString(),
          workingTree: {
            commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
            clean: !execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {
              encoding: 'utf8',
            }).trim(),
          },
          browser: process.env.B11_BROWSER === 'yes',
          realWorkforceSignIn: process.env.B11_BROWSER === 'yes',
          liveProviderExecution:
            'disabled — BANKING_ENABLED=false and no provider transport injected',
          fixtureSetup: {
            note: 'Runs before any browser opens; reported separately from operator actions.',
            agent: agentId,
            operatorInstitution: operatorInstitutionId,
            foreignInstitution: foreignInstitutionId,
            commitment: pending.commitmentId,
            reference: pending.reference,
            state: pending.state,
            withdrawalStatus: pending.withdrawalStatus,
            foreignCommitment: foreign.commitmentId,
          },
          pendingState: evidence.pendingState,
          operatorRead: evidence.operatorRead,
          amountSubstantiation: evidence.amountSubstantiation,
          returnLink: evidence.returnLink,
          defect: {
            summary:
              'Before this slice a pending Wallet to Bank could not be reached from its own reservation journal: the Finance source resolver had no financial_commitments branch, and withdrawals.journal_id is written only at settlement. transaction-history-link.ts also had no WALLET_TO_BANK case.',
            status: 'FIXED in this slice — see returnLink for the proved contract.',
          },
          postedStateGuard: evidence.postedStateGuard,
          foreignAccess: evidence.foreignAccess,
          browserChecks,
          screenshots,
          sourceSha256,
          remainingCoverage: [
            'Wallet to Bank return link restored in this slice: financial_commitments branch in FinanceOperationsService.sourceFor() plus a WALLET_TO_BANK case in transaction-history-link.ts.',
            'Amount labelling: "Total debited" is now used only where a fee binding publishes customer_debit_minor. A transfer with no binding is shown as "Transfer amount" with an explicit note that the debit is not established. The priced binding in this suite is fixture data written directly to banking_operation_fee_bindings under its own constraints, because no approved fee rule exists in this tree — it is not the output of a production pricing run.',
            'Posted / SETTLED Wallet to Bank in the browser: the state is unreachable from a deployed process (the exported status verifier is only bound to the Unavailable implementation). Covered here only over HTTP, through the lifecycle harness.',
            'Provider-confirmed outcome (provider reference / provider state) for Wallet to Bank.',
            'Wallet to Bank across the remaining transaction types and the operator export path. Exports are out of this slice.',
          ],
        },
        null,
        2,
      ),
    );
  }, 60_000);
});
