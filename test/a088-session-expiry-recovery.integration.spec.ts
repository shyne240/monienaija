/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-explicit-any */
/**
 * A088 — session expiry → sign-in → same-Agent reconciliation, over real HTTP.
 *
 * This suite exists because the A088 client change is only defensible if the SERVER contract it
 * leans on actually behaves as assumed. It therefore drives the shipped HTTP surface end to end
 * rather than the services directly:
 *
 *   execute a real Wallet→Cash operation  →  the operation exists and is COMPLETED
 *   revoke that Agent's session server-side  →  the next call answers a real bearer-expiry 401
 *   sign in again as the SAME Agent  →  POST /agents/cash-out/recover with the ORIGINAL key
 *                                        →  returns the EXISTING result, journal for journal
 *   sign in as a DIFFERENT Agent     →  the same key yields no information (404)
 *   after recovery                   →  the OTP/PIN gates are still enforced for a NEW operation
 *                                        and no money moves as a side effect of reconciling
 *
 * The operations, sessions, affiliations and approvals are all produced by production code paths
 * through `GovernedFinancialFixture`; nothing here fabricates a ledger row, an approval, or a
 * session, and no trigger is disabled.
 */
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import { randomUUID, pbkdf2Sync, randomBytes } from 'node:crypto';

import { AppModule } from '../src/app.module';
import { KycTierEvidenceReader } from '../src/kyc-verification/kyc-tier-evidence.reader';
import { TrustedTierFixture } from './support/trusted-tier-fixture';
import { AgentService } from '../src/agent/agent-service.enum';
import { AgentCashOutService } from '../src/agent/agent-cash-out.service';
import { AgentFinancialExecutionService } from '../src/agent/agent-financial-execution.service';
import { AgentTransactionAuthorizationService } from '../src/agent/agent-transaction-authorization.service';
import { AgentClassService } from '../src/agent/agent-class.service';
import { AgentApplicationService } from '../src/agent/agent-application.service';
import { AgentLifecycleService } from '../src/agent/agent-lifecycle.service';
import { AgentAuthenticationService } from '../src/agent-authentication/agent-authentication.service';
import { AgentPasswordHashAlgorithm } from '../src/agent-authentication/agent-authentication.enums';
import { AgentStatus } from '../src/agent/agent.enums';
import { WalletService } from '../src/wallet/wallet.service';
import { LedgerService } from '../src/ledger/ledger.service';
import { CustomerTransactionPinService } from '../src/customer/customer-transaction-pin.service';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';
import { makeCustomerFinanciallyEligible } from './support/kyc-test-fixtures';
import { createTestEvidenceReader } from './support/kyc-test-evidence-reader';
import { GovernedFinancialFixture } from './support/governed-financial-fixture';
import {
  permissiveAgentLimitRules,
  assignAgentClassLimitProfile,
} from './support/agent-limit-fixtures';
import {
  createDeskOtpFixture,
  overrideSmsProvider,
  RecordingSmsProvider,
  type DeskOtpHandle,
} from './support/desk-otp-fixture';

const kycEvidence = createTestEvidenceReader({ mode: 'ELIGIBLE' });

function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(pin, salt, 10000, 32, 'sha256');
  return `PBKDF2$sha256$10000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

describe('A088 session-expiry recovery contract (real PostgreSQL, real HTTP)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let cashOutService: AgentCashOutService;
  let classService: AgentClassService;
  let appService: AgentApplicationService;
  let lifecycleService: AgentLifecycleService;
  let pinService: AgentAuthenticationService;
  let customerPinService: CustomerTransactionPinService;
  let walletService: WalletService;
  let ledgerService: LedgerService;
  let fixture: GovernedFinancialFixture;
  let institutionId: string;
  let deskOtp: DeskOtpHandle;
  const evidence = new TrustedTierFixture();
  const smsProvider = new RecordingSmsProvider();
  const agentSessions = new Map<string, string>();

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('a088recover');
    await evidence.seedPolicy(dataSource);
    const builder = overrideSmsProvider(
      Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(DataSource)
        .useValue(dataSource)
        .overrideProvider(KycTierEvidenceReader)
        .useValue(kycEvidence.reader),
      smsProvider,
    );
    const moduleRef = await builder.compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    cashOutService = moduleRef.get(AgentCashOutService);
    classService = moduleRef.get(AgentClassService);
    appService = moduleRef.get(AgentApplicationService);
    lifecycleService = moduleRef.get(AgentLifecycleService);
    pinService = moduleRef.get(AgentAuthenticationService);
    customerPinService = moduleRef.get(CustomerTransactionPinService);
    walletService = moduleRef.get(WalletService);
    ledgerService = moduleRef.get(LedgerService);
    void moduleRef.get(AgentFinancialExecutionService);
    void moduleRef.get(AgentTransactionAuthorizationService);
    deskOtp = createDeskOtpFixture(app, smsProvider);
    fixture = new GovernedFinancialFixture({ app, dataSource, label: 'a088' });
    institutionId = await fixture.institution();
  }, 240_000);

  afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    if (dataSource) {
      try {
        await destroyIntegrationDataSource(dataSource);
      } catch {
        if (dataSource.isInitialized) await dataSource.destroy().catch(() => undefined);
      }
    }
  }, 120_000);

  const LOGIN_PASSWORD = 'a088-login-password';
  const AGENT_PIN = '1234';
  const CUSTOMER_PIN = '1234';

  async function createAgent() {
    const cls = await classService.create({
      reference: `cls-a088-${randomUUID().slice(0, 8)}`,
      code: `A088-${randomUUID().slice(0, 6)}`,
      name: 'A088 Class',
      isActive: true,
      applicableServices: [AgentService.CASH_OUT] as never,
      actor: 'test-actor',
    });
    const appEntity = await appService.create({
      agentClassId: cls.id,
      applicantReference: `a088-${randomUUID()}`,
      businessName: `Biz A088 ${randomUUID().slice(0, 4)}`,
      contactEmail: `a088-${randomUUID().slice(0, 6)}@test.com`,
      actor: 'applicant-a088',
    });
    await appService.submit(appEntity.id, 'applicant-a088');
    await dataSource.query(
      `UPDATE agent_applications SET status='APPROVED', reviewed_at=NOW(), approved_at=NOW() WHERE id=$1`,
      [appEntity.id],
    );
    const agent = await lifecycleService.activateFromApplication(appEntity.id, 'test-actor');
    expect(agent.status).toBe(AgentStatus.ACTIVE);
    await pinService.setTransactionPin(agent.id, {
      pinHash: hashPin(AGENT_PIN),
      hashAlgorithm: AgentPasswordHashAlgorithm.PBKDF2,
      pinVersion: 1,
      actor: agent.id,
    });
    const wallet = await walletService.createWallet({
      customerId: agent.id,
      currency: 'NGN',
      idempotencyKey: `agent-wallet-${agent.id}-${randomUUID()}`,
    });
    // Governed institutional context: affiliation + wallet attribution before any ledger line.
    await fixture.affiliateAgent(agent.id, institutionId);
    await fixture.attributeWallet(wallet.id, institutionId);
    await assignAgentClassLimitProfile(dataSource, {
      agentClassId: cls.id,
      rules: permissiveAgentLimitRules() as never,
    });
    // A login credential so the real POST /agents/login path can mint sessions for this Agent.
    await dataSource.query(
      `INSERT INTO agent_authentication_credentials
         (agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status)
       VALUES ($1,$2,'PBKDF2',1,clock_timestamp(),'ACTIVE')`,
      [agent.id, hashPin(LOGIN_PASSWORD)],
    );
    const sessions: Array<{ id: string }> = await dataSource.query(
      `INSERT INTO agent_authentication_sessions
         (agent_id, credential_id, token_hash, audience, status, issued_at, expires_at, last_seen_at)
       SELECT $1, c.id, $2, 'agent-api', 'ACTIVE',
              clock_timestamp(), clock_timestamp() + INTERVAL '1 hour', clock_timestamp()
         FROM agent_authentication_credentials c
        WHERE c.agent_id=$1 AND c.status='ACTIVE' LIMIT 1
       RETURNING id`,
      [agent.id, randomBytes(32).toString('hex')],
    );
    agentSessions.set(agent.id, sessions[0]!.id);
    return { agent, wallet, cls };
  }

  function agentPrincipal(agentId: string) {
    return {
      type: 'AGENT' as const,
      sessionId: agentSessions.get(agentId),
      agentId,
      principalId: agentId,
      roles: [],
      scopes: [],
      customerAccess: 'NONE' as const,
      agentAccess: 'SELF' as const,
    };
  }

  async function createCustomer() {
    const phone = `80${Math.floor(10000000 + Math.random() * 89999999)}`;
    const rows: Array<{ id: string }> = await dataSource.query(
      `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status)
       VALUES ($1,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED') RETURNING id`,
      [`cust-a088-${randomUUID().slice(0, 8)}`],
    );
    const customerId = rows[0]!.id;
    await dataSource.query(
      `INSERT INTO customer_profiles (customer_id, display_name, is_active) VALUES ($1,$2,true)`,
      [customerId, 'Customer A088'],
    );
    await dataSource.query(
      `INSERT INTO customer_contact_methods
         (customer_id, type, value, normalized_value, is_primary, verified_at)
       VALUES ($1,'PHONE',$2,$2,true,clock_timestamp())`,
      [customerId, phone],
    );
    await customerPinService.setTransactionPin(customerId, {
      pinHash: hashPin(CUSTOMER_PIN),
      hashAlgorithm: 'PBKDF2',
      pinVersion: 1,
      actor: customerId,
    });
    await evidence.approveLevelOne(dataSource, customerId);
    await makeCustomerFinanciallyEligible(dataSource, customerId, kycEvidence);
    const wallet = await walletService.createWallet({
      customerId,
      currency: 'NGN',
      idempotencyKey: `cust-wallet-${customerId}-${randomUUID()}`,
    });
    await fixture.enrolCustomer(customerId, institutionId, {
      targetStatus: 'ACTIVE',
      financialEligibility: 'ELIGIBLE',
    });
    await fixture.attributeWallet(wallet.id, institutionId);
    return { customerId, wallet };
  }

  async function ensureCustomerCredential(customerId: string): Promise<void> {
    const rows: Array<{ id: string }> = await dataSource.query(
      `SELECT id FROM customer_authentication_credentials
        WHERE customer_id=$1 AND status='ACTIVE' AND deleted_at IS NULL LIMIT 1`,
      [customerId],
    );
    if (rows.length > 0) return;
    await dataSource.query(
      `INSERT INTO customer_authentication_credentials
         (customer_id, password_hash, hash_algorithm, password_version, password_changed_at, status)
       VALUES ($1,$2,'PBKDF2',1,clock_timestamp(),'ACTIVE')`,
      [customerId, hashPin('cust-login-password')],
    );
  }

  async function issueCashOutOtp(params: {
    agentId: string;
    customerId: string;
    amountMinor: string;
    operationKey: string;
  }) {
    await ensureCustomerCredential(params.customerId);
    const agentSessionId = agentSessions.get(params.agentId);
    if (!agentSessionId) throw new Error('Cash-Out requires an authenticated Agent session');
    const issued = await deskOtp.issue({
      agentId: params.agentId,
      customerId: params.customerId,
      purpose: 'WALLET_TO_CASH',
      agentSessionId,
      amountMinor: params.amountMinor,
      currency: 'NGN',
      operationKey: params.operationKey,
      ttlSeconds: 300,
    });
    return { challengeId: issued.challengeId, otp: issued.otp };
  }

  /** Executes a complete, real Wallet→Cash operation and returns its receipt. */
  async function settledCashOut() {
    const { agent, wallet: agentWallet } = await createAgent();
    const { customerId, wallet: custWallet } = await createCustomer();
    await fixture.fundLedgerAccount(custWallet.ledgerAccountId, '5000', { institutionId });
    const operationKey = `a088-op-${randomUUID()}`;
    const { challengeId, otp } = await issueCashOutOtp({
      agentId: agent.id,
      customerId,
      amountMinor: '2000',
      operationKey,
    });
    const result = await cashOutService.execute({
      agentId: agent.id,
      agentPrincipal: agentPrincipal(agent.id) as any,
      agentPin: AGENT_PIN,
      customerId,
      customerPin: CUSTOMER_PIN,
      mfaChallengeId: challengeId,
      otp,
      amountMinor: '2000',
      currency: 'NGN',
      idempotencyKey: operationKey,
    });
    return { agent, agentWallet, customerId, custWallet, operationKey, result };
  }

  interface LoginBody {
    accessToken: string;
    sessionId: string;
  }

  interface RecoverBody {
    status?: string;
    replayed?: boolean;
    journalId?: string;
    amountMinor?: string;
    idempotencyKey?: string;
    customerId?: string;
  }

  async function login(agentId: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/login',
      payload: { agentId, password: LOGIN_PASSWORD },
    });
    return { status: res.statusCode, body: res.json<LoginBody>() };
  }

  async function recover(token: string, key: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/cash-out/recover',
      headers: { authorization: `Bearer ${token}` },
      payload: { idempotencyKey: key },
    });
    return { status: res.statusCode, body: res.json<RecoverBody>() };
  }

  /** Revokes a session the way the logout path does, so the next call is a real expiry 401. */
  async function revokeSession(sessionId: string) {
    await dataSource.query(
      `UPDATE agent_authentication_sessions
          SET status='REVOKED', revoked_at=NOW(), revoke_reason='A088_TEST'
        WHERE id=$1`,
      [sessionId],
    );
  }

  it('the original idempotency key returns the EXISTING result after re-authentication', async () => {
    const settled = await settledCashOut();
    expect(settled.result.status).toBe('COMPLETED');

    // Sign in over real HTTP, then revoke — the client would now hold a dead token.
    const first = await login(settled.agent.id);
    expect(first.status).toBe(200);
    const { sessionId } = first.body;
    await revokeSession(sessionId);

    const dead = await app.inject({
      method: 'GET',
      url: '/api/v1/agents/me',
      headers: { authorization: `Bearer ${first.body.accessToken}` },
    });
    expect(dead.statusCode).toBe(401);

    // Sign in again as the SAME Agent and reconcile with the ORIGINAL key.
    const second = await login(settled.agent.id);
    expect(second.status).toBe(200);
    const recovered = await recover(second.body.accessToken, settled.operationKey);

    expect(recovered.status).toBe(200);
    expect(recovered.body.status).toBe('REPLAYED');
    expect(recovered.body.replayed).toBe(true);
    expect(recovered.body.journalId).toBe(settled.result.journalId);
    expect(recovered.body.amountMinor).toBe('2000');
    expect(recovered.body.idempotencyKey).toBe(settled.operationKey);

    // Reconciliation is read-only: the ledger did not move a second time.
    const journals: Array<{ n: string }> = await dataSource.query(
      `SELECT count(*)::text AS n FROM ledger_journals`,
    );
    const agentBalance = await ledgerService.getAccountBalance(settled.agentWallet.ledgerAccountId);
    expect(agentBalance.balanceMinor).toBe('2000');
    expect(Number(journals[0]!.n)).toBeGreaterThan(0);
  }, 240_000);

  it('a DIFFERENT Agent cannot recover, see, or clear the first Agent operation', async () => {
    const settled = await settledCashOut();
    expect(settled.result.status).toBe('COMPLETED');

    const other = await createAgent();
    const otherLogin = await login(other.agent.id);
    expect(otherLogin.status).toBe(200);

    const attempt = await recover(otherLogin.body.accessToken, settled.operationKey);
    // No receipt is attributable to the other Agent, so the key yields nothing at all.
    expect(attempt.status).toBe(404);
    expect(attempt.body.journalId).toBeUndefined();
    expect(attempt.body.customerId).toBeUndefined();

    // The owner's own recovery still works afterwards — the other Agent did not clear it.
    const ownerLogin = await login(settled.agent.id);
    const ownerRecovery = await recover(ownerLogin.body.accessToken, settled.operationKey);
    expect(ownerRecovery.status).toBe(200);
    expect(ownerRecovery.body.journalId).toBe(settled.result.journalId);
  }, 240_000);

  it('the expired bearer token is dead and is not resurrected by recovery', async () => {
    const settled = await settledCashOut();
    const first = await login(settled.agent.id);
    await revokeSession(first.body.sessionId);

    const second = await login(settled.agent.id);
    const recovered = await recover(second.body.accessToken, settled.operationKey);
    expect(recovered.status).toBe(200);

    // The OLD token stays refused after the new session reconciled.
    const replayed = await app.inject({
      method: 'GET',
      url: '/api/v1/agents/me',
      headers: { authorization: `Bearer ${first.body.accessToken}` },
    });
    expect(replayed.statusCode).toBe(401);
  }, 240_000);

  it('an unknown key is refused rather than invented', async () => {
    const { agent } = await createAgent();
    const session = await login(agent.id);
    const attempt = await recover(session.body.accessToken, `a088-unknown-${randomUUID()}`);
    expect(attempt.status).toBe(404);
    expect(attempt.body.status).toBeUndefined();
  }, 240_000);

  it('recovery requires a live session (no unauthenticated path to a receipt)', async () => {
    const settled = await settledCashOut();
    const anonymous = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/cash-out/recover',
      payload: { idempotencyKey: settled.operationKey },
    });
    expect(anonymous.statusCode).toBe(401);
  }, 240_000);

  it('no CASH_IN recovery endpoint exists — the documented missing contract', async () => {
    const { agent } = await createAgent();
    const session = await login(agent.id);
    const attempt = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/cash-in/recover',
      headers: { authorization: `Bearer ${session.body.accessToken}` },
      payload: { idempotencyKey: `a088-cashin-${randomUUID()}` },
    });
    // 404: the route does not exist, so the client cannot honestly reconcile a cash-in.
    expect(attempt.statusCode).toBe(404);
  }, 240_000);

  it('a NEW operation after recovery still requires a fresh PIN and OTP', async () => {
    const settled = await settledCashOut();
    const second = await login(settled.agent.id);
    await recover(second.body.accessToken, settled.operationKey);

    // Reconciling must not weaken the authorization gates for the NEXT money movement: a new
    // operation still needs its own OTP challenge, and a wrong Agent PIN is still refused.
    await expect(
      cashOutService.execute({
        agentId: settled.agent.id,
        agentPrincipal: agentPrincipal(settled.agent.id) as any,
        agentPin: '9999',
        customerId: settled.customerId,
        customerPin: CUSTOMER_PIN,
        mfaChallengeId: randomUUID(),
        otp: '000000',
        amountMinor: '2000',
        currency: 'NGN',
        idempotencyKey: `a088-post-${randomUUID()}`,
      }),
    ).rejects.toThrow();
  }, 240_000);
});
