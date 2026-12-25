/**
 * Arena 12 — mandatory applicable limits for CUSTOMER-INITIATED outbound transfers.
 *
 * Proves, at the REAL entry points and on fully migrated disposable PostgreSQL:
 *
 *   Wallet → Bank  (`FinancialCommitmentService.initiate`)
 *   Wallet Transfer (`TransferService.createTransfer`)
 *
 * that with `CUSTOMER_OUTBOUND_LIMITS_REQUIRED=true`:
 *
 *   1. a customer with NO limit profile is refused `LIMIT_PROFILE_MISSING` (503);
 *   2. a customer whose profile holds NO rule for the product is refused the same way;
 *   3. an amount inside a covering rule is admitted and reserves exactly once;
 *   4. an amount above a covering rule is refused `LIMIT_MAX_AMOUNT_EXCEEDED` (422);
 *
 * and that every refusal leaves balances, commitments, journals, ledger lines and limit counters
 * exactly as they were. With the rollout gate OFF, the same two missing-configuration states admit
 * — that is the production behaviour this release must not change.
 *
 * The enforced KYC-tier path is exercised separately at the engine level with correctly
 * institution-attributed wallets (`describe('enforced KYC-tier path')`), because the tier policy is
 * keyed on the institution the wallet belongs to.
 *
 * Synthetic fixtures only. The withdrawal execution authority is a deterministic AUTHORIZED stub, as
 * the existing lifecycle suite uses; no provider is contacted.
 */
import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { AuthenticationExecutionService } from '../src/customer-authentication/authentication-execution.service';
import { AuthenticationSessionService } from '../src/customer-authentication/authentication-session.service';
import { CustomerBeneficiaryService } from '../src/customer-beneficiary/customer-beneficiary.service';
import {
  CustomerBeneficiaryStatus,
  CustomerBeneficiaryType,
} from '../src/customer-beneficiary/customer-beneficiary.enums';
import { CustomerTransactionPinService } from '../src/customer/customer-transaction-pin.service';
import { FinancialCommitmentService } from '../src/financial-commitment/financial-commitment.service';
import { FinancialCommitmentRepository } from '../src/financial-commitment/financial-commitment.repository';
import { BankingCommitmentBridgeService } from '../src/banking/banking-commitment-bridge.service';
import { CommercialAccountingService } from '../src/commercial-accounting/commercial-accounting.service';
import { BankingFeeBindingService } from '../src/banking/banking-fee-binding.service';
import { AgentTransactionAuthorizationService } from '../src/agent/agent-transaction-authorization.service';
import { OutboxService } from '../src/operations/outbox.service';
import { ExternalOperationService } from '../src/partner/external-operation.service';
import { WithdrawalService } from '../src/withdrawal/withdrawal.service';
import { WalletFinancialBoundaryService } from '../src/wallet/wallet-financial-boundary.service';
import { PasswordHashVerificationService } from '../src/customer-authentication/password-hash-verification.service';
import { WITHDRAWAL_EXECUTION_AUTHORITY } from '../src/financial-commitment/withdrawal-execution-authority';
import { KycTierEvidenceReader } from '../src/kyc-verification/kyc-tier-evidence.reader';
import {
  LedgerAccountType,
  LedgerEntryDirection,
  LedgerNormalBalance,
} from '../src/ledger/ledger.enums';
import { LedgerService } from '../src/ledger/ledger.service';
import { InstitutionKycLimitPolicyService } from '../src/limit-catalog/institution-kyc-limit-policy.service';
import { LimitEnforcementService } from '../src/limit-catalog/limit-enforcement.service';
import { LimitProfileResolverService } from '../src/limit-catalog/limit-profile-resolver.service';
import { LimitUsageService } from '../src/limit-catalog/limit-usage.service';
import { TransferService } from '../src/transfer/transfer.service';
import { WalletService } from '../src/wallet/wallet.service';
import { CustomerFinancialEligibilityService } from '../src/kyc-verification/customer-financial-eligibility.service';
import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import type { AuthorizationService } from '../src/authorization/authorization.service';
import { ProtectedAuthorityService } from '../src/authorization/protected-authority.service';
import { EffectiveConfigurationPreviewService } from '../src/commercial-configuration/effective-configuration-preview.service';
import { ProductCatalogSeedService } from '../src/product-catalog/product-catalog-seed.service';

import { ConfigService } from '@nestjs/config';
import type { Environment } from '../src/config/environment';
import { createTestEvidenceReader } from './support/kyc-test-evidence-reader';
import {
  createEligibleCustomer,
  makeCustomerFinanciallyEligible,
} from './support/kyc-test-fixtures';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  seedTransferParticipant,
  truncateAllTables,
} from './support/pg-harness';

const PREV_OUTBOUND_FLAG = process.env.CUSTOMER_OUTBOUND_LIMITS_REQUIRED;
const PREV_TIER_FLAG = process.env.KYC_TIER_LIMIT_ENFORCEMENT_ENABLED;

/** Engine-level tier proof uses its own flag binding, so the AppModule flag stays untouched. */
function configWith(values: { tierEnforced: boolean; outboundRequired?: boolean }) {
  return {
    get: (key: string) => {
      if (key === 'NODE_ENV') return 'test';
      if (key === 'KYC_TIER_LIMIT_ENFORCEMENT_ENABLED') return values.tierEnforced;
      if (key === 'CUSTOMER_OUTBOUND_LIMITS_REQUIRED') return values.outboundRequired === true;
      return undefined;
    },
  } as unknown as ConfigService<Environment, true>;
}

/** A readable message from either a Nest HttpException body or a plain Error. */
function describeError(error: unknown, response?: Record<string, unknown>): string {
  const fromResponse = response?.['message'];
  if (typeof fromResponse === 'string') return fromResponse;
  return (error as Error).message;
}

describe('Arena 12 — mandatory applicable limits for customer-initiated outbound transfers', () => {
  let dataSource: DataSource;
  let moduleRef: TestingModule;
  let app: NestFastifyApplication;
  let commitments: FinancialCommitmentService;
  let transfers: TransferService;
  let wallets: WalletService;
  let ledger: LedgerService;
  let sessions: AuthenticationSessionService;
  let pins: CustomerTransactionPinService;
  let beneficiaries: CustomerBeneficiaryService;
  let enforcement: LimitEnforcementService;
  let previews: EffectiveConfigurationPreviewService;

  const evidence = createTestEvidenceReader({ mode: 'ELIGIBLE' });

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.PG_TEST_CONFIRM_DISPOSABLE_CLUSTER = 'yes';
    process.env.CUSTOMER_OUTBOUND_LIMITS_REQUIRED = 'true';
    delete process.env.KYC_TIER_LIMIT_ENFORCEMENT_ENABLED;

    // Import after env is set: ConfigModule.forRoot is evaluated at AppModule import time.
    const { AppModule } = await import('../src/app.module');

    dataSource = await createIntegrationDataSource('arena12-outbound-limits');
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .overrideProvider(KycTierEvidenceReader)
      .useValue(evidence.reader)
      .overrideProvider(WITHDRAWAL_EXECUTION_AUTHORITY)
      .useValue({
        authorize: () =>
          Promise.resolve({
            outcome: 'AUTHORIZED',
            providerKey: 'NONBANK',
            environment: 'sandbox',
          }),
      })
      .compile();
    app = moduleRef.createNestApplication(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    commitments = moduleRef.get(FinancialCommitmentService);
    transfers = moduleRef.get(TransferService);
    wallets = moduleRef.get(WalletService);
    ledger = moduleRef.get(LedgerService);
    sessions = moduleRef.get(AuthenticationSessionService);
    pins = moduleRef.get(CustomerTransactionPinService);
    beneficiaries = moduleRef.get(CustomerBeneficiaryService);
    enforcement = moduleRef.get(LimitEnforcementService);
    previews = moduleRef.get(EffectiveConfigurationPreviewService);
  }, 240000);

  afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    else if (moduleRef) await moduleRef.close().catch(() => undefined);
    if (dataSource) await destroyIntegrationDataSource(dataSource).catch(() => undefined);
    if (PREV_OUTBOUND_FLAG === undefined) delete process.env.CUSTOMER_OUTBOUND_LIMITS_REQUIRED;
    else process.env.CUSTOMER_OUTBOUND_LIMITS_REQUIRED = PREV_OUTBOUND_FLAG;
    if (PREV_TIER_FLAG === undefined) delete process.env.KYC_TIER_LIMIT_ENFORCEMENT_ENABLED;
    else process.env.KYC_TIER_LIMIT_ENFORCEMENT_ENABLED = PREV_TIER_FLAG;
  }, 120000);

  /**
   * `truncateAllTables` clears every table, including the ledger accounts the migration chain seeds
   * (`PAYMENT-WITHDRAWAL_RESERVE-NGN` et al). The real Wallet→Bank lane requires the withdrawal
   * reserve account to exist, so it is re-seeded here exactly as the migration defines it — no
   * product code is bypassed, the account is simply present as it is in every real deployment.
   */
  async function restoreSeededLedgerAccounts(): Promise<void> {
    await dataSource.query(
      `INSERT INTO ledger_accounts(id,code,name,account_type,normal_balance,currency,allow_negative_balance,is_active,accounting_unit,institutional_scope)
       VALUES
         (gen_random_uuid(),'PAYMENT-WITHDRAWAL_RESERVE-NGN','Withdrawal funds reserved NGN','LIABILITY','CREDIT','NGN',false,true,'CUSTOMER_FUNDS','UNATTRIBUTED'),
         (gen_random_uuid(),'PAYMENT-SETTLEMENT_ASSET-NGN','Settlement asset','ASSET','DEBIT','NGN',true,true,'CUSTOMER_FUNDS','UNATTRIBUTED'),
         (gen_random_uuid(),'PAYMENT-SETTLEMENT_CLEARING-NGN','Settlement clearing','ASSET','DEBIT','NGN',true,true,'CUSTOMER_FUNDS','UNATTRIBUTED')
       ON CONFLICT (code) DO NOTHING`,
    );
  }

  beforeEach(async () => {
    process.env.CUSTOMER_OUTBOUND_LIMITS_REQUIRED = 'true';
    await truncateAllTables(dataSource);
    await restoreSeededLedgerAccounts();
    await dataSource.query(
      `INSERT INTO banks(bank_code,bank_name,short_name,nip_supported,status)
       VALUES('A12BANK','Arena 12 synthetic bank','A12B',true,'ACTIVE')
       ON CONFLICT (bank_code) DO UPDATE SET nip_supported=true, status='ACTIVE'`,
    );
  });

  function hashPassword(value: string): string {
    const salt = randomBytes(16);
    const derived = pbkdf2Sync(value, salt, 10000, 32, 'sha256');
    return `PBKDF2$sha256$10000$${salt.toString('base64url')}$${derived.toString('base64url')}`;
  }

  interface Customer {
    customerId: string;
    walletId: string;
    ledgerAccountId: string;
    token: string;
    beneficiaryId: string;
  }

  /** Funded, PIN-ready, session-ready customer with a verified bank beneficiary. */
  async function makeCustomer(amountMinor = '500000'): Promise<Customer> {
    const { customerId } = await createEligibleCustomer(dataSource, evidence);
    const wallet = await wallets.createWallet({
      customerId,
      currency: 'NGN',
      idempotencyKey: `a12-outbound-${randomUUID()}`,
    });
    const rows: Array<{ ledger_account_id: string }> = await dataSource.query(
      `SELECT ledger_account_id FROM wallet_accounts WHERE id=$1`,
      [wallet.id],
    );
    const ledgerAccountId = rows[0]!.ledger_account_id;
    // A dedicated funding account per customer: `beforeEach` truncates every table, so no seeded
    // settlement account can be relied on here.
    const funding = await ledger.createAccount({
      code: `A12FUND-${randomUUID().slice(0, 12).toUpperCase()}`,
      name: 'Arena 12 outbound funding',
      accountType: LedgerAccountType.ASSET,
      normalBalance: LedgerNormalBalance.DEBIT,
      currency: 'NGN',
      accountingUnit: 'CUSTOMER_FUNDS',
      allowNegativeBalance: true,
    });
    await dataSource.transaction((manager) =>
      ledger.postJournalInTransaction(manager, {
        idempotencyKey: `a12-outbound-fund-${randomUUID()}`,
        currency: 'NGN',
        accountingUnit: 'CUSTOMER_FUNDS',
        reference: 'A12OUTBOUND',
        lines: [
          { accountId: funding.id, direction: LedgerEntryDirection.DEBIT, amountMinor },
          { accountId: ledgerAccountId, direction: LedgerEntryDirection.CREDIT, amountMinor },
        ],
      }),
    );
    await dataSource.query(
      `INSERT INTO customer_authentication_credentials(id,customer_id,password_hash,hash_algorithm,password_version,status,mobile_otp_required)
       VALUES($1,$2,$3,'PBKDF2',1,'ACTIVE',false)`,
      [randomUUID(), customerId, hashPassword('password-123')],
    );
    await pins.setTransactionPin(customerId, {
      pinHash: hashPassword('1234'),
      hashAlgorithm: 'PBKDF2',
      pinVersion: 1,
      actor: customerId,
    } as never);
    const authentication = await moduleRef.get(AuthenticationExecutionService).authenticate({
      customerId,
      password: 'password-123',
      actor: customerId,
    } as never);
    const session = await sessions.issue({ authentication, actor: customerId } as never);
    const beneficiary = await beneficiaries.createBeneficiary(customerId, {
      type: CustomerBeneficiaryType['BANK_ACCOUNT'],
      displayName: 'Arena 12 synthetic beneficiary',
      reference: `a12-outbound-${randomUUID()}`,
      destinationIdentifier: '1234567890',
      destinationInstitution: 'A12BANK',
      actor: customerId,
    } as never);
    await beneficiaries.verifyBeneficiary(customerId, beneficiary.id, {
      verifiedBy: 'arena12-outbound-limits',
      verificationMethod: 'controlled-test',
    } as never);
    await beneficiaries.updateBeneficiary(customerId, beneficiary.id, {
      status: CustomerBeneficiaryStatus['ACTIVE'],
      actor: customerId,
    } as never);
    return {
      customerId,
      walletId: wallet.id,
      ledgerAccountId,
      token: session.accessToken,
      beneficiaryId: beneficiary.id,
    };
  }

  /** Assign a CUSTOMER profile with the given rules (empty array = a profile with no rule). */
  async function assignProfile(
    customerId: string,
    rules: Array<{ product: string; direction: string; dimension: string; value: string }>,
  ): Promise<string> {
    const profileCode = `A12O_${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
    await dataSource.query(
      `INSERT INTO limit_profiles(code,name,kind,status,enabled,configuration_status,created_by)
       VALUES($1,'Arena 12 outbound profile','CUSTOMER','ACTIVE',true,'CONFIGURED','arena12')`,
      [profileCode],
    );
    await dataSource.query(
      `INSERT INTO limit_assignments(id,limit_profile_code,subject_type,subject_id,effective_from,is_active,created_by)
       VALUES($1,$2,'CUSTOMER',$3,clock_timestamp()-interval '1 day',true,'arena12')`,
      [randomUUID(), profileCode, customerId],
    );
    for (const rule of rules) {
      await dataSource.query(
        `INSERT INTO limit_rules(id,limit_profile_code,product,direction,currency,dimension,limit_value_minor,effective_from,is_active,created_by)
         VALUES($1,$2,$3,$4,'NGN',$5,$6,clock_timestamp()-interval '1 day',true,'arena12')`,
        [randomUUID(), profileCode, rule.product, rule.direction, rule.dimension, rule.value],
      );
    }
    return profileCode;
  }

  /**
   * Everything a refusal must leave untouched. Counts are global on purpose: a refusal that wrote a
   * journal or a commitment anywhere would be a real defect, not just an accounting nicety.
   */
  async function snapshot(customer: Customer): Promise<Record<string, string>> {
    const q = (sql: string, params: unknown[] = []) =>
      dataSource.query<Array<Record<string, unknown>>>(sql, params);
    const balance = async (ledgerAccountId: string) =>
      String(
        (
          await q(
            `SELECT coalesce(sum(CASE direction WHEN 'CREDIT' THEN amount_minor ELSE -amount_minor END),0)::text AS b
               FROM ledger_lines WHERE ledger_account_id=$1`,
            [ledgerAccountId],
          )
        )[0]!.b,
      );
    return {
      customerBalance: await balance(customer.ledgerAccountId),
      journals: String((await q(`SELECT count(*)::int AS n FROM ledger_journals`))[0]!.n),
      ledgerLines: String((await q(`SELECT count(*)::int AS n FROM ledger_lines`))[0]!.n),
      commitments: String((await q(`SELECT count(*)::int AS n FROM financial_commitments`))[0]!.n),
      transfers: String((await q(`SELECT count(*)::int AS n FROM transfers`))[0]!.n),
      limitUsages: String(
        (
          await q(`SELECT count(*)::int AS n FROM limit_usages WHERE principal_id=$1`, [
            customer.customerId,
          ])
        )[0]!.n,
      ),
      limitReservations: String(
        (
          await q(`SELECT count(*)::int AS n FROM limit_reservations WHERE principal_id=$1`, [
            customer.customerId,
          ])
        )[0]!.n,
      ),
      usedAmount: String(
        (
          await q(
            `SELECT coalesce(sum(used_amount_minor),0)::text AS n FROM limit_usages WHERE principal_id=$1`,
            [customer.customerId],
          )
        )[0]!.n,
      ),
      reservedAmount: String(
        (
          await q(
            `SELECT coalesce(sum(reserved_amount_minor),0)::text AS n FROM limit_usages WHERE principal_id=$1`,
            [customer.customerId],
          )
        )[0]!.n,
      ),
    };
  }

  async function attemptWalletToBank(
    customer: Customer,
    amountMinor: string,
  ): Promise<{ ok: boolean; status?: number; code?: string; message?: string }> {
    try {
      await commitments.initiate({
        token: customer.token,
        pin: '1234',
        walletAccountId: customer.walletId,
        amountMinor,
        currency: 'NGN',
        beneficiaryId: customer.beneficiaryId,
        idempotencyKey: `a12-wtb-${randomUUID()}`,
      });
      return { ok: true };
    } catch (error) {
      const response = (error as { getResponse?: () => Record<string, unknown> }).getResponse?.();
      return {
        ok: false,
        status: (error as { getStatus?: () => number }).getStatus?.(),
        code: (response?.['code'] ?? response?.['error']) as string | undefined,
        message: describeError(error, response),
      };
    }
  }

  async function attemptWalletTransfer(
    customer: Customer,
    destinationWalletId: string,
    amountMinor: string,
  ): Promise<{ ok: boolean; status?: number; code?: string; message?: string }> {
    try {
      await transfers.createTransfer({
        ownership: {
          kind: 'CUSTOMER',
          principalId: customer.customerId,
          principalType: 'CUSTOMER',
        },
        sourceWalletId: customer.walletId,
        destinationWalletId,
        amountMinor,
        currency: 'NGN',
        idempotencyKey: `a12-transfer-${randomUUID()}`,
      } as never);
      return { ok: true };
    } catch (error) {
      const response = (error as { getResponse?: () => Record<string, unknown> }).getResponse?.();
      return {
        ok: false,
        status: (error as { getStatus?: () => number }).getStatus?.(),
        code: (response?.['code'] ?? response?.['error']) as string | undefined,
        message: describeError(error, response),
      };
    }
  }

  // ─────────────────────────────── Wallet → Bank ───────────────────────────────

  it('Wallet→Bank: a customer with NO profile is refused before any financial write', async () => {
    const customer = await makeCustomer();
    const before = await snapshot(customer);
    const result = await attemptWalletToBank(customer, '700');
    expect(result.ok).toBe(false);
    expect(result.status).toBe(503);
    expect(result.code).toBe('LIMIT_PROFILE_MISSING');
    expect(await snapshot(customer)).toEqual(before);
  }, 120000);

  it('Wallet→Bank: an assigned profile with NO matching rule is refused before any financial write', async () => {
    const customer = await makeCustomer();
    await assignProfile(customer.customerId, [
      // A real rule, for a product this operation is not.
      {
        product: 'WALLET_TRANSFER',
        direction: 'OUTGOING',
        dimension: 'DAILY_AMOUNT',
        value: '500000',
      },
    ]);
    const before = await snapshot(customer);
    const result = await attemptWalletToBank(customer, '700');
    expect(result.ok).toBe(false);
    expect(result.status).toBe(503);
    expect(result.code).toBe('LIMIT_PROFILE_MISSING');
    // The two causes share the code on purpose; the message keeps them distinguishable in support.
    expect(result.message).toMatch(/No applicable limit rule/i);
    expect(await snapshot(customer)).toEqual(before);
  }, 120000);

  it('Wallet→Bank: an amount within the covering limit is admitted and reserves its usage', async () => {
    const customer = await makeCustomer();
    await assignProfile(customer.customerId, [
      {
        product: 'WALLET_TO_BANK',
        direction: 'OUTGOING',
        dimension: 'DAILY_AMOUNT',
        value: '1000',
      },
    ]);
    const result = await attemptWalletToBank(customer, '700');
    expect({ ...result }).toEqual({ ok: true });
    const usages = await dataSource.query<
      Array<{ dimension: string; reserved_amount_minor: string }>
    >(
      `SELECT dimension, reserved_amount_minor::text AS reserved_amount_minor
         FROM limit_usages WHERE principal_id=$1 AND product='WALLET_TO_BANK'`,
      [customer.customerId],
    );
    expect(usages).toHaveLength(1);
    expect(usages[0]!.dimension).toBe('DAILY_AMOUNT');
    expect(usages[0]!.reserved_amount_minor).toBe('700');
    const reservations = await dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM limit_reservations WHERE principal_id=$1 AND product='WALLET_TO_BANK'`,
      [customer.customerId],
    );
    expect(reservations).toHaveLength(1);
    const commitmentsRows = await dataSource.query<Array<{ state: string }>>(
      `SELECT state FROM financial_commitments`,
    );
    expect(commitmentsRows).toHaveLength(1);
  }, 120000);

  it('Wallet→Bank: an amount above the covering limit is refused and every counter is unchanged', async () => {
    const customer = await makeCustomer();
    await assignProfile(customer.customerId, [
      {
        product: 'WALLET_TO_BANK',
        direction: 'OUTGOING',
        dimension: 'MAX_AMOUNT_PER_TX',
        value: '100',
      },
    ]);
    const before = await snapshot(customer);
    const result = await attemptWalletToBank(customer, '700');
    expect(result.ok).toBe(false);
    expect(result.status).toBe(422);
    expect(result.code).toBe('LIMIT_MAX_AMOUNT_EXCEEDED');
    expect(await snapshot(customer)).toEqual(before);
  }, 120000);

  it('Wallet→Bank: a refused cumulative breach leaves used and reserved exactly as they were', async () => {
    const customer = await makeCustomer('100000');
    await assignProfile(customer.customerId, [
      {
        product: 'WALLET_TO_BANK',
        direction: 'OUTGOING',
        dimension: 'DAILY_AMOUNT',
        value: '1000',
      },
    ]);
    expect((await attemptWalletToBank(customer, '400')).ok).toBe(true);
    const afterFirst = await snapshot(customer);
    expect(afterFirst.reservedAmount).toBe('400');

    const refused = await attemptWalletToBank(customer, '700');
    expect(refused.ok).toBe(false);
    expect(refused.code).toBe('LIMIT_DAILY_AMOUNT_EXCEEDED');
    const afterRefusal = await snapshot(customer);
    expect(afterRefusal).toEqual({
      ...afterFirst,
      // The one permitted difference: a commitment row is not created, and nothing else moves.
      commitments: afterFirst.commitments,
    });
    expect(afterRefusal.usedAmount).toBe('0');
    expect(afterRefusal.reservedAmount).toBe('400');
  }, 120000);

  it('rollout gate OFF: the same two missing-configuration states still ADMIT (production unchanged)', async () => {
    process.env.CUSTOMER_OUTBOUND_LIMITS_REQUIRED = 'false';
    // The gate is read from ConfigService, which parsed the environment at AppModule import time;
    // rebind it for this test so the OFF posture is genuinely exercised rather than assumed.
    const offConfig = configWith({ tierEnforced: false, outboundRequired: false });
    const gateOff = new FinancialCommitmentService(
      dataSource,
      sessions,
      pins,
      moduleRef.get(PasswordHashVerificationService),
      moduleRef.get(WalletFinancialBoundaryService),
      enforcement,
      moduleRef.get(WithdrawalService),
      moduleRef.get(ExternalOperationService),
      ledger,
      moduleRef.get(FinancialCommitmentRepository),
      {
        authorize: () =>
          Promise.resolve({
            outcome: 'AUTHORIZED',
            providerKey: 'NONBANK',
            environment: 'sandbox',
          }),
      },
      moduleRef.get(BankingCommitmentBridgeService),
      moduleRef.get(BankingFeeBindingService),
      moduleRef.get(CommercialAccountingService),
      moduleRef.get(AgentTransactionAuthorizationService),
      moduleRef.get(OutboxService),
      offConfig,
    );
    const attemptGateOff = async (customer: Customer, amountMinor: string) => {
      try {
        await gateOff.initiate({
          token: customer.token,
          pin: '1234',
          walletAccountId: customer.walletId,
          amountMinor,
          currency: 'NGN',
          beneficiaryId: customer.beneficiaryId,
          idempotencyKey: `a12-wtb-off-${randomUUID()}`,
        });
        return { ok: true };
      } catch (error) {
        const response = (error as { getResponse?: () => Record<string, unknown> }).getResponse?.();
        return {
          ok: false,
          status: (error as { getStatus?: () => number }).getStatus?.(),
          code: (response?.['code'] ?? response?.['error']) as string | undefined,
          message: describeError(error, response),
        };
      }
    };
    const noProfile = await makeCustomer();
    expect({ ...(await attemptGateOff(noProfile, '700')) }).toEqual({ ok: true });

    const noRule = await makeCustomer();
    await assignProfile(noRule.customerId, [
      {
        product: 'WALLET_TRANSFER',
        direction: 'OUTGOING',
        dimension: 'DAILY_AMOUNT',
        value: '500000',
      },
    ]);
    expect({ ...(await attemptGateOff(noRule, '700')) }).toEqual({ ok: true });
  }, 120000);

  // ─────────────────────────────── Wallet Transfer ───────────────────────────────

  it('Wallet Transfer: a customer with NO profile is refused before any financial write', async () => {
    const customer = await makeCustomer();
    const other = await makeCustomer();
    const before = await snapshot(customer);
    const destinationBefore = await snapshot(other);
    const result = await attemptWalletTransfer(customer, other.walletId, '700');
    expect(result.ok).toBe(false);
    expect(result.status).toBe(503);
    expect(result.code).toBe('LIMIT_PROFILE_MISSING');
    expect(await snapshot(customer)).toEqual(before);
    expect((await snapshot(other)).customerBalance).toBe(destinationBefore.customerBalance);
  }, 120000);

  it('Wallet Transfer: an assigned profile with NO matching rule is refused before any financial write', async () => {
    const customer = await makeCustomer();
    const other = await makeCustomer();
    await assignProfile(customer.customerId, [
      {
        product: 'WALLET_TO_BANK',
        direction: 'OUTGOING',
        dimension: 'DAILY_AMOUNT',
        value: '500000',
      },
    ]);
    const before = await snapshot(customer);
    const result = await attemptWalletTransfer(customer, other.walletId, '700');
    expect(result.ok).toBe(false);
    expect(result.status).toBe(503);
    expect(result.code).toBe('LIMIT_PROFILE_MISSING');
    expect(await snapshot(customer)).toEqual(before);
  }, 120000);

  it('Wallet Transfer: an amount within the covering limit is admitted and reserves its usage', async () => {
    const customer = await makeCustomer();
    const other = await makeCustomer();
    await assignProfile(customer.customerId, [
      {
        product: 'WALLET_TRANSFER',
        direction: 'OUTGOING',
        dimension: 'DAILY_AMOUNT',
        value: '1000',
      },
    ]);
    const result = await attemptWalletTransfer(customer, other.walletId, '700');
    expect(result.ok).toBe(true);
    const usages = await dataSource.query<
      Array<{ reserved_amount_minor: string; used_amount_minor: string }>
    >(
      `SELECT reserved_amount_minor::text AS reserved_amount_minor, used_amount_minor::text AS used_amount_minor
         FROM limit_usages WHERE principal_id=$1 AND product='WALLET_TRANSFER'`,
      [customer.customerId],
    );
    expect(usages).toHaveLength(1);
    // A COMPLETED transfer commits its reservation: the allowance is consumed, not still held.
    expect(usages[0]!.used_amount_minor).toBe('700');
    expect(usages[0]!.reserved_amount_minor).toBe('0');
    const reservations = await dataSource.query<Array<{ status: string }>>(
      `SELECT status FROM limit_reservations WHERE principal_id=$1 AND product='WALLET_TRANSFER'`,
      [customer.customerId],
    );
    expect(reservations.map((r) => r.status)).toEqual(['COMMITTED']);
  }, 120000);

  it('Wallet Transfer: an amount above the covering limit is refused and every counter is unchanged', async () => {
    const customer = await makeCustomer();
    const other = await makeCustomer();
    await assignProfile(customer.customerId, [
      {
        product: 'WALLET_TRANSFER',
        direction: 'OUTGOING',
        dimension: 'MAX_AMOUNT_PER_TX',
        value: '100',
      },
    ]);
    const before = await snapshot(customer);
    const destinationBefore = await snapshot(other);
    const result = await attemptWalletTransfer(customer, other.walletId, '700');
    expect(result.ok).toBe(false);
    expect(result.status).toBe(422);
    expect(result.code).toBe('LIMIT_MAX_AMOUNT_EXCEEDED');
    const after = await snapshot(customer);
    // Pre-existing transfer semantics: a refused transfer persists ONE non-monetary FAILED row so
    // the customer can see why. Everything that carries money, admission or allowance is untouched.
    expect(Number(after.transfers) - Number(before.transfers)).toBe(1);
    expect({ ...after, transfers: before.transfers }).toEqual(before);
    expect((await snapshot(other)).customerBalance).toBe(destinationBefore.customerBalance);
    const failed = await dataSource.query<Array<{ status: string; journal_id: string | null }>>(
      `SELECT status, journal_id FROM transfers`,
    );
    expect(failed).toHaveLength(1);
    expect(failed[0]!.status).toBe('FAILED');
    expect(failed[0]!.journal_id).toBeNull();
  }, 120000);

  // ─────────────────── preview versus admission (both switch states) ───────────────────
  //
  // The effective-configuration preview and admission are two evaluators over the same selected
  // rules: the preview projects with `limit-catalog/outbound-limit-decision.ts`, admission evaluates
  // inside `LimitEnforcementService`. These tests are what keep them in agreement, for BOTH covered
  // admission paths and in BOTH states of `CUSTOMER_OUTBOUND_LIMITS_REQUIRED`.

  const previewOperator = {
    type: 'OPERATOR',
    principalId: randomUUID(),
    roles: ['SUPER_ADMIN'],
    scopes: [
      'limit.view',
      'fee_rule.view',
      'commission_rule.view',
      'reward_rule.view',
      'product.view',
      'institution.view',
      'customer.view',
      'kyc.view',
    ],
    customerAccess: 'ANY',
  } as unknown as AuthorizationPrincipal;

  let requirementSpy: jest.SpyInstance | null = null;

  afterEach(() => {
    requirementSpy?.mockRestore();
    requirementSpy = null;
  });

  /**
   * Set `CUSTOMER_OUTBOUND_LIMITS_REQUIRED` for every service that reads it at call time — the
   * preview and the two admission services — exactly as a deployment would. `ConfigService` is the
   * configuration boundary all three read, so overriding this one key switches them together.
   */
  function setOutboundRequirement(active: boolean): void {
    const config = moduleRef.get(ConfigService);
    const real: (key: string, options?: unknown) => unknown = config.get.bind(config) as never;
    requirementSpy = jest
      .spyOn(config, 'get')
      .mockImplementation(((key: string, options?: unknown): unknown =>
        key === 'CUSTOMER_OUTBOUND_LIMITS_REQUIRED' ? active : real(key, options)) as never);
  }

  /** The preview's limits section for a customer-initiated outbound payment. Read-only. */
  async function previewLimits(
    productCode: 'WALLET_TO_BANK' | 'WALLET_TRANSFER',
    customer: Customer,
    amountMinor?: string,
  ): Promise<{ status: string; decision: Record<string, unknown> }> {
    const body = await previews.preview(previewOperator, {
      productCode,
      currency: 'NGN',
      principalType: 'CUSTOMER',
      principalId: customer.customerId,
      direction: 'OUTGOING',
      ...(amountMinor === undefined ? {} : { amountMinor }),
    });
    return body.limits as never;
  }

  /** Everything that carries money must be identical; a refused Wallet Transfer keeps one FAILED row. */
  function moneyUnchanged(before: Record<string, string>, after: Record<string, string>): boolean {
    return JSON.stringify({ ...after, transfers: before.transfers }) === JSON.stringify(before);
  }

  async function assertPreviewMatchesAdmission(
    productCode: 'WALLET_TO_BANK' | 'WALLET_TRANSFER',
    requirementActive: boolean,
  ): Promise<void> {
    setOutboundRequirement(requirementActive);
    // `beforeEach` truncates every table; the preview resolves against the product catalogue.
    await moduleRef.get(ProductCatalogSeedService).reseed();
    const otherProduct = productCode === 'WALLET_TO_BANK' ? 'WALLET_TRANSFER' : 'WALLET_TO_BANK';
    const attempt = (customer: Customer, other: Customer, amountMinor: string) =>
      productCode === 'WALLET_TO_BANK'
        ? attemptWalletToBank(customer, amountMinor)
        : attemptWalletTransfer(customer, other.walletId, amountMinor);
    const refusal = { ok: false, status: 503, code: 'LIMIT_PROFILE_MISSING' };

    // (1) no profile at all
    const a = await makeCustomer();
    const aOther = await makeCustomer();
    const aBefore = await snapshot(a);
    const aPreview = await previewLimits(productCode, a, '700');
    expect(await snapshot(a)).toEqual(aBefore); // the preview itself wrote nothing
    const aAdmission = await attempt(a, aOther, '700');
    expect(aPreview.decision).toMatchObject({
      outcome: 'MISSING_PROFILE',
      code: requirementActive ? 'LIMIT_PROFILE_MISSING' : null,
      requirementActive,
    });
    if (requirementActive) {
      expect(aPreview.decision.note).toMatch(/would be refused/i);
      expect(aAdmission).toMatchObject(refusal);
      expect(moneyUnchanged(aBefore, await snapshot(a))).toBe(true);
    } else {
      expect(aPreview.decision.note).toMatch(/does not trigger it/);
      expect(aPreview.decision.note).not.toMatch(/would be refused/i);
      expect(aAdmission).toEqual({ ok: true });
    }

    // (2) a profile whose only rule governs another product
    const b = await makeCustomer();
    const bOther = await makeCustomer();
    await assignProfile(b.customerId, [
      { product: otherProduct, direction: 'OUTGOING', dimension: 'DAILY_AMOUNT', value: '500000' },
    ]);
    const bBefore = await snapshot(b);
    const bPreview = await previewLimits(productCode, b, '700');
    expect(await snapshot(b)).toEqual(bBefore);
    const bAdmission = await attempt(b, bOther, '700');
    expect(bPreview.decision).toMatchObject({
      outcome: 'MISSING_RULE',
      code: requirementActive ? 'LIMIT_PROFILE_MISSING' : null,
      requirementActive,
    });
    if (requirementActive) {
      expect(bAdmission).toMatchObject(refusal);
      expect(moneyUnchanged(bBefore, await snapshot(b))).toBe(true);
    } else {
      expect(bAdmission).toEqual({ ok: true });
    }

    // (3) inside a windowed limit, then (4) a cumulative breach of the same limit
    const c = await makeCustomer('100000');
    const cOther = await makeCustomer();
    await assignProfile(c.customerId, [
      { product: productCode, direction: 'OUTGOING', dimension: 'DAILY_AMOUNT', value: '1000' },
    ]);
    const cPreview = await previewLimits(productCode, c, '700');
    const cAdmission = await attempt(c, cOther, '700');
    expect(cPreview.decision.outcome).toBe('WITHIN_LIMIT');
    expect(cAdmission).toEqual({ ok: true });

    const cAfterFirst = await snapshot(c);
    const dPreview = await previewLimits(productCode, c, '700');
    const dAdmission = await attempt(c, cOther, '700');
    expect(dPreview.decision).toMatchObject({
      outcome: 'WOULD_REFUSE',
      code: 'LIMIT_DAILY_AMOUNT_EXCEEDED',
      dimension: 'DAILY_AMOUNT',
      limitMinor: '1000',
      observedMinor: '1400',
    });
    expect(dAdmission).toMatchObject({
      ok: false,
      status: 422,
      code: 'LIMIT_DAILY_AMOUNT_EXCEEDED',
    });
    expect(moneyUnchanged(cAfterFirst, await snapshot(c))).toBe(true);

    // (5) a per-transaction ceiling: enforced in BOTH switch states
    const e = await makeCustomer();
    const eOther = await makeCustomer();
    await assignProfile(e.customerId, [
      { product: productCode, direction: 'OUTGOING', dimension: 'MAX_AMOUNT_PER_TX', value: '100' },
    ]);
    const eBefore = await snapshot(e);
    const ePreview = await previewLimits(productCode, e, '700');
    const eAdmission = await attempt(e, eOther, '700');
    expect(ePreview.decision).toMatchObject({
      outcome: 'WOULD_REFUSE',
      code: 'LIMIT_MAX_AMOUNT_EXCEEDED',
      limitMinor: '100',
      observedMinor: '700',
    });
    expect(eAdmission).toMatchObject({ ok: false, status: 422, code: 'LIMIT_MAX_AMOUNT_EXCEEDED' });
    expect(moneyUnchanged(eBefore, await snapshot(e))).toBe(true);

    // (6) no amount supplied: never an implied pass, in either state
    const f = await makeCustomer();
    await assignProfile(f.customerId, [
      { product: productCode, direction: 'OUTGOING', dimension: 'DAILY_AMOUNT', value: '1000' },
    ]);
    const fBefore = await snapshot(f);
    const fPreview = await previewLimits(productCode, f);
    expect(fPreview.decision).toMatchObject({ outcome: 'NOT_EVALUATED', code: null });
    expect(await snapshot(f)).toEqual(fBefore);
  }

  it('preview versus admission — Wallet→Bank, configuration requirement ON', async () => {
    await assertPreviewMatchesAdmission('WALLET_TO_BANK', true);
  }, 300000);

  it('preview versus admission — Wallet→Bank, configuration requirement OFF', async () => {
    await assertPreviewMatchesAdmission('WALLET_TO_BANK', false);
  }, 300000);

  it('preview versus admission — Wallet Transfer, configuration requirement ON', async () => {
    await assertPreviewMatchesAdmission('WALLET_TRANSFER', true);
  }, 300000);

  it('preview versus admission — Wallet Transfer, configuration requirement OFF', async () => {
    await assertPreviewMatchesAdmission('WALLET_TRANSFER', false);
  }, 300000);

  // ─────────────────────── enforced KYC-tier admission ───────────────────────

  /**
   * The enforced-tier proof.
   *
   * `TransferService` asks for tier admission on every CUSTOMER leg, so once
   * `KYC_TIER_LIMIT_ENFORCEMENT_ENABLED` is on the tier path is not optional: the customer must be
   * financially eligible under a governed KYC policy AND the wallet must genuinely belong to an
   * institution that has an APPROVED tier policy. That is the exact state a real customer is in, so
   * the fixture builds it honestly instead of stubbing it:
   *
   *   - a governed `kyc_tier_policy_head` (`seedGovernedTierPolicy`), as production has;
   *   - real identity evidence + a current ASSESSMENT for the customer (`createEligibleCustomer`);
   *   - an APPROVED institution, wallet attributed to it through the governed column;
   *   - an institution KYC limit policy proposed and approved through
   *     `InstitutionKycLimitPolicyService` (maker `kyc.policy.propose`, checker `kyc.policy.approve`).
   *
   * With those in place the two missing-configuration outcomes must stay distinguishable:
   *   (a) tier policy maps the tier to a profile that has NO rule for the direction;
   *   (b) no profile resolves at all.
   * Both refuse with `LIMIT_PROFILE_MISSING` (503), and — the point of this suite — both refuse
   * BEFORE any ledger, commitment or counter write.
   */
  describe('enforced KYC-tier path (institution-attributed disposable wallet)', () => {
    const TIER_PROFILE = 'A12_TIER_CAP';
    const coveringProfile = 'A12_TIER_COVERING';
    let institutionId: string;

    const fixtureMaker = {
      type: 'PRIVILEGED',
      principalId: 'a12-tier-maker',
      sessionId: randomUUID(),
      roles: ['SUPER_ADMIN'],
      scopes: ['kyc.policy.propose', 'kyc.provider.propose'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    } as unknown as AuthorizationPrincipal;
    const fixtureChecker = {
      type: 'OPERATOR',
      principalId: 'a12-tier-checker',
      sessionId: randomUUID(),
      roles: ['COMPLIANCE'],
      scopes: ['kyc.policy.approve', 'kyc.provider.approve'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    } as unknown as AuthorizationPrincipal;

    async function createInstitution(): Promise<string> {
      const id = randomUUID();
      await dataSource.query(
        `ALTER TABLE financial_institutions DISABLE TRIGGER financial_institution_guard`,
      );
      try {
        await dataSource.query(
          `INSERT INTO financial_institutions
             (id, reference, code, legal_name, institution_type, status, created_by, operational_approved_at, operational_approved_by)
           VALUES ($1,$2,$3,'Arena 12 tier institution','COMMERCIAL_BANK','APPROVED','arena12',now(),'arena12')`,
          [id, `a12-${id.slice(0, 8)}`, `A12${id.slice(0, 6).toUpperCase()}`],
        );
      } finally {
        await dataSource.query(
          `ALTER TABLE financial_institutions ENABLE TRIGGER financial_institution_guard`,
        );
      }
      return id;
    }

    /**
     * A wallet that GENUINELY belongs to the institution. Both attribution guards are cleared for
     * this disposable database only, exactly as `tier1-runtime-ceiling.integration.spec.ts` does;
     * the guards' own enforcement is proven by the attribution suites.
     */
    async function provisionAttributedWallet(label: string, ownerInstitutionId: string) {
      const account = await ledger.createAccount({
        code: `A12WLT-${randomUUID().slice(0, 12).toUpperCase()}`,
        name: `Arena 12 ${label} wallet`,
        accountType: LedgerAccountType.LIABILITY,
        normalBalance: LedgerNormalBalance.CREDIT,
        currency: 'NGN',
        accountingUnit: 'CUSTOMER_FUNDS',
      });
      const participant = await seedTransferParticipant(dataSource, label, account.id);
      await dataSource
        .query(
          `ALTER TABLE wallet_accounts DROP CONSTRAINT IF EXISTS chk_wallet_accounts_institution_pair`,
        )
        .catch(() => undefined);
      await dataSource
        .query(
          `ALTER TABLE wallet_accounts DROP CONSTRAINT IF EXISTS fk_wallet_accounts_institution_attribution`,
        )
        .catch(() => undefined);
      await dataSource
        .query(`ALTER TABLE wallet_accounts DISABLE TRIGGER wallet_institution_attribution_guard`)
        .catch(() => undefined);
      await dataSource
        .query(`ALTER TABLE ledger_accounts DISABLE TRIGGER ledger_account_institution_guard`)
        .catch(() => undefined);
      try {
        await dataSource.query(
          `UPDATE wallet_accounts
              SET institution_id=$2, owner_class='CUSTOMER', institution_attribution_id=NULL
            WHERE id=$1`,
          [participant.walletAccountId, ownerInstitutionId],
        );
        await dataSource.query(
          `UPDATE ledger_accounts SET institution_id=$2, institutional_scope='INSTITUTION' WHERE id=$1`,
          [account.id, ownerInstitutionId],
        );
      } finally {
        await dataSource
          .query(`ALTER TABLE wallet_accounts ENABLE TRIGGER wallet_institution_attribution_guard`)
          .catch(() => undefined);
        await dataSource
          .query(`ALTER TABLE ledger_accounts ENABLE TRIGGER ledger_account_institution_guard`)
          .catch(() => undefined);
      }
      return participant;
    }

    /** Give an existing customer the trusted evidence the eligibility gate reads. */
    async function makeEligible(customerId: string): Promise<void> {
      await makeCustomerFinanciallyEligible(dataSource, customerId, evidence, {
        level: 'LEVEL_1',
      });
    }

    async function seedLimitProfile(profileCode: string, withRule: boolean): Promise<void> {
      await dataSource.query(
        `INSERT INTO limit_profiles(code,name,kind,status,enabled,configuration_status,created_by)
         VALUES($1,'Arena 12 tier profile','UNIVERSAL','ACTIVE',true,'CONFIGURED','arena12')
         ON CONFLICT (code) DO UPDATE SET status='ACTIVE', enabled=true`,
        [profileCode],
      );
      if (withRule) {
        await dataSource.query(
          `INSERT INTO limit_rules(id,limit_profile_code,product,direction,currency,dimension,limit_value_minor,effective_from,is_active,created_by)
           VALUES($1,$2,'WALLET_TRANSFER','BOTH','NGN','MAX_AMOUNT_PER_TX',1000,'2000-01-01T00:00:00.000Z',true,'arena12')`,
          [randomUUID(), profileCode],
        );
      } else {
        // A WALLET_TRANSFER rule that only covers INCOMING: the profile is approvable (governance
        // digests rules by product/currency) but leaves this OUTGOING admission with no applicable
        // rule — the exact state an operator creates by authoring the wrong direction.
        await dataSource.query(
          `INSERT INTO limit_rules(id,limit_profile_code,product,direction,currency,dimension,limit_value_minor,effective_from,is_active,created_by)
           VALUES($1,$2,'WALLET_TRANSFER','INCOMING','NGN','MAX_AMOUNT_PER_TX',1000,'2000-01-01T00:00:00.000Z',true,'arena12')`,
          [randomUUID(), profileCode],
        );
      }
    }

    /**
     * Governance bound to the real schema and the real protected-authority triggers, with a
     * fixture authorization decision — the same construction `tier1-runtime-ceiling` uses, so
     * maker/checker semantics and the immutable version tables are genuinely exercised while the
     * role-provisioning friction of a disposable database is avoided.
     */
    function tierGovernance(): InstitutionKycLimitPolicyService {
      return new InstitutionKycLimitPolicyService(
        dataSource,
        { authorize: () => Promise.resolve({ allowed: true }) } as unknown as AuthorizationService,
        new ProtectedAuthorityService(dataSource, dataSource),
        configWith({ tierEnforced: true, outboundRequired: true }),
      );
    }

    async function approveTierPolicy(targetInstitutionId: string, profileCode: string) {
      const governance = tierGovernance();
      const current = await governance.view(fixtureMaker, targetInstitutionId);
      const definition = {
        schemaVersion: 1,
        enabled: true,
        effectiveFrom: '2000-01-01T00:00:00.000Z',
        effectiveUntil: null,
        mappings: (['LEVEL_1', 'LEVEL_2', 'LEVEL_3'] as const).map((tier) => ({
          product: 'WALLET_TRANSFER',
          currency: 'NGN',
          serviceClass: null,
          tier,
          disposition: 'PROFILE' as const,
          profileCode,
        })),
      };
      const proposal = await governance.propose(fixtureMaker, {
        institutionId: targetInstitutionId,
        requestId: randomUUID(),
        expectedVersion: current.currentVersion,
        definition,
        reason: 'Arena 12: approved tier cap for the outbound limits proof',
      });
      await governance.decide(fixtureChecker, targetInstitutionId, proposal.id, true);
    }

    /**
     * A second engine bound to the SAME real dependencies but with tier enforcement ON, so the
     * engine-level assertions do not depend on how AppModule was booted in this process.
     */
    function enforcedEngine(): LimitEnforcementService {
      return new LimitEnforcementService(
        dataSource,
        moduleRef.get(LimitProfileResolverService),
        moduleRef.get(LimitUsageService),
        tierGovernance(),
        moduleRef.get(CustomerFinancialEligibilityService),
        configWith({ tierEnforced: true, outboundRequired: true }),
      );
    }

    beforeEach(async () => {
      await dataSource.query('DELETE FROM limit_usages');
      await dataSource.query('DELETE FROM limit_reservations');
      institutionId = await createInstitution();
      await seedLimitProfile(TIER_PROFILE, false);
      await seedLimitProfile(coveringProfile, true);
    }, 120000);

    it('refuses a tier profile with NO rule for the direction, before any financial write', async () => {
      await approveTierPolicy(institutionId, TIER_PROFILE);
      const participant = await provisionAttributedWallet('a12-tier', institutionId);
      await makeEligible(participant.customerId);

      const sums = async () =>
        (
          await dataSource.query<Array<{ usages: string; reservations: string; journals: string }>>(
            `SELECT (SELECT count(*) FROM limit_usages)::text AS usages,
                    (SELECT count(*) FROM limit_reservations)::text AS reservations,
                    (SELECT count(*) FROM ledger_journals)::text AS journals`,
          )
        )[0]!;
      const before = await sums();

      let refusal: unknown;
      try {
        await dataSource.transaction((manager) =>
          enforcedEngine().enforceWithManager(manager, {
            principalType: 'CUSTOMER',
            principalId: participant.customerId,
            product: 'WALLET_TRANSFER',
            direction: 'OUTGOING',
            channel: null,
            currency: 'NGN',
            amountMinor: '700',
            idempotencyKey: `a12-tier-${randomUUID()}`,
            requestHash: `a12-tier-${randomUUID()}`,
            walletLedgerAccountId: participant.ledgerAccountId,
            principalWalletCustomerId: participant.customerId,
            requireConfiguration: true,
            requireApplicableLimit: true,
            requireKycTierPolicy: true,
            institutionId,
            serviceClass: null,
          }),
        );
      } catch (error) {
        refusal = error;
      }
      expect(refusal).toBeDefined();
      const shape = refusal as {
        getStatus?: () => number;
        getResponse?: () => Record<string, unknown>;
        message: string;
      };
      expect(shape.getStatus?.()).toBe(503);
      expect(shape.message).toMatch(/approved tier profile has no rule|No applicable limit rule/i);
      expect(await sums()).toEqual(before);
    }, 180000);

    it('refuses when no profile resolves at all, and distinguishes it from the tier-rule refusal', async () => {
      // A second institution with an approved policy mapping to a profile that does not exist yet
      // would be a mapping error; instead use an institution with NO policy at all, which is the
      // real "not configured" state for a newly onboarded institution.
      const bareInstitution = await createInstitution();
      const participant = await provisionAttributedWallet('a12-tier-bare', bareInstitution);
      await makeEligible(participant.customerId);

      let refusal: unknown;
      try {
        await dataSource.transaction((manager) =>
          enforcedEngine().enforceWithManager(manager, {
            principalType: 'CUSTOMER',
            principalId: participant.customerId,
            product: 'WALLET_TRANSFER',
            direction: 'OUTGOING',
            channel: null,
            currency: 'NGN',
            amountMinor: '700',
            idempotencyKey: `a12-tier-bare-${randomUUID()}`,
            requestHash: `a12-tier-bare-${randomUUID()}`,
            walletLedgerAccountId: participant.ledgerAccountId,
            principalWalletCustomerId: participant.customerId,
            requireConfiguration: true,
            requireApplicableLimit: true,
            requireKycTierPolicy: true,
            institutionId: bareInstitution,
            serviceClass: null,
          }),
        );
      } catch (error) {
        refusal = error;
      }
      expect(refusal).toBeDefined();
      const shape = refusal as {
        getStatus?: () => number;
        getResponse?: () => Record<string, unknown>;
        message: string;
      };
      expect(shape.getStatus?.()).toBe(503);
      expect(shape.message).toMatch(/tier-limit policy is not configured or effective/i);
      // Distinguishable from the tier-rule refusal above: an unconfigured institution is a
      // different operational problem from a policy that maps to an incomplete profile.
      expect(String(shape.message)).not.toMatch(/approved tier profile has no rule/i);
    }, 180000);

    it('admits through the approved tier profile when it covers the direction', async () => {
      await approveTierPolicy(institutionId, coveringProfile);
      const participant = await provisionAttributedWallet('a12-tier-ok', institutionId);
      await makeEligible(participant.customerId);

      const result = await dataSource.transaction((manager) =>
        enforcedEngine().enforceWithManager(manager, {
          principalType: 'CUSTOMER',
          principalId: participant.customerId,
          product: 'WALLET_TRANSFER',
          direction: 'OUTGOING',
          channel: null,
          currency: 'NGN',
          amountMinor: '700',
          idempotencyKey: `a12-tier-ok-${randomUUID()}`,
          requestHash: `a12-tier-ok-${randomUUID()}`,
          walletLedgerAccountId: participant.ledgerAccountId,
          principalWalletCustomerId: participant.customerId,
          requireConfiguration: true,
          requireApplicableLimit: true,
          requireKycTierPolicy: true,
          institutionId,
          serviceClass: null,
        }),
      );
      expect(result.allowed).toBe(true);
      expect(result.limitProfileCode).toBe(coveringProfile);
      expect(result.customerKycTier).toBe('LEVEL_1');
    }, 180000);

    it('refuses an amount above the approved tier cap, leaving counters untouched', async () => {
      await approveTierPolicy(institutionId, coveringProfile);
      const participant = await provisionAttributedWallet('a12-tier-over', institutionId);
      await makeEligible(participant.customerId);

      let refusal: unknown;
      try {
        await dataSource.transaction((manager) =>
          enforcedEngine().enforceWithManager(manager, {
            principalType: 'CUSTOMER',
            principalId: participant.customerId,
            product: 'WALLET_TRANSFER',
            direction: 'OUTGOING',
            channel: null,
            currency: 'NGN',
            amountMinor: '5000',
            idempotencyKey: `a12-tier-over-${randomUUID()}`,
            requestHash: `a12-tier-over-${randomUUID()}`,
            walletLedgerAccountId: participant.ledgerAccountId,
            principalWalletCustomerId: participant.customerId,
            requireConfiguration: true,
            requireApplicableLimit: true,
            requireKycTierPolicy: true,
            institutionId,
            serviceClass: null,
          }),
        );
      } catch (error) {
        refusal = error;
      }
      const shape = refusal as {
        getStatus?: () => number;
        getResponse?: () => Record<string, unknown>;
      };
      expect(shape.getStatus?.()).toBe(422);
      expect((shape.getResponse?.() ?? {})['error']).toBe('LIMIT_MAX_AMOUNT_EXCEEDED');
      const after = await dataSource.query<Array<{ usages: string; reservations: string }>>(
        `SELECT (SELECT count(*) FROM limit_usages)::text AS usages,
                (SELECT count(*) FROM limit_reservations)::text AS reservations`,
      );
      expect(after[0]).toEqual({ usages: '0', reservations: '0' });
    }, 180000);
  });
});
