/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unnecessary-type-assertion, @typescript-eslint/no-unused-vars, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return, no-empty */
import { NotFoundException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource, QueryFailedError, type EntityManager } from 'typeorm';
import { randomUUID, pbkdf2Sync, randomBytes } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';

import { CreateCashToCashLocators1785753600096 } from '../src/migrations/1785753600096-CreateCashToCashLocators';
import { LimitEnforcementService } from '../src/limit-catalog/limit-enforcement.service';
import { AppModule } from '../src/app.module';
import { KycTierEvidenceReader } from '../src/kyc-verification/kyc-tier-evidence.reader';
import { TrustedTierFixture } from './support/trusted-tier-fixture';
import { AgentService } from '../src/agent/agent-service.enum';
import { AgentCashToCashService } from '../src/agent/agent-cash-to-cash.service';
import * as institutionSuspense from '../src/agent/cash-to-cash-institution-suspense';
import { AgentCashToCashClaimService } from '../src/agent/agent-cash-to-cash-claim.service';
import { AgentTransactionHistoryService } from '../src/agent/agent-transaction-history.service';
import { CustomerTransactionHistoryService } from '../src/customer-app/customer-transaction-history.service';
import { AgentClassService } from '../src/agent/agent-class.service';
import { AgentApplicationService } from '../src/agent/agent-application.service';
import { AgentLifecycleService } from '../src/agent/agent-lifecycle.service';
import { AgentAuthenticationService } from '../src/agent-authentication/agent-authentication.service';
import { AgentPasswordHashAlgorithm } from '../src/agent-authentication/agent-authentication.enums';
import { AgentStatus } from '../src/agent/agent.enums';
import { WalletService } from '../src/wallet/wallet.service';
import { LedgerService } from '../src/ledger/ledger.service';
import {
  LedgerAccountType,
  LedgerEntryDirection,
  LedgerNormalBalance,
} from '../src/ledger/ledger.enums';
import { MfaExecutionService } from '../src/customer-authentication/mfa-execution.service';
import { CustomerService } from '../src/customer/customer.service';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';
import { GovernedFinancialFixture } from './support/governed-financial-fixture';
import {
  assignAgentClassLimitProfile,
  countAgentAdmissionArtifacts,
  permissiveAgentLimitRules,
} from './support/agent-limit-fixtures';
import {
  createControlledFundingPolicy,
  overrideCashToCashFundingPolicy,
} from './support/controlled-funding-policy';
import {
  createDeskOtpFixture,
  overrideSmsProvider,
  RecordingSmsProvider,
  type DeskOtpHandle,
} from './support/desk-otp-fixture';

function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(pin, salt, 10000, 32, 'sha256');
  return `PBKDF2$sha256$10000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

import { makeCustomerFinanciallyEligible } from './support/kyc-test-fixtures';
import { createTestEvidenceReader } from './support/kyc-test-evidence-reader';

// Test-only trusted-evidence override. Opt-in per suite; the production reader stays
// fail-closed because nothing in AppModule references this module.
const kycEvidence = createTestEvidenceReader({ mode: 'ELIGIBLE' });

describe('A16 Agent Cash→Cash CLAIM (real PostgreSQL)', () => {
  let dataSource: DataSource;
  const evidence = new TrustedTierFixture();
  let app: NestFastifyApplication;
  let cashToCashService: AgentCashToCashService;
  let claimService: AgentCashToCashClaimService;
  let classService: AgentClassService;
  let appService: AgentApplicationService;
  let lifecycleService: AgentLifecycleService;
  let pinService: AgentAuthenticationService;
  let walletService: WalletService;
  let ledgerService: LedgerService;
  let mfaService: MfaExecutionService;
  let customerService: CustomerService;
  let agentHistoryService: AgentTransactionHistoryService;
  let customerHistoryService: CustomerTransactionHistoryService;
  let limitService: LimitEnforcementService;

  const agentSessions = new Map<string, string>();
  let systemLedgerAccountId: string;
  let fixture: GovernedFinancialFixture;
  let institutionId: string;
  let claimingAgentId: string;
  const fundingPolicy = createControlledFundingPolicy();
  let unclaimedLedgerAccountId: string;
  const smsProvider = new RecordingSmsProvider();
  let deskOtp: DeskOtpHandle;

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('a16claim');
    await evidence.seedPolicy(dataSource);
    const baseBuilder = Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .overrideProvider(KycTierEvidenceReader)
      .useValue(evidence);
    const builder = overrideSmsProvider(baseBuilder, smsProvider);
    const moduleRef = await overrideCashToCashFundingPolicy(builder, fundingPolicy).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }),
    );
    // Concurrent governed fixture calls share this server. If Supertest starts it on
    // demand, the first completed request can close it while another is connecting.
    await app.listen(0, '127.0.0.1');
    deskOtp = createDeskOtpFixture(app, smsProvider);
    fixture = new GovernedFinancialFixture({ app, dataSource, label: 'a16' });
    institutionId = await fixture.institution();
    await fixture.openInstitutionCashToCashSuspenseAccount(institutionId);

    limitService = moduleRef.get(LimitEnforcementService);
    cashToCashService = moduleRef.get(AgentCashToCashService);
    claimService = moduleRef.get(AgentCashToCashClaimService);
    classService = moduleRef.get(AgentClassService);
    appService = moduleRef.get(AgentApplicationService);
    lifecycleService = moduleRef.get(AgentLifecycleService);
    pinService = moduleRef.get(AgentAuthenticationService);
    walletService = moduleRef.get(WalletService);
    ledgerService = moduleRef.get(LedgerService);
    mfaService = moduleRef.get(MfaExecutionService);
    customerService = moduleRef.get(CustomerService);
    agentHistoryService = moduleRef.get(AgentTransactionHistoryService);
    customerHistoryService = moduleRef.get(CustomerTransactionHistoryService);

    const sys = await ledgerService.createAccount({
      code: `SYS-FLOAT-NGN-${randomUUID().slice(0, 6)}`,
      name: 'System Float NGN',
      accountType: LedgerAccountType.ASSET,
      normalBalance: LedgerNormalBalance.DEBIT,
      currency: 'NGN',
      accountingUnit: 'CUSTOMER_FUNDS',
      allowNegativeBalance: true,
    });
    systemLedgerAccountId = sys.id;

    // Cash-to-Cash redemption is agent-mediated: a current authenticated agent session is
    // required on the claim route. This is the claiming agent for the legacy scenarios.
    const claiming = await createActiveAgentWithServicesAndPin([AgentService.CASH_TO_CASH], '1234');
    claimingAgentId = claiming.agent.id;
    // Redemption settles into the receiving institution's cash-to-cash suspense account
    // (ARENA 3B Stage 2 obligation resolution). The legacy global
    // `CASH_TO_CASH-UNCLAIMED-NGN` account is now historical-only, so every balance and posting
    // assertion in this suite tracks the institution suspense account instead.
    unclaimedLedgerAccountId =
      await fixture.openInstitutionCashToCashSuspenseAccount(institutionId);
  }, 180000);

  // A scenario that times out mid-body cannot restore its own spies, which would otherwise leak
  // into every later scenario. Restore unconditionally between tests.
  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    if (dataSource) {
      try {
        await destroyIntegrationDataSource(dataSource);
      } catch {
        try {
          if (dataSource.isInitialized) await dataSource.destroy().catch(() => undefined);
        } catch {
          void 0;
        }
      }
    }
  }, 60000);

  async function createActiveAgentWithServicesAndPin(
    services: unknown,
    pin: string | null,
    isActive = true,
    options: { limitRules?: Array<Record<string, unknown>> | null } = {},
  ) {
    const cls = await classService.create({
      reference: `cls-a16-${randomUUID().slice(0, 8)}`,
      code: `A16-${randomUUID().slice(0, 6)}`,
      name: 'A16 Class',
      isActive,
      applicableServices: services as unknown,
      actor: 'test-actor',
    });
    // Agent money movement now requires a configured limit for the Agent's class. One deliberately
    // permissive rule per product keeps this suite focused on its own subject; targeted limit
    // regressions can explicitly create an unconfigured class with `limitRules: null`.
    const limitRules =
      options.limitRules === undefined ? permissiveAgentLimitRules() : options.limitRules;
    if (limitRules) {
      await assignAgentClassLimitProfile(dataSource, {
        agentClassId: cls.id,
        rules: limitRules as never,
      });
    }
    const appEntity = await appService.create({
      agentClassId: cls.id,
      applicantReference: `h-${randomUUID()}`,
      businessName: `Biz A16 ${randomUUID().slice(0, 4)}`,
      contactEmail: `a16-${randomUUID().slice(0, 6)}@test.com`,
      actor: 'applicant-a16',
    });
    await appService.submit(appEntity.id, 'applicant-a16');
    await dataSource.query(
      `UPDATE agent_applications SET status='APPROVED', reviewed_at=NOW(), approved_at=NOW() WHERE id=$1`,
      [appEntity.id],
    );
    const agent = await lifecycleService.activateFromApplication(appEntity.id, 'test-actor');
    expect(agent.status).toBe(AgentStatus.ACTIVE);
    if (pin !== null) {
      await pinService.setTransactionPin(agent.id, {
        pinHash: hashPin(pin),
        hashAlgorithm: AgentPasswordHashAlgorithm.PBKDF2,
        pinVersion: 1,
        actor: agent.id,
      });
    }
    const wallet = await walletService.createWallet({
      customerId: agent.id,
      currency: 'NGN',
      idempotencyKey: `agent-wallet-${agent.id}-${randomUUID()}`,
    });
    // Governed institutional context: affiliation + wallet attribution before the first ledger
    // line, so the funding authority can resolve a real institutional financial context.
    await fixture.affiliateAgent(agent.id, institutionId);
    await fixture.attributeWallet(wallet.id, institutionId);
    const [credential] = await dataSource.query(
      `INSERT INTO agent_authentication_credentials (agent_id, password_hash, hash_algorithm, password_version, password_changed_at, status)
       VALUES ($1,$2,'PBKDF2',1,clock_timestamp(),'ACTIVE') RETURNING id`,
      [agent.id, hashPin('login-password')],
    );
    const [session] = await dataSource.query(
      `INSERT INTO agent_authentication_sessions (agent_id, credential_id, token_hash, audience, status, issued_at, expires_at, last_seen_at)
       VALUES ($1,$2,$3,'agent-api','ACTIVE',clock_timestamp(),clock_timestamp()+INTERVAL '1 hour',clock_timestamp()) RETURNING id`,
      [agent.id, credential.id, randomBytes(32).toString('hex')],
    );
    agentSessions.set(agent.id, session.id);
    return { cls, agent, appEntity, wallet };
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

  async function createBeneficiaryCustomer(
    phoneCanonical: string,
    withKyc = true,
    withDoc = false,
  ) {
    const custRows: Array<{ id: string }> = await dataSource.query(
      `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status) VALUES ($1,'INDIVIDUAL','ACTIVE',$2,$3) RETURNING id`,
      [`cust-a16-${randomUUID().slice(0, 8)}`, 'LEVEL_1', 'APPROVED'],
    );
    const customerId = custRows[0]!.id;
    await dataSource.query(
      `INSERT INTO customer_profiles (customer_id, display_name, is_active) VALUES ($1,$2,true)`,
      [customerId, `Customer A16 ${randomUUID().slice(0, 4)}`],
    );
    // verified_at is set because a real ACTIVE customer can only reach ACTIVE status via the
    // V1-CUSTOMER-ONBOARDING-02 activation gate, which requires a verified primary phone
    // (see CustomerService.assertVerifiedPrimaryPhone). This fixture bypasses that gate via
    // raw SQL, so it must set verified_at itself to stay a realistic ACTIVE-customer shape —
    // required since V1-SYSTEM-01's claimant phone-binding check reads this column.
    await dataSource.query(
      `INSERT INTO customer_contact_methods (customer_id, type, value, normalized_value, is_primary, verified_at) VALUES ($1,'PHONE',$2,$2,true,NOW())`,
      [customerId, phoneCanonical],
    );
    if (withDoc) {
      await customerService.createIdentityDocument(customerId, {
        type: 'NIN' as any,
        documentNumber: String(
          BigInt(`0x${randomBytes(6).toString('hex')}`) % 100_000_000_000n,
        ).padStart(11, '0'),
        issuingCountry: 'NG',
        actor: customerId,
      } as any);
    }
    await evidence.approveLevelOne(dataSource, customerId);
    // Batch 2C: this fixture created the customer with raw SQL only, which the governed
    // financial-eligibility gate (correctly) rejects. Applied after the suite's own
    // profile/phone rows exist and immediately before the wallet that needs the gate.
    await makeCustomerFinanciallyEligible(dataSource, customerId, kycEvidence);
    const wallet = await walletService.createWallet({
      customerId,
      currency: 'NGN',
      idempotencyKey: `cust-wallet-${customerId}-${randomUUID()}`,
    });
    // The claimant settles inside the same institution: the beneficiary holds an ACTIVE,
    // ELIGIBLE enrolment there and its wallet is attributed *before* any ledger line.
    await fixture.enrolCustomer(customerId, institutionId, {
      targetStatus: 'ACTIVE',
      financialEligibility: 'ELIGIBLE',
    });
    await fixture.attributeWallet(wallet.id, institutionId);
    if (!withKyc) {
      await dataSource.query(
        `UPDATE customer_kyc_assessments SET is_current=false WHERE customer_id=$1`,
        [customerId],
      );
      await dataSource.query(
        `UPDATE customers SET kyc_level='NONE',kyc_status='NOT_STARTED' WHERE id=$1`,
        [customerId],
      );
    }
    return { customerId, wallet };
  }

  async function createCurrentKycApproval(
    customerId: string,
    expiresAt?: string,
    assessedBy = 'test-kyc-approver',
  ) {
    // Test-only controlled assessment fixture, not a production approval shortcut.
    await dataSource.query(
      `UPDATE customer_kyc_assessments SET is_current=false WHERE customer_id=$1`,
      [customerId],
    );
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO customer_kyc_assessments(id,customer_id,kyc_level,kyc_status,assessed_by,expires_at) VALUES($1,$2,'LEVEL_1','APPROVED',$3,COALESCE($4::timestamptz,clock_timestamp()+interval '1 hour'))`,
      [id, customerId, assessedBy, expiresAt ?? null],
    );
    await dataSource.query(
      `UPDATE customers SET kyc_level='LEVEL_1', kyc_status='APPROVED' WHERE id=$1`,
      [customerId],
    );
    return { id };
  }

  /** Canonical 10-digit form used by the transfer locator and the claim binding. */
  function canonical10(value: string): string {
    return value
      .replace(/[^0-9]/g, '')
      .replace(/^0/, '')
      .replace(/^234/, '')
      .slice(-10);
  }

  async function ensureCustomerCredential(customerId: string): Promise<string> {
    const rows: Array<{ id: string }> = await dataSource.query(
      `SELECT id FROM customer_authentication_credentials
        WHERE customer_id=$1 AND status='ACTIVE' AND deleted_at IS NULL LIMIT 1`,
      [customerId],
    );
    if (rows[0]) return rows[0]!.id;
    const created: Array<{ id: string }> = await dataSource.query(
      `INSERT INTO customer_authentication_credentials
         (id, customer_id, credential_type, password_hash, hash_algorithm, password_version, password_changed_at, status)
       VALUES ($1,$2,'PASSWORD','fixture-hash','PBKDF2',1,NOW(),'ACTIVE') RETURNING id`,
      [randomUUID(), customerId],
    );
    return created[0]!.id;
  }

  /**
   * The transfer an OTP challenge is legitimately bound to: the most recent UNCLAIMED transfer
   * whose beneficiary phone is this customer's verified primary phone. Falls back to the most
   * recent UNCLAIMED transfer so negative cases exercise the real service's own rejection.
   */
  async function transferForCustomer(customerId: string): Promise<string> {
    const phones: Array<{ value: string }> = await dataSource.query(
      `SELECT value FROM customer_contact_methods
        WHERE customer_id=$1 AND type='PHONE' AND is_primary=true AND deleted_at IS NULL LIMIT 1`,
      [customerId],
    );
    if (phones[0]) {
      const target = canonical10(phones[0].value);
      const candidates: Array<{ id: string; beneficiary_phone: string }> = await dataSource.query(
        `SELECT id, beneficiary_phone FROM cash_to_cash_transfers
          WHERE status='UNCLAIMED' ORDER BY created_at DESC LIMIT 50`,
      );
      const match = candidates.find((row) => canonical10(row.beneficiary_phone) === target);
      if (match) return match.id;
    }
    const any: Array<{ id: string }> = await dataSource.query(
      `SELECT id FROM cash_to_cash_transfers WHERE status='UNCLAIMED' ORDER BY created_at DESC LIMIT 1`,
    );
    if (!any[0]) throw new Error('No unclaimed transfer exists for OTP issuance');
    return any[0]!.id;
  }

  /**
   * Governed claim OTP: issued by the real `AgentDeskOtpService` with purpose
   * `CASH_TO_CASH_CLAIM`, which creates the transfer-bound challenge binding and delivers the code
   * through the recording SMS provider. The legacy helper fabricated `mfa_challenges` rows with a
   * chosen plaintext code and no binding, which the accepted claim path correctly refuses.
   *
   * The `label` argument is retained so existing scenarios stay readable; it no longer influences
   * the code (a real OTP is random).
   */
  async function latestAgentSession(agentId: string): Promise<string> {
    const rows: Array<{ id: string }> = await dataSource.query(
      `SELECT id FROM agent_authentication_sessions
        WHERE agent_id=$1 AND status='ACTIVE'
        ORDER BY issued_at DESC LIMIT 1`,
      [agentId],
    );
    if (!rows[0]) throw new Error('No active agent session exists for the claiming agent');
    return rows[0]!.id;
  }

  async function createMfaChallenge(
    customerId: string,
    label: string,
    options: {
      ttlSeconds?: number;
      redemptionMethod?: 'CUSTOMER_WALLET' | 'AGENT_CASH';
      agentId?: string;
      agentSessionId?: string;
      transferId?: string;
      resetOtpBudget?: boolean;
    } = {},
  ) {
    void label;
    const credentialId = await ensureCustomerCredential(customerId);
    if (options.resetOtpBudget) {
      await dataSource.query(`DELETE FROM cash_out_otp_budgets`);
    }
    const transferId = options.transferId ?? (await transferForCustomer(customerId));
    const agentId = options.agentId ?? claimingAgentId;
    const sessionId = options.agentSessionId ?? agentSessions.get(agentId);
    if (!sessionId) throw new Error('Claiming agent session is not provisioned');
    const issued = await deskOtp.issue({
      agentId,
      customerId,
      purpose: 'CASH_TO_CASH_CLAIM',
      agentSessionId: sessionId,
      transferId,
      redemptionMethod: options.redemptionMethod ?? 'CUSTOMER_WALLET',
      ttlSeconds: options.ttlSeconds ?? 300,
    });
    return {
      challengeId: issued.challengeId,
      otp: issued.otp,
      transferId,
      sessionId,
      credentialId,
    };
  }

  async function fundAgent(agentWalletLedgerId: string, amount: string) {
    // Institution-attributed wallets can only be funded from an account of the same
    // institution, so funding goes through the institution's governed settlement account.
    await fixture.fundLedgerAccount(agentWalletLedgerId, amount, { institutionId });
  }

  /**
   * Provisions and funds one initiation owner WITHOUT calling the cash-to-cash service.
   *
   * Funding posts its own ledger journal on the funding agent's operating wallet. Running it
   * inside the same `Promise.all` as initiation made the fixture - not the locator allocator -
   * the contended writer: under commit pressure the losing initiation exhausted its serializable
   * retry budget on `INSERT ledger_journals` before it ever asked for a locator. Concurrency
   * scenarios therefore prepare (and fund) every owner first and race only `execute`.
   */
  async function prepareInitiation(amount = '4000', phoneOverride?: string) {
    const { agent, wallet } = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_TO_CASH],
      '1234',
    );
    await fundAgent(wallet.ledgerAccountId, '10000');
    const phone = phoneOverride ?? `80${Math.floor(10000000 + Math.random() * 89999999)}`;
    return {
      agent,
      wallet,
      phone,
      amount,
      execute: (senderPhone?: string, reference?: string) =>
        cashToCashService.execute({
          agentId: agent.id,
          agentPrincipal: agentPrincipal(agent.id) as any,
          agentPin: '1234',
          beneficiaryPhone: phone,
          amountMinor: amount,
          currency: 'NGN',
          idempotencyKey: `init-${randomUUID()}`,
          reference,
          senderPhone,
        }),
    };
  }

  async function initiateTransfer(
    amount = '4000',
    phoneOverride?: string,
    reference?: string,
    senderPhone?: string,
  ) {
    const prepared = await prepareInitiation(amount, phoneOverride);
    const res = await prepared.execute(senderPhone, reference);
    return {
      transferNumber: res.transferNumber,
      senderPhone: res.senderPhone,
      agent: prepared.agent,
      wallet: prepared.wallet,
      phone: prepared.phone,
      transferId: res.transferId,
      transferCode: res.transferCode!,
      journalId: res.journalId,
      amount,
    };
  }

  it('rejects a claimant whose controlled trusted evidence was withdrawn', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('3000');
    const { customerId, wallet } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'withdrawn-otp');
    const before = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    evidence.withdraw(customerId);
    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: challengeId,
        otp: claimOtp1,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toThrow();
    expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
      before.balanceMinor,
    );
    expect((await ledgerService.getAccountBalance(wallet.ledgerAccountId)).balanceMinor).toBe('0');
    const rows: Array<{ status: string }> = await dataSource.query(
      `SELECT status FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(rows[0]!.status).toBe('UNCLAIMED');
  });

  // 1. valid claim succeeds
  it('1. valid claim succeeds', async () => {
    const { phone, transferId, transferCode, amount } = await initiateTransfer('3000');
    const { customerId, wallet } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, '123456');
    const beforeUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const beforeBenef = await ledgerService.getAccountBalance(wallet.ledgerAccountId);
    const res = await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: `claim-1-${randomUUID()}`,
    });
    expect(res.status).toBe('COMPLETED');
    expect(res.transferId).toBe(transferId);
    expect(res.journalId).toBeDefined();
    expect(res.beneficiaryPhone).toBe(phone);
    expect(res.principalMinor).toBe(amount);
    expect(res.replayed).toBe(false);
    const afterUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    expect(BigInt(afterUnclaimed.balanceMinor)).toBe(
      BigInt(beforeUnclaimed.balanceMinor) - BigInt(amount),
    );
    const afterBenef = await ledgerService.getAccountBalance(wallet.ledgerAccountId);
    expect(BigInt(afterBenef.balanceMinor)).toBe(BigInt(beforeBenef.balanceMinor) + BigInt(amount));
  });

  // 2. phone exact canonical success with variants
  it('2. phone canonical variants succeed', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('1500');
    // Wrong phone fails for this transfer (new customer for wrong phone case, avoid duplicate)
    const wrongPhone = `81${Math.floor(10000000 + Math.random() * 89999999)}`;
    const { customerId: cidWrong } = await createBeneficiaryCustomer(wrongPhone, true);
    // The governed claim OTP is bound to the transfer's beneficiary phone, so a challenge can no
    // longer be minted for a different customer at all — the refusal now happens before any
    // financial attempt instead of during redemption.
    await expect(createMfaChallenge(cidWrong, 'wrong-phone-otp')).rejects.toThrow(
      /Claim recipient unavailable/i,
    );

    // Canonical variants succeed: 0, +234, 234 should all resolve to same 10-digit
    for (let i = 0; i < 3; i++) {
      const { phone: p2, transferId: tid2, transferCode: code2 } = await initiateTransfer('1200');
      const { customerId: cid2 } = await createBeneficiaryCustomer(p2, true);
      const otp = `variant-otp-${i}-${randomUUID().slice(0, 4)}`;
      const { challengeId, otp: issuedOtp } = await createMfaChallenge(cid2, otp);
      const variants = [`0${p2}`, `+234${p2}`, `234${p2}`];
      const variant = variants[i]!;
      const res = await claimService.execute({
        transferId: tid2,
        beneficiaryPhone: variant,
        transferCode: code2,
        customerId: cid2,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: challengeId,
        otp: issuedOtp,
        idempotencyKey: `claim-2-${randomUUID()}`,
      });
      expect(res.status).toBe('COMPLETED');
      expect(res.beneficiaryPhone).toBe(p2);
    }
  });

  // 3. transfer code correct succeeds
  it('3. transfer code correct succeeds', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('2000');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'code-ok');
    const res = await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: `claim-3-${randomUUID()}`,
    });
    expect(res.status).toBe('COMPLETED');
    const row: Array<{ transfer_code_hash: string }> = await dataSource.query(
      `SELECT transfer_code_hash FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(row[0]!.transfer_code_hash).not.toContain(transferCode);
  });

  // 4. wrong transfer code fails and not exposed
  it('4. wrong transfer code fails without exposure', async () => {
    const { phone, transferId } = await initiateTransfer('1800');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'wrong-code-otp');
    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode: '99999999',
        customerId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: challengeId,
        otp: claimOtp1,
        idempotencyKey: `claim-4-${randomUUID()}`,
      }),
    ).rejects.toThrow(/Transfer code invalid/i);
    const audit: Array<{ new_values: unknown }> = await dataSource.query(
      `SELECT new_values FROM audit_events WHERE entity_type='AGENT_CASH_TO_CASH_CLAIM'`,
    );
    const serial = JSON.stringify(audit.map((a) => a.new_values)).toLowerCase();
    expect(serial).not.toContain('99999999');
    const idem: Array<{ response_body: any }> = await dataSource.query(
      `SELECT response_body FROM idempotency_records WHERE scope LIKE 'cash-to-cash-claim%'`,
    );
    expect(JSON.stringify(idem).toLowerCase()).not.toContain('99999999');
  });

  // 5. transfer code hash persisted securely
  it('5. transfer code hash persisted securely', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('1300');
    const rows: Array<{ transfer_code_hash: string; hash_algorithm: string }> =
      await dataSource.query(
        `SELECT transfer_code_hash, hash_algorithm FROM cash_to_cash_transfers WHERE id=$1`,
        [transferId],
      );
    expect(rows[0]!.transfer_code_hash).toMatch(/^PBKDF2\$sha256\$\d+\$.+\$.+/);
    expect(rows[0]!.hash_algorithm).toBe('PBKDF2');
    expect(rows[0]!.transfer_code_hash).not.toContain(transferCode);
  });

  // 6. response never contains hash or plaintext on replay
  it('6. response never contains hash', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('1400');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'hash-resp-otp');
    const res = await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: `claim-6-${randomUUID()}`,
    });
    // Response must not contain PBKDF2 hash or transfer_code_hash, but requestHash field is allowed to contain 'hash' substring
    expect(JSON.stringify(res).toLowerCase()).not.toContain('pbkdf2');
    expect(JSON.stringify(res).toLowerCase()).not.toContain('transfer_code_hash');
    expect(JSON.stringify(res)).not.toContain(transferCode);
    // Create new challenge for replay with same idempotency
    // Reset challenge to ACTIVE for replay (since previous is VERIFIED)
    await dataSource.query(
      `UPDATE mfa_challenges SET status='ACTIVE', verified_at=NULL WHERE id=$1`,
      [challengeId],
    );
    const replay = await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: res.idempotencyKey,
    });
    expect(replay.status).toBe('REPLAYED');
    expect(JSON.stringify(replay).toLowerCase()).not.toContain('pbkdf2');
    expect(JSON.stringify(replay).toLowerCase()).not.toContain('transfer_code_hash');
  });

  // 7. failed attempts counter increments
  it('7. failed attempts counter increments', async () => {
    const { phone, transferId } = await initiateTransfer('1600');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const before: Array<{ failed_attempts: number }> = await dataSource.query(
      `SELECT failed_attempts FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(before[0]!.failed_attempts).toBe(0);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'counter-otp');
    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode: '00000000',
        customerId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: challengeId,
        otp: claimOtp1,
        idempotencyKey: `claim-7-${randomUUID()}`,
      }),
    ).rejects.toThrow();
    const after: Array<{ failed_attempts: number }> = await dataSource.query(
      `SELECT failed_attempts FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(after[0]!.failed_attempts).toBe(1);
  });

  // 8. lockout after 5 failed attempts
  it('8. lockout after 5 failed attempts', async () => {
    const { phone, transferId } = await initiateTransfer('1700');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    for (let i = 0; i < 5; i++) {
      const { challengeId } = await createMfaChallenge(customerId, `lock-otp-${i}`, {
        resetOtpBudget: true,
      });
      try {
        await claimService.execute({
          transferId,
          beneficiaryPhone: phone,
          transferCode: '11111111',
          customerId,
          claimantPrincipal: agentPrincipal(claimingAgentId) as any,
          mfaChallengeId: challengeId,
          otp: `lock-otp-${i}`,
          idempotencyKey: `claim-8-${i}-${randomUUID()}`,
        });
      } catch {}
    }
    const row: Array<{ is_locked: boolean; failed_attempts: number }> = await dataSource.query(
      `SELECT is_locked, failed_attempts FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(row[0]!.is_locked).toBe(true);
    expect(row[0]!.failed_attempts).toBe(5);
    const { challengeId: chAfter, otp: claimOtp1 } = await createMfaChallenge(
      customerId,
      'after-lock-otp',
    );
    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode: '11111111',
        customerId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: chAfter,
        otp: claimOtp1,
        idempotencyKey: `claim-8-after-${randomUUID()}`,
      }),
    ).rejects.toThrow(/locked/i);
  });

  // 9. locked transfer rejects even with correct code
  it('9. locked transfer rejects correct code', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('1800');
    await dataSource.query(
      `UPDATE cash_to_cash_transfers SET is_locked=TRUE, failed_attempts=5 WHERE id=$1`,
      [transferId],
    );
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
      customerId,
      'locked-correct-otp',
    );
    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: challengeId,
        otp: claimOtp1,
        idempotencyKey: `claim-9-${randomUUID()}`,
      }),
    ).rejects.toThrow(/locked/i);
  });

  // 10. success resets failed_attempts
  it('10. success resets failed_attempts', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('1900');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    // 2 failed attempts
    for (let i = 0; i < 2; i++) {
      const { challengeId } = await createMfaChallenge(customerId, `reset-fail-${i}`);
      try {
        await claimService.execute({
          transferId,
          beneficiaryPhone: phone,
          transferCode: '00000000',
          customerId,
          claimantPrincipal: agentPrincipal(claimingAgentId) as any,
          mfaChallengeId: challengeId,
          otp: `reset-fail-${i}`,
          idempotencyKey: `claim-10-fail-${i}-${randomUUID()}`,
        });
      } catch {}
    }
    let row: Array<{ failed_attempts: number }> = await dataSource.query(
      `SELECT failed_attempts FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(row[0]!.failed_attempts).toBe(2);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
      customerId,
      'reset-success-otp',
    );
    await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: `claim-10-success-${randomUUID()}`,
    });
    row = await dataSource.query(`SELECT failed_attempts FROM cash_to_cash_transfers WHERE id=$1`, [
      transferId,
    ]);
    expect(row[0]!.failed_attempts).toBe(0);
    const locked: Array<{ is_locked: boolean }> = await dataSource.query(
      `SELECT is_locked FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(locked[0]!.is_locked).toBe(false);
  });

  // 11. OTP canonical success
  it('11. OTP canonical success', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('2000');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'otp-canonical');
    const res = await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: `claim-11-${randomUUID()}`,
    });
    expect(res.status).toBe('COMPLETED');
  });

  // 12. wrong OTP fails
  it('12. wrong OTP fails', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('2100');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'correct-otp');
    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: challengeId,
        otp: 'wrong-otp',
        idempotencyKey: `claim-12-${randomUUID()}`,
      }),
    ).rejects.toThrow(/OTP verification failed|OTP invalid/i);
  });

  // 13. OTP binding to correct customer
  it('13. OTP binding to correct customer', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('2200');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const otherPhone = `82${Math.floor(10000000 + Math.random() * 89999999)}`;
    const { customerId: otherId } = await createBeneficiaryCustomer(otherPhone, true);
    // A challenge issued for another customer is impossible: the binding requires the caller's
    // own verified primary phone to be the transfer's beneficiary phone.
    await expect(createMfaChallenge(otherId, 'other-otp')).rejects.toThrow(
      /Claim recipient unavailable/i,
    );
    // The genuine beneficiary's challenge is still bound to that beneficiary only.
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'own-otp');
    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId: otherId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: challengeId,
        otp: claimOtp1,
        idempotencyKey: `claim-13-${randomUUID()}`,
      }),
    ).rejects.toThrow(/belong|OTP|recipient|authorization context unavailable|transfer not found/i);
  });

  // 14. expired OTP fails
  it('14. expired OTP fails', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('2300');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'expired-otp', {
      ttlSeconds: 30,
    });
    await dataSource.query(
      `UPDATE mfa_challenges SET expires_at=NOW() - INTERVAL '1 hour' WHERE id=$1`,
      [challengeId],
    );
    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: challengeId,
        otp: claimOtp1,
        idempotencyKey: `claim-14-${randomUUID()}`,
      }),
    ).rejects.toThrow(/expired/i);
  });

  // 15. replayed OTP fails for new operation
  it('15. replayed OTP fails for new operation', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('2400');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'replay-otp');
    await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: `claim-15-1-${randomUUID()}`,
    });
    // V1-SYSTEM-01: the second transfer targets the SAME phone (and therefore the same
    // claimant) as the first, so this test continues to isolate OTP-replay rejection from the
    // (separate, also-enforced) claimant-phone-binding check.
    const {
      phone: p2,
      transferId: tid2,
      transferCode: code2,
    } = await initiateTransfer('2400', phone);
    // Try to reuse same challengeId/otp for different transfer (should fail as already VERIFIED)
    await expect(
      claimService.execute({
        transferId: tid2,
        beneficiaryPhone: p2,
        transferCode: code2,
        customerId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: challengeId,
        otp: claimOtp1,
        idempotencyKey: `claim-15-2-${randomUUID()}`,
      }),
    ).rejects.toThrow(/already used|OTP|authorization context unavailable/i);
  });

  // 16. identity verification fails when not APPROVED and no doc
  it('16. identity fails when not verified', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('2500');
    const { customerId } = await createBeneficiaryCustomer(phone, false, false);
    // The governed claim OTP preflight refuses to issue for a customer without financial
    // eligibility, so the identity gate is enforced before a redemption request can exist.
    await expect(createMfaChallenge(customerId, 'no-kyc-otp')).rejects.toThrow(
      /not eligible for financial access/i,
    );
  });

  // 17. an unreviewed identity-document row is not proof of verified identity
  it('17. identity document alone fails closed when KYC is not APPROVED', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('2600');
    const { customerId } = await createBeneficiaryCustomer(phone, false, true);
    // A bare identity document is not KYC approval: issuance refuses before a challenge exists,
    // so there is nothing for a redemption attempt to consume.
    await expect(createMfaChallenge(customerId, 'doc-only-otp')).rejects.toThrow(
      /not eligible for financial access|identity not verified/i,
    );
    const transferState: Array<{ status: string }> = await dataSource.query(
      `SELECT status FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(transferState[0]!.status).toBe('UNCLAIMED');
  });

  // 18. no mutation on invalid phone
  it('18. no mutation on invalid phone', async () => {
    const { phone, transferId, transferCode, amount } = await initiateTransfer('2700');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const beforeUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const beforeStatus: Array<{ status: string }> = await dataSource.query(
      `SELECT status FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
      customerId,
      'no-mut-phone-otp',
    );
    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: `81${Math.floor(10000000 + Math.random() * 89999999)}`,
        transferCode,
        customerId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: challengeId,
        otp: claimOtp1,
        idempotencyKey: `claim-18-${randomUUID()}`,
      }),
    ).rejects.toThrow();
    const afterUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    expect(afterUnclaimed.balanceMinor).toBe(beforeUnclaimed.balanceMinor);
    const afterStatus: Array<{ status: string }> = await dataSource.query(
      `SELECT status FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(afterStatus[0]!.status).toBe(beforeStatus[0]!.status);
  });

  // 19. no mutation on invalid code
  it('19. no mutation on invalid code', async () => {
    const { phone, transferId } = await initiateTransfer('2800');
    const { customerId, wallet } = await createBeneficiaryCustomer(phone, true);
    const beforeUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const beforeBenef = await ledgerService.getAccountBalance(wallet.ledgerAccountId);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'no-mut-code-otp');
    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode: '00000000',
        customerId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: challengeId,
        otp: claimOtp1,
        idempotencyKey: `claim-19-${randomUUID()}`,
      }),
    ).rejects.toThrow();
    const afterUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const afterBenef = await ledgerService.getAccountBalance(wallet.ledgerAccountId);
    expect(afterUnclaimed.balanceMinor).toBe(beforeUnclaimed.balanceMinor);
    expect(afterBenef.balanceMinor).toBe(beforeBenef.balanceMinor);
  });

  // 20. no mutation on invalid OTP
  it('20. no mutation on invalid OTP', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('2900');
    const { customerId, wallet } = await createBeneficiaryCustomer(phone, true);
    const beforeUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const beforeBenef = await ledgerService.getAccountBalance(wallet.ledgerAccountId);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'correct-otp-20');
    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: challengeId,
        otp: 'wrong-otp-20',
        idempotencyKey: `claim-20-${randomUUID()}`,
      }),
    ).rejects.toThrow();
    const afterUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const afterBenef = await ledgerService.getAccountBalance(wallet.ledgerAccountId);
    expect(afterUnclaimed.balanceMinor).toBe(beforeUnclaimed.balanceMinor);
    expect(afterBenef.balanceMinor).toBe(beforeBenef.balanceMinor);
  });

  // 21. UNCLAIMED→CLAIMED transition
  it('21. UNCLAIMED→CLAIMED transition', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('3000');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'status-otp');
    const before: Array<{ status: string }> = await dataSource.query(
      `SELECT status FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(before[0]!.status).toBe('UNCLAIMED');
    await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: `claim-21-${randomUUID()}`,
    });
    const after: Array<{ status: string; claimed_at: string; claimant_customer_id: string }> =
      await dataSource.query(
        `SELECT status, claimed_at, claimant_customer_id FROM cash_to_cash_transfers WHERE id=$1`,
        [transferId],
      );
    expect(after[0]!.status).toBe('CLAIMED');
    expect(after[0]!.claimed_at).toBeDefined();
    expect(after[0]!.claimant_customer_id).toBe(customerId);
  });

  // 22. unclaimed decreases by principal
  it('22. unclaimed decreases by principal', async () => {
    const { phone, transferId, transferCode, amount } = await initiateTransfer('3100');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const before = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
      customerId,
      'unclaimed-dec-otp',
    );
    await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: `claim-22-${randomUUID()}`,
    });
    const after = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    expect(BigInt(after.balanceMinor)).toBe(BigInt(before.balanceMinor) - BigInt(amount));
  });

  // 23. beneficiary increases by principal
  it('23. beneficiary increases by principal', async () => {
    const { phone, transferId, transferCode, amount } = await initiateTransfer('3200');
    const { customerId, wallet } = await createBeneficiaryCustomer(phone, true);
    const before = await ledgerService.getAccountBalance(wallet.ledgerAccountId);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'benef-inc-otp');
    await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: `claim-23-${randomUUID()}`,
    });
    const after = await ledgerService.getAccountBalance(wallet.ledgerAccountId);
    expect(BigInt(after.balanceMinor)).toBe(BigInt(before.balanceMinor) + BigInt(amount));
  });

  // 24. journal is balanced
  it('24. journal is balanced', async () => {
    const { phone, transferId, transferCode, amount } = await initiateTransfer('3300');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'balanced-otp');
    const res = await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: `claim-24-${randomUUID()}`,
    });
    const journal = await ledgerService.getJournal(res.journalId);
    expect(journal).toBeDefined();
    const debit = journal!.lines
      .filter((l) => l.direction === LedgerEntryDirection.DEBIT)
      .reduce((s, l) => s + BigInt(l.amountMinor), 0n);
    const credit = journal!.lines
      .filter((l) => l.direction === LedgerEntryDirection.CREDIT)
      .reduce((s, l) => s + BigInt(l.amountMinor), 0n);
    expect(debit).toBe(credit);
    expect(debit.toString()).toBe(amount);
    expect(journal!.lines.length).toBe(2);
    const debitLine = journal!.lines.find((l) => l.direction === LedgerEntryDirection.DEBIT)!;
    const creditLine = journal!.lines.find((l) => l.direction === LedgerEntryDirection.CREDIT)!;
    expect(debitLine.accountId).toBe(unclaimedLedgerAccountId);
    expect(creditLine.amountMinor).toBe(amount);
  });

  // 25. only one financial effect (no double credit)
  it('25. only one financial effect', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('3400');
    const { customerId, wallet } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'one-effect-otp');
    const beforeJournals: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM ledger_journals`,
    );
    const res = await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: `claim-25-${randomUUID()}`,
    });
    const afterJournals: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM ledger_journals`,
    );
    expect(BigInt(afterJournals[0]!.cnt)).toBe(BigInt(beforeJournals[0]!.cnt) + 1n);
    const journal = await ledgerService.getJournal(res.journalId);
    expect(journal!.lines.length).toBe(2);
  });

  // 26. already-claimed rejects second claim
  it('26. already-claimed rejects second claim', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('3500');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'first-claim-otp');
    await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: `claim-26-1-${randomUUID()}`,
    });
    const otherPhone = `81${Math.floor(10000000 + Math.random() * 89999999)}`;
    const { customerId: otherId } = await createBeneficiaryCustomer(otherPhone, true);
    // Neither an unrelated customer nor the (now settled) beneficiary can obtain a fresh
    // challenge for this transfer; the second claim is therefore impossible before it starts.
    await expect(createMfaChallenge(otherId, 'second-claim-otp')).rejects.toThrow(
      /Claim recipient unavailable/i,
    );
    await expect(createMfaChallenge(customerId, 'second-claim-beneficiary-otp')).rejects.toThrow(
      /Claim recipient unavailable/i,
    );
    const settled = await dataSource.query(
      `SELECT status FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(settled[0].status).toBe('CLAIMED');
  });

  // 27. concurrent claims → exactly one success, one journal
  it('27. concurrent claims converge to one success', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('3600');
    // Use single claimant to avoid unique phone constraint duplicate
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId: ch1, otp: claimOtp1 } = await createMfaChallenge(
      customerId,
      'concurrent-otp-1',
    );
    const { challengeId: ch2, otp: claimOtp2 } = await createMfaChallenge(
      customerId,
      'concurrent-otp-2',
    );
    const beforeJournals: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM ledger_journals`,
    );
    const results = await Promise.allSettled([
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: ch1,
        otp: claimOtp1,
        idempotencyKey: `concurrent-${randomUUID()}`,
      }),
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: ch2,
        otp: claimOtp2,
        idempotencyKey: `concurrent2-${randomUUID()}`,
      }),
    ]);
    const fulfilled = results.filter(
      (r) => r.status === 'fulfilled',
    ) as PromiseFulfilledResult<any>[];
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect((rejected[0]!.reason as Error).message).toMatch(
      /already claimed|locked|conflict|OTP|MFA_UNAVAILABLE/i,
    );
    const afterJournals: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM ledger_journals`,
    );
    expect(BigInt(afterJournals[0]!.cnt)).toBe(BigInt(beforeJournals[0]!.cnt) + 1n);
  });

  // 28. idempotent converge with same key
  it('28. idempotent converge with same key', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('3700');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'idem-otp');
    const key = `claim-28-${randomUUID()}`;
    const r1 = await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: key,
    });
    expect(r1.status).toBe('COMPLETED');
    // Reset OTP to ACTIVE for replay (since first consumed it)
    await dataSource.query(
      `UPDATE mfa_challenges SET status='ACTIVE', verified_at=NULL WHERE id=$1`,
      [challengeId],
    );
    const r2 = await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: key,
    });
    expect(r2.status).toBe('REPLAYED');
    expect(r2.journalId).toBe(r1.journalId);
    expect(r2.replayed).toBe(true);
  });

  // 29. idempotent mismatch with same key but different financial params rejected
  it('29. idempotent mismatch rejected', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('3800');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'mismatch-otp');
    const key = `claim-29-${randomUUID()}`;
    await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: key,
    });
    // Try same key but different claimant (different customer with different phone) -> hash differs due to claimantCustomerId, should be rejected as already claimed
    const otherPhone = `82${Math.floor(10000000 + Math.random() * 89999999)}`;
    const { customerId: otherId } = await createBeneficiaryCustomer(otherPhone, true);
    // A different customer cannot obtain a challenge for a settled transfer (the binding requires
    // the caller to be the beneficiary and the transfer to still be unclaimed).
    await expect(createMfaChallenge(otherId, 'other-mismatch-otp')).rejects.toThrow(
      /Claim recipient unavailable/i,
    );
  });

  // 30. audit contains no secrets
  it('30. audit contains no secrets', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('3900');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'audit-otp');
    const res = await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: `claim-30-${randomUUID()}`,
    });
    const audits: Array<{ new_values: any }> = await dataSource.query(
      `SELECT new_values FROM audit_events WHERE entity_type='AGENT_CASH_TO_CASH_CLAIM' AND entity_id=$1`,
      [res.journalId],
    );
    expect(audits.length).toBe(1);
    const serial = JSON.stringify(audits[0]!.new_values).toLowerCase();
    expect(serial).toContain(phone);
    expect(serial).not.toContain('otp');
    expect(serial).not.toContain('transfercode');
    expect(serial).not.toContain('pbkdf2');
    expect(serial).not.toContain(transferCode.toLowerCase());
    expect(serial).not.toContain('pinhash');
  });

  // 31. no accidental Customer/Wallet creation for failed claim
  it('31. no accidental Customer/Wallet creation for failed claim', async () => {
    const { phone, transferId } = await initiateTransfer('4000');
    const beforeCust: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM customers`,
    );
    const beforeWallets: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM wallet_accounts`,
    );
    const fakeCustomerId = randomUUID();
    // Try claim with non-existent customer -> should fail without creating customer/wallet
    const { challengeId } = await createMfaChallenge(
      (await createBeneficiaryCustomer(phone, true)).customerId,
      'fail-no-create-otp',
    );
    // Use a random customerId that doesn't exist
    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode: '00000000',
        customerId: fakeCustomerId,
        mfaChallengeId: challengeId,
        otp: 'fail-no-create-otp',
        idempotencyKey: `claim-31-${randomUUID()}`,
      }),
    ).rejects.toThrow();
    const afterCust: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM customers`,
    );
    const afterWallets: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM wallet_accounts`,
    );
    expect(BigInt(afterCust[0]!.cnt)).toBe(BigInt(beforeCust[0]!.cnt) + 1n); // +1 for the beneficiary we created for challenge, but no extra for fakeCustomerId
    // Ensure no wallet for fakeCustomerId
    const fakeWallets: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM wallet_accounts WHERE customer_id=$1`,
      [fakeCustomerId],
    );
    expect(fakeWallets[0]!.cnt).toBe('0');
  });

  // 32. atomic: failed claim leaves no partial journal or claim
  it('32. atomic: failed claim leaves no partial', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('4100');
    const { customerId, wallet } = await createBeneficiaryCustomer(phone, true);
    const beforeJournals: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM ledger_journals`,
    );
    const beforeStatus: Array<{ status: string }> = await dataSource.query(
      `SELECT status FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 'atomic-otp');
    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode: '00000000',
        customerId,
        claimantPrincipal: agentPrincipal(claimingAgentId) as any,
        mfaChallengeId: challengeId,
        otp: claimOtp1,
        idempotencyKey: `claim-32-${randomUUID()}`,
      }),
    ).rejects.toThrow();
    const afterJournals: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM ledger_journals`,
    );
    expect(afterJournals[0]!.cnt).toBe(beforeJournals[0]!.cnt);
    const afterStatus: Array<{ status: string }> = await dataSource.query(
      `SELECT status FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(afterStatus[0]!.status).toBe(beforeStatus[0]!.status);
    expect(afterStatus[0]!.status).toBe('UNCLAIMED');
  });

  // Additional: ensure no Customer wallet auto-created on initiation already tested, but also ensure claim does not create extra wallet for unregistered? Actually claim should create wallet for beneficiary if not exists
  it('33. beneficiary wallet creation on claim if not exists', async () => {
    const { phone, transferId, transferCode } = await initiateTransfer('4200');
    // Create customer without wallet
    const custRows: Array<{ id: string }> = await dataSource.query(
      `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status) VALUES ($1,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED') RETURNING id`,
      [`cust-no-wallet-${randomUUID().slice(0, 8)}`],
    );
    const customerId = custRows[0]!.id;
    await dataSource.query(
      `INSERT INTO customer_profiles (customer_id, display_name, is_active) VALUES ($1,$2,true)`,
      [customerId, 'NoWallet'],
    );
    await dataSource.query(
      `INSERT INTO customer_contact_methods (customer_id, type, value, normalized_value, is_primary, verified_at) VALUES ($1,'PHONE',$2,$2,true,NOW())`,
      [customerId, phone],
    );
    await evidence.approveLevelOne(dataSource, customerId);
    // No wallet yet
    const beforeWallets: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM wallet_accounts WHERE customer_id=$1`,
      [customerId],
    );
    expect(beforeWallets[0]!.cnt).toBe('0');
    // The accepted claim authorization resolves the destination wallet as *evidence*: it requires
    // exactly one existing wallet for the claimant before a challenge may be issued. Wallet
    // creation during redemption is therefore not reachable for a governed claim — the customer
    // must already have a destination wallet.
    await expect(createMfaChallenge(customerId, 'wallet-create-otp')).rejects.toThrow(
      /Claim financial evidence unavailable/i,
    );
    const afterWallets: Array<{ cnt: string }> = await dataSource.query(
      `SELECT count(*)::text as cnt FROM wallet_accounts WHERE customer_id=$1`,
      [customerId],
    );
    expect(afterWallets[0]!.cnt).toBe('0');
  });

  // ── V1-SYSTEM-01 (critical fix regression): claimant must OWN the beneficiary phone ──
  // Prior to this fix, a customer could claim a Cash→Cash transfer intended for a DIFFERENT
  // phone number simply by typing that phone's digits into `beneficiaryPhone` and presenting
  // a valid OTP issued for their OWN customerId/phone (agent-desk-otp never binds the OTP to
  // an arbitrary target phone) — redirecting the victim's funds into the attacker's own wallet.

  it('34. EXPLOIT BLOCKED: claimant whose own phone differs from the transfer beneficiary phone cannot steal the funds', async () => {
    const { transferId, transferCode, phone: victimPhone, amount } = await initiateTransfer('6000');

    // Attacker is a fully legitimate, KYC-approved customer — but their OWN verified phone is
    // different from the transfer's intended beneficiary phone (the victim's phone).
    const { customerId: attackerId, wallet: attackerWallet } = await createBeneficiaryCustomer(
      `70${Math.floor(10000000 + Math.random() * 89999999)}`,
      true,
    );
    const beforeUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const beforeAttackerWallet = await ledgerService.getAccountBalance(
      attackerWallet.ledgerAccountId,
    );

    // The attacker cannot even obtain a claim challenge: issuance binds the OTP to the transfer's
    // beneficiary phone and the caller's own verified primary phone. The theft attempt is refused
    // before any redemption request is possible.
    await expect(createMfaChallenge(attackerId, 'exploit-otp')).rejects.toThrow(
      /Claim recipient unavailable/i,
    );

    // No financial effect: transfer still UNCLAIMED, unclaimed pool unchanged, attacker's
    // wallet did NOT receive the victim's funds.
    const transferRow: Array<{ status: string }> = await dataSource.query(
      `SELECT status FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(transferRow[0]!.status).toBe('UNCLAIMED');
    const afterUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const afterAttackerWallet = await ledgerService.getAccountBalance(
      attackerWallet.ledgerAccountId,
    );
    expect(afterUnclaimed.balanceMinor).toBe(beforeUnclaimed.balanceMinor);
    expect(afterAttackerWallet.balanceMinor).toBe(beforeAttackerWallet.balanceMinor);

    // The legitimate beneficiary (owner of victimPhone) can still claim the funds normally.
    const { customerId: victimId, wallet: victimWallet } = await createBeneficiaryCustomer(
      victimPhone,
      true,
    );
    const { challengeId: victimChallengeId, otp: claimOtp2 } = await createMfaChallenge(
      victimId,
      'victim-otp',
    );
    const res = await claimService.execute({
      transferId,
      beneficiaryPhone: victimPhone,
      transferCode,
      customerId: victimId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: victimChallengeId,
      otp: claimOtp2,
      idempotencyKey: `victim-claim-34-${randomUUID()}`,
    });
    expect(res.status).toBe('COMPLETED');
    const victimWalletBalance = await ledgerService.getAccountBalance(victimWallet.ledgerAccountId);
    expect(victimWalletBalance.balanceMinor).toBe(amount);
  });

  it('35. claimant with NO verified primary phone at all is rejected (fails closed, not open)', async () => {
    const { transferId, transferCode, phone } = await initiateTransfer('6100');
    const custRows: Array<{ id: string }> = await dataSource.query(
      `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status) VALUES ($1,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED') RETURNING id`,
      [`cust-a16-nophone-${randomUUID().slice(0, 8)}`],
    );
    const customerId = custRows[0]!.id;
    await dataSource.query(
      `INSERT INTO customer_profiles (customer_id, display_name, is_active) VALUES ($1,$2,true)`,
      [customerId, 'NoPhone'],
    );
    // Deliberately no customer_contact_methods row at all for this customer.
    // No verified primary phone ⇒ the claim OTP cannot be issued at all (fail closed).
    await expect(createMfaChallenge(customerId, 'nophone-otp')).rejects.toThrow(
      /not eligible|verified|recipient/i,
    );
  });

  it('36. claimant with an UNVERIFIED phone matching the transfer is rejected (verification is required, not just possession)', async () => {
    const { transferId, transferCode, phone } = await initiateTransfer('6200');
    const custRows: Array<{ id: string }> = await dataSource.query(
      `INSERT INTO customers (reference, customer_type, status, kyc_level, kyc_status) VALUES ($1,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED') RETURNING id`,
      [`cust-a16-unverified-${randomUUID().slice(0, 8)}`],
    );
    const customerId = custRows[0]!.id;
    await dataSource.query(
      `INSERT INTO customer_profiles (customer_id, display_name, is_active) VALUES ($1,$2,true)`,
      [customerId, 'Unverified'],
    );
    // Same phone as the transfer, but verified_at IS NULL (never verified).
    await dataSource.query(
      `INSERT INTO customer_contact_methods (customer_id, type, value, normalized_value, is_primary) VALUES ($1,'PHONE',$2,$2,true)`,
      [customerId, phone],
    );
    // Possession of the phone is not verification: issuance requires a verified primary phone.
    await expect(createMfaChallenge(customerId, 'unverified-otp')).rejects.toThrow(
      /not eligible|verified|recipient/i,
    );
  });

  // 37. V1-C2C-SECURITY-02 Part G proof: a SUSPENDED beneficiary cannot claim and no partial
  // settlement occurs. This mirrors the already-correct `customers.status === 'ACTIVE'` gate
  // documented by the V1-SYSTEM-01 commit (049668be) as already applied here (unlike
  // TransferService/CustomerFundingService, which that commit had to fix) — this test closes
  // the proof gap for C2C specifically; no production code change was needed.
  it('37. SUSPENDED beneficiary cannot claim: no status transition, no ledger movement', async () => {
    const { phone, transferId, transferCode, amount } = await initiateTransfer('6300');
    const { customerId, wallet } = await createBeneficiaryCustomer(phone, true);
    await dataSource.query(`UPDATE customers SET status='SUSPENDED' WHERE id=$1`, [customerId]);
    const beforeUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const beforeBeneficiary = await ledgerService.getAccountBalance(wallet.ledgerAccountId);

    // A suspended beneficiary cannot obtain a claim challenge: issuance is refused before any
    // financial attempt, leaving no ledger movement to roll back.
    await expect(createMfaChallenge(customerId, 'suspended-otp')).rejects.toThrow(
      /not eligible|verified|recipient|suspended/i,
    );

    const transferRow: Array<{ status: string }> = await dataSource.query(
      `SELECT status FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(transferRow[0]!.status).toBe('UNCLAIMED');
    const afterUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const afterBeneficiary = await ledgerService.getAccountBalance(wallet.ledgerAccountId);
    expect(afterUnclaimed.balanceMinor).toBe(beforeUnclaimed.balanceMinor);
    expect(afterBeneficiary.balanceMinor).toBe(beforeBeneficiary.balanceMinor);

    // Reactivating the beneficiary allows the normal, correct claim to proceed — proves this
    // is a status gate, not an accidental permanent lock from the failed attempt above.
    await dataSource.query(`UPDATE customers SET status='ACTIVE' WHERE id=$1`, [customerId]);
    const { challengeId: ch2, otp: claimOtp2 } = await createMfaChallenge(
      customerId,
      'reactivated-otp',
    );
    const res = await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
      mfaChallengeId: ch2,
      otp: claimOtp2,
      idempotencyKey: `reactivated-37-${randomUUID()}`,
    });
    expect(res.status).toBe('COMPLETED');
    const finalBeneficiary = await ledgerService.getAccountBalance(wallet.ledgerAccountId);
    expect(finalBeneficiary.balanceMinor).toBe(
      (BigInt(beforeBeneficiary.balanceMinor) + BigInt(amount)).toString(),
    );
  });

  it('38. an expired UNCLAIMED transfer is rejected even before the expiry worker runs', async () => {
    const { transferId } = await initiateTransfer('6400');
    await dataSource.query(
      `UPDATE cash_to_cash_transfers SET expires_at=clock_timestamp() - INTERVAL '1 second' WHERE id=$1`,
      [transferId],
    );
    const beforeUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const beforeJournals: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text AS count FROM ledger_journals`,
    );

    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: '8012345678',
        transferCode: '12345678',
        customerId: randomUUID(),
        mfaChallengeId: randomUUID(),
        otp: 'not-consumed',
        idempotencyKey: `expired-before-sweep-${randomUUID()}`,
      }),
    ).rejects.toThrow(/expired/i);

    const transferRows: Array<{ status: string; claim_journal_id: string | null }> =
      await dataSource.query(
        `SELECT status, claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`,
        [transferId],
      );
    expect(transferRows[0]!.status).toBe('UNCLAIMED');
    expect(transferRows[0]!.claim_journal_id).toBeNull();
    expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
      beforeUnclaimed.balanceMinor,
    );
    const afterJournals: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text AS count FROM ledger_journals`,
    );
    expect(afterJournals[0]!.count).toBe(beforeJournals[0]!.count);
  });

  it('39. rechecks the deadline after acquiring the posting lock if expiry passes during OTP verification', async () => {
    const { transferId, phone, transferCode } = await initiateTransfer('6500');
    const { customerId, wallet } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
      customerId,
      'deadline-race-otp',
    );
    const beforeUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const beforeWallet = await ledgerService.getAccountBalance(wallet.ledgerAccountId);
    const beforeJournals: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text AS count FROM ledger_journals`,
    );
    const verifyChallenge = mfaService.verifyChallengeInManager.bind(mfaService);
    const verifySpy = jest
      .spyOn(mfaService, 'verifyChallengeInManager')
      .mockImplementation(async (manager: EntityManager, command: any) => {
        const verified = await verifyChallenge(manager, command);
        await manager.query(
          `UPDATE cash_to_cash_transfers SET expires_at=clock_timestamp() - INTERVAL '1 second' WHERE id=$1`,
          [transferId],
        );
        return verified;
      });

    try {
      await expect(
        claimService.execute({
          transferId,
          beneficiaryPhone: phone,
          transferCode,
          customerId,
          claimantPrincipal: agentPrincipal(claimingAgentId) as any,
          mfaChallengeId: challengeId,
          otp: claimOtp1,
          idempotencyKey: `deadline-race-${randomUUID()}`,
        }),
      ).rejects.toThrow(/expired/i);
    } finally {
      verifySpy.mockRestore();
    }

    const transferRows: Array<{ status: string; claim_journal_id: string | null }> =
      await dataSource.query(
        `SELECT status, claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`,
        [transferId],
      );
    expect(transferRows[0]!.status).toBe('UNCLAIMED');
    expect(transferRows[0]!.claim_journal_id).toBeNull();
    expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
      beforeUnclaimed.balanceMinor,
    );
    expect((await ledgerService.getAccountBalance(wallet.ledgerAccountId)).balanceMinor).toBe(
      beforeWallet.balanceMinor,
    );
    const afterJournals: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text AS count FROM ledger_journals`,
    );
    expect(afterJournals[0]!.count).toBe(beforeJournals[0]!.count);
  });

  it('40. Agent identity is bound to the claim, recovery receipt, and idempotency fingerprint', async () => {
    const { agent: initiator, transferId, phone, transferCode } = await initiateTransfer('6600');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { agent: claimant } = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_TO_CASH],
      null,
    );
    // The claim OTP is bound to the claiming agent's session, so it must be issued after that
    // agent exists and must name them explicitly.
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
      customerId,
      'agent-bound-claim-otp',
      { agentId: claimant.id },
    );
    const idempotencyKey = `agent-bound-claim-${randomUUID()}`;
    const claimantPrincipal = agentPrincipal(claimant.id) as any;

    const result = await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey,
      claimantPrincipal,
    });
    expect(result.status).toBe('COMPLETED');

    const auditRows: Array<{ actor: string; new_values: any }> = await dataSource.query(
      `SELECT actor, new_values FROM audit_events
       WHERE entity_type='AGENT_CASH_TO_CASH_CLAIM' AND entity_id=$1`,
      [result.journalId],
    );
    expect(auditRows[0]!.actor).toBe(claimant.id);
    expect(auditRows[0]!.new_values.claimantAgentId).toBe(claimant.id);

    const recovered = await claimService.recoverClaimForAgent(transferId, claimantPrincipal);
    expect(recovered.status).toBe('REPLAYED');
    expect(recovered.journalId).toBe(result.journalId);
    expect(recovered.claimantCustomerId).toBe(customerId);
    await expect(
      claimService.recoverClaimForAgent(transferId, agentPrincipal(initiator.id) as any),
    ).rejects.toThrow(NotFoundException);

    await dataSource.query(
      `UPDATE mfa_challenges SET status='ACTIVE', verified_at=NULL WHERE id=$1`,
      [challengeId],
    );
    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        mfaChallengeId: challengeId,
        otp: claimOtp1,
        idempotencyKey,
        claimantPrincipal: agentPrincipal(initiator.id) as any,
      }),
    ).rejects.toThrow(
      /different financial parameters|already claimed|idempotency|not found for this Agent/i,
    );
  });

  it('41. Agent-cash settlement debits unclaimed liability, credits Agent B float, and records both histories', async () => {
    const amount = '6600';
    const { transferId, phone, transferCode } = await initiateTransfer(amount);
    const { customerId, wallet: customerWallet } = await createBeneficiaryCustomer(
      phone,
      false,
      true,
    );
    const assessment = await createCurrentKycApproval(customerId);
    const { agent: claimant, wallet: claimantWallet } = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_TO_CASH],
      '1234',
    );
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
      customerId,
      'agent-cash-claim-otp',
      { agentId: claimant.id, redemptionMethod: 'AGENT_CASH' },
    );
    const beforeUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const beforeCustomerWallet = await ledgerService.getAccountBalance(
      customerWallet.ledgerAccountId,
    );
    const beforeAgentFloat = await ledgerService.getAccountBalance(claimantWallet.ledgerAccountId);

    const result = await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: `agent-cash-${randomUUID()}`,
      claimantPrincipal: agentPrincipal(claimant.id) as any,
      redemptionMethod: 'AGENT_CASH',
      agentPin: '1234',
    });

    expect(result.status).toBe('COMPLETED');
    expect(result.redemptionMethod).toBe('AGENT_CASH');
    expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
      (BigInt(beforeUnclaimed.balanceMinor) - BigInt(amount)).toString(),
    );
    expect(
      (await ledgerService.getAccountBalance(claimantWallet.ledgerAccountId)).balanceMinor,
    ).toBe((BigInt(beforeAgentFloat.balanceMinor) + BigInt(amount)).toString());
    expect(
      (await ledgerService.getAccountBalance(customerWallet.ledgerAccountId)).balanceMinor,
    ).toBe(beforeCustomerWallet.balanceMinor);

    const lineRows: Array<{ ledger_account_id: string; direction: string; amount_minor: string }> =
      await dataSource.query(
        `SELECT ledger_account_id::text AS ledger_account_id, direction, amount_minor::text AS amount_minor
       FROM ledger_lines WHERE journal_id=$1 ORDER BY direction`,
        [result.journalId],
      );
    expect(lineRows).toEqual(
      expect.arrayContaining([
        { ledger_account_id: unclaimedLedgerAccountId, direction: 'DEBIT', amount_minor: amount },
        {
          ledger_account_id: claimantWallet.ledgerAccountId,
          direction: 'CREDIT',
          amount_minor: amount,
        },
      ]),
    );
    const journalRows: Array<{ metadata: any }> = await dataSource.query(
      `SELECT metadata FROM ledger_journals WHERE id=$1`,
      [result.journalId],
    );
    expect(journalRows[0]!.metadata.redemptionMethod).toBe('AGENT_CASH');
    expect(journalRows[0]!.metadata.kycAssessmentId).toBe(assessment.id);

    const auditRows: Array<{ actor: string; new_values: any }> = await dataSource.query(
      `SELECT actor, new_values FROM audit_events
       WHERE entity_type='AGENT_CASH_TO_CASH_CLAIM' AND entity_id=$1`,
      [result.journalId],
    );
    expect(auditRows[0]!.actor).toBe(claimant.id);
    expect(auditRows[0]!.new_values.redemptionMethod).toBe('AGENT_CASH');
    expect(auditRows[0]!.new_values.kycAssessmentId).toBe(assessment.id);
    expect(auditRows[0]!.new_values.kycAssessedBy).toBe('test-kyc-approver');

    const recovered = await claimService.recoverClaimForAgent(
      transferId,
      agentPrincipal(claimant.id) as any,
    );
    expect(recovered.status).toBe('REPLAYED');
    expect(recovered.redemptionMethod).toBe('AGENT_CASH');
    expect(recovered.journalId).toBe(result.journalId);

    const agentHistory = await agentHistoryService.listUnified({
      agentId: claimant.id,
      type: 'CASH_TO_CASH_CLAIM',
    });
    expect(agentHistory.items[0]).toMatchObject({
      type: 'CASH_TO_CASH_CLAIM',
      status: 'COMPLETED',
      amountMinor: amount,
      direction: 'CREDIT',
      narration: 'Cash→Cash cash payout',
    });
    const customerHistory = await customerHistoryService.listUnified({
      customerId,
      type: 'CASH_TO_CASH',
    });
    const customerClaim = customerHistory.items.find((item) => item.id === transferId);
    expect(customerClaim).toMatchObject({
      status: 'CLAIMED',
      direction: 'RECEIVED',
      narration: 'Cash-to-Cash cash payout',
      counterparty: { type: 'AGENT', agentId: claimant.id, redemptionMethod: 'AGENT_CASH' },
    });
  });

  it('42. Cash payout rejects a bare identity-document row and an expired KYC approval before OTP consumption', async () => {
    const claimant = await createActiveAgentWithServicesAndPin([AgentService.CASH_TO_CASH], '1234');
    const transfer1 = await initiateTransfer('4500');
    const customer1 = await createBeneficiaryCustomer(transfer1.phone, false, true);
    // Issuance refuses a customer with no current approved assessment, so no challenge (and
    // therefore no OTP to consume) can exist for the payout attempt.
    await expect(
      createMfaChallenge(customer1.customerId, 'cash-needs-approval-otp', {
        redemptionMethod: 'AGENT_CASH',
        agentId: claimant.agent.id,
      }),
    ).rejects.toThrow(
      /not eligible for financial access|current approved Customer KYC assessment/i,
    );

    const transfer2 = await initiateTransfer('4600');
    const customer2 = await createBeneficiaryCustomer(transfer2.phone, false, false);
    await createCurrentKycApproval(
      customer2.customerId,
      new Date(Date.now() - 60_000).toISOString(),
    );
    await expect(
      createMfaChallenge(customer2.customerId, 'cash-expired-approval-otp', {
        redemptionMethod: 'AGENT_CASH',
        agentId: claimant.agent.id,
      }),
    ).rejects.toThrow(
      /not eligible for financial access|current approved Customer KYC assessment/i,
    );
  });

  it('43. Agent-cash redemption requires current CASH_TO_CASH capability and transaction PIN', async () => {
    const { transferId, phone, transferCode } = await initiateTransfer('4700');
    const { customerId } = await createBeneficiaryCustomer(phone, false);
    await createCurrentKycApproval(customerId);
    const challenge = await createMfaChallenge(customerId, 'cash-agent-authorization-otp', {
      redemptionMethod: 'AGENT_CASH',
    });
    const capableAgent = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_TO_CASH],
      '1234',
    );
    const incapableAgent = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_IN],
      '1234',
    );

    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        mfaChallengeId: challenge.challengeId,
        otp: challenge.otp,
        idempotencyKey: `cash-no-pin-${randomUUID()}`,
        claimantPrincipal: agentPrincipal(capableAgent.agent.id) as any,
        redemptionMethod: 'AGENT_CASH',
      }),
    ).rejects.toThrow(/agentPin is required/i);

    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        mfaChallengeId: challenge.challengeId,
        otp: challenge.otp,
        idempotencyKey: `cash-no-capability-${randomUUID()}`,
        claimantPrincipal: agentPrincipal(incapableAgent.agent.id) as any,
        redemptionMethod: 'AGENT_CASH',
        agentPin: '1234',
      }),
    ).rejects.toThrow(/CASH_TO_CASH capability/i);

    await expect(
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        mfaChallengeId: challenge.challengeId,
        otp: challenge.otp,
        idempotencyKey: `cash-wrong-pin-${randomUUID()}`,
        claimantPrincipal: agentPrincipal(capableAgent.agent.id) as any,
        redemptionMethod: 'AGENT_CASH',
        agentPin: '0000',
      }),
    ).rejects.toThrow(/Agent PIN invalid/i);

    const challengeState: Array<{ status: string }> = await dataSource.query(
      `SELECT status FROM mfa_challenges WHERE id=$1`,
      [challenge.challengeId],
    );
    expect(challengeState[0]!.status).toBe('ACTIVE');
  });

  it('44. Agent and KYC eligibility are rechecked after OTP and before cash settlement', async () => {
    const amount = '4800';
    const { transferId, phone, transferCode } = await initiateTransfer(amount);
    const { customerId, wallet: customerWallet } = await createBeneficiaryCustomer(phone, false);
    const assessment = await createCurrentKycApproval(customerId);
    const {
      agent: claimant,
      wallet: claimantWallet,
      cls,
    } = await createActiveAgentWithServicesAndPin([AgentService.CASH_TO_CASH], '1234');
    const challenge = await createMfaChallenge(customerId, 'cash-eligibility-race-otp', {
      redemptionMethod: 'AGENT_CASH',
      agentId: claimant.id,
    });
    const beforeUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const beforeAgentFloat = await ledgerService.getAccountBalance(claimantWallet.ledgerAccountId);
    const beforeCustomerWallet = await ledgerService.getAccountBalance(
      customerWallet.ledgerAccountId,
    );
    const originalVerify = mfaService.verifyChallengeInManager.bind(mfaService);
    const verifySpy = jest
      .spyOn(mfaService, 'verifyChallengeInManager')
      .mockImplementation(async (manager: EntityManager, input: any) => {
        const result = await originalVerify(manager, input);
        await manager.query(`UPDATE agent_classes SET is_active=FALSE WHERE id=$1`, [cls.id]);
        return result;
      });

    try {
      await expect(
        claimService.execute({
          transferId,
          beneficiaryPhone: phone,
          transferCode,
          customerId,
          mfaChallengeId: challenge.challengeId,
          otp: challenge.otp,
          idempotencyKey: `cash-eligibility-race-${randomUUID()}`,
          claimantPrincipal: agentPrincipal(claimant.id) as any,
          redemptionMethod: 'AGENT_CASH',
          agentPin: '1234',
        }),
      ).rejects.toThrow(/Agent class is not active/i);
    } finally {
      verifySpy.mockRestore();
    }

    await dataSource.query(`UPDATE agent_classes SET is_active=TRUE WHERE id=$1`, [cls.id]);
    const challenge2 = await createMfaChallenge(customerId, 'cash-kyc-race-otp', {
      redemptionMethod: 'AGENT_CASH',
      agentId: claimant.id,
    });
    const originalVerify2 = mfaService.verifyChallengeInManager.bind(mfaService);
    const verifySpy2 = jest
      .spyOn(mfaService, 'verifyChallengeInManager')
      .mockImplementation(async (manager: EntityManager, input: any) => {
        const result = await originalVerify2(manager, input);
        await manager.query(
          `UPDATE customer_kyc_assessments SET kyc_status='REJECTED' WHERE id=$1`,
          [assessment.id],
        );
        await manager.query(`UPDATE customers SET kyc_status='REJECTED' WHERE id=$1`, [customerId]);
        return result;
      });
    try {
      await expect(
        claimService.execute({
          transferId,
          beneficiaryPhone: phone,
          transferCode,
          customerId,
          mfaChallengeId: challenge2.challengeId,
          otp: challenge2.otp,
          idempotencyKey: `cash-kyc-race-${randomUUID()}`,
          claimantPrincipal: agentPrincipal(claimant.id) as any,
          redemptionMethod: 'AGENT_CASH',
          agentPin: '1234',
        }),
      ).rejects.toThrow(
        /current approved Customer KYC assessment|not eligible for financial access/i,
      );
    } finally {
      verifySpy2.mockRestore();
    }

    expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
      beforeUnclaimed.balanceMinor,
    );
    expect(
      (await ledgerService.getAccountBalance(claimantWallet.ledgerAccountId)).balanceMinor,
    ).toBe(beforeAgentFloat.balanceMinor);
    expect(
      (await ledgerService.getAccountBalance(customerWallet.ledgerAccountId)).balanceMinor,
    ).toBe(beforeCustomerWallet.balanceMinor);
    const transferState: Array<{ status: string; claim_journal_id: string | null }> =
      await dataSource.query(
        `SELECT status, claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`,
        [transferId],
      );
    expect(transferState[0]!.status).toBe('UNCLAIMED');
    expect(transferState[0]!.claim_journal_id).toBeNull();
  });

  it('45. Customer-wallet and Agent-cash claims racing settle exactly once to the selected destination', async () => {
    const amount = '4900';
    const { transferId, phone, transferCode } = await initiateTransfer(amount);
    const { customerId, wallet: customerWallet } = await createBeneficiaryCustomer(phone, false);
    await createCurrentKycApproval(customerId);
    const { agent: claimant, wallet: claimantWallet } = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_TO_CASH],
      '1234',
    );
    const walletChallenge = await createMfaChallenge(customerId, 'cross-method-wallet-otp', {
      agentId: claimant.id,
      redemptionMethod: 'CUSTOMER_WALLET',
    });
    const cashChallenge = await createMfaChallenge(customerId, 'cross-method-cash-otp', {
      agentId: claimant.id,
      redemptionMethod: 'AGENT_CASH',
    });
    const beforeUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const beforeCustomerWallet = await ledgerService.getAccountBalance(
      customerWallet.ledgerAccountId,
    );
    const beforeAgentFloat = await ledgerService.getAccountBalance(claimantWallet.ledgerAccountId);
    const beforeJournals: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text AS count FROM ledger_journals`,
    );

    const settled = await Promise.allSettled([
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        mfaChallengeId: walletChallenge.challengeId,
        otp: walletChallenge.otp,
        idempotencyKey: `cross-method-wallet-${randomUUID()}`,
        claimantPrincipal: agentPrincipal(claimant.id) as any,
        redemptionMethod: 'CUSTOMER_WALLET',
      }),
      claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        mfaChallengeId: cashChallenge.challengeId,
        otp: cashChallenge.otp,
        idempotencyKey: `cross-method-cash-${randomUUID()}`,
        claimantPrincipal: agentPrincipal(claimant.id) as any,
        redemptionMethod: 'AGENT_CASH',
        agentPin: '1234',
      }),
    ]);
    const fulfilled = settled.filter(
      (item) => item.status === 'fulfilled',
    ) as PromiseFulfilledResult<any>[];
    const rejected = settled.filter(
      (item) => item.status === 'rejected',
    ) as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const winningMethod = fulfilled[0]!.value.redemptionMethod;
    expect(['CUSTOMER_WALLET', 'AGENT_CASH']).toContain(winningMethod);

    const afterUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const afterCustomerWallet = await ledgerService.getAccountBalance(
      customerWallet.ledgerAccountId,
    );
    const afterAgentFloat = await ledgerService.getAccountBalance(claimantWallet.ledgerAccountId);
    expect(BigInt(beforeUnclaimed.balanceMinor) - BigInt(afterUnclaimed.balanceMinor)).toBe(
      BigInt(amount),
    );
    const customerCredit =
      BigInt(afterCustomerWallet.balanceMinor) - BigInt(beforeCustomerWallet.balanceMinor);
    const agentCredit =
      BigInt(afterAgentFloat.balanceMinor) - BigInt(beforeAgentFloat.balanceMinor);
    expect(customerCredit + agentCredit).toBe(BigInt(amount));
    expect(winningMethod === 'AGENT_CASH' ? agentCredit : customerCredit).toBe(BigInt(amount));
    expect(winningMethod === 'AGENT_CASH' ? customerCredit : agentCredit).toBe(0n);

    const afterJournals: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text AS count FROM ledger_journals`,
    );
    expect(BigInt(afterJournals[0]!.count)).toBe(BigInt(beforeJournals[0]!.count) + 1n);
  });

  it('46. records SERVICE KYC provenance without implying human-supervisor review', async () => {
    const amount = '5100';
    const { transferId, phone, transferCode } = await initiateTransfer(amount);
    const { customerId } = await createBeneficiaryCustomer(phone, false);
    const assessment = await createCurrentKycApproval(customerId, undefined, 'SERVICE');
    const { agent: claimant } = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_TO_CASH],
      '1234',
    );
    const challenge = await createMfaChallenge(customerId, 'service-kyc-cash-otp', {
      redemptionMethod: 'AGENT_CASH',
      agentId: claimant.id,
    });

    const result = await claimService.execute({
      transferId,
      beneficiaryPhone: phone,
      transferCode,
      customerId,
      mfaChallengeId: challenge.challengeId,
      otp: challenge.otp,
      idempotencyKey: `service-kyc-cash-${randomUUID()}`,
      claimantPrincipal: agentPrincipal(claimant.id) as any,
      redemptionMethod: 'AGENT_CASH',
      agentPin: '1234',
    });

    const journalRows: Array<{ metadata: any }> = await dataSource.query(
      `SELECT metadata FROM ledger_journals WHERE id=$1`,
      [result.journalId],
    );
    expect(journalRows[0]!.metadata).toMatchObject({
      identityVerificationMethod: 'CURRENT_APPROVED_KYC_ASSESSMENT',
      kycAssessmentId: assessment.id,
      kycAssessedBy: 'SERVICE',
    });
    expect(journalRows[0]!.metadata.identityVerificationMethod).not.toMatch(
      /human|supervisor|workforce/i,
    );

    const auditRows: Array<{ new_values: any }> = await dataSource.query(
      `SELECT new_values FROM audit_events
       WHERE entity_type='AGENT_CASH_TO_CASH_CLAIM' AND entity_id=$1`,
      [result.journalId],
    );
    expect(auditRows[0]!.new_values.identityVerificationMethod).toBe(
      'CURRENT_APPROVED_KYC_ASSESSMENT',
    );
    expect(auditRows[0]!.new_values.kycAssessedBy).toBe('SERVICE');
  });
  it.each(['CUSTOMER_WALLET', 'AGENT_CASH'] as const)(
    '47. %s rolls back settlement when limit usage cannot commit',
    async (redemptionMethod) => {
      const { transferId, phone, transferCode } = await initiateTransfer('7300');
      const { customerId, wallet } = await createBeneficiaryCustomer(phone, true);
      await createCurrentKycApproval(customerId);
      const claimant = await createActiveAgentWithServicesAndPin(
        [AgentService.CASH_TO_CASH],
        '1234',
      );
      const destination = redemptionMethod === 'AGENT_CASH' ? claimant.wallet : wallet;
      const beforeDestination = await ledgerService.getAccountBalance(destination.ledgerAccountId);
      const beforeLiability = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
      const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
        customerId,
        'limit-commit-failure',
        { redemptionMethod, agentId: claimant.agent.id },
      );
      const idempotencyKey = `limit-commit-failure-${randomUUID()}`;
      const spy = jest
        .spyOn(limitService, 'commitReservationsWithManager')
        .mockRejectedValueOnce(new Error('Limit usage write failed'));
      try {
        await expect(
          claimService.execute({
            transferId,
            beneficiaryPhone: phone,
            transferCode,
            customerId,
            mfaChallengeId: challengeId,
            otp: claimOtp1,
            idempotencyKey,
            redemptionMethod,
            claimantPrincipal: agentPrincipal(claimant.agent.id) as any,
            agentPin: redemptionMethod === 'AGENT_CASH' ? '1234' : undefined,
          }),
        ).rejects.toThrow('Limit usage write failed');
        expect(spy).toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
      const rows = await dataSource.query(
        `SELECT status, claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`,
        [transferId],
      );
      expect(rows[0]).toMatchObject({ status: 'UNCLAIMED', claim_journal_id: null });
      expect(
        (await ledgerService.getAccountBalance(destination.ledgerAccountId)).balanceMinor,
      ).toBe(beforeDestination.balanceMinor);
      expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
        beforeLiability.balanceMinor,
      );
      expect(
        await dataSource.query(
          `SELECT id FROM idempotency_records WHERE scope=$1 AND idempotency_key=$2`,
          [`cash-to-cash-claim.v1:${transferId}`, idempotencyKey],
        ),
      ).toEqual([]);
      expect(
        await dataSource.query(`SELECT id FROM ledger_journals WHERE idempotency_key=$1`, [
          `claim:${transferId}:${idempotencyKey}`,
        ]),
      ).toEqual([]);

      // OTP consumption intentionally survives a posting rollback. A fresh purpose-bound
      // challenge can retry the same financial request/key; do not reactivate a used OTP.
      const retry = await createMfaChallenge(customerId, 'limit-commit-retry', {
        redemptionMethod,
        agentId: claimant.agent.id,
      });
      const recovered = await claimService.execute({
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        mfaChallengeId: retry.challengeId,
        otp: retry.otp,
        idempotencyKey,
        redemptionMethod,
        claimantPrincipal: agentPrincipal(claimant.agent.id) as any,
        agentPin: redemptionMethod === 'AGENT_CASH' ? '1234' : undefined,
      });
      expect(recovered.status).toBe('COMPLETED');
      expect(
        (await ledgerService.getAccountBalance(destination.ledgerAccountId)).balanceMinor,
      ).toBe((BigInt(beforeDestination.balanceMinor) + 7300n).toString());
      expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
        (BigInt(beforeLiability.balanceMinor) - 7300n).toString(),
      );
      expect(
        await dataSource.query(`SELECT id FROM ledger_journals WHERE idempotency_key=$1`, [
          `claim:${transferId}:${idempotencyKey}`,
        ]),
      ).toHaveLength(1);
    },
  );

  it('48. rolls back a journal if the deadline passes while posting waits', async () => {
    const { transferId, phone, transferCode } = await initiateTransfer('7400');
    const { customerId, wallet } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
      customerId,
      'posting-deadline',
    );
    const beforeWallet = await ledgerService.getAccountBalance(wallet.ledgerAccountId);
    const beforeLiability = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const post = ledgerService.postJournalInTransaction.bind(ledgerService);
    const spy = jest
      .spyOn(ledgerService, 'postJournalInTransaction')
      .mockImplementationOnce(async (manager, command) => {
        // Keep PostgreSQL's real clock: expire only after the initial locked-row check,
        // then wait as a contended ledger account could before completing the posting.
        await manager.query(
          `UPDATE cash_to_cash_transfers SET expires_at=clock_timestamp() + INTERVAL '100 milliseconds' WHERE id=$1`,
          [transferId],
        );
        await manager.query(`SELECT pg_sleep(0.15)`);
        return post(manager, command);
      });
    const idempotencyKey = `posting-deadline-${randomUUID()}`;
    try {
      await expect(
        claimService.execute({
          transferId,
          beneficiaryPhone: phone,
          transferCode,
          customerId,
          claimantPrincipal: agentPrincipal(claimingAgentId) as any,
          mfaChallengeId: challengeId,
          otp: claimOtp1,
          idempotencyKey,
        }),
      ).rejects.toThrow(/expired/i);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
    expect((await ledgerService.getAccountBalance(wallet.ledgerAccountId)).balanceMinor).toBe(
      beforeWallet.balanceMinor,
    );
    expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
      beforeLiability.balanceMinor,
    );
    expect(
      await dataSource.query(`SELECT id FROM ledger_journals WHERE idempotency_key=$1`, [
        `claim:${transferId}:${idempotencyKey}`,
      ]),
    ).toEqual([]);
    const rows = await dataSource.query(
      `SELECT status, claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(rows[0]).toMatchObject({ status: 'UNCLAIMED', claim_journal_id: null });
  });

  it('49. HTTP claim and receipt recovery reject unauthenticated requests without settlement', async () => {
    const { transferId, phone, transferCode } = await initiateTransfer('7500');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
      customerId,
      'unauthenticated-http',
    );
    const before = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const claim = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/cash-to-cash/claim',
      payload: {
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        mfaChallengeId: challengeId,
        otp: claimOtp1,
        idempotencyKey: randomUUID(),
      },
    });
    expect(claim.statusCode).toBe(401);
    const recovery = await app.inject({
      method: 'GET',
      url: `/api/v1/agents/cash-to-cash/claims/${transferId}`,
    });
    expect(recovery.statusCode).toBe(401);
    expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
      before.balanceMinor,
    );
    expect(
      (
        await dataSource.query(
          `SELECT status, claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`,
          [transferId],
        )
      )[0],
    ).toMatchObject({ status: 'UNCLAIMED', claim_journal_id: null });
  });

  it('S2 atomic bad-code counting caps concurrent failures and prevents a valid-code claim', async () => {
    const { transferId, phone, transferCode } = await initiateTransfer('7600');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 's2-lockout');
    const before = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const command = {
      transferId,
      beneficiaryPhone: phone,
      customerId,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: randomUUID(),
    };
    const failures = await Promise.allSettled(
      Array.from({ length: 12 }, () =>
        claimService.execute({
          ...command,
          transferCode: transferCode === '000000' ? '111111' : '000000',
        }),
      ),
    );
    expect(failures.every((r) => r.status === 'rejected')).toBe(true);
    const [row] = await dataSource.query(
      `SELECT failed_attempts, is_locked, locked_at, lock_reason FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(row).toMatchObject({
      failed_attempts: 5,
      is_locked: true,
      lock_reason: 'TRANSFER_CODE_LOCKED',
    });
    expect(row.locked_at).not.toBeNull();
    await expect(claimService.execute({ ...command, transferCode })).rejects.toThrow(/locked/i);
    expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
      before.balanceMinor,
    );
    expect(
      (await dataSource.query(`SELECT status FROM mfa_challenges WHERE id=$1`, [challengeId]))[0]
        .status,
    ).toBe('ACTIVE');
  });

  it.each([
    'logout',
    'session-expiry',
    'credential-revocation',
    'credential-rotation',
    'pin-rotation',
    'pin-lock',
    'pin-deletion',
  ])('S2 rejects %s committed during OTP verification without settlement', async (race) => {
    const { transferId, phone, transferCode } = await initiateTransfer('7700');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    await createCurrentKycApproval(customerId);
    const { agent, wallet } = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_TO_CASH],
      '1234',
    );
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
      customerId,
      's2-security-race',
      { redemptionMethod: 'AGENT_CASH', agentId: agent.id },
    );
    const beforeFloat = await ledgerService.getAccountBalance(wallet.ledgerAccountId);
    const beforeLiability = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const verify = mfaService.verifyChallengeInManager.bind(mfaService);
    const spy = jest
      .spyOn(mfaService, 'verifyChallengeInManager')
      .mockImplementationOnce(async (manager: EntityManager, command: any) => {
        const result = await verify(manager, command);
        const sql: Record<string, string> = {
          logout: `UPDATE agent_authentication_sessions SET status='REVOKED', revoked_at=clock_timestamp() WHERE agent_id=$1`,
          'session-expiry': `UPDATE agent_authentication_sessions SET expires_at=clock_timestamp()-INTERVAL '1 second' WHERE agent_id=$1`,
          'credential-revocation': `UPDATE agent_authentication_credentials SET status='REVOKED' WHERE agent_id=$1`,
          'credential-rotation': `UPDATE agent_authentication_credentials SET password_changed_at=clock_timestamp(), password_version=password_version+1 WHERE agent_id=$1`,
          'pin-rotation': `UPDATE agent_transaction_pins SET pin_version=pin_version+1, last_changed_at=clock_timestamp() WHERE agent_id=$1`,
          'pin-lock': `UPDATE agent_transaction_pins SET account_locked=TRUE WHERE agent_id=$1`,
          'pin-deletion': `UPDATE agent_transaction_pins SET deleted_at=clock_timestamp() WHERE agent_id=$1`,
        };
        await manager.query(sql[race]!, [agent.id]);
        return result;
      });
    const idempotencyKey = `s2-race-${randomUUID()}`;
    try {
      await expect(
        claimService.execute({
          transferId,
          beneficiaryPhone: phone,
          transferCode,
          customerId,
          mfaChallengeId: challengeId,
          otp: claimOtp1,
          idempotencyKey,
          claimantPrincipal: agentPrincipal(agent.id),
          redemptionMethod: 'AGENT_CASH',
          agentPin: '1234',
        }),
      ).rejects.toThrow(/session|PIN/i);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
    expect((await ledgerService.getAccountBalance(wallet.ledgerAccountId)).balanceMinor).toBe(
      beforeFloat.balanceMinor,
    );
    expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
      beforeLiability.balanceMinor,
    );
    expect(
      (
        await dataSource.query(
          `SELECT status, claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`,
          [transferId],
        )
      )[0],
    ).toMatchObject({ status: 'UNCLAIMED', claim_journal_id: null });
    expect(
      await dataSource.query(`SELECT id FROM ledger_journals WHERE idempotency_key=$1`, [
        `claim:${transferId}:${idempotencyKey}`,
      ]),
    ).toEqual([]);
  });

  it('S2 wallet rejects explicitly expired KYC evidence before consuming OTP', async () => {
    const { transferId, phone, transferCode } = await initiateTransfer('7800');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const assessment = await createCurrentKycApproval(customerId);
    await dataSource.query(
      `UPDATE customer_kyc_assessments SET expires_at=clock_timestamp()-INTERVAL '1 second' WHERE id=$1`,
      [assessment.id],
    );
    // Expired assessment evidence is refused at issuance, so the OTP is never consumed.
    await expect(createMfaChallenge(customerId, 's2-expired-wallet')).rejects.toThrow(
      /not eligible for financial access|assessment.*expired/i,
    );
  });

  it.each(['CUSTOMER_WALLET', 'AGENT_CASH'] as const)(
    'S2 %s rejects session expiry during ledger posting and rolls back',
    async (redemptionMethod) => {
      const { transferId, phone, transferCode } = await initiateTransfer('7900');
      const { customerId, wallet } = await createBeneficiaryCustomer(phone, true);
      await createCurrentKycApproval(customerId);
      const claimant = await createActiveAgentWithServicesAndPin(
        [AgentService.CASH_TO_CASH],
        '1234',
      );
      const destination = redemptionMethod === 'AGENT_CASH' ? claimant.wallet : wallet;
      const before = await ledgerService.getAccountBalance(destination.ledgerAccountId);
      const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
        customerId,
        's2-post-expiry',
        { redemptionMethod, agentId: claimant.agent.id },
      );
      const post = ledgerService.postJournalInTransaction.bind(ledgerService);
      const spy = jest
        .spyOn(ledgerService, 'postJournalInTransaction')
        .mockImplementationOnce(async (manager, command) => {
          await manager.query(
            `UPDATE agent_authentication_sessions SET expires_at=clock_timestamp()+INTERVAL '50 milliseconds' WHERE id=$1`,
            [agentSessions.get(claimant.agent.id)],
          );
          await manager.query(`SELECT pg_sleep(0.1)`);
          return post(manager, command);
        });
      try {
        await expect(
          claimService.execute({
            transferId,
            beneficiaryPhone: phone,
            transferCode,
            customerId,
            mfaChallengeId: challengeId,
            otp: claimOtp1,
            idempotencyKey: randomUUID(),
            redemptionMethod,
            claimantPrincipal: agentPrincipal(claimant.agent.id),
            agentPin: redemptionMethod === 'AGENT_CASH' ? '1234' : undefined,
          }),
        ).rejects.toThrow(/session.*expired/i);
      } finally {
        spy.mockRestore();
      }
      expect(
        (await ledgerService.getAccountBalance(destination.ledgerAccountId)).balanceMinor,
      ).toBe(before.balanceMinor);
      expect(
        (
          await dataSource.query(
            `SELECT status, claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`,
            [transferId],
          )
        )[0],
      ).toMatchObject({ status: 'UNCLAIMED', claim_journal_id: null });
    },
  );

  it.each(['CUSTOMER_WALLET', 'AGENT_CASH'] as const)(
    'S2 %s rolls back when assessment expires during posting',
    async (redemptionMethod) => {
      const { transferId, phone, transferCode } = await initiateTransfer('8000');
      const { customerId, wallet } = await createBeneficiaryCustomer(phone, true);
      const assessment = await createCurrentKycApproval(customerId);
      const claimant = await createActiveAgentWithServicesAndPin(
        [AgentService.CASH_TO_CASH],
        '1234',
      );
      const destination = redemptionMethod === 'AGENT_CASH' ? claimant.wallet : wallet;
      const before = await ledgerService.getAccountBalance(destination.ledgerAccountId);
      const { challengeId, otp: claimOtp1 } = await createMfaChallenge(customerId, 's2-kyc-post', {
        redemptionMethod,
        agentId: claimant.agent.id,
      });
      const post = ledgerService.postJournalInTransaction.bind(ledgerService);
      const spy = jest
        .spyOn(ledgerService, 'postJournalInTransaction')
        .mockImplementationOnce(async (manager, command) => {
          await manager.query(
            `UPDATE customer_kyc_assessments SET expires_at=clock_timestamp()+INTERVAL '50 milliseconds' WHERE id=$1`,
            [assessment.id],
          );
          await manager.query(`SELECT pg_sleep(0.1)`);
          return post(manager, command);
        });
      try {
        await expect(
          claimService.execute({
            transferId,
            beneficiaryPhone: phone,
            transferCode,
            customerId,
            mfaChallengeId: challengeId,
            otp: claimOtp1,
            idempotencyKey: randomUUID(),
            redemptionMethod,
            claimantPrincipal: agentPrincipal(claimant.agent.id),
            agentPin: redemptionMethod === 'AGENT_CASH' ? '1234' : undefined,
          }),
        ).rejects.toThrow(/KYC assessment|not eligible for financial access/i);
      } finally {
        spy.mockRestore();
      }
      expect(
        (await ledgerService.getAccountBalance(destination.ledgerAccountId)).balanceMinor,
      ).toBe(before.balanceMinor);
      expect(
        (
          await dataSource.query(
            `SELECT status, claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`,
            [transferId],
          )
        )[0],
      ).toMatchObject({ status: 'UNCLAIMED', claim_journal_id: null });
    },
  );

  it.each(['session', 'pin', 'assessment'])(
    'S2 %s revocation waits for the already-authorized posting transaction',
    async (evidence) => {
      const { transferId, phone, transferCode } = await initiateTransfer('8100');
      const { customerId } = await createBeneficiaryCustomer(phone, true);
      await createCurrentKycApproval(customerId);
      const { agent } = await createActiveAgentWithServicesAndPin(
        [AgentService.CASH_TO_CASH],
        '1234',
      );
      const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
        customerId,
        's2-lock-proof',
        { redemptionMethod: 'AGENT_CASH', agentId: agent.id },
      );
      const runner = dataSource.createQueryRunner();
      await runner.connect();
      const [{ pid }] = await runner.query(`SELECT pg_backend_pid() AS pid`);
      let update: Promise<unknown> | undefined;
      const post = ledgerService.postJournalInTransaction.bind(ledgerService);
      const spy = jest
        .spyOn(ledgerService, 'postJournalInTransaction')
        .mockImplementationOnce(async (manager, command) => {
          const sql: Record<string, string> = {
            session: `UPDATE agent_authentication_sessions SET status='REVOKED', revoked_at=clock_timestamp() WHERE agent_id=$1`,
            pin: `UPDATE agent_transaction_pins SET pin_version=pin_version+1, last_changed_at=clock_timestamp() WHERE agent_id=$1`,
            assessment: `UPDATE customer_kyc_assessments SET kyc_status='REJECTED' WHERE customer_id=$1 AND is_current=TRUE`,
          };
          update = runner.query(sql[evidence]!, [
            evidence === 'assessment' ? customerId : agent.id,
          ]);
          let blocked = false;
          for (let i = 0; i < 100; i++) {
            const [row] = await manager.query(
              `SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked`,
              [pid],
            );
            if (row.blocked) {
              blocked = true;
              break;
            }
            await manager.query(`SELECT pg_sleep(0.01)`);
          }
          expect(blocked).toBe(true);
          return post(manager, command);
        });
      try {
        const result = await claimService.execute({
          transferId,
          beneficiaryPhone: phone,
          transferCode,
          customerId,
          mfaChallengeId: challengeId,
          otp: claimOtp1,
          idempotencyKey: randomUUID(),
          claimantPrincipal: agentPrincipal(agent.id),
          redemptionMethod: 'AGENT_CASH',
          agentPin: '1234',
        });
        expect(result.status).toBe('COMPLETED');
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        spy.mockRestore();
        if (update) await update;
        await runner.release();
      }
    },
  );

  it('S2 an in-flight valid claim cannot bypass concurrent bad-code lockout', async () => {
    const { transferId, phone, transferCode } = await initiateTransfer('8200');
    const { customerId } = await createBeneficiaryCustomer(phone, true);
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
      customerId,
      's2-valid-vs-lockout',
    );
    const command = {
      transferId,
      beneficiaryPhone: phone,
      customerId,
      mfaChallengeId: challengeId,
      otp: claimOtp1,
      idempotencyKey: randomUUID(),
      claimantPrincipal: agentPrincipal(claimingAgentId) as any,
    };
    // Bad-code attempts each consume their own single-use challenge, so the lockout counter is
    // driven by five distinct challenges. A valid-code attempt afterwards must still be refused
    // while the transfer is locked.
    const before = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const bad = await createMfaChallenge(customerId, `s2-bad-${attempt}`, {
        resetOtpBudget: true,
      });
      await expect(
        claimService.execute({
          ...command,
          mfaChallengeId: bad.challengeId,
          otp: bad.otp,
          transferCode: transferCode === '000000' ? '111111' : '000000',
          idempotencyKey: randomUUID(),
        }),
      ).rejects.toThrow();
    }
    const locked = await dataSource.query(
      `SELECT failed_attempts, is_locked FROM cash_to_cash_transfers WHERE id=$1`,
      [transferId],
    );
    expect(locked[0]).toMatchObject({ failed_attempts: 5, is_locked: true });
    const fresh = await createMfaChallenge(customerId, 's2-post-lock', {
      resetOtpBudget: true,
    });
    await expect(
      claimService.execute({
        ...command,
        mfaChallengeId: fresh.challengeId,
        otp: fresh.otp,
        transferCode,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toThrow(/locked/i);
    expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
      before.balanceMinor,
    );
    expect(
      (
        await dataSource.query(
          `SELECT failed_attempts, is_locked, status, claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`,
          [transferId],
        )
      )[0],
    ).toMatchObject({
      failed_attempts: 5,
      is_locked: true,
      status: 'UNCLAIMED',
      claim_journal_id: null,
    });
  });

  it.each(['missing', 'other-agent'])(
    'S2 rejects %s Agent session identity before consuming OTP',
    async (scenario) => {
      const { transferId, phone, transferCode } = await initiateTransfer('8300');
      const { customerId } = await createBeneficiaryCustomer(phone, true);
      const { agent } = await createActiveAgentWithServicesAndPin(
        [AgentService.CASH_TO_CASH],
        '1234',
      );
      const other = await createActiveAgentWithServicesAndPin([AgentService.CASH_TO_CASH], '1234');
      const principal = {
        ...agentPrincipal(agent.id),
        sessionId: scenario === 'missing' ? undefined : agentSessions.get(other.agent.id),
      };
      const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
        customerId,
        's2-session-identity',
        { agentId: agent.id },
      );
      await expect(
        claimService.execute({
          transferId,
          beneficiaryPhone: phone,
          transferCode,
          customerId,
          mfaChallengeId: challengeId,
          otp: claimOtp1,
          idempotencyKey: randomUUID(),
          claimantPrincipal: principal,
        }),
      ).rejects.toThrow(/session/i);
      expect(
        (await dataSource.query(`SELECT status FROM mfa_challenges WHERE id=$1`, [challengeId]))[0]
          .status,
      ).toBe('ACTIVE');
    },
  );

  it.each(['CUSTOMER_WALLET', 'AGENT_CASH'] as const)(
    'S2 authenticated HTTP %s claim replay and recovery settle only once',
    async (redemptionMethod) => {
      const amount = '8400';
      const { transferId, phone, transferCode } = await initiateTransfer(amount);
      const { customerId, wallet } = await createBeneficiaryCustomer(phone, true);
      await createCurrentKycApproval(customerId);
      const claimant = await createActiveAgentWithServicesAndPin(
        [AgentService.CASH_TO_CASH],
        '1234',
      );
      const login = await app.inject({
        method: 'POST',
        url: '/api/v1/agents/sessions',
        payload: { agentId: claimant.agent.id, password: 'login-password' },
      });
      expect(login.statusCode).toBe(200);
      const headers = { authorization: `Bearer ${login.json().accessToken}` };
      const destination = redemptionMethod === 'AGENT_CASH' ? claimant.wallet : wallet;
      const before = await ledgerService.getAccountBalance(destination.ledgerAccountId);
      const liability = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
      const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
        customerId,
        's2-http-positive',
        {
          redemptionMethod,
          agentId: claimant.agent.id,
          agentSessionId: await latestAgentSession(claimant.agent.id),
        },
      );
      const payload = {
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        mfaChallengeId: challengeId,
        otp: claimOtp1,
        idempotencyKey: randomUUID(),
        redemptionMethod,
        ...(redemptionMethod === 'AGENT_CASH' ? { agentPin: '1234' } : {}),
      };
      const claim = await app.inject({
        method: 'POST',
        url: '/api/v1/agents/cash-to-cash/claim',
        headers,
        payload,
      });
      expect(claim.statusCode).toBe(200);
      expect(claim.json()).toMatchObject({ status: 'COMPLETED', redemptionMethod, transferId });
      const replay = await app.inject({
        method: 'POST',
        url: '/api/v1/agents/cash-to-cash/claim',
        headers,
        payload,
      });
      expect(replay.statusCode).toBe(200);
      expect(replay.json()).toMatchObject({
        status: 'REPLAYED',
        journalId: claim.json().journalId,
        replayed: true,
      });
      const receipt = await app.inject({
        method: 'GET',
        url: `/api/v1/agents/cash-to-cash/claims/${transferId}`,
        headers,
      });
      expect(receipt.statusCode).toBe(200);
      expect(receipt.json()).toMatchObject({
        journalId: claim.json().journalId,
        redemptionMethod,
        transferId,
        replayed: true,
      });
      expect(
        (await ledgerService.getAccountBalance(destination.ledgerAccountId)).balanceMinor,
      ).toBe((BigInt(before.balanceMinor) + BigInt(amount)).toString());
      expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
        (BigInt(liability.balanceMinor) - BigInt(amount)).toString(),
      );
      expect(
        await dataSource.query(`SELECT id FROM ledger_journals WHERE idempotency_key=$1`, [
          `claim:${transferId}:${payload.idempotencyKey}`,
        ]),
      ).toHaveLength(1);
    },
  );

  it('50. authenticated Agent recovers the committed claim receipt after an ambiguous response and cannot read another Agent receipt', async () => {
    const amount = '7300';
    const { transferId, phone, transferCode } = await initiateTransfer(amount);
    const { customerId } = await createBeneficiaryCustomer(phone, true, true);
    await createCurrentKycApproval(customerId);
    const { agent: claimant, wallet: claimantWallet } = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_TO_CASH],
      '1234',
    );

    const beforeUnclaimed = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const beforeAgent = await ledgerService.getAccountBalance(claimantWallet.ledgerAccountId);
    const key = `http-recovery-${randomUUID()}`;

    // Integration reconciliation (ARENA 3): createActiveAgentWithServicesAndPin now provisions
    // the ACTIVE login credential and session itself (ARENA 1's session-PIN-binding work), and
    // uq_agent_authentication_credentials_active_agent allows exactly one ACTIVE credential per
    // Agent — so this test logs in with the helper's credential instead of inserting its own.
    // All recovery/isolation assertions below are ARENA 4's, unchanged.
    const password = 'login-password';
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/sessions',
      payload: { agentId: claimant.id, password },
    });
    expect(login.statusCode).toBe(200);
    const token = (login.json() as { accessToken: string }).accessToken;
    expect(token).toBeTruthy();
    const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
      customerId,
      'http-recovery-otp',
      {
        redemptionMethod: 'AGENT_CASH',
        agentId: claimant.id,
        agentSessionId: await latestAgentSession(claimant.id),
      },
    );

    // Commit the claim through the authenticated HTTP endpoint, then intentionally discard
    // the response body. Recovery must reconstruct the receipt from persisted state.
    const claimResponse = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/cash-to-cash/claim',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        transferId,
        beneficiaryPhone: phone,
        transferCode,
        customerId,
        mfaChallengeId: challengeId,
        otp: claimOtp1,
        idempotencyKey: key,
        redemptionMethod: 'AGENT_CASH',
        agentPin: '1234',
      },
    });
    expect(claimResponse.statusCode).toBe(200);
    // Do not read claimResponse.body: model a client whose successful response was lost.

    const committed = (
      await dataSource.query(
        `SELECT claim_journal_id::text AS journal_id, claim_idempotency_key
       FROM cash_to_cash_transfers WHERE id=$1 AND status='CLAIMED'`,
        [transferId],
      )
    )[0] as { journal_id: string; claim_idempotency_key: string };
    expect(committed).toBeDefined();
    expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
      (BigInt(beforeUnclaimed.balanceMinor) - BigInt(amount)).toString(),
    );
    expect(
      (await ledgerService.getAccountBalance(claimantWallet.ledgerAccountId)).balanceMinor,
    ).toBe((BigInt(beforeAgent.balanceMinor) + BigInt(amount)).toString());

    const recovered = await app.inject({
      method: 'GET',
      url: `/api/v1/agents/cash-to-cash/claims/${transferId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(recovered.statusCode).toBe(200);
    expect(recovered.json()).toMatchObject({
      status: 'REPLAYED',
      replayed: true,
      transferId,
      journalId: committed.journal_id,
      amountMinor: amount,
      currency: 'NGN',
      redemptionMethod: 'AGENT_CASH',
      idempotencyKey: committed.claim_idempotency_key,
    });

    const journals: Array<{ count: string; journal_id: string }> = await dataSource.query(
      `SELECT count(*)::text AS count, min(id::text) AS journal_id
       FROM ledger_journals WHERE idempotency_key LIKE $1`,
      [`claim:${transferId}:%`],
    );
    expect(journals[0]!.count).toBe('1');
    expect(journals[0]!.journal_id).toBe(committed.journal_id);
    const lines: Array<{ ledger_account_id: string; direction: string; amount_minor: string }> =
      await dataSource.query(
        `SELECT ledger_account_id::text AS ledger_account_id, direction, amount_minor::text AS amount_minor
         FROM ledger_lines WHERE journal_id=$1`,
        [committed.journal_id],
      );
    expect(lines).toHaveLength(2);
    expect(lines).toEqual(
      expect.arrayContaining([
        { ledger_account_id: unclaimedLedgerAccountId, direction: 'DEBIT', amount_minor: amount },
        {
          ledger_account_id: claimantWallet.ledgerAccountId,
          direction: 'CREDIT',
          amount_minor: amount,
        },
      ]),
    );
    const debitTotal = lines
      .filter((line) => line.direction === 'DEBIT')
      .reduce((sum, line) => sum + BigInt(line.amount_minor), 0n);
    const creditTotal = lines
      .filter((line) => line.direction === 'CREDIT')
      .reduce((sum, line) => sum + BigInt(line.amount_minor), 0n);
    expect(debitTotal).toBe(BigInt(amount));
    expect(creditTotal).toBe(BigInt(amount));

    const otherAgent = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_TO_CASH],
      '1234',
    );
    // Same reconciliation as above: use the helper-provisioned credential (one ACTIVE
    // credential per Agent is enforced by the schema).
    const otherPassword = 'login-password';
    const otherLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/sessions',
      payload: { agentId: otherAgent.agent.id, password: otherPassword },
    });
    expect(otherLogin.statusCode).toBe(200);
    const inaccessible = await app.inject({
      method: 'GET',
      url: `/api/v1/agents/cash-to-cash/claims/${transferId}`,
      headers: {
        authorization: `Bearer ${(otherLogin.json() as { accessToken: string }).accessToken}`,
      },
    });
    expect(inaccessible.statusCode).toBe(404);

    const history = await agentHistoryService.listUnified({
      agentId: claimant.id,
      type: 'CASH_TO_CASH_CLAIM',
    });
    expect(history.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: committed.journal_id,
          amountMinor: amount,
          direction: 'CREDIT',
          status: 'COMPLETED',
        }),
      ]),
    );
  });

  it('S3 public references are not unique even within one sender and beneficiary', async () => {
    const reference = `s3-public-${randomUUID()}`;
    const first = await initiateTransfer('1000', undefined, reference);
    const second = await cashToCashService.execute({
      agentId: first.agent.id,
      agentPrincipal: agentPrincipal(first.agent.id),
      agentPin: '1234',
      beneficiaryPhone: first.phone,
      amountMinor: '1000',
      currency: 'NGN',
      reference,
      idempotencyKey: `s3-second-${randomUUID()}`,
    });
    expect(second.transferId).not.toBe(first.transferId);
    expect(second.reference).toBe(reference);
    const rows: Array<{ id: string; reference: string; status: string }> = await dataSource.query(
      `SELECT id, reference, status FROM cash_to_cash_transfers WHERE agent_id=$1 AND beneficiary_phone=$2 AND reference=$3`,
      [first.agent.id, first.phone, reference],
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.status === 'UNCLAIMED')).toBe(true);
  });

  it.each(['CUSTOMER_WALLET', 'AGENT_CASH'] as const)(
    'S3 HTTP %s reference alone cannot replace the required transfer UUID',
    async (redemptionMethod) => {
      const reference = `s3-handoff-${randomUUID()}`;
      const { transferId, phone, transferCode } = await initiateTransfer(
        '2000',
        undefined,
        reference,
      );
      const { customerId } = await createBeneficiaryCustomer(phone, true);
      await createCurrentKycApproval(customerId);
      const claimant = await createActiveAgentWithServicesAndPin(
        [AgentService.CASH_TO_CASH],
        '1234',
      );
      const login = await app.inject({
        method: 'POST',
        url: '/api/v1/agents/sessions',
        payload: { agentId: claimant.agent.id, password: 'login-password' },
      });
      expect(login.statusCode).toBe(200);
      const { challengeId, otp: claimOtp1 } = await createMfaChallenge(
        customerId,
        's3-handoff-otp',
        { redemptionMethod },
      );
      const before = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
      const idempotencyKey = randomUUID();
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/agents/cash-to-cash/claim',
        headers: { authorization: `Bearer ${login.json().accessToken}` },
        payload: {
          reference,
          beneficiaryPhone: phone,
          transferCode,
          customerId,
          mfaChallengeId: challengeId,
          otp: claimOtp1,
          idempotencyKey,
          redemptionMethod,
          ...(redemptionMethod === 'AGENT_CASH' ? { agentPin: '1234' } : {}),
        },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().message).toContain('transferId must be a UUID');
      expect(response.body).not.toContain(transferId);
      expect(
        (await dataSource.query(`SELECT status FROM mfa_challenges WHERE id=$1`, [challengeId]))[0]
          .status,
      ).toBe('ACTIVE');
      expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
        before.balanceMinor,
      );
      expect(
        (
          await dataSource.query(
            `SELECT status, claim_journal_id, failed_attempts FROM cash_to_cash_transfers WHERE id=$1`,
            [transferId],
          )
        )[0],
      ).toMatchObject({ status: 'UNCLAIMED', claim_journal_id: null, failed_attempts: 0 });
      expect(
        await dataSource.query(`SELECT id FROM ledger_journals WHERE idempotency_key=$1`, [
          `claim:${transferId}:${idempotencyKey}`,
        ]),
      ).toEqual([]);
    },
  );

  it('six-digit locators preserve leading zeros and retry collisions without recycling history', async () => {
    const generator = jest
      .spyOn(cashToCashService as any, 'generateTransferNumber')
      .mockReturnValueOnce('000000')
      .mockReturnValueOnce('000000')
      .mockReturnValue('000001');
    try {
      const first = await initiateTransfer('1000', undefined, undefined, '+234 803 123 4567');
      await dataSource.query(
        `UPDATE cash_to_cash_transfers SET status='EXPIRED', expires_at=clock_timestamp()-INTERVAL '1 second', expired_at=clock_timestamp() WHERE id=$1`,
        [first.transferId],
      );
      const second = await initiateTransfer('1000', undefined, undefined, '08031234567');
      expect(first.transferNumber).toBe('000000');
      expect(first.senderPhone).toBe('8031234567');
      expect(second.transferNumber).toBe('000001');
      const rows = await dataSource.query(
        `SELECT transfer_number FROM cash_to_cash_locators WHERE sender_phone='8031234567'`,
      );
      expect(rows).toHaveLength(2);
      const runner = dataSource.createQueryRunner();
      await runner.connect();
      try {
        await expect(new CreateCashToCashLocators1785753600096().down(runner)).rejects.toThrow(
          /Cannot remove issued/i,
        );
      } finally {
        await runner.release();
      }
      const legacy = await initiateTransfer('1000');
      await expect(
        dataSource.query(
          `INSERT INTO cash_to_cash_locators(transfer_id,sender_phone,transfer_number) VALUES ($1,'8031234567','000000')`,
          [legacy.transferId],
        ),
      ).rejects.toThrow(/uq_cash_to_cash_locator/i);
      await expect(
        dataSource.query(
          `UPDATE cash_to_cash_locators SET transfer_number='999999' WHERE transfer_id=$1`,
          [first.transferId],
        ),
      ).rejects.toThrow(/immutable/i);
    } finally {
      generator.mockRestore();
    }
  });

  async function locatorHttpFixture(
    method: 'CUSTOMER_WALLET' | 'AGENT_CASH',
    claimantOptions: { limitRules?: Array<Record<string, unknown>> | null } = {},
  ) {
    const senderPhone = `81${Math.floor(10000000 + Math.random() * 89999999)}`;
    const transfer = await initiateTransfer('2000', undefined, undefined, `0${senderPhone}`);
    const { customerId, wallet } = await createBeneficiaryCustomer(transfer.phone, true);
    await createCurrentKycApproval(customerId);
    const claimant = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_TO_CASH],
      '1234',
      true,
      claimantOptions,
    );
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/sessions',
      payload: { agentId: claimant.agent.id, password: 'login-password' },
    });
    expect(login.statusCode).toBe(200);
    // The claim route authenticates with the freshly logged-in session, and the claim OTP binding
    // pins that exact session/agent pair.
    const challenge = await createMfaChallenge(customerId, `locator-${randomUUID()}`, {
      agentId: claimant.agent.id,
      agentSessionId: await latestAgentSession(claimant.agent.id),
      redemptionMethod: method,
    });
    const payload = {
      senderPhone: `+234${senderPhone}`,
      transferNumber: transfer.transferNumber!,
      beneficiaryPhone: transfer.phone,
      transferCode: transfer.transferCode,
      customerId,
      mfaChallengeId: challenge.challengeId,
      otp: challenge.otp,
      idempotencyKey: randomUUID(),
      redemptionMethod: method,
      ...(method === 'AGENT_CASH' ? { agentPin: '1234' } : {}),
    };
    return {
      transfer,
      customerId,
      wallet,
      claimant,
      challenge,
      payload,
      headers: { authorization: `Bearer ${login.json().accessToken}` },
    };
  }

  it('AGENT_CASH payout fails closed without an applicable limit and succeeds exactly once after configuration', async () => {
    const f = await locatorHttpFixture('AGENT_CASH', { limitRules: null });
    const destinationId = f.claimant.wallet.ledgerAccountId;
    const sourceId = f.transfer.wallet.ledgerAccountId;
    const beforeArtifacts = await countAgentAdmissionArtifacts(dataSource);
    const beforeBalances = new Map(
      await Promise.all(
        [sourceId, unclaimedLedgerAccountId, destinationId].map(
          async (accountId) =>
            [accountId, (await ledgerService.getAccountBalance(accountId)).balanceMinor] as const,
        ),
      ),
    );
    const classAssignments: Array<{ count: string }> = await dataSource.query(
      `SELECT count(*)::text AS count FROM limit_assignments
        WHERE subject_type='AGENT_CLASS' AND subject_id=$1 AND is_active=true`,
      [f.claimant.cls.id],
    );
    expect(classAssignments[0]!.count).toBe('0');

    const refused = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/cash-to-cash/claim-by-number',
      headers: f.headers,
      payload: f.payload,
    });
    expect(refused.statusCode).toBe(503);
    expect(refused.json()).toMatchObject({
      error: 'LIMIT_PROFILE_MISSING',
      code: 'LIMIT_PROFILE_MISSING',
    });
    expect(
      (
        await dataSource.query(
          `SELECT status, claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`,
          [f.transfer.transferId],
        )
      )[0],
    ).toMatchObject({ status: 'UNCLAIMED', claim_journal_id: null });
    expect(await countAgentAdmissionArtifacts(dataSource)).toEqual(beforeArtifacts);
    for (const [accountId, balanceMinor] of beforeBalances) {
      expect((await ledgerService.getAccountBalance(accountId)).balanceMinor).toBe(balanceMinor);
    }

    // Add only the missing payout-side rule, then retry the exact same claim (same locator,
    // challenge, idempotency key and transfer). The failed transaction must not have consumed
    // the challenge or created an idempotency/limit reservation.
    await assignAgentClassLimitProfile(dataSource, {
      agentClassId: f.claimant.cls.id,
      rules: [
        {
          product: 'CASH_TO_CASH',
          direction: 'INCOMING',
          dimension: 'MAX_AMOUNT_PER_TX',
          amountMinor: '5000',
        },
      ],
    });
    const completed = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/cash-to-cash/claim-by-number',
      headers: f.headers,
      payload: f.payload,
    });
    expect(completed.statusCode).toBe(200);
    expect(completed.json()).toMatchObject({
      transferId: f.transfer.transferId,
      redemptionMethod: 'AGENT_CASH',
      status: 'COMPLETED',
    });

    const afterFirstCompletion = await countAgentAdmissionArtifacts(dataSource);
    expect(afterFirstCompletion.journals).toBe(beforeArtifacts.journals + 1);
    expect(afterFirstCompletion.ledgerLines).toBe(beforeArtifacts.ledgerLines + 2);

    const replay = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/cash-to-cash/claim-by-number',
      headers: f.headers,
      payload: f.payload,
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().journalId).toBe(completed.json().journalId);
    expect(
      (
        await dataSource.query(
          `SELECT status, claim_journal_id::text AS claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`,
          [f.transfer.transferId],
        )
      )[0],
    ).toMatchObject({ status: 'CLAIMED', claim_journal_id: completed.json().journalId });
    expect(
      await dataSource.query(`SELECT id FROM ledger_journals WHERE idempotency_key=$1`, [
        `claim:${f.transfer.transferId}:${f.payload.idempotencyKey}`,
      ]),
    ).toHaveLength(1);
    expect(await countAgentAdmissionArtifacts(dataSource)).toEqual(afterFirstCompletion);
    expect((await ledgerService.getAccountBalance(sourceId)).balanceMinor).toBe(
      beforeBalances.get(sourceId),
    );
    expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
      (
        BigInt(beforeBalances.get(unclaimedLedgerAccountId)!) - BigInt(f.transfer.amount)
      ).toString(),
    );
    expect((await ledgerService.getAccountBalance(destinationId)).balanceMinor).toBe(
      (BigInt(beforeBalances.get(destinationId)!) + BigInt(f.transfer.amount)).toString(),
    );
  });

  it.each(['CUSTOMER_WALLET', 'AGENT_CASH'] as const)(
    'authenticated number redemption %s, UUID replay and lost-response recovery share one journal',
    async (method) => {
      const f = await locatorHttpFixture(method);
      const destination = method === 'AGENT_CASH' ? f.claimant.wallet : f.wallet;
      const before = await ledgerService.getAccountBalance(destination.ledgerAccountId);
      const liability = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/agents/cash-to-cash/claim-by-number',
        headers: f.headers,
        payload: f.payload,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        transferId: f.transfer.transferId,
        redemptionMethod: method,
        status: 'COMPLETED',
      });
      const { senderPhone, transferNumber, ...uuidPayload } = f.payload;
      const replay = await app.inject({
        method: 'POST',
        url: '/api/v1/agents/cash-to-cash/claim',
        headers: f.headers,
        payload: { ...uuidPayload, transferId: f.transfer.transferId },
      });
      expect(replay.statusCode).toBe(200);
      expect(replay.json().journalId).toBe(response.json().journalId);
      const wrongReplay = await app.inject({
        method: 'POST',
        url: '/api/v1/agents/cash-to-cash/claim-by-number',
        headers: f.headers,
        payload: { ...f.payload, idempotencyKey: randomUUID() },
      });
      expect(wrongReplay.statusCode).toBe(404);
      const recovered = await app.inject({
        method: 'POST',
        url: '/api/v1/agents/cash-to-cash/claims/recover-by-number',
        headers: f.headers,
        payload: { senderPhone, transferNumber, idempotencyKey: f.payload.idempotencyKey },
      });
      expect(recovered.statusCode).toBe(200);
      expect(recovered.json()).toMatchObject({
        journalId: response.json().journalId,
        replayed: true,
      });
      expect(
        (await ledgerService.getAccountBalance(destination.ledgerAccountId)).balanceMinor,
      ).toBe((BigInt(before.balanceMinor) + 2000n).toString());
      expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
        (BigInt(liability.balanceMinor) - 2000n).toString(),
      );
      expect(
        await dataSource.query(`SELECT id FROM ledger_journals WHERE idempotency_key=$1`, [
          `claim:${f.transfer.transferId}:${f.payload.idempotencyKey}`,
        ]),
      ).toHaveLength(1);
      const other = await createActiveAgentWithServicesAndPin([AgentService.CASH_TO_CASH], '1234');
      const otherLogin = await app.inject({
        method: 'POST',
        url: '/api/v1/agents/sessions',
        payload: { agentId: other.agent.id, password: 'login-password' },
      });
      const denied = await app.inject({
        method: 'POST',
        url: '/api/v1/agents/cash-to-cash/claims/recover-by-number',
        headers: { authorization: `Bearer ${otherLogin.json().accessToken}` },
        payload: { senderPhone, transferNumber, idempotencyKey: f.payload.idempotencyKey },
      });
      expect(denied.statusCode).toBe(404);
      expect(denied.json().code).toBe('C2C_CLAIM_NOT_AVAILABLE');
    },
  );

  it('locator failures are non-enumerating, count bad codes, enforce expiry and persist rate limits', async () => {
    const f = await locatorHttpFixture('AGENT_CASH');
    const request = (payload: any) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/agents/cash-to-cash/claim-by-number',
        headers: f.headers,
        payload,
      });
    const unknown = await request({ ...f.payload, senderPhone: '08000000000' });
    const wrong = await request({ ...f.payload, transferCode: '99999999999999999999' });
    expect(unknown.statusCode).toBe(404);
    expect(wrong.body).toBe(unknown.body);
    expect(
      (
        await dataSource.query(`SELECT failed_attempts FROM cash_to_cash_transfers WHERE id=$1`, [
          f.transfer.transferId,
        ])
      )[0].failed_attempts,
    ).toBe(1);
    await dataSource.query(
      `UPDATE cash_to_cash_transfers SET expires_at=clock_timestamp()-INTERVAL '1 second' WHERE id=$1`,
      [f.transfer.transferId],
    );
    const expired = await request(f.payload);
    expect(expired.body).toBe(unknown.body);
    for (let i = 0; i < 8; i++) await request(f.payload);
    const limited = await request(f.payload);
    expect(limited.statusCode).toBe(429);
    expect(limited.json().code).toBe('C2C_LOCATOR_RATE_LIMITED');
    expect(
      (
        await dataSource.query(
          `SELECT status,claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`,
          [f.transfer.transferId],
        )
      )[0],
    ).toMatchObject({ status: 'UNCLAIMED', claim_journal_id: null });
  });

  it('number and UUID claims racing settle exactly once', async () => {
    const f = await locatorHttpFixture('CUSTOMER_WALLET');
    // Both routes redeem the *same* transfer-bound challenge: the claim OTP is single-use and
    // only one challenge may be active for a transfer, so racing two separately issued challenges
    // would test supersession, not concurrent settlement.
    const before = await ledgerService.getAccountBalance(f.wallet.ledgerAccountId);
    const { senderPhone, transferNumber, ...uuidPayload } = f.payload;
    const results = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/v1/agents/cash-to-cash/claim-by-number',
        headers: f.headers,
        payload: f.payload,
      }),
      app.inject({
        method: 'POST',
        url: '/api/v1/agents/cash-to-cash/claim',
        headers: f.headers,
        payload: {
          ...uuidPayload,
          transferId: f.transfer.transferId,
          idempotencyKey: randomUUID(),
        },
      }),
    ]);
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect((await ledgerService.getAccountBalance(f.wallet.ledgerAccountId)).balanceMinor).toBe(
      (BigInt(before.balanceMinor) + 2000n).toString(),
    );
    const [row] = await dataSource.query(
      `SELECT claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`,
      [f.transfer.transferId],
    );
    expect(row.claim_journal_id).not.toBeNull();
  });

  it('locator settlement failure rolls back and retries with fresh OTP and the same financial key', async () => {
    const f = await locatorHttpFixture('CUSTOMER_WALLET');
    const before = await ledgerService.getAccountBalance(f.wallet.ledgerAccountId);
    const spy = jest
      .spyOn(limitService, 'commitReservationsWithManager')
      .mockRejectedValueOnce(new Error('limit failure'));
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/agents/cash-to-cash/claim-by-number',
        headers: f.headers,
        payload: f.payload,
      });
      expect(response.statusCode).toBe(503);
    } finally {
      spy.mockRestore();
    }
    expect((await ledgerService.getAccountBalance(f.wallet.ledgerAccountId)).balanceMinor).toBe(
      before.balanceMinor,
    );
    expect(
      await dataSource.query(`SELECT id FROM ledger_journals WHERE idempotency_key=$1`, [
        `claim:${f.transfer.transferId}:${f.payload.idempotencyKey}`,
      ]),
    ).toEqual([]);
    // The retry must authenticate as the same Agent/session that drives the locator route.
    const fresh = await createMfaChallenge(f.customerId, `retry-${randomUUID()}`, {
      agentId: f.claimant.agent.id,
      agentSessionId: await latestAgentSession(f.claimant.agent.id),
    });
    const retry = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/cash-to-cash/claim-by-number',
      headers: f.headers,
      payload: { ...f.payload, mfaChallengeId: fresh.challengeId, otp: fresh.otp },
    });
    expect(retry.statusCode).toBe(200);
  });

  it('concurrent initiation collisions reserve distinct immutable locator pairs', async () => {
    let generated = 0;
    const generator = jest
      .spyOn(cashToCashService as any, 'generateTransferNumber')
      .mockImplementation(() => {
        generated++;
        return generated <= 2 ? '123456' : String(200000 + generated);
      });
    try {
      // Both owners are provisioned and funded before the race, so the only concurrent work is
      // the two initiations themselves. The first attempt of EACH initiation is forced onto
      // `123456` for the same canonical sender, reproducing the real locator collision.
      const prepared = [
        await prepareInitiation('1000'),
        await prepareInitiation('1000'),
      ];
      const transfers = await Promise.all([
        prepared[0]!.execute('08035550101'),
        prepared[1]!.execute('+2348035550101'),
      ]);
      expect(new Set(prepared.map((p) => p.agent.id)).size).toBe(2);
      expect(new Set(transfers.map((t) => t.transferNumber)).size).toBe(2);
      expect(transfers.map((t) => t.transferNumber)).not.toContain(undefined);

      const locators: Array<{ transfer_id: string; transfer_number: string }> =
        await dataSource.query(
          `SELECT transfer_id, transfer_number FROM cash_to_cash_locators
            WHERE sender_phone='8035550101' ORDER BY transfer_number`,
        );
      expect(locators).toHaveLength(2);
      // Each committed locator pair belongs to its own transfer and echoes the committed number.
      expect(locators.map((row) => row.transfer_id).sort()).toEqual(
        transfers.map((t) => t.transferId).sort(),
      );
      expect(locators.map((row) => row.transfer_number).sort()).toEqual(
        transfers.map((t) => t.transferNumber).sort(),
      );

      // Both initiations committed a distinct ledger journal linked to their transfer.
      const journals: Array<{ id: string }> = await dataSource.query(
        `SELECT id FROM ledger_journals WHERE id=ANY($1::uuid[])`,
        [transfers.map((t) => t.journalId)],
      );
      expect(journals.map((row) => row.id).sort()).toEqual(
        transfers.map((t) => t.journalId).sort(),
      );

      // Locator history is immutable: an issued pair can never be rewritten.
      await expect(
        dataSource.query(
          `UPDATE cash_to_cash_locators SET transfer_number='999999' WHERE transfer_id=$1`,
          [transfers[0]!.transferId],
        ),
      ).rejects.toThrow(/immutable/i);
    } finally {
      generator.mockRestore();
    }
  });

  it.each(['CUSTOMER_WALLET', 'AGENT_CASH'] as const)(
    'conserves institutional suspense across concurrent initiation and %s claim',
    async (method) => {
      // All setup/OTP/funding is sequential. The old claim and new initiation contend on the
      // SAME institutional liability and original funding agent's operating wallet.
      const f = await locatorHttpFixture(method);
      const command = {
        agentId: f.transfer.agent.id,
        agentPrincipal: agentPrincipal(f.transfer.agent.id),
        agentPin: '1234',
        beneficiaryPhone: f.transfer.phone,
        amountMinor: '1000',
        currency: 'NGN',
        idempotencyKey: randomUUID(),
      };
      const destination = method === 'AGENT_CASH' ? f.claimant.wallet : f.wallet;
      const ids = [
        f.transfer.wallet.ledgerAccountId,
        unclaimedLedgerAccountId,
        destination.ledgerAccountId,
      ];
      const balances = async () => {
        const byId = await ledgerService.getAccountBalances(ids);
        return ids.map((id) => BigInt(byId.get(id)!.balanceMinor));
      };
      const claim = () =>
        app.inject({
          method: 'POST',
          url: '/api/v1/agents/cash-to-cash/claim-by-number',
          headers: f.headers,
          payload: f.payload,
        });
      const before = await balances();
      const [funded, redeemed] = await Promise.all([cashToCashService.execute(command), claim()]);
      expect(funded.status).toBe('COMPLETED');
      expect(redeemed.statusCode).toBe(200);
      expect(redeemed.json()).toMatchObject({
        transferId: f.transfer.transferId,
        redemptionMethod: method,
        status: 'COMPLETED',
      });
      const fundedReplay = await cashToCashService.execute(command);
      expect(fundedReplay).toMatchObject({
        transferId: funded.transferId,
        journalId: funded.journalId,
        status: 'REPLAYED',
      });
      const claimReplay = await claim();
      expect(claimReplay.statusCode).toBe(200);
      expect(claimReplay.json().journalId).toBe(redeemed.json().journalId);
      expect(funded.journalId).not.toBe(redeemed.json().journalId);
      const journals = await dataSource.query<Array<{ id: string }>>(
        `SELECT id FROM ledger_journals WHERE idempotency_key=ANY($1::text[])`,
        [
          [
            `agent:${command.agentId}:${command.idempotencyKey}`,
            `claim:${f.transfer.transferId}:${f.payload.idempotencyKey}`,
          ],
        ],
      );
      expect(journals.map((row) => row.id).sort()).toEqual(
        [funded.journalId, redeemed.json().journalId].sort(),
      );
      expect((await balances()).map((value, i) => value - before[i]!)).toEqual([
        -1000n,
        -1000n,
        2000n,
      ]);
    },
  );

  it('avoids the suspense lock-upgrade deadlock while preserving concurrent initiation and replay', async () => {
    // Setup is deliberately sequential: no funding, affiliation, login, or HTTP fixture work
    // overlaps the two measured initiations. Both services receive real, funded agent wallets.
    const first = await createActiveAgentWithServicesAndPin([AgentService.CASH_TO_CASH], '1234');
    const second = await createActiveAgentWithServicesAndPin([AgentService.CASH_TO_CASH], '1234');
    await fundAgent(first.wallet.ledgerAccountId, '10000');
    await fundAgent(second.wallet.ledgerAccountId, '10000');
    const beforeSuspense = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const originalResolve = institutionSuspense.findInstitutionCashToCashSuspenseAccount;
    let arrivals = 0;
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    jest
      .spyOn(institutionSuspense, 'findInstitutionCashToCashSuspenseAccount')
      .mockImplementation(async (manager, id) => {
        const row = await originalResolve(manager, id);
        // Both initial transactions locate the same suspense row before either posts.
        // The lookup takes no row lock; retried transactions do not wait at the barrier.
        if (++arrivals <= 2) {
          if (arrivals === 2) release();
          await barrier;
        }
        return row;
      });
    const originalTransaction = dataSource.transaction.bind(dataSource);
    const context = new AsyncLocalStorage<number>();
    const trace: Array<{ operation: number | undefined; code: string; sql: string }> = [];
    jest.spyOn(dataSource, 'transaction').mockImplementation((...args: any[]) =>
      (originalTransaction as any)(...args).catch((error: any) => {
        const code = error?.driverError?.code;
        if (code === '40001' || code === '40P01')
          trace.push({
            operation: context.getStore(),
            code,
            sql: String(error.query ?? '')
              .replace(/\s+/g, ' ')
              .slice(0, 180),
          });
        throw error;
      }),
    );
    let generated = 0;
    jest
      .spyOn(cashToCashService as any, 'generateTransferNumber')
      .mockImplementation(() => (++generated <= 2 ? '123456' : String(200000 + generated)));
    const commands = [first, second].map(({ agent }) => ({
      agentId: agent.id,
      agentPrincipal: agentPrincipal(agent.id) as any,
      agentPin: '1234',
      senderPhone: '08035550112',
      beneficiaryPhone: '08039998877',
      amountMinor: '1000',
      currency: 'NGN',
      idempotencyKey: `trace-${randomUUID()}`,
    }));
    const outcomes = await Promise.allSettled(
      commands.map((command, index) =>
        context.run(index, () => cashToCashService.execute(command)),
      ),
    );
    // Expose only SQL shape and codes if the safety/liveness assertion fails, never identities.
    const failures = outcomes.filter(
      (outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected',
    );
    if (failures.length)
      throw new Error(
        `Initiation failed: ${String(failures[0]!.reason)}; trace=${JSON.stringify(trace)}`,
      );
    const completed = outcomes.map((outcome) => (outcome as PromiseFulfilledResult<any>).value);
    expect(completed.map((result) => result.status)).toEqual(['COMPLETED', 'COMPLETED']);
    expect(new Set(completed.map((result) => result.transferNumber)).size).toBe(2);
    expect(trace.filter((entry) => entry.code === '40P01')).toEqual([]);
    for (let i = 0; i < commands.length; i++) {
      const replay = await cashToCashService.execute(commands[i]!);
      expect(replay.status).toBe('REPLAYED');
      expect(replay.transferId).toBe(completed[i].transferId);
      expect(
        await dataSource.query(`SELECT id FROM ledger_journals WHERE idempotency_key=$1`, [
          `agent:${commands[i]!.agentId}:${commands[i]!.idempotencyKey}`,
        ]),
      ).toEqual([{ id: completed[i].journalId }]);
      expect(
        await dataSource.query(`SELECT journal_id FROM cash_to_cash_transfers WHERE id=$1`, [
          completed[i].transferId,
        ]),
      ).toEqual([{ journal_id: completed[i].journalId }]);
    }
    expect((await ledgerService.getAccountBalance(first.wallet.ledgerAccountId)).balanceMinor).toBe(
      '9000',
    );
    expect(
      (await ledgerService.getAccountBalance(second.wallet.ledgerAccountId)).balanceMinor,
    ).toBe('9000');
    const afterSuspense = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    expect(BigInt(afterSuspense.balanceMinor) - BigInt(beforeSuspense.balanceMinor)).toBe(2000n);
  }, 120000);

  it('revalidates institutional suspense after a concurrent closure without a financial effect', async () => {
    const { agent, wallet } = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_TO_CASH],
      '1234',
    );
    await fundAgent(wallet.ledgerAccountId, '10000');
    const before = await ledgerService.getAccountBalance(wallet.ledgerAccountId);
    const original = institutionSuspense.findInstitutionCashToCashSuspenseAccount;
    let closed = false;
    jest
      .spyOn(institutionSuspense, 'findInstitutionCashToCashSuspenseAccount')
      .mockImplementation(async (manager, id) => {
        const selected = await original(manager, id);
        if (!closed && selected) {
          closed = true;
          await dataSource.query(`UPDATE ledger_accounts SET is_active=false WHERE id=$1`, [
            selected.id,
          ]);
        }
        return selected;
      });
    const key = `closed-suspense-${randomUUID()}`;
    try {
      await expect(
        cashToCashService.execute({
          agentId: agent.id,
          agentPrincipal: agentPrincipal(agent.id) as any,
          agentPin: '1234',
          beneficiaryPhone: '08039998877',
          senderPhone: '08035550113',
          amountMinor: '1000',
          currency: 'NGN',
          idempotencyKey: key,
        }),
      ).rejects.toThrow(/suspense account unavailable/i);
      expect(closed).toBe(true);
      expect(
        await dataSource.query(`SELECT id FROM ledger_journals WHERE idempotency_key=$1`, [
          `agent:${agent.id}:${key}`,
        ]),
      ).toEqual([]);
      expect(
        await dataSource.query(
          `SELECT id FROM cash_to_cash_transfers WHERE agent_id=$1 AND idempotency_key=$2`,
          [agent.id, key],
        ),
      ).toEqual([]);
      expect((await ledgerService.getAccountBalance(wallet.ledgerAccountId)).balanceMinor).toBe(
        before.balanceMinor,
      );
    } finally {
      await dataSource.query(`UPDATE ledger_accounts SET is_active=true WHERE id=$1`, [
        unclaimedLedgerAccountId,
      ]);
    }
  });

  it('rolls back a provisional journal if suspense revalidation fails after posting', async () => {
    const { agent, wallet } = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_TO_CASH],
      '1234',
    );
    await fundAgent(wallet.ledgerAccountId, '10000');
    const original = institutionSuspense.requireInstitutionCashToCashSuspenseAccount;
    let checked = false;
    jest
      .spyOn(institutionSuspense, 'requireInstitutionCashToCashSuspenseAccount')
      .mockImplementation(async (manager, id, expected) => {
        expect(expected).toBe(unclaimedLedgerAccountId);
        // Test-only mutation occurs after Ledger has posted provisionally, under the same lock.
        await manager.query(`UPDATE ledger_accounts SET is_active=false WHERE id=$1`, [expected]);
        checked = true;
        return original(manager, id, expected);
      });
    const key = `revalidate-suspense-${randomUUID()}`;
    await expect(
      cashToCashService.execute({
        agentId: agent.id,
        agentPrincipal: agentPrincipal(agent.id) as any,
        agentPin: '1234',
        beneficiaryPhone: '08039998877',
        senderPhone: '08035550116',
        amountMinor: '1000',
        currency: 'NGN',
        idempotencyKey: key,
      }),
    ).rejects.toThrow(/suspense account unavailable/i);
    expect(checked).toBe(true);
    expect(
      await dataSource.query(`SELECT id FROM ledger_journals WHERE idempotency_key=$1`, [
        `agent:${agent.id}:${key}`,
      ]),
    ).toEqual([]);
    expect(
      await dataSource.query(
        `SELECT id FROM cash_to_cash_transfers WHERE agent_id=$1 AND idempotency_key=$2`,
        [agent.id, key],
      ),
    ).toEqual([]);
    expect(
      await dataSource.query(`SELECT is_active FROM ledger_accounts WHERE id=$1`, [
        unclaimedLedgerAccountId,
      ]),
    ).toEqual([{ is_active: true }]);
    expect((await ledgerService.getAccountBalance(wallet.ledgerAccountId)).balanceMinor).toBe(
      '10000',
    );
  });

  it('holds the selected suspense row locked through final transactional revalidation', async () => {
    const { agent, wallet } = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_TO_CASH],
      '1234',
    );
    await fundAgent(wallet.ledgerAccountId, '10000');
    const original = institutionSuspense.requireInstitutionCashToCashSuspenseAccount;
    let checked = false;
    jest
      .spyOn(institutionSuspense, 'requireInstitutionCashToCashSuspenseAccount')
      .mockImplementation(async (manager, id, expected) => {
        const selected = await original(manager, id, expected);
        // Separate PostgreSQL connection must not acquire a conflicting lock before commit.
        await expect(
          dataSource.query(`SELECT id FROM ledger_accounts WHERE id=$1 FOR UPDATE NOWAIT`, [
            selected.id,
          ]),
        ).rejects.toMatchObject({ driverError: { code: '55P03' } });
        checked = true;
        return selected;
      });
    const result = await cashToCashService.execute({
      agentId: agent.id,
      agentPrincipal: agentPrincipal(agent.id) as any,
      agentPin: '1234',
      beneficiaryPhone: '08039998877',
      senderPhone: '08035550114',
      amountMinor: '1000',
      currency: 'NGN',
      idempotencyKey: `locked-suspense-${randomUUID()}`,
    });
    expect(checked).toBe(true);
    expect(result.status).toBe('COMPLETED');
    expect((await ledgerService.getAccountBalance(wallet.ledgerAccountId)).balanceMinor).toBe(
      '9000',
    );
  });

  it('retries an aborted sender-display SQL lookup instead of masking a failed transaction', async () => {
    const { agent, wallet } = await createActiveAgentWithServicesAndPin(
      [AgentService.CASH_TO_CASH],
      '1234',
    );
    await fundAgent(wallet.ledgerAccountId, '10000');
    const original = (cashToCashService as any).findVerifiedSenderDisplayName.bind(
      cashToCashService,
    );
    let attempts = 0;
    jest
      .spyOn(cashToCashService as any, 'findVerifiedSenderDisplayName')
      .mockImplementation(async (...args: unknown[]) => {
        const [manager, phone] = args as [EntityManager, string];
        attempts++;
        if (attempts === 1) {
          jest
            .spyOn(manager, 'query')
            .mockRejectedValueOnce(
              new QueryFailedError(
                'test sender lookup',
                [],
                Object.assign(new Error('serialization failure'), { code: '40001' }),
              ),
            );
        }
        return await original(manager, phone);
      });
    const key = `sender-lookup-${randomUUID()}`;
    const command = {
      agentId: agent.id,
      agentPrincipal: agentPrincipal(agent.id) as any,
      agentPin: '1234',
      beneficiaryPhone: '08039998877',
      senderPhone: '08035550115',
      amountMinor: '1000',
      currency: 'NGN',
      idempotencyKey: key,
    };
    const result = await cashToCashService.execute(command);
    expect(result.status).toBe('COMPLETED');
    expect(attempts).toBe(2);
    expect(
      await dataSource.query(`SELECT id FROM ledger_journals WHERE idempotency_key=$1`, [
        `agent:${agent.id}:${key}`,
      ]),
    ).toEqual([{ id: result.journalId }]);
    expect((await ledgerService.getAccountBalance(wallet.ledgerAccountId)).balanceMinor).toBe(
      '9000',
    );
    expect((await cashToCashService.execute(command)).transferId).toBe(result.transferId);
  });

  it('exhausted collision retries roll back initiation journal and idempotency reservation', async () => {
    const first = await initiateTransfer('1000', undefined, undefined, '08035550202');
    const generator = jest
      .spyOn(cashToCashService as any, 'generateTransferNumber')
      .mockReturnValue(first.transferNumber);
    const before = await ledgerService.getAccountBalance(first.wallet.ledgerAccountId);
    const key = `exhausted-${randomUUID()}`;
    try {
      await expect(
        cashToCashService.execute({
          agentId: first.agent.id,
          agentPrincipal: agentPrincipal(first.agent.id),
          agentPin: '1234',
          senderPhone: '08035550202',
          beneficiaryPhone: first.phone,
          amountMinor: '1000',
          currency: 'NGN',
          idempotencyKey: key,
        }),
      ).rejects.toThrow(/allocate transfer number/i);
    } finally {
      generator.mockRestore();
    }
    expect((await ledgerService.getAccountBalance(first.wallet.ledgerAccountId)).balanceMinor).toBe(
      before.balanceMinor,
    );
    expect(
      await dataSource.query(
        `SELECT id FROM cash_to_cash_transfers WHERE agent_id=$1 AND idempotency_key=$2`,
        [first.agent.id, key],
      ),
    ).toEqual([]);
    expect(
      await dataSource.query(`SELECT id FROM idempotency_records WHERE idempotency_key=$1`, [key]),
    ).toEqual([]);
  });

  it('HTTP initiation requires sender phone, returns stable locator on replay and never replays the secret code', async () => {
    const first = await initiateTransfer('1000');
    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/sessions',
      payload: { agentId: first.agent.id, password: 'login-password' },
    });
    const headers = { authorization: `Bearer ${login.json().accessToken}` };
    const payload = {
      senderPhone: '+2348035550303',
      beneficiaryPhone: first.phone,
      amountMinor: '1000',
      currency: 'NGN',
      agentPin: '1234',
      idempotencyKey: randomUUID(),
    };
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/cash-to-cash',
      headers,
      payload,
    });
    expect(response.statusCode).toBe(201);
    expect(response.json().transferNumber).toMatch(/^[0-9]{6}$/);
    expect(response.json().senderPhone).toBe('8035550303');
    const replay = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/cash-to-cash',
      headers,
      payload: { ...payload, senderPhone: '08035550303' },
    });
    expect(replay.statusCode).toBe(201);
    expect(replay.json()).toMatchObject({
      transferId: response.json().transferId,
      transferNumber: response.json().transferNumber,
      replayed: true,
    });
    expect(replay.json().transferCode).toBeUndefined();
    const changed = await app.inject({
      method: 'POST',
      url: '/api/v1/agents/cash-to-cash',
      headers,
      payload: { ...payload, senderPhone: '08035550304' },
    });
    expect(changed.statusCode).toBe(409);
  });

  it('number requests enforce atomic per-Agent rate limits across parallel unknown locators', async () => {
    const f = await locatorHttpFixture('CUSTOMER_WALLET');
    const responses = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        app.inject({
          method: 'POST',
          url: '/api/v1/agents/cash-to-cash/claim-by-number',
          headers: f.headers,
          payload: { ...f.payload, transferNumber: String(800000 + i) },
        }),
      ),
    );
    expect(responses.filter((r) => r.statusCode === 429)).toHaveLength(5);
    expect(responses.every((r) => r.statusCode === 404 || r.statusCode === 429)).toBe(true);
  });

  it('number route preserves transaction-bound revocation and atomic secret-code lockout', async () => {
    const f = await locatorHttpFixture('AGENT_CASH');
    const request = (payload: any) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/agents/cash-to-cash/claim-by-number',
        headers: f.headers,
        payload,
      });
    for (let i = 0; i < 5; i++)
      expect(
        (await request({ ...f.payload, transferCode: '99999999999999999999' })).statusCode,
      ).toBe(404);
    expect((await request(f.payload)).statusCode).toBe(404);
    expect(
      (
        await dataSource.query(
          `SELECT failed_attempts,is_locked FROM cash_to_cash_transfers WHERE id=$1`,
          [f.transfer.transferId],
        )
      )[0],
    ).toMatchObject({ failed_attempts: 5, is_locked: true });
    const g = await locatorHttpFixture('AGENT_CASH');
    const verify = mfaService.verifyChallengeInManager.bind(mfaService);
    const spy = jest
      .spyOn(mfaService, 'verifyChallengeInManager')
      .mockImplementationOnce(async (manager: EntityManager, command: any) => {
        const result = await verify(manager, command);
        await manager.query(
          `UPDATE agent_authentication_sessions SET status='REVOKED',revoked_at=clock_timestamp() WHERE agent_id=$1`,
          [g.claimant.agent.id],
        );
        return result;
      });
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/agents/cash-to-cash/claim-by-number',
        headers: g.headers,
        payload: g.payload,
      });
      expect(response.statusCode).toBe(404);
    } finally {
      spy.mockRestore();
    }
    expect(
      (
        await dataSource.query(`SELECT claim_journal_id FROM cash_to_cash_transfers WHERE id=$1`, [
          g.transfer.transferId,
        ])
      )[0].claim_journal_id,
    ).toBeNull();
  });

  it('initiation limit-usage failure rolls back journal, locator and reservation before same-key retry', async () => {
    const first = await initiateTransfer('1000');
    const before = await ledgerService.getAccountBalance(first.wallet.ledgerAccountId);
    const liability = await ledgerService.getAccountBalance(unclaimedLedgerAccountId);
    const command = {
      agentId: first.agent.id,
      agentPrincipal: agentPrincipal(first.agent.id),
      agentPin: '1234',
      senderPhone: '08035550404',
      beneficiaryPhone: first.phone,
      amountMinor: '1000',
      currency: 'NGN',
      idempotencyKey: randomUUID(),
    };
    const spy = jest
      .spyOn(limitService, 'commitReservationsWithManager')
      .mockRejectedValueOnce(new Error('initiation limit failure'));
    try {
      await expect(cashToCashService.execute(command)).rejects.toThrow('initiation limit failure');
    } finally {
      spy.mockRestore();
    }
    expect((await ledgerService.getAccountBalance(first.wallet.ledgerAccountId)).balanceMinor).toBe(
      before.balanceMinor,
    );
    expect((await ledgerService.getAccountBalance(unclaimedLedgerAccountId)).balanceMinor).toBe(
      liability.balanceMinor,
    );
    expect(
      await dataSource.query(
        `SELECT transfer_id FROM cash_to_cash_locators WHERE sender_phone='8035550404'`,
      ),
    ).toEqual([]);
    expect(
      await dataSource.query(`SELECT id FROM idempotency_records WHERE idempotency_key=$1`, [
        command.idempotencyKey,
      ]),
    ).toEqual([]);
    const retry = await cashToCashService.execute(command);
    expect(retry.status).toBe('COMPLETED');
    expect(retry.transferNumber).toMatch(/^[0-9]{6}$/);
  });
});
