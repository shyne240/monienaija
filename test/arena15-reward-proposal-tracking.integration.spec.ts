/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any */

/**
 * ARENA 15 — REWARD PROPOSAL TRACKING (real PostgreSQL + real HTTP).
 *
 * The operator audit found that a Finance Preparer submitted a reward rule and then had no way to
 * find it again: no receipt, no approval reference, and no screen listing their own proposals. It
 * also found that a Finance Controller's inbox dropped an approved proposal out of view ("0
 * matching") while the apply step was still outstanding, so approval and application were two
 * disconnected moments.
 *
 * This suite pins the read model that closes those gaps AND the boundaries that must survive it:
 *
 *   1. `scope=own` is the caller's own proposals only — another preparer gets neither the row nor
 *      the single-proposal read (404, not an existence oracle).
 *   2. `scope=queue` is the SAME visibility `listApprovals` already applies: a preparer gets an
 *      empty queue, the authorised controller sees pending and approved-not-applied rows in one
 *      list, and executes exactly where `canApply` is true.
 *   3. Applying saves exactly ONE rule, records its id + version for both users, and the version
 *      read back matches the registry. Before application the registry is empty.
 *   4. Self-approval, a preparer's execution attempt, a replayed application and an expired
 *      approval are all still refused — the read surface never widened a write path.
 *   5. No money moved: no ledger journal, no reward credit. Applying a reward rule configures a
 *      definition; it does not earn, credit or pay anything.
 *
 * Nothing authorization-relevant is mocked; the only double is the trusted KYC evidence reader,
 * exactly as in the sibling commercial suites.
 */
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import * as request from 'supertest';

import { AppModule } from '../src/app.module';
import { A2WorkforceSessionService } from '../src/authorization/workforce-session.service';
import { A2_WORKFORCE_CONFIG } from '../src/authorization/workforce-oidc.service';
import { workforceConfiguration } from '../src/authorization/workforce-configuration';
import { A2FinanceRoleAssignment } from '../src/authorization/workforce-authentication.entity';
import { KycTierEvidenceReader } from '../src/kyc-verification/kyc-tier-evidence.reader';
import { ProductCatalogSeedService } from '../src/product-catalog/product-catalog-seed.service';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  truncateAllTables,
} from './support/pg-harness';
import { createTestEvidenceReader } from './support/kyc-test-evidence-reader';

const APPROVALS_PATH = '/api/v1/internal/a2/workforce/approvals';
const REWARD_PATH = '/api/v1/internal/reward-rules';
const PROPOSALS_PATH = '/api/v1/internal/reward-proposals';
const PRODUCT = 'WALLET_TRANSFER';
const CURRENCY = 'NGN';

const kycEvidence = createTestEvidenceReader({ mode: 'ELIGIBLE' });

/**
 * The wire shape this suite reads. typed here rather than left as `any` so a change to the proposal
 * payload fails type-checking instead of silently weakening an assertion.
 */
type SavedRule = { id: string; version: number };
type Execution = { path: string; payload: Record<string, unknown> };
type Proposal = {
  approvalId: string;
  actionType: string;
  lifecycle: string;
  status: string;
  change: string;
  canApply: boolean;
  savedRule: SavedRule | null;
  execution: Execution | null;
  terms: Record<string, unknown>;
};
type ProposalList = { scope: string; items: Proposal[] };
/** The governable registry and the approval engine return either a bare array or `{ data }`. */
type Rows = Array<Record<string, unknown>>;

const CREATE_BODY = {
  reason: 'Q4 customer cashback pilot: 0.5% of principal, capped at N200 per transfer',
  productCode: PRODUCT,
  currency: CURRENCY,
  beneficiaryType: 'CUSTOMER',
  rewardType: 'CASHBACK',
  calculationModel: 'PERCENTAGE_MAX',
  calculationBasis: 'PRINCIPAL',
  percentageBps: 50,
  maximumRewardMinor: '20000',
  customerKycLevel: 'LEVEL_2',
  effectiveFrom: '2026-01-01T00:00:00.000Z',
  priority: 0,
  isActive: true,
};

describe('Arena 15 reward proposal tracking (real PostgreSQL + HTTP)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let sessions: A2WorkforceSessionService;
  const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    const workforceConfig = workforceConfiguration({
      NODE_ENV: 'development',
      A2_WORKFORCE_ENABLED: 'true',
      A2_WORKFORCE_OIDC_ISSUER: 'https://oidc.commercial-authoring.test',
      A2_WORKFORCE_OIDC_JWKS_URI: 'https://oidc.commercial-authoring.test/jwks',
      A2_WORKFORCE_OIDC_AUDIENCE: 'monienaija-workforce',
      A2_WORKFORCE_OIDC_CLIENT_ID: 'monienaija-admin-console',
      A2_WORKFORCE_INTERNAL_AUDIENCE: 'workforce-admin',
      A2_WORKFORCE_SESSION_TTL_SECONDS: '900',
      A2_BOOTSTRAP_ENABLED: 'false',
      A2_BOOTSTRAP_ADMIN_SCOPES_JSON: JSON.stringify(['privileged:execute']),
      A2_BOOTSTRAP_JWKS_JSON: '[]',
      A2_FINANCE_ROLES_JSON: JSON.stringify([
        {
          roleKey: 'SUPER_ADMIN',
          displayName: 'Super Administrator',
          description: 'Privileged administration.',
          enabled: true,
          scopes: ['privileged:execute'],
          applicableActions: ['FINANCE_ROLE_ASSIGN', 'FINANCE_ROLE_REVOKE'],
          mfaRequired: true,
          approvalCapability: false,
          makerEligible: true,
          checkerEligible: false,
          administrativeCapability: true,
        },
        {
          roleKey: 'FINANCE_PREPARER',
          displayName: 'Finance Preparer',
          description: 'Initiates finance control changes.',
          enabled: true,
          scopes: [
            'finance:prepare',
            'reward_rule.view',
            'reward_rule.create',
            'reward_rule.modify',
          ],
          applicableActions: ['FINANCE_CONTROL_POLICY_ACTIVATE'],
          mfaRequired: true,
          approvalCapability: false,
          makerEligible: true,
          checkerEligible: false,
          administrativeCapability: false,
        },
        {
          roleKey: 'FINANCE_CONTROLLER',
          displayName: 'Finance Controller',
          description: 'Approves finance role/control changes.',
          enabled: true,
          scopes: [
            'privileged:approve',
            'privileged:execute',
            'reward_rule.view',
            'reward_rule.create',
            'reward_rule.modify',
          ],
          applicableActions: [
            'FINANCE_ROLE_ASSIGN',
            'FINANCE_ROLE_REVOKE',
            'FINANCE_CONTROL_POLICY_ACTIVATE',
          ],
          mfaRequired: true,
          approvalCapability: true,
          makerEligible: false,
          checkerEligible: true,
          administrativeCapability: false,
        },
        {
          roleKey: 'FINANCE_AUDITOR',
          displayName: 'Finance Auditor',
          description: 'Read-oriented assurance role.',
          enabled: true,
          scopes: ['finance:audit'],
          applicableActions: [],
          mfaRequired: true,
          approvalCapability: false,
          makerEligible: false,
          checkerEligible: false,
          administrativeCapability: false,
        },
        {
          roleKey: 'ADMINISTRATOR',
          displayName: 'Administrator',
          description: 'Administrative role.',
          enabled: true,
          scopes: [],
          applicableActions: [],
          mfaRequired: true,
          approvalCapability: false,
          makerEligible: false,
          checkerEligible: false,
          administrativeCapability: false,
        },
      ]),
      A2_MAKER_CHECKER_RULES_JSON: JSON.stringify([
        {
          action: 'FINANCE_ROLE_ASSIGN',
          initiatingRoles: ['SUPER_ADMIN'],
          approvingRoles: ['FINANCE_CONTROLLER'],
          minimumApprovals: 1,
          separationRequired: true,
          selfApprovalProhibited: true,
          mfaRequired: true,
          minimumAssurance: 'MFA',
          materialityRequired: false,
        },
        {
          action: 'FINANCE_ROLE_REVOKE',
          initiatingRoles: ['SUPER_ADMIN'],
          approvingRoles: ['FINANCE_CONTROLLER'],
          minimumApprovals: 1,
          separationRequired: true,
          selfApprovalProhibited: true,
          mfaRequired: true,
          minimumAssurance: 'MFA',
          materialityRequired: false,
        },
        {
          action: 'FINANCE_CONTROL_POLICY_ACTIVATE',
          initiatingRoles: ['FINANCE_PREPARER'],
          approvingRoles: ['FINANCE_CONTROLLER'],
          minimumApprovals: 1,
          separationRequired: true,
          selfApprovalProhibited: true,
          mfaRequired: true,
          minimumAssurance: 'MFA',
          materialityRequired: false,
        },
      ]),
      A2_WORKFORCE_RATE_LIMITS_JSON: JSON.stringify([
        {
          category: 'workforce-authentication',
          capacity: 1000,
          refillRatePerSecond: 1000,
          enabled: true,
        },
        {
          category: 'workforce-bootstrap',
          capacity: 1000,
          refillRatePerSecond: 1000,
          enabled: true,
        },
        {
          category: 'finance-role-administration',
          capacity: 1000,
          refillRatePerSecond: 1000,
          enabled: true,
        },
        {
          category: 'privileged-approval',
          capacity: 1000,
          refillRatePerSecond: 1000,
          enabled: true,
        },
      ]),
      A2_TRUSTED_PROXY_ADDRESSES_JSON: JSON.stringify(['127.0.0.1', '::1/128']),
    });
    dataSource = await createIntegrationDataSource('arena15proposals');

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .overrideProvider(A2_WORKFORCE_CONFIG)
      .useValue(workforceConfig)
      .overrideProvider(KycTierEvidenceReader)
      .useValue(kycEvidence.reader)
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    sessions = moduleRef.get(A2WorkforceSessionService);
  }, 180_000);

  afterAll(async () => {
    process.env.NODE_ENV = ORIGINAL_NODE_ENV;
    if (app) await app.close().catch(() => undefined);
    if (dataSource) {
      try {
        await destroyIntegrationDataSource(dataSource);
      } catch {
        /* best-effort cleanup */
      }
    }
  }, 60_000);

  beforeEach(async () => {
    await truncateAllTables(dataSource);
    await app.get(ProductCatalogSeedService).seedIfEmpty();
  });

  async function provisionRole(roleKey: string): Promise<{ principalId: string; token: string }> {
    const principalId = `arena15:${roleKey}:${randomUUID()}`.slice(0, 160);
    const now = new Date();
    await dataSource.getRepository(A2FinanceRoleAssignment).save({
      id: randomUUID(),
      assignmentReference: `arena-15:${principalId}`,
      assignmentVersion: 1,
      principalId,
      roleKey,
      scopes: [],
      status: 'ACTIVE',
      initiatedScope: 'SUPER_ADMIN_SCOPE',
      interim: true,
      effectiveFrom: new Date(now.getTime() - 60_000),
      effectiveTo: new Date(now.getTime() + 3_600_000),
      assignedBy: 'test-harness',
      assignedAt: now,
      revokedBy: null,
      revokedAt: null,
      bootstrapReference: null,
      approvalIds: [],
      auditReferences: [],
    } as any);
    const session = await sessions.establish({
      issuer: 'https://local-dev-identity.monienaija.invalid',
      subject: principalId,
      principalId,
      audience: ['workforce-admin'],
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
      authenticatedAt: now.toISOString(),
      assuranceLevel: 'MFA',
      amr: ['pwd', 'otp'],
      acr: null,
      signingKeyId: 'test-harness-key',
    });
    return { principalId, token: session.accessToken };
  }

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function storedDetails(approvalId: string): Promise<Record<string, unknown>> {
    const rows = await dataSource.query<Array<{ policy: any }>>(
      `SELECT policy FROM privileged_action_approvals WHERE id = $1`,
      [approvalId],
    );
    return (rows[0]?.policy?.requestDetails ?? {}) as Record<string, unknown>;
  }

  async function submit(token: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post(REWARD_PATH)
      .set(auth(token))
      .send(CREATE_BODY);
    expect([200, 201]).toContain(response.status);
    return response.body.approvalId as string;
  }

  async function ownList(token: string): Promise<ProposalList> {
    const response = await request(app.getHttpServer())
      .get(`${PROPOSALS_PATH}?scope=own`)
      .set(auth(token));
    expect(response.status).toBe(200);
    return response.body as ProposalList;
  }

  async function queueList(token: string): Promise<ProposalList> {
    const response = await request(app.getHttpServer())
      .get(`${PROPOSALS_PATH}?scope=queue`)
      .set(auth(token));
    expect(response.status).toBe(200);
    return response.body as ProposalList;
  }

  /** The proposal with this id, failing loudly rather than asserting on `undefined`. */
  function pick(list: ProposalList, approvalId: string): Proposal {
    const found = list.items.find((item) => item.approvalId === approvalId);
    if (!found) throw new Error(`proposal ${approvalId} missing from the ${list.scope} list`);
    return found;
  }

  /** Every rule the registry currently holds, regardless of the envelope the endpoint uses. */
  async function ruleRows(token: string): Promise<Rows> {
    const response = await request(app.getHttpServer()).get(REWARD_PATH).set(auth(token));
    expect(response.status).toBe(200);
    const body = response.body as Rows | { data?: Rows };
    return Array.isArray(body) ? body : (body.data ?? []);
  }

  it('shows a maker their own proposal with a reference and plain status, and hides it from another preparer', async () => {
    const maker = await provisionRole('FINANCE_PREPARER');
    const other = await provisionRole('FINANCE_PREPARER');
    const approvalId = await submit(maker.token);

    const own = await ownList(maker.token);
    expect(own.scope).toBe('own');
    expect(own.items).toHaveLength(1);
    expect(own.items[0]).toMatchObject({
      approvalId,
      actionType: 'REWARD_RULE_CREATE',
      lifecycle: 'AWAITING_APPROVAL',
      status: 'REQUESTED',
      change: 'CREATE',
      canApply: false,
      execution: null,
      savedRule: null,
    });
    expect(own.items[0]?.terms).toMatchObject({
      productCode: PRODUCT,
      percentageBps: 50,
      maximumRewardMinor: '20000',
      customerKycLevel: 'LEVEL_2',
    });

    // Another preparer's own list is empty, and the id read is indistinguishable from an unknown id.
    expect((await ownList(other.token)).items).toHaveLength(0);
    const foreign = await request(app.getHttpServer())
      .get(`${PROPOSALS_PATH}/${approvalId}`)
      .set(auth(other.token));
    expect(foreign.status).toBe(404);
    const mine = await request(app.getHttpServer())
      .get(`${PROPOSALS_PATH}/${approvalId}`)
      .set(auth(maker.token));
    expect(mine.status).toBe(200);
    expect((mine.body as Proposal).approvalId).toBe(approvalId);

    // Nothing was saved into the registry by proposing.
    expect(await ruleRows(maker.token)).toHaveLength(0);
  });

  it('keeps pending and approved-not-applied proposals in one controller queue, and applies exactly one rule', async () => {
    const maker = await provisionRole('FINANCE_PREPARER');
    const checker = await provisionRole('FINANCE_CONTROLLER');
    const approvalId = await submit(maker.token);

    // A preparer asking for the queue never sees someone else's proposal.
    expect((await queueList(maker.token)).items).toHaveLength(0);

    const pendingQueue = await queueList(checker.token);
    const pending = pick(pendingQueue, approvalId);
    expect(pending).toMatchObject({ lifecycle: 'AWAITING_APPROVAL', canApply: false });
    // The approver has not approved yet: no replay payload is offered, and nothing can be applied.
    expect(pending.execution).toBeNull();

    // Self-approval is still refused by the approval engine, not by the tracker.
    const self = await request(app.getHttpServer())
      .post(`${APPROVALS_PATH}/${approvalId}/approve`)
      .set(auth(maker.token))
      .send({ comment: 'self' });
    expect(self.status).toBe(403);

    const approved = await request(app.getHttpServer())
      .post(`${APPROVALS_PATH}/${approvalId}/approve`)
      .set(auth(checker.token))
      .send({ comment: 'independent verification' });
    expect(approved.status).toBe(201);

    // Approval alone saved nothing, and the proposal is STILL in the same queue.
    expect(await ruleRows(checker.token)).toHaveLength(0);

    const approvedQueue = await queueList(checker.token);
    const approvedItem = pick(approvedQueue, approvalId);
    expect(approvedItem).toMatchObject({
      lifecycle: 'APPROVED_NOT_APPLIED',
      status: 'APPROVED',
      canApply: true,
    });
    expect(approvedItem.savedRule).toBeNull();
    const approvedExecution = approvedItem.execution;
    if (!approvedExecution) throw new Error('an approved proposal must offer its stored payload');
    // The wire path is client-relative; the console's ApiClient prefixes the API base.
    expect(approvedExecution.path).toBe(
      `/internal/reward-rules/changes/${approvalId}/execute-create`,
    );

    // A preparer still cannot execute the approved change.
    const executionUrl = `/api/v1${approvedExecution.path}`;
    const preparerAttempt = await request(app.getHttpServer())
      .post(executionUrl)
      .set(auth(maker.token))
      .send(approvedExecution.payload);
    expect(preparerAttempt.status).toBe(403);

    // The approving controller applies exactly the stored payload.
    const applied = await request(app.getHttpServer())
      .post(executionUrl)
      .set(auth(checker.token))
      .send(approvedExecution.payload);
    expect(applied.status).toBe(201);
    const appliedRule = applied.body as SavedRule;
    const savedRuleId = appliedRule.id;
    const savedVersion = appliedRule.version;
    expect(savedVersion).toBe(1);

    // Both users reopen the completed proposal and see the exact saved rule and version.
    const makerOwn = pick(await ownList(maker.token), approvalId);
    expect(makerOwn).toMatchObject({
      lifecycle: 'APPLIED',
      status: 'CONSUMED',
      savedRule: { id: savedRuleId, version: 1 },
      canApply: false,
      execution: null,
    });
    const checkerQueue = pick(await queueList(checker.token), approvalId);
    expect(checkerQueue).toMatchObject({
      lifecycle: 'APPLIED',
      savedRule: { id: savedRuleId, version: 1 },
    });
    const individual = await request(app.getHttpServer())
      .get(`${PROPOSALS_PATH}/${approvalId}`)
      .set(auth(maker.token));
    expect((individual.body as Proposal).savedRule).toEqual({ id: savedRuleId, version: 1 });

    // The registry holds exactly the one rule the proposal produced, at the recorded version.
    const rows = await ruleRows(checker.token);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: savedRuleId, version: 1, productCode: PRODUCT });
    const rule = await request(app.getHttpServer())
      .get(`${REWARD_PATH}/${savedRuleId}`)
      .set(auth(checker.token));
    expect(rule.body as Record<string, unknown>).toMatchObject({
      id: savedRuleId,
      version: 1,
      percentageBps: 50,
    });

    // Configuring a rule moves no money: no journal was posted for it.
    const journals = await dataSource.query<Array<{ count: string }>>(
      `SELECT COUNT(*)::text AS count FROM ledger_journals`,
    );
    expect(journals[0]?.count).toBe('0');

    // A replay is refused and cannot produce a second application link.
    const replay = await request(app.getHttpServer())
      .post(executionUrl)
      .set(auth(checker.token))
      .send(approvedExecution.payload);
    expect(replay.status).toBe(409);
    const links = await dataSource.query<Array<{ count: string }>>(
      `SELECT COUNT(*)::text AS count FROM reward_rule_proposal_links`,
    );
    expect(links[0]?.count).toBe('1');
  });

  it('reports an expired approval as expired and refuses to apply it', async () => {
    const maker = await provisionRole('FINANCE_PREPARER');
    const checker = await provisionRole('FINANCE_CONTROLLER');
    const approvalId = await submit(maker.token);

    const approved = await request(app.getHttpServer())
      .post(`${APPROVALS_PATH}/${approvalId}/approve`)
      .set(auth(checker.token))
      .send({ comment: 'approved, then left to expire' });
    expect(approved.status).toBe(201);

    await dataSource.query(
      `UPDATE privileged_action_approvals SET expires_at = now() - interval '1 minute' WHERE id = $1`,
      [approvalId],
    );

    const own = pick(await ownList(maker.token), approvalId);
    expect(own).toMatchObject({ lifecycle: 'EXPIRED', canApply: false, execution: null });

    const queue = pick(await queueList(checker.token), approvalId);
    expect(queue.canApply).toBe(false);

    const attempt = await request(app.getHttpServer())
      .post(`${REWARD_PATH}/changes/${approvalId}/execute-create`)
      .set(auth(checker.token))
      .send(await storedDetails(approvalId));
    expect(attempt.status).toBe(409);

    expect(await ruleRows(checker.token)).toHaveLength(0);
  });

  it('refuses an unknown scope and an unauthenticated read', async () => {
    const maker = await provisionRole('FINANCE_PREPARER');
    const bad = await request(app.getHttpServer())
      .get(`${PROPOSALS_PATH}?scope=everyone`)
      .set(auth(maker.token));
    expect(bad.status).toBe(400);
    const anonymous = await request(app.getHttpServer()).get(PROPOSALS_PATH);
    expect(anonymous.status).toBe(401);
  });
});
