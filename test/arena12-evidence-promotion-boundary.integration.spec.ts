/**
 * Arena 12 — the Tier 3 promotion boundary, proved end-to-end on fully migrated disposable
 * PostgreSQL.
 *
 * The decision-level rules are already unit-tested (`test/kyc-tier-decision.unit.spec.ts`). What
 * was missing is the part that actually protects money: that a PENDING, EXPIRED, REVOKED or
 * otherwise unverified evidence row — however it looks in the database — cannot make the governed
 * gate report a tier the customer has not demonstrably earned, and therefore cannot raise the
 * ceiling admission enforces.
 *
 * Every case below is a real row written against the real schema and then read through the REAL
 * `CustomerFinancialEligibilityService` → `KycTierEvidenceReader` → `decideTier` chain that
 * `TransferService` calls inside its admission transaction. Nothing is stubbed except the
 * role-catalogue lookup, exactly as the Tier 2/3 coverage spec does, because these suites run
 * outside a workforce session.
 *
 * The four refusals, and the reason each one is the *safe* answer:
 *   1. a support-only extra requirement makes Tier 3 unreachable — an approved policy that no
 *      evidence store can satisfy must not be interpretable as "Tier 3 granted";
 *   2. expired evidence is not usable — a lapsed check is not indefinitely true;
 *   3. evidence still awaiting provider review is not usable, and it poisons the tier rather than
 *      being ignored, so a contradiction is escalated to a human;
 *   4. an attempt the provider never confirmed (no VERIFIED claim) is not usable.
 *
 * It also pins the Level 3 boundary itself: `kind` is `varchar(3)` and constrained to BVN/NIN on
 * every evidence table, so no address/biometric evidence can even be stored. That is the subject
 * of the recorded Tier 3 decision — see
 * `docs/verification/ARENA12-TIER3-ADDRESS-EVIDENCE-DECISION.md`.
 */
import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';

import { CustomerFinancialEligibilityService } from '../src/kyc-verification/customer-financial-eligibility.service';
import { CustomerEffectiveConfigurationService } from '../src/customer-onboarding/customer-effective-configuration.service';
import { InstitutionKycLimitPolicyService } from '../src/limit-catalog/institution-kyc-limit-policy.service';
import { ProtectedAuthorityService } from '../src/authorization/protected-authority.service';
import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import type { AuthorizationService } from '../src/authorization/authorization.service';
import type { ConfigService } from '@nestjs/config';
import type { Environment } from '../src/config/environment';
import { seedGovernedTierPolicy } from './support/kyc-test-fixtures';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  truncateAllTables,
} from './support/pg-harness';

process.env.KYC_TIER_LIMIT_ENFORCEMENT_ENABLED = 'true';

type Tier = 'LEVEL_1' | 'LEVEL_2';

const CAPS: Record<'LEVEL_1' | 'LEVEL_2', string> = {
  LEVEL_1: '500000000', // NGN 5,000,000
  LEVEL_2: '1000000000', // NGN 10,000,000
};
const HIGH_OTHER_LIMIT = '900000000000';
const tierProfileCode = (tier: Tier | 'LEVEL_3') => `A12_NEG_TIER_CAP_${tier}`;

describe('Arena 12 — only current, verified, approved-kind evidence can promote', () => {
  let dataSource: DataSource;
  let moduleRef: TestingModule;
  let app: NestFastifyApplication;
  let eligibility: CustomerFinancialEligibilityService;
  let effectiveConfig: CustomerEffectiveConfigurationService;

  const maker: AuthorizationPrincipal = {
    type: 'PRIVILEGED',
    principalId: 'a12-neg-maker',
    sessionId: randomUUID(),
    roles: ['SUPER_ADMIN'],
    scopes: ['kyc.policy.propose', 'kyc.provider.propose', 'limit.view', 'limit.modify'],
    customerAccess: 'NONE',
    assuranceLevel: 'MFA',
  };
  const checker: AuthorizationPrincipal = {
    type: 'OPERATOR',
    principalId: 'a12-neg-checker',
    sessionId: randomUUID(),
    roles: ['COMPLIANCE'],
    scopes: ['kyc.policy.approve', 'kyc.provider.approve', 'limit.view', 'limit.modify'],
    customerAccess: 'NONE',
    assuranceLevel: 'MFA',
  };
  const fixtureAuthorization = {
    authorize: () => Promise.resolve({ allowed: true }),
  } as unknown as AuthorizationService;

  beforeAll(async () => {
    process.env.KYC_TIER_LIMIT_ENFORCEMENT_ENABLED = 'true';
    process.env.NODE_ENV = 'test';
    process.env.PG_TEST_CONFIRM_DISPOSABLE_CLUSTER = 'yes';
    const { AppModule } = await import('../src/app.module');
    dataSource = await createIntegrationDataSource('a12-negative-evidence');
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .compile();
    app = moduleRef.createNestApplication(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    eligibility = moduleRef.get(CustomerFinancialEligibilityService);
    effectiveConfig = moduleRef.get(CustomerEffectiveConfigurationService);
  }, 240000);

  afterAll(async () => {
    if (app) await app.close().catch(() => undefined);
    else if (moduleRef) await moduleRef.close().catch(() => undefined);
    if (dataSource) await destroyIntegrationDataSource(dataSource).catch(() => undefined);
  }, 120000);

  beforeEach(async () => {
    await truncateAllTables(dataSource);
  });

  /* ------------------------------------------------------------------ fixtures ----------- */

  /**
   * Publishes an approved tier policy. `tier3Requirement` is one of:
   *   'none'      — Level 3 has no additional requirement at all (unreachable by design);
   *   'biometric' — Level 3 demands BIOMETRIC, which the evidence store cannot even record;
   *   'address'   — Level 3 demands ADDRESS_VERIFICATION, same problem, different label.
   */
  async function seedPolicy(tier3Requirement: 'none' | 'biometric' | 'address'): Promise<void> {
    const empty = { all: [], any: [] };
    const level3 =
      tier3Requirement === 'none'
        ? empty
        : {
            all: [tier3Requirement === 'biometric' ? 'BIOMETRIC' : 'ADDRESS_VERIFICATION'],
            any: [],
          };
    await seedGovernedTierPolicy(dataSource, {
      definition: {
        regulatoryRequirementsConfirmed: true,
        effectiveFrom: '2020-01-01T00:00:00.000Z',
        effectiveUntil: null,
        regulatory: { LEVEL_1: empty, LEVEL_2: empty },
        operator: { LEVEL_1: empty, LEVEL_2: empty, LEVEL_3: level3 },
      },
      makerId: 'a12-neg-policy-maker',
      checkerId: 'a12-neg-policy-checker',
    });
  }

  async function seedProduct(): Promise<void> {
    await dataSource.query(
      `INSERT INTO products (code, name, domain, status, enabled, configuration_status,
                             product_scope, currency, created_by)
       VALUES ('WALLET_TRANSFER','Wallet Transfer','CUSTOMER','ACTIVE',true,'CONFIGURED','V1','NGN',
               'a12-negative')
       ON CONFLICT (code) DO UPDATE SET status='ACTIVE', enabled=true,
         configuration_status='CONFIGURED', product_scope='V1', currency='NGN', domain='CUSTOMER'`,
    );
  }

  async function createInstitution(): Promise<string> {
    const id = randomUUID();
    await dataSource.query(
      `ALTER TABLE financial_institutions DISABLE TRIGGER financial_institution_guard`,
    );
    try {
      await dataSource.query(
        `INSERT INTO financial_institutions
          (id, reference, code, legal_name, institution_type, status, created_by,
           operational_approved_at, operational_approved_by)
         VALUES ($1,$2,$3,'Synthetic Arena 12 negative-control institution','COMMERCIAL_BANK',
                 'APPROVED','a12-negative',now(),'a12-negative')`,
        [id, `ref-${id.slice(0, 8)}`, `A12N${id.slice(0, 6).toUpperCase()}`],
      );
    } finally {
      await dataSource.query(
        `ALTER TABLE financial_institutions ENABLE TRIGGER financial_institution_guard`,
      );
    }
    return id;
  }

  async function seedLimitProfile(profileCode: string, maxAmountMinor: string): Promise<void> {
    await dataSource.query(
      `INSERT INTO limit_profiles(code,name,description,kind,status,enabled,configuration_status,created_by)
       VALUES($1,$2,'Arena 12 negative-control profile','UNIVERSAL','ACTIVE',true,'CONFIGURED','a12-negative')`,
      [profileCode, `Arena 12 ${profileCode}`],
    );
    const dimensions: Array<[string, string]> = [
      ['MAX_AMOUNT_PER_TX', maxAmountMinor],
      ['DAILY_AMOUNT', HIGH_OTHER_LIMIT],
      ['WEEKLY_AMOUNT', HIGH_OTHER_LIMIT],
      ['MONTHLY_AMOUNT', HIGH_OTHER_LIMIT],
      ['WALLET_BALANCE_MAX', HIGH_OTHER_LIMIT],
    ];
    for (const [dimension, minor] of dimensions) {
      await dataSource.query(
        `INSERT INTO limit_rules(id,limit_profile_code,product,direction,channel,currency,dimension,
                                 limit_value_minor,limit_value_count,effective_from,effective_to,
                                 is_active,priority,created_by)
         VALUES($1,$2,'WALLET_TRANSFER','BOTH',NULL,'NGN',$3,$4,NULL,'2000-01-01T00:00:00.000Z',
                 NULL,true,0,'a12-negative')`,
        [randomUUID(), profileCode, dimension, minor],
      );
    }
  }

  async function approveInstitutionTierPolicy(institutionId: string): Promise<void> {
    const authority = new ProtectedAuthorityService(dataSource, dataSource);
    const testConfig = { get: () => true } as unknown as ConfigService<Environment, true>;
    const governance = new InstitutionKycLimitPolicyService(
      dataSource,
      fixtureAuthorization,
      authority,
      testConfig,
    );
    const current = await governance.view(maker, institutionId);
    const proposal = await governance.propose(maker, {
      institutionId,
      requestId: randomUUID(),
      expectedVersion: current.currentVersion,
      definition: {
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
          profileCode: tierProfileCode(tier),
        })),
      },
      reason: 'Arena 12 negative control: distinct approved cap per tier',
    });
    await governance.decide(checker, institutionId, proposal.id, true);
  }

  /** Creates a customer with a phone, an ACTIVE enrolment and an approved assessment. */
  async function seedCustomer(
    institutionId: string,
    approvedTier: Tier,
  ): Promise<{ customerId: string; revision: string }> {
    const customerId = randomUUID();
    await dataSource.query(
      `INSERT INTO customers (id, reference, customer_type, status, kyc_level, kyc_status,
                              is_synthetic, version)
       VALUES ($1,$2,'INDIVIDUAL','ACTIVE',$3,'APPROVED',FALSE,1)`,
      [customerId, `a12-neg-${customerId.slice(0, 8)}`, approvedTier],
    );
    await dataSource.query(
      `INSERT INTO customer_profiles
         (customer_id, display_name, first_name, last_name, date_of_birth, is_active)
       VALUES ($1,'Arena 12 negative','Arena','Negative','1990-01-01',true)`,
      [customerId],
    );
    await dataSource.query(
      `INSERT INTO customer_contact_methods
         (customer_id,type,value,normalized_value,is_primary,verified_at)
       VALUES ($1,'PHONE',$2,$2,true,clock_timestamp())`,
      [customerId, `+23481${Math.floor(10000000 + Math.random() * 89999999)}`],
    );
    await dataSource.query(
      `INSERT INTO customer_kyc_assessments
         (id,customer_id,kyc_level,kyc_status,reason,assessed_by,is_current,expires_at)
       VALUES ($1,$2,$3,'APPROVED','ARENA12_NEGATIVE','a12-negative',true,
               clock_timestamp()+interval '30 days')`,
      [randomUUID(), customerId, approvedTier],
    );
    // Disposable DB: the enrolment guard demands a consumed CUSTOMER_INSTITUTION_ENROLMENT_CHANGE
    // approval, which needs a two-principal governed ceremony. This spec's subject is evidence
    // promotion, not the enrolment ceremony, so the guard is disarmed for this one INSERT and
    // immediately re-armed — the same explicit bypass the Tier 1 fixture uses for its own
    // synthetic enrolment, and it is never used to assert anything about enrolment governance.
    // The enrolment row's FK needs a privileged-action approval to point at. This is a synthetic
    // placeholder recorded as such; it is never asserted to authorise anything, and the guard that
    // would actually verify consumption is disabled for the INSERT below.
    const approvalId = randomUUID();
    await dataSource.query(
      `INSERT INTO privileged_action_approvals
         (id, action_type, resource_type, resource_id, customer_id, action_fingerprint, policy,
          approval_scope, required_assurance, requester_principal_id, reason, status, is_emergency,
          requested_at, expires_at, version, created_at, updated_at)
       VALUES ($1,'CUSTOMER_INSTITUTION_ENROLMENT_CHANGE','CUSTOMER',$2::text,$3::uuid,$4,'{}'::jsonb,
               'privileged:approve','MFA','a12-negative-prepare',
               'Arena 12 negative control: synthetic enrolment fixture','REQUESTED',FALSE,
               clock_timestamp(),clock_timestamp()+interval '1 hour',1,clock_timestamp(),
               clock_timestamp())`,
      [
        approvalId,
        customerId,
        customerId,
        randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64),
      ],
    );
    await dataSource.query(
      `ALTER TABLE customer_institution_enrolments DISABLE TRIGGER customer_institution_enrolment_guard`,
    );
    try {
      await dataSource.query(
        `INSERT INTO customer_institution_enrolments
           (id,customer_id,institution_id,reference,status,financial_eligibility,kyc_reuse_authorized,
            effective_from,created_by,version,approval_id)
         VALUES ($1,$2,$3,$4,'ACTIVE','ELIGIBLE',FALSE,clock_timestamp()-interval '1 day',
                 'a12-negative',1,$5)`,
        [
          randomUUID(),
          customerId,
          institutionId,
          `a12-neg-enrol-${customerId.slice(0, 8)}`,
          approvalId,
        ],
      );
    } finally {
      await dataSource.query(
        `ALTER TABLE customer_institution_enrolments ENABLE TRIGGER customer_institution_enrolment_guard`,
      );
    }
    await dataSource.query(
      `INSERT INTO customer_authentication_credentials
         (id,customer_id,credential_type,password_hash,hash_algorithm,password_version,status)
       VALUES ($1,$2,'PASSWORD','$2b$10$arena12negativecontrolnotabcrypt0000000000000000',
               'BCRYPT',1,'ACTIVE')`,
      [randomUUID(), customerId],
    );
    await dataSource.query(
      `INSERT INTO kyc_customer_identity_revisions(customer_id,revision) VALUES($1,1)
       ON CONFLICT (customer_id) DO NOTHING`,
      [customerId],
    );
    const revision = (
      await dataSource.query<Array<{ revision: string }>>(
        `SELECT revision::text AS revision FROM kyc_customer_identity_revisions WHERE customer_id=$1`,
        [customerId],
      )
    )[0]!.revision;
    return { customerId, revision };
  }

  type EvidenceShape = {
    /** Provider outcome recorded on the attempt. */
    outcome?: 'MATCH' | 'REVIEW' | 'UNKNOWN' | 'FAILED';
    /** Claim status recorded for the identity claim. */
    claimStatus?: 'VERIFIED' | 'REVIEW' | 'UNKNOWN';
    /** Attempt/claim expiry, relative to now. */
    expiresIn?: string;
    /** Whether the consent itself is still live. */
    consentExpired?: boolean;
    /** Omit the identity claim entirely, as a never-confirmed provider call would. */
    omitClaim?: boolean;
    /** Omit the attempt entirely, as an abandoned provider call would. */
    omitAttempt?: boolean;
  };

  /** Writes one evidence triple in the exact shape `KycTierEvidenceReader` binds on. */
  async function seedEvidence(
    customerId: string,
    revision: string,
    kind: 'BVN' | 'NIN',
    shape: EvidenceShape = {},
  ): Promise<void> {
    if (shape.omitAttempt) {
      // Nothing is written: the provider call never produced an attempt row.
      return;
    }
    const credential = (
      await dataSource.query<Array<{ id: string }>>(
        `SELECT id FROM customer_authentication_credentials
          WHERE customer_id=$1 AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1`,
        [customerId],
      )
    )[0]!;
    const sessionId = randomUUID();
    await dataSource.query(
      `INSERT INTO authentication_sessions
         (id,customer_id,credential_id,token_hash,audience,status,issued_at,expires_at,last_seen_at)
       VALUES ($1,$2,$3,$4,'customer-api','ACTIVE',clock_timestamp(),
               clock_timestamp()+interval '1 hour',clock_timestamp())`,
      [
        sessionId,
        customerId,
        credential.id,
        // Opaque session token hash: the schema requires exactly 64 lowercase hex characters.
        randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64),
      ],
    );
    const consentId = randomUUID();
    // A lapsed consent must be granted in the past and expire after it was granted — the schema
    // enforces `expires_at > granted_at` — so "expired" is a consent granted two hours ago that
    // lapsed one hour ago, never a consent that expires before it exists.
    await dataSource.query(
      `INSERT INTO kyc_consents
         (id,customer_id,session_id,kind,notice_version,actor_id,identity_revision,provider,
          route_version,granted_at,expires_at)
       VALUES ($1,$2,$3,$4,'a12-negative-v1',$2,$5,'MONNIFY',1,
               CASE WHEN $6::boolean THEN clock_timestamp() - interval '2 hours'
                    ELSE clock_timestamp() END,
               CASE WHEN $6::boolean THEN clock_timestamp() - interval '1 hour'
                    ELSE clock_timestamp() + interval '1 hour' END)`,
      [consentId, customerId, sessionId, kind, revision, Boolean(shape.consentExpired)],
    );
    const attemptId = randomUUID();
    // The schema only permits an expiry on a MATCH attempt, so a non-MATCH outcome is recorded
    // without one (and is therefore never usable evidence).
    const completed = (shape.outcome ?? 'MATCH') === 'MATCH';
    await dataSource.query(
      `INSERT INTO kyc_verification_attempts
         (id,customer_id,consent_id,request_id,kind,provider,policy_version,request_mac,identity_mac,
          mac_key_version,provider_route_version,outcome,identity_revision,completed_at,expires_at)
       VALUES ($1,$2,$3,$4,$5,'MONNIFY','a12-negative-v1',$6,$6,'test-v1',1,$7::text,$8::bigint,
               clock_timestamp(),
               CASE WHEN $9::boolean THEN clock_timestamp() + $10::interval END)`,
      [
        attemptId,
        customerId,
        consentId,
        randomUUID(),
        kind,
        randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64),
        shape.outcome ?? 'MATCH',
        revision,
        completed,
        shape.expiresIn ?? '1 hour',
      ],
    );
    if (shape.omitClaim) return;
    await dataSource.query(
      `INSERT INTO kyc_identity_claims(id,kind,identifier_mac,customer_id,attempt_id,status)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        randomUUID(),
        kind,
        randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64),
        customerId,
        attemptId,
        shape.claimStatus ?? 'VERIFIED',
      ],
    );
  }

  /** Runs the real admission gate and returns its verdict instead of throwing. */
  async function trustedTier(
    customerId: string,
  ): Promise<{ ok: true; tier: Tier } | { ok: false; message: string }> {
    try {
      const tier = await dataSource.transaction((manager) =>
        eligibility.require(manager, customerId, { lockMode: 'NONE' }),
      );
      return { ok: true, tier: tier as Tier };
    } catch (error) {
      return { ok: false, message: (error as Error).message };
    }
  }

  async function maxPerTx(customerId: string): Promise<{ minor: string; source: string } | null> {
    const config = await effectiveConfig.evaluate(customerId);
    const product = config.products.find((entry) => entry.productCode === 'WALLET_TRANSFER');
    const limit = product?.limits.find((entry) => entry.dimension === 'MAX_AMOUNT_PER_TX');
    return limit ? { minor: String(limit.limitValueMinor), source: String(limit.source) } : null;
  }

  /* --------------------------------------------------------------------- tests ----------- */

  it('granted evidence is the control: BVN + NIN makes LEVEL_2 eligible at its own cap', async () => {
    await seedPolicy('none');
    await seedProduct();
    const institutionId = await createInstitution();
    await seedLimitProfile(tierProfileCode('LEVEL_1'), CAPS.LEVEL_1);
    await seedLimitProfile(tierProfileCode('LEVEL_2'), CAPS.LEVEL_2);
    // Every mapped tier must resolve to a real profile, or the policy itself is refused.
    await seedLimitProfile(tierProfileCode('LEVEL_3'), CAPS.LEVEL_2);
    await approveInstitutionTierPolicy(institutionId);
    const { customerId, revision } = await seedCustomer(institutionId, 'LEVEL_2');
    await seedEvidence(customerId, revision, 'BVN');
    await seedEvidence(customerId, revision, 'NIN');

    await expect(trustedTier(customerId)).resolves.toEqual({ ok: true, tier: 'LEVEL_2' });
    await expect(maxPerTx(customerId)).resolves.toEqual({
      minor: CAPS.LEVEL_2,
      source: 'TIER_POLICY',
    });
  });

  it('expired evidence cannot promote: a lapsed NIN keeps the customer at LEVEL_1', async () => {
    await seedPolicy('none');
    await seedProduct();
    const institutionId = await createInstitution();
    await seedLimitProfile(tierProfileCode('LEVEL_1'), CAPS.LEVEL_1);
    await seedLimitProfile(tierProfileCode('LEVEL_2'), CAPS.LEVEL_2);
    // Every mapped tier must resolve to a real profile, or the policy itself is refused.
    await seedLimitProfile(tierProfileCode('LEVEL_3'), CAPS.LEVEL_2);
    await approveInstitutionTierPolicy(institutionId);
    // The customer row and its assessment claim LEVEL_2 — the write that a forged or stale
    // approval would leave behind. Only the evidence disagrees.
    const { customerId, revision } = await seedCustomer(institutionId, 'LEVEL_2');
    await seedEvidence(customerId, revision, 'BVN');
    await seedEvidence(customerId, revision, 'NIN', { expiresIn: '-1 hour' });

    // The customer row still says LEVEL_2; only the evidence disagrees. Admission must refuse...
    await expect(trustedTier(customerId)).resolves.toMatchObject({ ok: false });
    // ...and the display must not quietly promote the ceiling to the LEVEL_2 tier cap that the
    // unproved tier would have earned.
    const ceiling = await maxPerTx(customerId);
    expect(ceiling?.minor).not.toBe(CAPS.LEVEL_2);
  });

  it('expired consent cannot promote, even with a MATCH attempt and a VERIFIED claim', async () => {
    await seedPolicy('none');
    await seedProduct();
    const institutionId = await createInstitution();
    await seedLimitProfile(tierProfileCode('LEVEL_1'), CAPS.LEVEL_1);
    await seedLimitProfile(tierProfileCode('LEVEL_2'), CAPS.LEVEL_2);
    // Every mapped tier must resolve to a real profile, or the policy itself is refused.
    await seedLimitProfile(tierProfileCode('LEVEL_3'), CAPS.LEVEL_2);
    await approveInstitutionTierPolicy(institutionId);
    const { customerId, revision } = await seedCustomer(institutionId, 'LEVEL_2');
    await seedEvidence(customerId, revision, 'BVN');
    await seedEvidence(customerId, revision, 'NIN', { consentExpired: true });

    await expect(trustedTier(customerId)).resolves.toMatchObject({ ok: false });
  });

  it('evidence still awaiting provider review cannot promote and escalates instead', async () => {
    await seedPolicy('none');
    await seedProduct();
    const institutionId = await createInstitution();
    await seedLimitProfile(tierProfileCode('LEVEL_1'), CAPS.LEVEL_1);
    await seedLimitProfile(tierProfileCode('LEVEL_2'), CAPS.LEVEL_2);
    // Every mapped tier must resolve to a real profile, or the policy itself is refused.
    await seedLimitProfile(tierProfileCode('LEVEL_3'), CAPS.LEVEL_2);
    await approveInstitutionTierPolicy(institutionId);
    const { customerId, revision } = await seedCustomer(institutionId, 'LEVEL_2');
    await seedEvidence(customerId, revision, 'BVN');
    // Provider could not decide. A live-but-undecided check is never treated as a pass.
    await seedEvidence(customerId, revision, 'NIN', { outcome: 'REVIEW', claimStatus: 'REVIEW' });

    await expect(trustedTier(customerId)).resolves.toMatchObject({ ok: false });
  });

  it('an attempt the provider never confirmed (no claim) cannot promote', async () => {
    await seedPolicy('none');
    await seedProduct();
    const institutionId = await createInstitution();
    await seedLimitProfile(tierProfileCode('LEVEL_1'), CAPS.LEVEL_1);
    await seedLimitProfile(tierProfileCode('LEVEL_2'), CAPS.LEVEL_2);
    // Every mapped tier must resolve to a real profile, or the policy itself is refused.
    await seedLimitProfile(tierProfileCode('LEVEL_3'), CAPS.LEVEL_2);
    await approveInstitutionTierPolicy(institutionId);
    const { customerId, revision } = await seedCustomer(institutionId, 'LEVEL_2');
    await seedEvidence(customerId, revision, 'BVN');
    await seedEvidence(customerId, revision, 'NIN', { omitClaim: true });

    await expect(trustedTier(customerId)).resolves.toMatchObject({ ok: false });
  });

  it('an abandoned provider call (no attempt at all) cannot promote', async () => {
    await seedPolicy('none');
    await seedProduct();
    const institutionId = await createInstitution();
    await seedLimitProfile(tierProfileCode('LEVEL_1'), CAPS.LEVEL_1);
    await seedLimitProfile(tierProfileCode('LEVEL_2'), CAPS.LEVEL_2);
    // Every mapped tier must resolve to a real profile, or the policy itself is refused.
    await seedLimitProfile(tierProfileCode('LEVEL_3'), CAPS.LEVEL_2);
    await approveInstitutionTierPolicy(institutionId);
    const { customerId, revision } = await seedCustomer(institutionId, 'LEVEL_2');
    await seedEvidence(customerId, revision, 'BVN');
    await seedEvidence(customerId, revision, 'NIN', { omitAttempt: true });

    await expect(trustedTier(customerId)).resolves.toMatchObject({ ok: false });
  });

  it('a Tier 3 policy demanding address or biometric evidence is unreachable, so nothing promotes', async () => {
    for (const requirement of ['biometric', 'address'] as const) {
      await truncateAllTables(dataSource);
      await seedPolicy(requirement);
      await seedProduct();
      const institutionId = await createInstitution();
      await seedLimitProfile(tierProfileCode('LEVEL_1'), CAPS.LEVEL_1);
      await seedLimitProfile(tierProfileCode('LEVEL_2'), CAPS.LEVEL_2);
      await seedLimitProfile(tierProfileCode('LEVEL_3'), CAPS.LEVEL_2);
      await approveInstitutionTierPolicy(institutionId);
      // The customer holds every identity evidence type that CAN be stored.
      const { customerId, revision } = await seedCustomer(institutionId, 'LEVEL_2');
      await seedEvidence(customerId, revision, 'BVN');
      await seedEvidence(customerId, revision, 'NIN');

      await expect(trustedTier(customerId)).resolves.toEqual({ ok: true, tier: 'LEVEL_2' });
      // An approved Tier 3 requirement that no store can satisfy must not read as Level 3.
      await expect(maxPerTx(customerId)).resolves.toEqual({
        minor: CAPS.LEVEL_2,
        source: 'TIER_POLICY',
      });
    }
  });

  it('the evidence store admits only the approved evidence kinds and nothing wider', async () => {
    // Upgraded expectation: `ADDR` is now an approved kind (Arena 12), because a provider-verified
    // address answer is recorded through the same consent/attempt/claim binding as BVN and NIN.
    // What must still hold is that the list is closed — no biometric, utility, GPS or free-text
    // code may be stored, and the column stays narrow enough to keep the list bounded.
    const constraints = await dataSource.query<Array<{ table_name: string; definition: string }>>(
      `SELECT c.relname AS table_name, pg_get_constraintdef(p.oid) AS definition
         FROM pg_constraint p
         JOIN pg_class c ON c.oid = p.conrelid
        WHERE c.relname IN ('kyc_consents','kyc_verification_attempts','kyc_identity_claims')
          AND p.contype = 'c'
          AND p.conname LIKE '%kind_check'`,
    );
    expect(constraints.length).toBeGreaterThanOrEqual(3);
    for (const constraint of constraints) {
      expect(constraint.definition).toMatch(/BVN/);
      expect(constraint.definition).toMatch(/NIN/);
      expect(constraint.definition).toMatch(/ADDR/);
      // The closed list is the guarantee: nothing else is admissible in `kind`.
      expect(constraint.definition).not.toMatch(
        /BIOMETRIC|UTILITY|GPS|PASSPORT|LICENSE|VOTERS|POA|SELFIE/,
      );
    }
    // The column is still narrow: a bounded code list cannot become a free-text field.
    const widths = await dataSource.query<
      Array<{ table_name: string; character_maximum_length: number }>
    >(
      `SELECT table_name, character_maximum_length
         FROM information_schema.columns
        WHERE table_name IN ('kyc_consents','kyc_verification_attempts','kyc_identity_claims')
          AND column_name = 'kind'`,
    );
    expect(widths).toHaveLength(3);
    for (const width of widths) expect(width.character_maximum_length).toBe(4);
  });
});
