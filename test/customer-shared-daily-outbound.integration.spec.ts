/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unused-vars */
/**
 * Shared customer daily outbound allowance — real route / disposable PostgreSQL proof.
 *
 * The gate is forced on only inside this test module. Production configuration rejects activation
 * until the policy decisions documented in .env.example are approved; these synthetic values are
 * not production policy. The clock is injected only for the shared Lagos-day window.
 */
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { randomBytes, randomUUID, createHash, pbkdf2Sync } from 'node:crypto';
import { DataSource } from 'typeorm';
import * as request from 'supertest';

import { AgentService } from '../src/agent/agent-service.enum';
import { AgentAuthenticationService } from '../src/agent-authentication/agent-authentication.service';
import { AgentPasswordHashAlgorithm } from '../src/agent-authentication/agent-authentication.enums';
import { CustomerTransactionPinService } from '../src/customer/customer-transaction-pin.service';
import { FeeRuleRegistryService } from '../src/fee-rules/fee-rule-registry.service';
import { LedgerService } from '../src/ledger/ledger.service';
import { LIMIT_POLICY_CLOCK, type LimitPolicyClock } from '../src/limit-catalog/limit-policy-clock';
import { LimitEnforcementService } from '../src/limit-catalog/limit-enforcement.service';
import { NOTIFICATION_PROVIDER_TOKEN } from '../src/notification/notification.constants';
import { WalletService } from '../src/wallet/wallet.service';
import { ProductCatalogSeedService } from '../src/product-catalog/product-catalog-seed.service';
import { KycTierEvidenceReader } from '../src/kyc-verification/kyc-tier-evidence.reader';
import { createTestEvidenceReader } from './support/kyc-test-evidence-reader';
import { makeCustomerFinanciallyEligible } from './support/kyc-test-fixtures';
import { GovernedFinancialFixture } from './support/governed-financial-fixture';
import {
  assignAgentClassLimitProfile,
  permissiveAgentLimitRules,
} from './support/agent-limit-fixtures';
import {
  createDeskOtpFixture,
  RecordingSmsProvider,
  type DeskOtpHandle,
} from './support/desk-otp-fixture';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

interface CustomerFixture {
  customerId: string;
  password: string;
  pin: string;
  token: string;
  walletId: string;
  ledgerAccountId: string;
}

interface AgentFixture {
  agentId: string;
  token: string;
  pin: string;
  sessionId: string;
  walletId: string;
  ledgerAccountId: string;
}

interface SharedUsageRow {
  window_key: string;
  used_amount_minor: string;
  reserved_amount_minor: string;
  used_count: number;
  reserved_count: number;
}

const ENV_KEYS = [
  'NODE_ENV',
  'COMMERCIAL_ACCOUNTING_ENABLED',
  'COMMERCIAL_ACCOUNTING_VAT_TREATMENT',
  'COMMERCIAL_COMMISSION_ACCOUNTING_TREATMENT',
  'COMMERCIAL_COMMISSION_RECOGNITION_TIMING',
] as const;

function hashSecret(secret: string): string {
  const salt = randomBytes(16);
  const derived = pbkdf2Sync(secret, salt, 10_000, 32, 'sha256');
  return `PBKDF2$sha256$10000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

describe('shared customer daily outbound allowance (real PostgreSQL routes)', () => {
  let dataSource: DataSource;
  let app: NestFastifyApplication;
  let fixture: GovernedFinancialFixture;
  let institutionId: string;
  let walletService: WalletService;
  let ledgerService: LedgerService;
  let customerPinService: CustomerTransactionPinService;
  let agentAuthService: AgentAuthenticationService;
  let deskOtp: DeskOtpHandle;
  let sms: RecordingSmsProvider;
  let limitEnforcement: LimitEnforcementService;
  let configGetSpy: jest.SpyInstance | undefined;
  let evidence: ReturnType<typeof createTestEvidenceReader>;
  let policyClockNow = new Date('2026-12-06T12:00:00.000Z');
  let policyEnabled = true;
  let policyCap = '5000';
  const oldEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  const policyClock: LimitPolicyClock = {
    now: () => new Date(policyClockNow.getTime()),
  };

  beforeAll(async () => {
    for (const key of ENV_KEYS) oldEnv[key] = process.env[key];
    process.env.NODE_ENV = 'test';
    process.env.COMMERCIAL_ACCOUNTING_ENABLED = 'false';
    delete process.env.COMMERCIAL_ACCOUNTING_VAT_TREATMENT;
    delete process.env.COMMERCIAL_COMMISSION_ACCOUNTING_TREATMENT;
    delete process.env.COMMERCIAL_COMMISSION_RECOGNITION_TIMING;

    evidence = createTestEvidenceReader({ mode: 'ELIGIBLE' });
    dataSource = await createIntegrationDataSource('shared-outbound');
    const { AppModule } = await import('../src/app.module');
    sms = new RecordingSmsProvider();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .overrideProvider(KycTierEvidenceReader)
      .useValue(evidence.reader)
      .overrideProvider(NOTIFICATION_PROVIDER_TOKEN)
      .useValue(sms)
      .overrideProvider(LIMIT_POLICY_CLOCK)
      .useValue(policyClock)
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: false }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    const config = moduleRef.get(ConfigService);
    const readConfig = config.get.bind(config) as (key: string, options?: unknown) => unknown;
    configGetSpy = jest.spyOn(config, 'get').mockImplementation(((
      key: string,
      options?: unknown,
    ): unknown => {
      if (key === 'CUSTOMER_SHARED_DAILY_OUTBOUND_REQUIRED') return policyEnabled;
      if (key === 'CUSTOMER_SHARED_DAILY_OUTBOUND_LIMIT_MINOR') return policyCap;
      return readConfig(key, options);
    }) as never);

    walletService = moduleRef.get(WalletService);
    ledgerService = moduleRef.get(LedgerService);
    customerPinService = moduleRef.get(CustomerTransactionPinService);
    agentAuthService = moduleRef.get(AgentAuthenticationService);
    limitEnforcement = moduleRef.get(LimitEnforcementService);
    deskOtp = createDeskOtpFixture(app, sms);
    await app.get(ProductCatalogSeedService).seedIfEmpty();
    fixture = new GovernedFinancialFixture({ app, dataSource, label: 'shared-outbound' });
    institutionId = await fixture.institution();
  }, 180_000);

  afterAll(async () => {
    configGetSpy?.mockRestore();
    if (app) await app.close().catch(() => undefined);
    if (dataSource) await destroyIntegrationDataSource(dataSource).catch(() => undefined);
    for (const key of ENV_KEYS) {
      const value = oldEnv[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }, 60_000);

  beforeEach(() => {
    policyEnabled = true;
    policyCap = '5000';
    policyClockNow = new Date('2026-12-06T12:00:00.000Z');
    process.env.COMMERCIAL_ACCOUNTING_ENABLED = 'false';
    delete process.env.COMMERCIAL_ACCOUNTING_VAT_TREATMENT;
    delete process.env.COMMERCIAL_COMMISSION_ACCOUNTING_TREATMENT;
    delete process.env.COMMERCIAL_COMMISSION_RECOGNITION_TIMING;
    sms.clear();
  });

  async function createCustomer(): Promise<CustomerFixture> {
    const customerId = randomUUID();
    const password = `customer-${randomUUID()}`;
    const pin = '1234';
    const phone = `+2348${String(Math.floor(100_000_000 + Math.random() * 900_000_000))}`;
    await dataSource.query(
      `INSERT INTO customers (id,reference,customer_type,status,kyc_level,kyc_status)
       VALUES ($1,$2,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED')`,
      [customerId, `shared-customer-${randomUUID()}`],
    );
    await dataSource.query(
      `INSERT INTO customer_profiles (customer_id,display_name,is_active)
       VALUES ($1,$2,true)`,
      [customerId, `Shared outbound ${customerId.slice(0, 8)}`],
    );
    await dataSource.query(
      `INSERT INTO customer_contact_methods
         (customer_id,type,value,normalized_value,is_primary,verified_at)
       VALUES ($1,'PHONE',$2,$2,true,clock_timestamp())`,
      [customerId, phone],
    );
    await dataSource.query(
      `INSERT INTO customer_authentication_credentials
         (id,customer_id,credential_type,password_hash,hash_algorithm,password_version,
          password_changed_at,status,account_locked,failed_authentication_count,version)
       VALUES ($1,$2,'PASSWORD',$3,'PBKDF2',1,clock_timestamp(),'ACTIVE',false,0,1)`,
      [randomUUID(), customerId, hashSecret(password)],
    );
    await makeCustomerFinanciallyEligible(dataSource, customerId, evidence);
    await fixture.enrolCustomer(customerId, institutionId, {
      targetStatus: 'ACTIVE',
      financialEligibility: 'ELIGIBLE',
    });
    const wallet = await walletService.createWallet({
      customerId,
      currency: 'NGN',
      idempotencyKey: `shared-customer-wallet-${randomUUID()}`,
    });
    await fixture.attributeWallet(wallet.id, institutionId);
    await customerPinService.setTransactionPin(customerId, {
      pinHash: hashSecret(pin),
      hashAlgorithm: 'PBKDF2',
      pinVersion: 1,
      actor: customerId,
    });
    const login = await request(app.getHttpServer())
      .post('/api/v1/customers/sessions')
      .send({ customerId, password })
      .expect(200);
    return {
      customerId,
      password,
      pin,
      token: login.body.accessToken as string,
      walletId: wallet.id,
      ledgerAccountId: wallet.ledgerAccountId,
    };
  }

  async function createAgent(): Promise<AgentFixture> {
    const agentId = randomUUID();
    const pin = '4321';
    const password = `agent-${randomUUID()}`;
    const classId = randomUUID();
    await dataSource.query(
      `INSERT INTO agent_classes
         (id,reference,code,name,is_active,applicable_services,applicable_limits)
       VALUES ($1,$2,$3,'Shared outbound test class',true,$4::jsonb,'{}'::jsonb)`,
      [
        classId,
        `shared-agent-class-${randomUUID()}`,
        `SO-${randomUUID().slice(0, 8).toUpperCase()}`,
        JSON.stringify([AgentService.CASH_OUT]),
      ],
    );
    await assignAgentClassLimitProfile(dataSource, {
      agentClassId: classId,
      rules: permissiveAgentLimitRules(),
    });
    await dataSource.query(
      `INSERT INTO agents (id,reference,status,agent_class_id)
       VALUES ($1,$2,'ACTIVE',$3)`,
      [agentId, `shared-agent-${randomUUID()}`, classId],
    );
    await dataSource.query(
      `INSERT INTO agent_authentication_credentials
         (agent_id,password_hash,hash_algorithm,password_version,password_changed_at,status)
       VALUES ($1,$2,'PBKDF2',1,clock_timestamp(),'ACTIVE')`,
      [agentId, hashSecret(password)],
    );
    await agentAuthService.setTransactionPin(agentId, {
      pinHash: hashSecret(pin),
      hashAlgorithm: AgentPasswordHashAlgorithm.PBKDF2,
      pinVersion: 1,
      actor: agentId,
    });
    const wallet = await walletService.createWallet({
      customerId: agentId,
      currency: 'NGN',
      idempotencyKey: `shared-agent-wallet-${randomUUID()}`,
    });
    await fixture.affiliateAgent(agentId, institutionId);
    await fixture.attributeWallet(wallet.id, institutionId);
    const login = await request(app.getHttpServer())
      .post('/api/v1/agents/sessions')
      .send({ agentId, password })
      .expect(200);
    const token = login.body.accessToken as string;
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const sessions: Array<{ id: string }> = await dataSource.query(
      `SELECT id FROM agent_authentication_sessions WHERE token_hash=$1 AND agent_id=$2`,
      [tokenHash, agentId],
    );
    if (!sessions[0]) throw new Error('The authenticated Agent session was not persisted');
    return {
      agentId,
      token,
      pin,
      sessionId: sessions[0].id,
      walletId: wallet.id,
      ledgerAccountId: wallet.ledgerAccountId,
    };
  }

  async function fundCustomer(customer: CustomerFixture, amountMinor: string): Promise<void> {
    await fixture.fundLedgerAccount(customer.ledgerAccountId, amountMinor, { institutionId });
  }

  async function createTransferQuote(
    source: CustomerFixture,
    destination: CustomerFixture,
    amountMinor: string,
  ): Promise<{ quoteId: string; totalDebitMinor: string; feeMinor: string; vatMinor: string }> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/customers/me/transfer-quotes')
      .set('Authorization', `Bearer ${source.token}`)
      .set('Idempotency-Key', `shared-quote-${randomUUID()}`)
      .send({
        sourceWalletId: source.walletId,
        destinationWalletId: destination.walletId,
        amountMinor,
        currency: 'NGN',
      })
      .expect(201);
    return {
      quoteId: response.body.quoteId as string,
      totalDebitMinor: response.body.totalDebitMinor as string,
      feeMinor: response.body.feeMinor as string,
      vatMinor: response.body.vatMinor as string,
    };
  }

  async function confirmTransfer(
    source: CustomerFixture,
    quoteId: string,
    idempotencyKey: string,
  ): Promise<request.Response> {
    return request(app.getHttpServer())
      .post(`/api/v1/customers/me/transfer-quotes/${quoteId}/confirm`)
      .set('Authorization', `Bearer ${source.token}`)
      .set('Idempotency-Key', idempotencyKey)
      .send({ pin: source.pin });
  }

  async function startCashOut(
    agent: AgentFixture,
    customer: CustomerFixture,
    amountMinor: string,
    idempotencyKey = `shared-cashout-${randomUUID()}`,
  ): Promise<{ challengeId: string; otp: string; idempotencyKey: string }> {
    const challenge = await request(app.getHttpServer())
      .post('/api/v1/agents/me/mfa-challenges')
      .set('Authorization', `Bearer ${agent.token}`)
      .send({
        customerId: customer.customerId,
        purpose: 'WALLET_TO_CASH',
        amountMinor,
        currency: 'NGN',
        operationKey: idempotencyKey,
      })
      .expect(201);
    return {
      challengeId: challenge.body.challengeId as string,
      otp: sms.lastCode(),
      idempotencyKey,
    };
  }

  async function completeCashOut(
    agent: AgentFixture,
    customer: CustomerFixture,
    amountMinor: string,
    operation: { challengeId: string; otp: string; idempotencyKey: string },
  ): Promise<request.Response> {
    return request(app.getHttpServer())
      .post('/api/v1/agents/cash-out')
      .set('Authorization', `Bearer ${agent.token}`)
      .send({
        customerId: customer.customerId,
        customerPin: customer.pin,
        mfaChallengeId: operation.challengeId,
        otp: operation.otp,
        amountMinor,
        currency: 'NGN',
        idempotencyKey: operation.idempotencyKey,
        agentPin: agent.pin,
      });
  }

  async function sharedUsages(customerId: string): Promise<SharedUsageRow[]> {
    return dataSource.query(
      `SELECT window_key,used_amount_minor::text,reserved_amount_minor::text,used_count,reserved_count
         FROM limit_usages
        WHERE principal_type='CUSTOMER' AND principal_id=$1
          AND policy_scope='CUSTOMER_DAILY_OUTBOUND_V1'
        ORDER BY window_start`,
      [customerId],
    );
  }

  async function sharedReservations(customerId: string) {
    return dataSource.query<
      Array<{
        product: string;
        status: string;
        amount_minor: string;
        window_key: string;
      }>
    >(
      `SELECT product,status,amount_minor::text,window_key FROM limit_reservations
        WHERE principal_type='CUSTOMER' AND principal_id=$1
          AND policy_scope='CUSTOMER_DAILY_OUTBOUND_V1'
        ORDER BY created_at,id`,
      [customerId],
    );
  }

  async function journalCount(): Promise<number> {
    const rows: Array<{ n: string }> = await dataSource.query(
      `SELECT count(*)::text AS n FROM ledger_journals`,
    );
    return Number(rows[0]!.n);
  }

  it('shares usage across Wallet Transfer then Wallet→Cash; over-cap refusal has no financial or counter write', async () => {
    expect(limitEnforcement.isSharedCustomerDailyOutboundRequired()).toBe(true);
    const customer = await createCustomer();
    const recipient = await createCustomer();
    const agent = await createAgent();
    await fundCustomer(customer, '12000');
    const quote = await createTransferQuote(customer, recipient, '1500');
    const first = await confirmTransfer(customer, quote.quoteId, `transfer-${randomUUID()}`);
    expect(first.status).toBe(201);
    expect((await sharedUsages(customer.customerId))[0]).toMatchObject({
      used_amount_minor: '1500',
      reserved_amount_minor: '0',
    });

    const beforeJournals = await journalCount();
    const customerBalance = (await walletService.getWalletBalance(customer.walletId)).balanceMinor;
    const recipientBalance = (await walletService.getWalletBalance(recipient.walletId))
      .balanceMinor;
    const agentBalance = (await walletService.getWalletBalance(agent.walletId)).balanceMinor;
    const beforeUsage = await sharedUsages(customer.customerId);
    const cashOut = await startCashOut(agent, customer, '4000');
    const refused = await completeCashOut(agent, customer, '4000', cashOut);
    expect(refused.status).toBe(422);
    expect(refused.body.error ?? refused.body.code).toBe('CUSTOMER_DAILY_OUTBOUND_LIMIT_EXCEEDED');
    expect(await journalCount()).toBe(beforeJournals);
    expect((await walletService.getWalletBalance(customer.walletId)).balanceMinor).toBe(
      customerBalance,
    );
    expect((await walletService.getWalletBalance(recipient.walletId)).balanceMinor).toBe(
      recipientBalance,
    );
    expect((await walletService.getWalletBalance(agent.walletId)).balanceMinor).toBe(agentBalance);
    expect(await sharedUsages(customer.customerId)).toEqual(beforeUsage);
    expect(await sharedReservations(customer.customerId)).toEqual([
      expect.objectContaining({
        product: 'WALLET_TRANSFER',
        status: 'COMMITTED',
        amount_minor: '1500',
      }),
    ]);
  }, 120_000);

  it('shares usage across Wallet→Cash then Wallet Transfer, while an incoming credit is not gated for its recipient', async () => {
    const customer = await createCustomer();
    const recipient = await createCustomer();
    const sender = await createCustomer();
    const agent = await createAgent();
    await fundCustomer(customer, '10000');
    await fundCustomer(sender, '10000');

    const operation = await startCashOut(agent, customer, '3000');
    const completed = await completeCashOut(agent, customer, '3000', operation);
    expect(completed.status).toBe(201);
    expect((await sharedUsages(customer.customerId))[0]!.used_amount_minor).toBe('3000');

    const beforeJournals = await journalCount();
    const transferQuote = await createTransferQuote(customer, recipient, '2500');
    const refused = await confirmTransfer(
      customer,
      transferQuote.quoteId,
      `transfer-over-cap-${randomUUID()}`,
    );
    expect(refused.status).toBe(422);
    expect(refused.body.error ?? refused.body.code).toBe('CUSTOMER_DAILY_OUTBOUND_LIMIT_EXCEEDED');
    expect(await journalCount()).toBe(beforeJournals);
    expect((await sharedUsages(customer.customerId))[0]!.used_amount_minor).toBe('3000');

    // A customer already at the shared outbound ceiling remains eligible to receive money.
    // The shared reserve is created only for the sender; it does not constrain the incoming leg.
    policyCap = '3000';
    const incoming = await createTransferQuote(sender, customer, '700');
    const credited = await confirmTransfer(sender, incoming.quoteId, `incoming-${randomUUID()}`);
    expect(credited.status).toBe(201);
    expect((await sharedUsages(customer.customerId))[0]!.used_amount_minor).toBe('3000');
    expect(await sharedUsages(recipient.customerId)).toHaveLength(0);
    expect((await sharedUsages(sender.customerId))[0]!.used_amount_minor).toBe('700');
  }, 120_000);

  it('serializes concurrent transfer and Cash-Out attempts against one customer counter', async () => {
    const customer = await createCustomer();
    const recipient = await createCustomer();
    const agent = await createAgent();
    await fundCustomer(customer, '10000');
    const quote = await createTransferQuote(customer, recipient, '3000');
    const cashOut = await startCashOut(agent, customer, '3000');

    const outcomes = await Promise.all([
      confirmTransfer(customer, quote.quoteId, `concurrent-transfer-${randomUUID()}`),
      completeCashOut(agent, customer, '3000', cashOut),
    ]);
    expect(outcomes.map((result) => result.status).sort()).toEqual([201, 422]);
    const denied = outcomes.find((result) => result.status === 422)!;
    expect(denied.body.error ?? denied.body.code).toBe('CUSTOMER_DAILY_OUTBOUND_LIMIT_EXCEEDED');
    expect(await sharedUsages(customer.customerId)).toHaveLength(1);
    expect((await sharedUsages(customer.customerId))[0]).toMatchObject({
      used_amount_minor: '3000',
      reserved_amount_minor: '0',
    });
    expect(await sharedReservations(customer.customerId)).toHaveLength(1);
    expect((await sharedReservations(customer.customerId))[0]!.status).toBe('COMMITTED');
    expect((await walletService.getWalletBalance(customer.walletId)).balanceMinor).toBe('7000');
  }, 120_000);

  it('uses Lagos midnight boundaries and replays the same confirmed transfer across midnight without re-counting', async () => {
    policyCap = '2000';
    policyClockNow = new Date('2026-12-06T22:59:59.999Z'); // Lagos 23:59:59.999
    const customer = await createCustomer();
    const recipient = await createCustomer();
    await fundCustomer(customer, '5000');
    const firstQuote = await createTransferQuote(customer, recipient, '1000');
    const firstKey = `midnight-replay-${randomUUID()}`;
    const first = await confirmTransfer(customer, firstQuote.quoteId, firstKey);
    expect(first.status).toBe(201);
    const firstId = first.body.id as string;
    expect((await sharedUsages(customer.customerId))[0]!.window_key).toBe(
      '2026-12-06:DAILY:Africa/Lagos',
    );

    policyClockNow = new Date('2026-12-06T23:00:00.000Z'); // Lagos 2026-12-07 00:00
    const replay = await confirmTransfer(customer, firstQuote.quoteId, firstKey);
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(firstId);
    expect(await sharedUsages(customer.customerId)).toHaveLength(1);
    expect((await sharedUsages(customer.customerId))[0]!.used_amount_minor).toBe('1000');

    const secondQuote = await createTransferQuote(customer, recipient, '1000');
    const nextDay = await confirmTransfer(
      customer,
      secondQuote.quoteId,
      `next-day-${randomUUID()}`,
    );
    expect(nextDay.status).toBe(201);
    const rows = await sharedUsages(customer.customerId);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.window_key)).toEqual([
      '2026-12-06:DAILY:Africa/Lagos',
      '2026-12-07:DAILY:Africa/Lagos',
    ]);
    expect(rows.map((row) => row.used_amount_minor)).toEqual(['1000', '1000']);
  }, 120_000);

  it('releases a shared reservation on a pre-post transfer failure and leaves no balance/journal effect', async () => {
    const customer = await createCustomer();
    const recipient = await createCustomer();
    await fundCustomer(customer, '500');
    const quote = await createTransferQuote(customer, recipient, '1000');
    const beforeJournals = await journalCount();
    const beforeBalance = (await walletService.getWalletBalance(customer.walletId)).balanceMinor;
    const failed = await confirmTransfer(customer, quote.quoteId, `insufficient-${randomUUID()}`);
    expect(failed.status).toBe(422);
    expect(await journalCount()).toBe(beforeJournals);
    expect((await walletService.getWalletBalance(customer.walletId)).balanceMinor).toBe(
      beforeBalance,
    );
    const usages = await sharedUsages(customer.customerId);
    expect(usages).toHaveLength(1);
    expect(usages[0]).toMatchObject({ used_amount_minor: '0', reserved_amount_minor: '0' });
    expect(await sharedReservations(customer.customerId)).toEqual([
      expect.objectContaining({
        product: 'WALLET_TRANSFER',
        status: 'RELEASED',
        amount_minor: '1000',
      }),
    ]);
  }, 120_000);

  it('counts the confirmed gross debit, including customer-borne fee and VAT, on both supported routes', async () => {
    policyCap = '1000';
    process.env.COMMERCIAL_ACCOUNTING_ENABLED = 'true';
    process.env.COMMERCIAL_ACCOUNTING_VAT_TREATMENT = 'EXCLUSIVE_ADD_ON';
    process.env.COMMERCIAL_COMMISSION_ACCOUNTING_TREATMENT = 'EXPENSE_PAYABLE';
    process.env.COMMERCIAL_COMMISSION_RECOGNITION_TIMING = 'ACCRUE_NOW_SETTLE_LATER';
    const feeRules = app.get(FeeRuleRegistryService);
    for (const productCode of ['WALLET_TRANSFER', 'WALLET_TO_CASH']) {
      await feeRules.createRule(
        {
          productCode,
          currency: 'NGN',
          flatFeeMinor: '100',
          vatBps: 1000,
          effectiveFrom: new Date(Date.now() - 86_400_000),
          priority: 0,
          isActive: true,
        },
        'shared-outbound-integration-test',
      );
    }

    const transferCustomer = await createCustomer();
    const transferRecipient = await createCustomer();
    const agent = await createAgent();
    const cashOutCustomer = await createCustomer();
    await fundCustomer(transferCustomer, '5000');
    await fundCustomer(cashOutCustomer, '5000');

    const quote = await createTransferQuote(transferCustomer, transferRecipient, '900');
    expect(quote).toMatchObject({ feeMinor: '100', vatMinor: '10', totalDebitMinor: '1010' });
    const transferJournals = await journalCount();
    const transferRefusal = await confirmTransfer(
      transferCustomer,
      quote.quoteId,
      `gross-transfer-${randomUUID()}`,
    );
    expect(transferRefusal.status).toBe(422);
    expect(transferRefusal.body.error ?? transferRefusal.body.code).toBe(
      'CUSTOMER_DAILY_OUTBOUND_LIMIT_EXCEEDED',
    );
    expect(await journalCount()).toBe(transferJournals);
    expect(await sharedUsages(transferCustomer.customerId)).toHaveLength(0);

    const operation = await startCashOut(agent, cashOutCustomer, '900');
    const cashOutJournals = await journalCount();
    const cashOutRefusal = await completeCashOut(agent, cashOutCustomer, '900', operation);
    expect(cashOutRefusal.status).toBe(422);
    expect(cashOutRefusal.body.error ?? cashOutRefusal.body.code).toBe(
      'CUSTOMER_DAILY_OUTBOUND_LIMIT_EXCEEDED',
    );
    expect(await journalCount()).toBe(cashOutJournals);
    expect(await sharedUsages(cashOutCustomer.customerId)).toHaveLength(0);
  }, 120_000);

  it('the activation check remains independently dark when configured off', () => {
    policyEnabled = false;
    expect(limitEnforcement.isSharedCustomerDailyOutboundRequired()).toBe(false);
    // No route request is needed to inspect the dark gate; all preceding route proofs run through
    // the same real service with policyEnabled=true and synthetic cap values.
  });
});
