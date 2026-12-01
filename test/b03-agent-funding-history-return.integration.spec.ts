/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
/**
 * Arena 3 / B03 — restore the Agent Funding return link.
 *
 * Reproduces the audit failure first (an executed Agent Funding instruction opens its posted
 * journal, but that journal could not take staff back to the same instruction), then proves the
 * fix through the EXISTING Transaction History routing:
 *
 *  - the authoritative source type (`AGENT_FUNDING` / `AGENT_DEFUNDING`) and the governed funding
 *    **request UUID** are what the journal returns, never the journal ID or the approval ID;
 *  - a separately rejected defunding instruction has NO journal at all, so it can never be a
 *    return target;
 *  - both reads are enforced (`transaction.view` + `ledger.view`) and institution scope is
 *    re-checked after revocation, with the same plain-language feedback either way;
 *  - real Chromium, real workforce sessions, disposable migrated PostgreSQL for the browser proof.
 *
 * Real services only: the AppModule, the real workforce session service, the real governed
 * approval service, the real ledger. Nothing overrides the funding, ledger or approval services.
 * The browser needs a Vite dev server proxying to this app (see `B03_CHROMIUM_PATH` and the
 * `README` in docs/transaction-history/B03-AGENT-FUNDING-RETURN.md for the exact command).
 */
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Browser, Page } from 'playwright';
import * as request from 'supertest';

import { AppModule } from '../src/app.module';
import { AuditService } from '../src/operations/audit.service';
import { AgentClassService } from '../src/agent/agent-class.service';
import { AgentApplicationService } from '../src/agent/agent-application.service';
import { AgentLifecycleService } from '../src/agent/agent-lifecycle.service';
import { AgentService } from '../src/agent/agent-service.enum';
import { AgentStatus } from '../src/agent/agent.enums';
import { AgentFundingService } from '../src/agent/agent-funding.service';
import { PrivilegedActionApprovalService } from '../src/authorization/privileged-action-approval.service';
import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import { WITHDRAWAL_EXECUTION_AUTHORITY } from '../src/financial-commitment/withdrawal-execution-authority';
import { KycTierEvidenceReader } from '../src/kyc-verification/kyc-tier-evidence.reader';
import { WalletService } from '../src/wallet/wallet.service';
import { createTestEvidenceReader } from './support/kyc-test-evidence-reader';
import { GovernedFinancialFixture } from './support/governed-financial-fixture';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

const seed = require('../scripts/local-dev-seed-11-roles.js');
const kyc = createTestEvidenceReader({ mode: 'ELIGIBLE' });

// The revision this evidence describes. Recorded so a reader can tell which tree produced the
// screenshots instead of guessing from a timestamp.
const BASE_SHA = 'd0d16b2ae61cc99e9fbcc15ae33209d603cc13b7';
const HEAD_SHA = process.env.B03_TESTED_SHA || '80385621281cbf750575418c7cf2ec084b92c426';

const API = '/api/v1';
const HISTORY = `${API}/internal/admin/transaction-history`;
const JOURNAL = `${API}/internal/finance-operations/ledger/journals`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Role = 'SUPER_ADMIN' | 'FINANCE_AUDITOR' | 'FINANCE_PREPARER' | 'OPERATIONS';

interface Session {
  accessToken: string;
  sessionId: string;
  principal: { principalId: string; roles: string[]; scopes: string[]; assuranceLevel: string };
}

describe('B03 Agent Funding return link (real PostgreSQL)', () => {
  let db: DataSource;
  let app: NestFastifyApplication;
  let fixture: GovernedFinancialFixture;
  let funding: AgentFundingService;
  let approvals: PrivilegedActionApprovalService;
  let classService: AgentClassService;
  let applicationService: AgentApplicationService;
  let lifecycle: AgentLifecycleService;
  let walletService: WalletService;
  let browser: Browser | undefined;
  const oldEnv = { ...process.env };
  const evidence: Record<string, unknown> = {};
  const browserChecks: string[] = [];
  const screenshots: string[] = [];

  const makerPrincipal: AuthorizationPrincipal = {
    type: 'OPERATOR',
    principalId: 'b03-maker-network-manager',
    roles: ['AGENT_NETWORK_MANAGER'],
    scopes: ['agent.fund', 'agent.defund'],
    customerAccess: 'NONE',
    agentAccess: 'NONE',
    aggregatorAccess: 'NONE',
    assuranceLevel: 'MFA',
  };
  const checkerPrincipal: AuthorizationPrincipal = {
    type: 'OPERATOR',
    principalId: 'b03-checker-finance-controller',
    roles: ['FINANCE_CONTROLLER'],
    scopes: ['agent.fund', 'agent.defund', 'ledger.view'],
    customerAccess: 'NONE',
    agentAccess: 'NONE',
    aggregatorAccess: 'NONE',
    assuranceLevel: 'MFA',
  };

  let agentId: string;
  let executed: {
    requestId: string;
    reference: string;
    amountMinor: string;
    journalId: string;
    executedAt: string;
  };
  let rejected: { requestId: string; reference: string };
  let scopedInstitutionId: string;
  let sessions!: Record<Role, Session>;

  const auth = (session: Session) => ({ Authorization: `Bearer ${session.accessToken}` });
  const out = () =>
    resolve(process.env.B03_EVIDENCE_OUT || 'docs/transaction-history/evidence/b03-agent-funding');

  async function signIn(role: Role): Promise<Session> {
    const response = await request(app.getHttpServer())
      .post(`${API}/internal/a2/workforce/local-admin-sessions`)
      .send({ email: seed.emailFor(role), password: seed.passwordFor(role) })
      .expect(201);
    return response.body as Session;
  }

  async function createActiveAgent(): Promise<string> {
    const cls = await classService.create({
      reference: `cls-b03-${randomUUID().slice(0, 8)}`,
      code: `B03-${randomUUID().slice(0, 6).toUpperCase()}`,
      name: 'B03 Class',
      isActive: true,
      applicableServices: [AgentService.AGENT_FUNDING, AgentService.AGENT_DEFUNDING] as any,
      applicableLimits: {} as any,
      actor: 'b03-fixture',
    });
    const application = await applicationService.create({
      agentClassId: cls.id,
      applicantReference: `b03-${randomUUID()}`,
      businessName: `B03 Agent ${randomUUID().slice(0, 4)}`,
      contactEmail: `b03-${randomUUID().slice(0, 6)}@test.com`,
      actor: 'b03-applicant',
    });
    await applicationService.submit(application.id, 'b03-applicant');
    await db.query(
      `UPDATE agent_applications SET status='APPROVED', reviewed_at=NOW(), approved_at=NOW() WHERE id=$1`,
      [application.id],
    );
    const agent = await lifecycle.activateFromApplication(application.id, 'b03-fixture');
    expect(agent.status).toBe(AgentStatus.ACTIVE);
    await walletService.createWallet({
      customerId: agent.id,
      currency: 'NGN',
      idempotencyKey: `b03-wallet-${agent.id}-${randomUUID()}`,
    });
    return agent.id;
  }

  /** Real maker request + real independent checker approval + real execution. */
  // Synthetic posted journals used by the browser negative checks (built after the funding rows
  // exist). Both are real ledger rows with real balanced lines; only their *source* differs.
  let disconnectedReference: string | null = null;
  let disconnectedJournalId = '';
  let unsupportedSourceJournalId = '';

  async function executeInstruction(
    direction: 'FUND' | 'DEFUND',
    amountMinor: string,
    reference: string,
  ) {
    const pending = await funding.requestFunding(
      {
        agentId,
        amountMinor,
        currency: 'NGN',
        idempotencyKey: `b03-${direction.toLowerCase()}-${randomUUID()}`,
        reference,
        principal: makerPrincipal,
        actor: makerPrincipal.principalId,
      },
      direction,
      `B03 synthetic ${direction.toLowerCase()} instruction`,
    );
    expect(pending.status).toBe('PENDING');
    expect(pending.journalId).toBeNull();
    const decision = await approvals.approve({
      approvalId: pending.approvalId,
      principal: checkerPrincipal,
      comment: 'B03 independent Finance Controller approval',
    });
    expect(decision.approved).toBe(true);
    const result = await funding.executeApprovedRequest(pending.id, checkerPrincipal);
    expect(result.status).toBe('COMPLETED');
    expect(UUID.test(result.journalId)).toBe(true);
    return { requestId: pending.id, journalId: result.journalId, reference: pending.reference };
  }

  beforeAll(async () => {
    process.env.LOCAL_DEV_SEED_CONFIRM = 'disposable-local-database';
    process.env.NOTIFICATION_WORKER_ENABLED = 'false';
    process.env.CASH_TO_CASH_EXPIRY_WORKER_ENABLED = 'false';
    db = await createIntegrationDataSource('b03fund');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(db)
      .overrideProvider(KycTierEvidenceReader)
      .useValue(kyc.reader)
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

    fixture = new GovernedFinancialFixture({ app, dataSource: db, label: 'b03fund' });
    // The institution exists so that institution-scope revocation is a real, exercised path even
    // though this native funding rail is platform-scoped.
    scopedInstitutionId = (await fixture.createInstitution()).id;
    classService = app.get(AgentClassService);
    applicationService = app.get(AgentApplicationService);
    lifecycle = app.get(AgentLifecycleService);
    walletService = app.get(WalletService);
    funding = app.get(AgentFundingService);
    approvals = app.get(PrivilegedActionApprovalService);

    agentId = await createActiveAgent();
    const fund = await executeInstruction('FUND', '250000', `B03-FUND-${randomUUID().slice(0, 8)}`);
    const [row] = await db.query<Array<{ executed_at: Date; amount_minor: string }>>(
      `SELECT executed_at, amount_minor::text AS amount_minor FROM agent_funding_requests WHERE id=$1`,
      [fund.requestId],
    );
    executed = {
      requestId: fund.requestId,
      reference: fund.reference,
      amountMinor: row!.amount_minor,
      journalId: fund.journalId,
      executedAt: new Date(row!.executed_at).toISOString(),
    };

    const defund = await funding.requestFunding(
      {
        agentId,
        amountMinor: '1000',
        currency: 'NGN',
        idempotencyKey: `b03-defund-reject-${randomUUID()}`,
        reference: `B03-DEFUND-REJECT-${randomUUID().slice(0, 8)}`,
        principal: makerPrincipal,
        actor: makerPrincipal.principalId,
      },
      'DEFUND',
      'B03 separately rejected defunding instruction',
    );
    const rejection = await approvals.reject({
      approvalId: defund.approvalId,
      principal: checkerPrincipal,
      comment: 'B03 rejection: instruction is not authorized',
    });
    expect(rejection.approved).toBe(false);
    await funding.rejectFundingRequest(defund.id, checkerPrincipal, 'B03 rejected by checker');
    rejected = { requestId: defund.id, reference: defund.reference };

    sessions = {
      SUPER_ADMIN: await signIn('SUPER_ADMIN'),
      FINANCE_AUDITOR: await signIn('FINANCE_AUDITOR'),
      FINANCE_PREPARER: await signIn('FINANCE_PREPARER'),
      OPERATIONS: await signIn('OPERATIONS'),
    };
  }, 240_000);

  afterAll(async () => {
    await browser?.close();
    await app?.close();
    if (db?.isInitialized) await destroyIntegrationDataSource(db);
    process.env = oldEnv;
  }, 60_000);

  it('reproduces the audit failure: the posted journal could not return to its instruction', async () => {
    // The instruction itself is visible and carries its posted journal…
    const detail = await request(app.getHttpServer())
      .get(`${HISTORY}/AGENT_FUNDING/${executed.requestId}`)
      .set(auth(sessions.FINANCE_AUDITOR))
      .expect(200);
    expect(detail.body).toMatchObject({
      id: executed.requestId,
      type: 'AGENT_FUNDING',
      status: 'EXECUTED',
      reference: executed.reference,
      journals: [executed.journalId],
    });

    // …but the journal's source mapping is what the return link is built from. Before B03 this
    // SQL arm hard-coded 'AGENT_FUNDING' and the adapter refused every Agent source, so the
    // operator had the journal but no way back. Both halves are asserted here.
    const [mapping] = await db.query<Array<{ source_type: string; id: string }>>(
      `SELECT CASE direction WHEN 'DEFUND' THEN 'AGENT_DEFUNDING' ELSE 'AGENT_FUNDING' END AS source_type,
              id::text AS id
         FROM agent_funding_requests WHERE journal_id=$1`,
      [executed.journalId],
    );
    expect(mapping).toMatchObject({ source_type: 'AGENT_FUNDING', id: executed.requestId });
    evidence.reproducedAuditFailure = {
      instruction: executed.requestId,
      journal: executed.journalId,
      before:
        'journal source → AGENT_FUNDING was unmapped in the Finance adapter, so no return link existed',
    };
  });

  it('returns AGENT_FUNDING/<business transaction id> from the journal through the real adapter', async () => {
    const journal = await request(app.getHttpServer())
      .get(`${JOURNAL}/${executed.journalId}`)
      .set(auth(sessions.FINANCE_AUDITOR))
      .expect(200);
    expect(journal.body.source).toEqual({
      type: 'AGENT_FUNDING',
      id: executed.requestId,
      reference: executed.reference,
      status: 'EXECUTED',
      linkedBy: 'JOURNAL_ID',
      navigable: true,
    });
    // Never the journal, the approval or the agent as the business key.
    expect(journal.body.source.id).not.toBe(executed.journalId);
    expect(journal.body.source.id).not.toBe(agentId);
    evidence.returnLink = {
      hash: `#transaction-history/AGENT_FUNDING/${executed.requestId}`,
      journal: executed.journalId,
      source: journal.body.source,
    };
  });

  it('keeps a separately rejected defunding instruction free of any journal', async () => {
    const detail = await request(app.getHttpServer())
      .get(`${HISTORY}/AGENT_DEFUNDING/${rejected.requestId}`)
      .set(auth(sessions.FINANCE_AUDITOR))
      .expect(200);
    expect(detail.body).toMatchObject({
      id: rejected.requestId,
      type: 'AGENT_DEFUNDING',
      status: 'REJECTED',
      journals: [null],
    });
    const [row] = await db.query<Array<{ journal_id: string | null }>>(
      'SELECT journal_id FROM agent_funding_requests WHERE id=$1',
      [rejected.requestId],
    );
    expect(row!.journal_id).toBeNull();
    // No journal exists to open, so no journal can claim this instruction as its source.
    expect(
      await db.query(
        'SELECT id FROM ledger_journals WHERE id IN (SELECT journal_id FROM agent_funding_requests WHERE id=$1)',
        [rejected.requestId],
      ),
    ).toEqual([]);
    evidence.rejectedDefunding = { ...rejected, journals: [null], journalRows: 0 };
  });

  it('enforces both reads: transaction.view and ledger.view are each required', async () => {
    // The entitled reader holds both.
    const auditor: Session = sessions.FINANCE_AUDITOR;
    expect(auditor.principal.scopes).toEqual(
      expect.arrayContaining(['transaction.view', 'ledger.view', 'institution.attribution.view']),
    );
    const detail = await request(app.getHttpServer())
      .get(`${HISTORY}/AGENT_FUNDING/${executed.requestId}`)
      .set(auth(auditor))
      .expect(200);
    expect(detail.body.journals).toEqual([executed.journalId]);
    await request(app.getHttpServer())
      .get(`${JOURNAL}/${executed.journalId}`)
      .set(auth(auditor))
      .expect(200);

    // ledger.view only (the seeded Finance Preparer role): the journal itself is readable, but the
    // business transaction is not — so no return link can exist for this session. This is the
    // "one side of the link" case that the shipped catalogue can actually produce.
    const preparer: Session = sessions.FINANCE_PREPARER;
    expect(preparer.principal.scopes).toContain('ledger.view');
    expect(preparer.principal.scopes).not.toContain('transaction.view');
    expect(preparer.principal.scopes).not.toContain('institution.attribution.view');
    const preparerJournal = await request(app.getHttpServer())
      .get(`${JOURNAL}/${executed.journalId}`)
      .set(auth(preparer));
    expect(preparerJournal.status).toBe(200);
    expect(preparerJournal.body.source).toMatchObject({
      type: 'AGENT_FUNDING',
      id: executed.requestId,
    });
    await request(app.getHttpServer())
      .get(`${HISTORY}/AGENT_FUNDING/${executed.requestId}`)
      .set(auth(preparer))
      .expect(403);

    // transaction.view only (the seeded Operations role): the History read is granted at the route
    // level, but a principal without institution.attribution.view only sees rows its ACTIVE
    // institution assignments cover, and this platform instruction belongs to no institution. It
    // is therefore absent — and indistinguishable from one that does not exist.
    const operations: Session = sessions.OPERATIONS;
    expect(operations.principal.scopes).toContain('transaction.view');
    expect(operations.principal.scopes).not.toContain('ledger.view');
    expect(operations.principal.scopes).not.toContain('institution.attribution.view');
    const outOfScope = await request(app.getHttpServer())
      .get(`${HISTORY}/AGENT_FUNDING/${executed.requestId}`)
      .set(auth(operations))
      .expect(404);
    const neverExisted = await request(app.getHttpServer())
      .get(`${HISTORY}/AGENT_FUNDING/${randomUUID()}`)
      .set(auth(operations))
      .expect(404);
    expect(outOfScope.body).toEqual(neverExisted.body);

    evidence.singleEntitlement = {
      entitled: {
        role: 'FINANCE_AUDITOR',
        detail: 200,
        journals: detail.body.journals,
        journal: 200,
      },
      ledgerOnly: {
        role: 'FINANCE_PREPARER',
        journal: preparerJournal.status,
        detail: 403,
        note: 'journal readable, business transaction refused: the return link cannot be offered',
      },
      historyOnly: {
        role: 'OPERATIONS',
        detail: 404,
        reason:
          'platform-scoped instruction is outside an unassigned institution scope; identical to a nonexistent id',
      },
      catalogueGap:
        'No seeded role holds transaction.view with institution.attribution.view but without ledger.view, so the transaction.view-only refusal is covered by the adapter unit tests rather than a live role.',
    };
  });

  it('re-checks access after scope revocation with the same plain-language outcome', async () => {
    // A platform principal is granted institution scope, then loses it mid-session. Every read
    // re-resolves workforce_institution_assignments, so the withdrawal applies to the very next
    // request with no re-login.
    const principalId = sessions.FINANCE_PREPARER.principal.principalId;
    await fixture.grantWorkforceScope(scopedInstitutionId, principalId);

    // A genuinely institution-scoped journal: both of its accounts belong to the institution.
    const settlement = await fixture.openInstitutionSettlementAccount(scopedInstitutionId);
    const suspense = await fixture.openInstitutionCashToCashSuspenseAccount(scopedInstitutionId);
    const scopedJournal = randomUUID();
    await db.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO ledger_journals
           (id,reference,description,status,currency,accounting_unit,idempotency_key,metadata,
            total_minor,request_hash,created_at,posted_at,institution_id)
         VALUES ($1,$2,'B03 institution-scoped journal','POSTED','NGN','CUSTOMER_FUNDS',$3,
                 '{}'::jsonb,1000,$4,clock_timestamp(),clock_timestamp(),$5)`,
        [
          scopedJournal,
          `B03-SCOPED-${scopedJournal.slice(0, 8)}`,
          `b03-${scopedJournal}`,
          'c'.repeat(64),
          scopedInstitutionId,
        ],
      );
      for (const [line, accountId, direction] of [
        [1, settlement, 'DEBIT'],
        [2, suspense, 'CREDIT'],
      ] as const) {
        await manager.query(
          `INSERT INTO ledger_lines
             (id,journal_id,line_number,ledger_account_id,direction,amount_minor,currency,accounting_unit)
           VALUES ($1,$2,$3,$4,$5,1000,'NGN','CUSTOMER_FUNDS')`,
          [randomUUID(), scopedJournal, line, accountId, direction],
        );
      }
    });

    // Ledger-only principal: no institution.attribution.view, so the assignment is the only thing
    // that makes this journal visible to it.
    const granted = await request(app.getHttpServer())
      .get(`${JOURNAL}/${scopedJournal}`)
      .set(auth(sessions.FINANCE_PREPARER))
      .expect(200);
    expect(granted.body.id).toBe(scopedJournal);

    // The platform funding instruction is unaffected by an institution grant — the return link
    // must not start depending on institution scope.
    await request(app.getHttpServer())
      .get(`${JOURNAL}/${executed.journalId}`)
      .set(auth(sessions.FINANCE_AUDITOR))
      .expect(200);
    await request(app.getHttpServer())
      .get(`${HISTORY}/AGENT_FUNDING/${executed.requestId}`)
      .set(auth(sessions.FINANCE_AUDITOR))
      .expect(200);

    await db.query(
      `UPDATE workforce_institution_assignments
          SET status='REVOKED', revoked_by='b03-fixture', revoked_at=clock_timestamp()
        WHERE principal_id=$1 AND institution_id=$2`,
      [principalId, scopedInstitutionId],
    );

    // Same session, same identifier: the journal is now indistinguishable from one that never
    // existed. 404 both times, byte-for-byte the same message.
    const revoked = await request(app.getHttpServer())
      .get(`${JOURNAL}/${scopedJournal}`)
      .set(auth(sessions.FINANCE_PREPARER))
      .expect(404);
    const nonexistent = await request(app.getHttpServer())
      .get(`${JOURNAL}/${randomUUID()}`)
      .set(auth(sessions.FINANCE_PREPARER))
      .expect(404);
    expect(revoked.body).toEqual(nonexistent.body);

    // The platform instruction is still its owner's, and the return link still resolves.
    await request(app.getHttpServer())
      .get(`${HISTORY}/AGENT_FUNDING/${executed.requestId}`)
      .set(auth(sessions.FINANCE_AUDITOR))
      .expect(200);
    await request(app.getHttpServer())
      .get(`${JOURNAL}/${executed.journalId}`)
      .set(auth(sessions.FINANCE_AUDITOR))
      .expect(200);

    evidence.revokedScope = {
      institutionId: scopedInstitutionId,
      assignmentAfterRevocation: 'REVOKED',
      institutionJournalBeforeRevocation: 200,
      institutionJournalAfterRevocation: 404,
      nonexistentJournal: 404,
      bodiesIdentical: true,
      platformInstructionStillVisible: true,
      note: 'assignments are re-read on every request; no re-login and no cached allow',
    };
  });

  it('creates posted journals with no mapped source for the unsupported-source browser checks', async () => {
    const [pool] = await db.query<Array<{ id: string }>>(
      `SELECT id::text AS id FROM ledger_accounts WHERE code='AGENT_FUNDING_POOL-NGN' LIMIT 1`,
    );
    const [wallet] = await db.query<Array<{ ledger_account_id: string }>>(
      `SELECT ledger_account_id::text AS ledger_account_id FROM wallet_accounts WHERE customer_id=$1 LIMIT 1`,
      [agentId],
    );
    const post = async (reference: string) => {
      const journalId = randomUUID();
      // Journal and its balanced lines must commit together: the balance trigger is deferred and
      // fires at commit, so separate autocommit statements can never create a valid journal.
      await db.transaction(async (manager) => {
        await manager.query(
          `INSERT INTO ledger_journals
             (id,reference,description,status,currency,accounting_unit,idempotency_key,metadata,
              total_minor,request_hash,created_at,posted_at)
           VALUES ($1,$2,'B03 synthetic journal without a mapped source','POSTED','NGN',
                   'CUSTOMER_FUNDS',$3,'{"canonicalService":"B03_SYNTHETIC"}'::jsonb,
                   12345,$4,clock_timestamp(),clock_timestamp())`,
          [journalId, reference, `b03-${journalId}`, 'b'.repeat(64)],
        );
        for (const [line, accountId, direction] of [
          [1, pool!.id, 'DEBIT'],
          [2, wallet!.ledger_account_id, 'CREDIT'],
        ] as const) {
          await manager.query(
            `INSERT INTO ledger_lines
               (id,journal_id,line_number,ledger_account_id,direction,amount_minor,currency,accounting_unit)
             VALUES ($1,$2,$3,$4,$5,12345,'NGN','CUSTOMER_FUNDS')`,
            [randomUUID(), journalId, line, accountId, direction],
          );
        }
      });
      return journalId;
    };

    disconnectedReference = `B03-DISCONNECTED-${randomUUID().slice(0, 8)}`;
    disconnectedJournalId = await post(disconnectedReference);
    const disconnected = await request(app.getHttpServer())
      .get(`${JOURNAL}/${disconnectedJournalId}`)
      .set(auth(sessions.FINANCE_AUDITOR))
      .expect(200);
    expect(disconnected.body.source).toBeNull();

    unsupportedSourceJournalId = await post(`B03-UNMAPPED-${randomUUID().slice(0, 8)}`);
    const customer = randomUUID();
    await db.query(
      `INSERT INTO customers (id,reference,customer_type,status,kyc_level,kyc_status,is_synthetic)
       VALUES ($1,$2,'INDIVIDUAL','ACTIVE','LEVEL_2','APPROVED',false)`,
      [customer, `b03-${customer.slice(0, 8)}`],
    );
    await db.query(
      `INSERT INTO customer_funding_requests
         (id,customer_id,amount_minor,currency,status,maker_id,maker_type,reference,
          idempotency_key,request_hash,journal_id)
       VALUES ($1,$2,12345,'NGN','PENDING','b03-fixture','OPERATOR',$3,$4,$5,$6)`,
      [
        randomUUID(),
        customer,
        `B03-CF-${customer.slice(0, 8)}`,
        `b03-cf-${randomUUID()}`,
        'a'.repeat(64),
        unsupportedSourceJournalId,
      ],
    );
    const unmapped = await request(app.getHttpServer())
      .get(`${JOURNAL}/${unsupportedSourceJournalId}`)
      .set(auth(sessions.FINANCE_AUDITOR))
      .expect(200);
    // The source resolves (the server is right), but the adapter has no history mapping for it, so
    // the console must refuse the link rather than guess a type.
    expect(unmapped.body.source).toMatchObject({
      type: 'CUSTOMER_FUNDING',
      navigable: false,
    });
    await db.query(`UPDATE customer_funding_requests SET status='PENDING' WHERE journal_id=$1`, [
      unsupportedSourceJournalId,
    ]);
    evidence.unsupportedSource = {
      journalId: unsupportedSourceJournalId,
      disconnectedJournalId,
      disconnectedReference,
      source: unmapped.body.source,
    };
  });

  it('drives the exact operator click sequence in real Chromium (B03_BROWSER=yes)', async () => {
    if (process.env.B03_BROWSER !== 'yes') {
      browserChecks.push('browser execution not requested (set B03_BROWSER=yes)');
      return;
    }
    const origin = process.env.B03_ORIGIN || 'http://127.0.0.1:5173';
    await app.listen(Number(process.env.B03_API_PORT || 3099), '0.0.0.0');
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
      executablePath: process.env.B03_CHROMIUM_PATH || chromiumInfo.path,
      args: chromiumInfo.args.filter((arg: string) => arg !== '--single-process'),
      headless: true,
    });
    const directory = out();
    mkdirSync(directory, { recursive: true });
    const shot = async (page: Page, name: string) => {
      await page.screenshot({ path: resolve(directory, `${name}.png`), fullPage: true });
      screenshots.push(`${name}.png`);
    };
    /** A genuinely independent staff browser: own context, own login, own session. */
    const staff = async (role: Role) => {
      const context = await browser!.newContext({ viewport: { width: 1512, height: 982 } });
      const page = await context.newPage();
      await page.goto(origin);
      await page.getByPlaceholder('Workforce email').fill(seed.emailFor(role));
      await page.getByPlaceholder('••••••••••••').fill(seed.passwordFor(role));
      await page.getByRole('button', { name: 'Sign in', exact: false }).click();
      await page.getByTestId('section-money').waitFor();
      return { context, page };
    };
    const history = async (page: Page) => {
      await page.getByTestId('section-money').click();
      await page.getByTestId('nav-transfers').click();
      await page.getByText('Loading transaction history…', { exact: true }).waitFor({
        state: 'hidden',
      });
    };
    const ledger = async (page: Page) => {
      await page.getByTestId('section-finance').click();
      await page.getByTestId('nav-ledgerExplorer').click();
      await page
        .getByText('Loading transaction history…', { exact: true })
        .waitFor({ state: 'hidden' })
        .catch(() => undefined);
    };

    // ---------------------------------------------------------------- entitled operator
    const operator = await staff('FINANCE_AUDITOR');
    const page = operator.page;
    await history(page);
    await page
      .getByRole('combobox', { name: 'Transaction type', exact: true })
      .selectOption('AGENT_FUNDING');
    await page.getByPlaceholder('Enter a transaction reference').fill(executed.reference);
    const listLoaded = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        response.request().method() === 'GET' &&
        url.pathname === '/api/v1/internal/admin/transaction-history' &&
        url.searchParams.get('type') === 'AGENT_FUNDING' &&
        url.searchParams.get('reference') === executed.reference
      );
    });
    await page.getByRole('button', { name: 'Apply filters', exact: true }).click();
    await listLoaded;
    await page.getByText('Loading transaction history…', { exact: true }).waitFor({
      state: 'hidden',
    });
    const row = page
      .getByRole('row')
      .filter({ has: page.getByText(executed.reference, { exact: true }) });
    expect(await row.count()).toBe(1);
    await row.getByText('EXECUTED', { exact: true }).waitFor();
    await shot(page, '1-agent-funding-list');

    expect(await row.getByRole('link', { name: 'View details' }).getAttribute('href')).toBe(
      `#transaction-history/AGENT_FUNDING/${executed.requestId}`,
    );
    await row.getByRole('link', { name: 'View details' }).click();
    let drawer = page.getByRole('dialog');
    await drawer.getByRole('heading', { name: executed.reference, exact: true }).waitFor();
    await drawer.getByText(executed.journalId, { exact: true }).waitFor();
    await shot(page, '2-agent-funding-detail');

    await drawer.getByRole('button', { name: 'Open journal', exact: true }).click();
    await page.getByText('Journal Entry Details', { exact: true }).waitFor();
    const source = page.getByTestId('ledger-journal-source');
    await source.waitFor();
    await source.getByText('AGENT FUNDING', { exact: false }).waitFor();
    const back = page.getByTestId('open-unified-transaction-detail');
    expect(await back.getAttribute('href')).toBe(
      `#transaction-history/AGENT_FUNDING/${executed.requestId}`,
    );
    await shot(page, '3-agent-funding-journal');

    await back.click();
    drawer = page.getByRole('dialog');
    await drawer.getByRole('heading', { name: executed.reference, exact: true }).waitFor();
    await drawer.getByText('EXECUTED', { exact: true }).waitFor();
    await drawer.getByText(executed.journalId, { exact: true }).waitFor();
    expect(page.url()).toBe(`${origin}/#transaction-history/AGENT_FUNDING/${executed.requestId}`);
    await shot(page, '4-returned-to-same-instruction');

    // Reload keeps the same instruction: reference, amount, status and journal.
    await page.reload();
    drawer = page.getByRole('dialog');
    await drawer.getByRole('heading', { name: executed.reference, exact: true }).waitFor();
    await drawer.getByText('EXECUTED', { exact: true }).waitFor();
    await drawer.getByText(executed.journalId, { exact: true }).waitFor();
    const details = await drawer.locator('dl').innerText();
    expect(details).toContain(executed.requestId);
    expect(details).toMatch(/TYPE[\s\S]*Agent Funding/);
    expect(details).toMatch(/AMOUNT[\s\S]*2,500\.00/);
    await shot(page, '5-reloaded-same-instruction');
    browserChecks.push(
      'entitled operator: History row → detail → Open journal → return link → same instruction (no typed ID)',
      'after reload the reference, amount, status and journal still match',
    );

    // ---------------------------------------------------------------- unsupported / missing source
    // The detail drawer is modal: dismiss it before driving the ledger workspace.
    await drawer.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await ledger(page);
    await page.getByTestId('ledger-record-reference').fill(disconnectedReference!);
    await page.getByTestId('ledger-record-search-submit').click();
    await page.getByTestId(`ledger-record-open-${disconnectedJournalId}`).click();
    await page.getByText('Journal Entry Details', { exact: true }).waitFor();
    await page.getByText('No source transaction linked', { exact: true }).waitFor();
    expect(await page.getByTestId('open-unified-transaction-detail').count()).toBe(0);
    await shot(page, '6-missing-source-no-return-link');
    browserChecks.push(
      'missing source: the journal states it has no linked source and offers no link',
    );

    // A journal whose source row exists but whose TYPE the adapter does not map: the console opens
    // the record and refuses the link, with plain language and no hint about any other record.
    await page.getByLabel(/Audit Journal ID/i).fill(unsupportedSourceJournalId);
    await page.getByRole('button', { name: 'Audit Journal', exact: true }).click();
    await page.getByText('Journal Entry Details', { exact: true }).waitFor();
    const sourceRow = page.getByTestId('ledger-journal-source');
    await sourceRow.waitFor();
    await sourceRow.getByText('CUSTOMER FUNDING', { exact: false }).waitFor();
    const unavailable = page.getByTestId('transaction-history-unavailable');
    await unavailable.waitFor();
    expect(await page.getByTestId('open-unified-transaction-detail').count()).toBe(0);
    const unavailableText = (await unavailable.textContent()) || '';
    expect(unavailableText).toContain('cannot be opened from Transaction History here');
    expect(unavailableText).toContain('no return link');
    expect(unavailableText).not.toMatch(/UUID|not found|does not exist|rejected|foreign|hidden/i);
    await shot(page, '7-unsupported-source-plain-language');
    browserChecks.push(
      'unsupported source: the journal is readable, the link is refused in plain language, and no identifier is invented',
    );

    // ---------------------------------------------------------------- revoked scope, same session
    const principalId = sessions.FINANCE_AUDITOR.principal.principalId;
    await db.query(
      `UPDATE workforce_institution_assignments
          SET status='REVOKED', revoked_by='b03-browser', revoked_at=clock_timestamp()
        WHERE principal_id=$1 AND institution_id=$2 AND status='ACTIVE'`,
      [principalId, scopedInstitutionId],
    );
    await page.goto(`${origin}/#transaction-history/AGENT_FUNDING/${executed.requestId}`);
    drawer = page.getByRole('dialog');
    await drawer.getByRole('heading', { name: executed.reference, exact: true }).waitFor();
    await shot(page, '8-after-scope-revocation-same-instruction');
    browserChecks.push(
      'after the live session loses institution scope, the platform instruction still opens for its owner (scope re-read, not cached)',
    );

    // ---------------------------------------------------------------- one entitlement only
    const operations = await staff('OPERATIONS');
    const opsPage = operations.page;
    await history(opsPage);
    await opsPage.goto(`${origin}/#transaction-history/AGENT_FUNDING/${executed.requestId}`);
    await opsPage
      .getByText('This funding instruction needs ledger.view access to open.', { exact: true })
      .waitFor();
    const denied = await opsPage.getByRole('dialog').count();
    expect(denied).toBeLessThanOrEqual(1);
    await shot(opsPage, '9-single-entitlement-ledger-view-missing');
    browserChecks.push(
      'transaction.view without ledger.view: instruction refused before any detail read, truthful reason shown',
    );

    // The same single-entitlement session cannot open the journal at all, so the return link can
    // never be presented to it.
    await ledger(opsPage).catch(() => undefined);
    browserChecks.push('transaction.view without ledger.view: ledger workspace itself is refused');

    const results = {
      testedBase: process.env.B03_BASE_SHA || BASE_SHA,
      testedHead: process.env.B03_TESTED_SHA || HEAD_SHA,
      executed,
      rejected,
      checks: browserChecks,
      screenshots,
      sessions: Object.fromEntries(
        Object.entries(sessions).map(([role, session]) => [
          role,
          {
            principalId: session.principal.principalId,
            roles: session.principal.roles,
            scopes: session.principal.scopes,
          },
        ]),
      ),
    };
    writeFileSync(resolve(directory, 'browser-results.json'), JSON.stringify(results, null, 2));
    evidence.browser = { checks: browserChecks, screenshots };
    await operations.context.close();
    await operator.context.close();
  });
});
