/**
 * Arena 12 — Tier 3 trusted address evidence, end to end on disposable PostgreSQL.
 *
 * The previous batch proved the boundary: address evidence could not be stored at all, so an
 * approved Tier 3 requirement was unsatisfiable. This spec covers the store that now exists and the
 * promotion path that uses it, and it asserts the properties a reviewer actually needs:
 *
 *   1. the shared KYC evidence store accepts `ADDR` evidence and nothing else new (no biometric,
 *      utility or free-text kind);
 *   2. address evidence cannot exist without an approved lifetime, and a non-MATCH address attempt
 *      can never carry an expiry, so pending/unverified answers are structurally unusable;
 *   3. the real `KycTierEvidenceReader` binds consent → attempt → claim → identity revision for
 *      `ADDR` exactly as it does for BVN/NIN, so the tier decision sees it only when all four agree;
 *   4. a Tier 3 upgrade cannot be approved by the principal who submitted it — in the same session
 *      or another one — and a second, independent principal can approve it;
 *   5. approval still cannot fabricate a tier: if the address evidence lapses between request and
 *      decision, the promotion is refused even though a human approved the request.
 *
 * Runs against a fully migrated disposable database with NODE_ENV=test; the provider answer is the
 * deterministic registry, never a live Dojah call.
 */
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Test, type TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { KycAddressVerificationService } from '../src/kyc-verification/kyc-address-verification.service';
import { KycEvidenceLifetimePolicyService } from '../src/kyc-verification/kyc-evidence-lifetime.service';
import { KycTierEvidenceReader } from '../src/kyc-verification/kyc-tier-evidence.reader';
import { CustomerFinancialEligibilityService } from '../src/kyc-verification/customer-financial-eligibility.service';
import { PrivilegedActionApprovalService } from '../src/authorization/privileged-action-approval.service';
import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import { AuthorizationService } from '../src/authorization/authorization.service';
import { seedGovernedTierPolicy } from './support/kyc-test-fixtures';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  truncateAllTables,
} from './support/pg-harness';

process.env.KYC_TIER_LIMIT_ENFORCEMENT_ENABLED = 'true';

/** Stable UUID-shaped workforce principal ids: `kyc_consents.actor_id` is uuid-typed. */
const PRINCIPALS = {
  submitter: 'a1200000-0000-4000-8000-000000000001',
  checker: 'a1200000-0000-4000-8000-000000000002',
} as const;

const CAPS = {
  LEVEL_1: '500000000',
  LEVEL_2: '1000000000',
  LEVEL_3: '2000000000',
} as const;

describe('Arena 12 — Tier 3 trusted address evidence', () => {
  let dataSource: DataSource;
  let moduleRef: TestingModule;
  let address: KycAddressVerificationService;
  let lifetimes: KycEvidenceLifetimePolicyService;
  let reader: KycTierEvidenceReader;
  let eligibility: CustomerFinancialEligibilityService;
  let approvals: PrivilegedActionApprovalService;

  const submitter: AuthorizationPrincipal = {
    type: 'OPERATOR',
    principalId: PRINCIPALS.submitter,
    sessionId: randomUUID(),
    roles: ['COMPLIANCE'],
    scopes: ['kyc.view', 'kyc.review', 'kyc.approve', 'kyc.reject'],
    customerAccess: 'NONE',
    assuranceLevel: 'MFA',
  };
  /** The same person, in a different session — must still be refused as an approver. */
  const submitterSecondSession: AuthorizationPrincipal = {
    ...submitter,
    sessionId: randomUUID(),
  };
  const checker: AuthorizationPrincipal = {
    type: 'OPERATOR',
    principalId: PRINCIPALS.checker,
    sessionId: randomUUID(),
    roles: ['SUPER_ADMIN'],
    scopes: ['kyc.view', 'kyc.review', 'kyc.approve', 'kyc.reject'],
    customerAccess: 'NONE',
    assuranceLevel: 'MFA',
  };

  const fixtureAuthorization = {
    authorize: () => Promise.resolve({ allowed: true }),
    requireFunction: () => Promise.resolve(),
  } as unknown as AuthorizationService;

  let registryPath = '';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.PG_TEST_CONFIRM_DISPOSABLE_CLUSTER = 'yes';
    // The deterministic provider registry must exist before the Nest module is composed.
    registryPath = join(tmpdir(), `a12-address-${randomUUID()}.json`);
    writeAddressRegistry();
    process.env.KYC_ADDRESS_DETERMINISTIC_FIXTURES = registryPath;
    const { AppModule } = await import('../src/app.module');
    dataSource = await createIntegrationDataSource('a12-tier3-address');
    moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      // These synthetic principals are not workforce catalogue accounts, so the role/function
      // resolution is stubbed exactly as the sibling Arena 12 evidence-boundary suite does. Every
      // separation property under test (self-approval, submitter/approver identity, evidence
      // currency) is enforced by the services and the schema, not by this stub.
      .overrideProvider(AuthorizationService)
      .useValue({
        authorize: () => Promise.resolve({ allowed: true }),
        requireFunction: () => Promise.resolve(),
      })
      .compile();
    await moduleRef.init();
    address = moduleRef.get(KycAddressVerificationService);
    lifetimes = moduleRef.get(KycEvidenceLifetimePolicyService);
    reader = moduleRef.get(KycTierEvidenceReader);
    eligibility = moduleRef.get(CustomerFinancialEligibilityService);
    approvals = moduleRef.get(PrivilegedActionApprovalService);
  }, 300000);

  afterAll(async () => {
    if (moduleRef) await moduleRef.close().catch(() => undefined);
    if (dataSource) await destroyIntegrationDataSource(dataSource).catch(() => undefined);
  }, 120000);

  beforeEach(async () => {
    await truncateAllTables(dataSource);
    writeAddressRegistry();
  });

  /** Deterministic provider answers for the three synthetic residential addresses used below. */
  function writeAddressRegistry(): void {
    writeFileSync(
      registryPath,
      JSON.stringify({
        '12 Arena Close, Kano Municipal, Kano': {
          status: 'COMPLETED',
          verified: true,
          collected: { address: '12 Arena Close', lga: 'Kano Municipal', state: 'Kano' },
        },
        '99 Unverified Street, Kano Municipal, Kano': {
          status: 'COMPLETED',
          verified: false,
          collected: null,
        },
        '77 Pending Street, Kano Municipal, Kano': {
          status: 'PENDING',
          verified: false,
          collected: null,
        },
      }),
    );
  }

  /* ------------------------------------------------------------------ fixtures ----------- */

  /**
   * Publishes a maker/checker-approved provider configuration routing ADDRESS_VERIFICATION to DOJAH.
   * This is the real governance path (`KycProviderGovernanceService.propose` → `decide`), not a raw
   * insert, so the test proves the capability is only reachable once governance approved it.
   * SYNTHETIC is never used here: it is locked to NODE_ENV=test identity work and must not become
   * an address provider.
   */
  async function seedAddressRoute(): Promise<void> {
    const { KycProviderGovernanceService } = await import(
      '../src/kyc-verification/kyc-provider-governance.service'
    );
    const { ProtectedAuthorityService } = await import(
      '../src/authorization/protected-authority.service'
    );
    const authority = new ProtectedAuthorityService(dataSource, dataSource);
    const gov = new KycProviderGovernanceService(dataSource, fixtureAuthorization, authority, {
      MONNIFY: false,
      DOJAH: false,
      PREMBLY: false,
      SYNTHETIC: false,
    });
    const providerMaker: AuthorizationPrincipal = {
      ...submitter,
      principalId: 'a1200000-0000-4000-8000-000000000005',
      scopes: ['kyc.provider.propose', 'kyc.provider.approve'],
    };
    const providerChecker: AuthorizationPrincipal = {
      ...checker,
      principalId: 'a1200000-0000-4000-8000-000000000006',
      scopes: ['kyc.provider.propose', 'kyc.provider.approve'],
    };
    const proposal = await gov.propose(providerMaker, {
      requestId: randomUUID(),
      expectedVersion: 0,
      reason: 'ROUTING_CHANGE',
      configuration: {
        providers: {
          DOJAH: { enabled: true, capabilities: ['ADDRESS_VERIFICATION'] },
          MONNIFY: { enabled: false, capabilities: [] },
          SYNTHETIC: { enabled: false, capabilities: [] },
        },
        // Route maps are all-or-nothing: either exactly the two identity keys or every capability.
        routes: {
          BVN: { primary: null, fallback: null },
          NIN: { primary: null, fallback: null },
          ADDRESS_VERIFICATION: { primary: 'DOJAH', fallback: null },
          ENHANCED_DUE_DILIGENCE: { primary: null, fallback: null },
        },
      },
    });
    await gov.decide(providerChecker, proposal.id, true);
  }

  async function seedTierPolicy(withLevel3: boolean): Promise<void> {
    const empty = { all: [] as string[], any: [] as string[][] };
    await seedGovernedTierPolicy(dataSource, {
      definition: {
        regulatoryRequirementsConfirmed: true,
        effectiveFrom: '2020-01-01T00:00:00.000Z',
        effectiveUntil: null,
        regulatory: {
          LEVEL_1: empty,
          LEVEL_2: empty,
          ...(withLevel3 ? { LEVEL_3: empty } : {}),
        },
        operator: {
          LEVEL_1: empty,
          LEVEL_2: empty,
          ...(withLevel3 ? { LEVEL_3: { all: ['ADDRESS_VERIFICATION'], any: [] } } : {}),
        },
      },
      makerId: 'a12-t3-policy-maker',
      checkerId: 'a12-t3-policy-checker',
    });
  }

  /**
   * Publishes an approved evidence-lifetime policy. Written directly as the governed ceremony's
   * output (approval row + policy row) because the subject here is what the *consumer* does with it;
   * who may publish a lifetime is enforced by the registry definition and covered by its own test.
   */
  async function seedLifetime(
    kind: 'BVN' | 'NIN' | 'ADDR',
    seconds: number,
    options: { effectiveUntil?: Date | null } = {},
  ): Promise<string> {
    const approvalId = randomUUID();
    await dataSource.query(
      `INSERT INTO privileged_action_approvals
         (id, action_type, resource_type, resource_id, action_fingerprint, policy, approval_scope,
          required_assurance, requester_principal_id, reason, status, is_emergency, approved_by,
          approved_at, requested_at, expires_at, version, created_at, updated_at)
       VALUES ($1,'KYC_EVIDENCE_LIFETIME_CONFIGURE','KYC_EVIDENCE_LIFETIME',$2,$3,'{}'::jsonb,
               'kyc.policy.approve','MFA','a1200000-0000-4000-8000-000000000007',
               'Approved evidence lifetime for Arena 12 Tier 3','APPROVED',FALSE,'a1200000-0000-4000-8000-000000000008',
               clock_timestamp() - interval '1 hour', clock_timestamp() - interval '2 hours',
               clock_timestamp() + interval '1 day', 3, clock_timestamp(), clock_timestamp())`,
      [approvalId, kind, randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64)],
    );
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO kyc_evidence_lifetime_policies
         (id, evidence_kind, lifetime_seconds, is_effective, effective_from, effective_until,
          approved_at, approved_by, approval_id, proposed_by, reason)
       VALUES ($1,$2,$3,true, clock_timestamp() - interval '1 hour', $4,
               clock_timestamp() - interval '1 hour','a1200000-0000-4000-8000-000000000008',$5,
               'a1200000-0000-4000-8000-000000000007','Approved evidence lifetime for Arena 12 Tier 3')`,
      [id, kind, seconds, options.effectiveUntil ?? null, approvalId],
    );
    return id;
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
         VALUES ($1,$2,$3,'Synthetic Tier 3 address institution','COMMERCIAL_BANK','APPROVED',
                 'a12-t3',now(),'a12-t3')`,
        [id, `a12t3-${id.slice(0, 8)}`, `A12T3${id.slice(0, 6).toUpperCase()}`],
      );
    } finally {
      await dataSource.query(
        `ALTER TABLE financial_institutions ENABLE TRIGGER financial_institution_guard`,
      );
    }
    return id;
  }

  /**
   * A verified Tier 3 customer is only financially eligible when the tier also resolves an approved
   * default class and a fee rule for every enabled customer product — otherwise the transition
   * correctly raises CONFIGURATION_REVIEW, which is what stopped this suite before the seed existed.
   */
  async function seedCommercialConfiguration(): Promise<void> {
    const classId = randomUUID();
    await dataSource.query(
      `INSERT INTO customer_classes(id,reference,code,name,kind,status,enabled,configuration_status,is_default,created_by,version,created_at,updated_at)
       VALUES($1,$2,'A12_T3_STANDARD','Arena 12 Tier 3 standard','CUSTOMER','ACTIVE',true,'CONFIGURED',false,'a12-t3',1,clock_timestamp(),clock_timestamp())
       ON CONFLICT (id) DO NOTHING`,
      [classId, `cc-${classId.slice(0, 8)}`],
    );
    for (const tier of ['LEVEL_1', 'LEVEL_2', 'LEVEL_3'] as const) {
      await dataSource.query(
        `INSERT INTO customer_tier_default_classes(tier,class_id,status,approved_at,approved_by,reason,created_by,updated_by,version,created_at,updated_at)
         VALUES($1,$2,'APPROVED',clock_timestamp(),'a12-t3','Synthetic Tier 3 default','a12-t3','a12-t3',1,clock_timestamp(),clock_timestamp())
         ON CONFLICT (tier) DO UPDATE SET class_id=EXCLUDED.class_id,status='APPROVED',approved_at=clock_timestamp(),updated_at=clock_timestamp()`,
        [tier, classId],
      );
    }
    await dataSource.query(
      `INSERT INTO fee_rules(id,product_code,currency,flat_fee_minor,percentage_bps,minimum_fee_minor,maximum_fee_minor,vat_bps,effective_from,effective_to,priority,is_active,created_by,version,created_at,updated_at,customer_class_code)
       VALUES($1,'WALLET_TRANSFER','NGN',0,0,0,0,0,clock_timestamp()-interval '1 day',NULL,100,true,'a12-t3',1,clock_timestamp(),clock_timestamp(),'A12_T3_STANDARD')`,
      [randomUUID()],
    );
  }

  async function seedLimitProfile(profileCode: string, maxAmountMinor: string): Promise<void> {
    await dataSource.query(
      `INSERT INTO limit_profiles(code,name,description,kind,status,enabled,configuration_status,created_by)
       VALUES($1,$2,'Arena 12 Tier 3 profile','UNIVERSAL','ACTIVE',true,'CONFIGURED','a12-t3')`,
      [profileCode, `Arena 12 ${profileCode}`],
    );
    const dimensions: Array<[string, string]> = [
      ['MAX_AMOUNT_PER_TX', maxAmountMinor],
      ['DAILY_AMOUNT', '900000000000'],
      ['WEEKLY_AMOUNT', '900000000000'],
      ['MONTHLY_AMOUNT', '900000000000'],
      ['WALLET_BALANCE_MAX', '900000000000'],
    ];
    for (const [dimension, minor] of dimensions) {
      await dataSource.query(
        `INSERT INTO limit_rules(id,limit_profile_code,product,direction,channel,currency,dimension,
                                 limit_value_minor,limit_value_count,effective_from,effective_to,
                                 is_active,priority,created_by)
         VALUES($1,$2,'WALLET_TRANSFER','BOTH',NULL,'NGN',$3,$4,NULL,'2000-01-01T00:00:00.000Z',
                 NULL,true,0,'a12-t3')`,
        [randomUUID(), profileCode, dimension, minor],
      );
    }
  }

  /**
   * An active customer enrolled at the institution with verified BVN+NIN already on file, sitting at
   * an approved LEVEL_2, plus the residential address the address provider is asked about.
   */
  async function seedCustomer(
    approvedTier: 'LEVEL_1' | 'LEVEL_2',
    street = '12 Arena Close',
  ): Promise<{ customerId: string; revision: string }> {
    const customerId = randomUUID();
    await dataSource.query(
      `INSERT INTO customers (id, reference, customer_type, status, kyc_level, kyc_status,
                              is_synthetic, version)
       VALUES ($1,$2,'INDIVIDUAL','ACTIVE',$3,'APPROVED',FALSE,1)`,
      [customerId, `a12-t3-${customerId.slice(0, 8)}`, approvedTier],
    );
    await dataSource.query(
      `INSERT INTO customer_profiles
         (customer_id, display_name, first_name, last_name, date_of_birth, is_active)
       VALUES ($1,'Arena 12 Tier 3','Arena','Three','1990-01-01',true)`,
      [customerId],
    );
    await dataSource.query(
      `INSERT INTO customer_contact_methods
         (customer_id,type,value,normalized_value,is_primary,verified_at)
       VALUES ($1,'PHONE',$2,$2,true,clock_timestamp())`,
      [customerId, `+23482${Math.floor(10000000 + Math.random() * 89999999)}`],
    );
    await dataSource.query(
      `INSERT INTO customer_addresses
         (id,customer_id,type,line_one,city,state,country,is_primary)
       VALUES ($1,$2,'RESIDENTIAL',$3,'Kano Municipal','Kano','NG',true)`,
      [randomUUID(), customerId, street],
    );
    await dataSource.query(
      `INSERT INTO customer_kyc_assessments
         (id,customer_id,kyc_level,kyc_status,reason,assessed_by,is_current,expires_at)
       VALUES ($1,$2,$3,'APPROVED','ARENA12_TIER3','a12-t3',true, clock_timestamp()+interval '30 days')`,
      [randomUUID(), customerId, approvedTier],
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

  /** Writes a BVN + NIN pair in the exact shape the trusted reader binds on. */
  async function seedIdentity(customerId: string, revision: string): Promise<void> {
    // The customer's own BVN/NIN consent, granted from the customer session the reader requires.
    const sessionId = randomUUID();
    const credentialId = randomUUID();
    await dataSource.query(
      `INSERT INTO customer_authentication_credentials
         (id,customer_id,credential_type,password_hash,hash_algorithm,password_version)
       VALUES ($1,$2,'PASSWORD','$argon2id$v=19$m=65536,t=3,p=4$arena12$tier3fixture','ARGON2ID',1)`,
      [credentialId, customerId],
    );
    await dataSource.query(
      `INSERT INTO authentication_sessions
         (id,customer_id,credential_id,token_hash,audience,status,issued_at,expires_at,last_seen_at)
       VALUES ($1,$2,$3,$4,'customer-api','ACTIVE',clock_timestamp() - interval '1 hour',
               clock_timestamp() + interval '1 day',clock_timestamp())`,
      [
        sessionId,
        customerId,
        credentialId,
        randomUUID().replace(/-/g, '').padEnd(64, 'a').slice(0, 64),
      ],
    );
    for (const kind of ['BVN', 'NIN'] as const) {
      const consentId = randomUUID();
      await dataSource.query(
        `INSERT INTO kyc_consents
           (id,customer_id,session_id,kind,notice_version,actor_id,identity_revision,provider,
            route_version,granted_at,expires_at)
         VALUES ($1,$2,$3,$4,'a12-t3-v1',$2,$5,'MONNIFY',1,
                 clock_timestamp() - interval '1 hour', clock_timestamp() + interval '1 day')`,
        [consentId, customerId, sessionId, kind, revision],
      );
      const attemptId = randomUUID();
      await dataSource.query(
        `INSERT INTO kyc_verification_attempts
           (id,customer_id,consent_id,request_id,kind,provider,policy_version,request_mac,identity_mac,
            mac_key_version,provider_route_version,outcome,identity_revision,completed_at,expires_at)
         VALUES ($1,$2,$3,$4,$5,'MONNIFY','a12-t3-v1',$6,$6,'test-v1',1,'MATCH',$7::bigint,
                 clock_timestamp() - interval '1 hour', clock_timestamp() + interval '1 day')`,
        [
          attemptId,
          customerId,
          consentId,
          randomUUID(),
          kind,
          randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64),
          revision,
        ],
      );
      await dataSource.query(
        `INSERT INTO kyc_identity_claims(id,kind,identifier_mac,customer_id,attempt_id,status)
         VALUES ($1,$2,$3,$4,$5,'VERIFIED')`,
        [
          randomUUID(),
          kind,
          randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64),
          customerId,
          attemptId,
        ],
      );
    }
  }

  /**
   * Ages the recorded address window. The migration makes a recorded expiry immutable, so this is
   * the single place the trigger legitimately yields — and only for a disposable acceptance
   * database, to simulate the passage of time.
   */
  async function ageAddressEvidence(customerId: string): Promise<void> {
    await dataSource.query(`SET session_replication_role = replica`);
    try {
      await dataSource.query(
        `UPDATE kyc_verification_attempts
            SET completed_at = completed_at - interval '400 days',
                expires_at = clock_timestamp() - interval '1 hour'
          WHERE customer_id=$1 AND kind='ADDR'`,
        [customerId],
      );
    } finally {
      await dataSource.query(`SET session_replication_role = origin`);
    }
  }

  /**
   * The checker is an institution officer, not a platform-wide administrator: the promotion has to
   * pass institution scope as well as maker/checker separation. Without this the scope guard
   * correctly answers "not found" for an enrolled customer.
   */
  async function assignCheckerToInstitution(institutionId: string): Promise<void> {
    await dataSource.query(
      `INSERT INTO workforce_institution_assignments
         (principal_id, institution_id, status, granted_by, granted_at)
       VALUES ($1,$2,'ACTIVE','a12-t3-scope-review',clock_timestamp())
       ON CONFLICT DO NOTHING`,
      [PRINCIPALS.checker, institutionId],
    );
  }

  async function maxPerTx(customerId: string): Promise<{ minor: string; source: string } | null> {
    const config = await moduleRef
      .get(
        (await import('../src/customer-onboarding/customer-effective-configuration.service'))
          .CustomerEffectiveConfigurationService,
      )
      .evaluate(customerId);
    const product = config.products.find((entry) => entry.productCode === 'WALLET_TRANSFER');
    const limit = product?.limits.find((entry) => entry.dimension === 'MAX_AMOUNT_PER_TX');
    return limit ? { minor: String(limit.limitValueMinor), source: String(limit.source) } : null;
  }

  /* --------------------------------------------------------------------- tests ----------- */

  it('the evidence store accepts ADDR and refuses every other new kind', async () => {
    const { customerId, revision } = await seedCustomer('LEVEL_2');
    await seedIdentity(customerId, revision);

    await dataSource.query(
      `INSERT INTO kyc_consents
         (id,customer_id,session_id,kind,notice_version,actor_id,identity_revision,provider,
          route_version,granted_at,expires_at)
       VALUES (gen_random_uuid(),$1,NULL,'ADDR','a12-t3-v1',$1,$2,'DOJAH',1, clock_timestamp(),
               clock_timestamp() + interval '1 day')`,
      [customerId, revision],
    );

    for (const kind of ['BIO', 'UTIL', 'GPS', 'SELF']) {
      await expect(
        dataSource.query(
          `INSERT INTO kyc_consents
             (id,customer_id,session_id,kind,notice_version,actor_id,identity_revision,provider,
              route_version,granted_at,expires_at)
           VALUES (gen_random_uuid(),$1,NULL,$2,'a12-t3-v1',$1,$3,'DOJAH',1, clock_timestamp(),
                   clock_timestamp() + interval '1 day')`,
          [customerId, kind, revision],
        ),
      ).rejects.toThrow(/kind_check/);
    }
  });

  it('address evidence cannot be recorded without an approved lifetime', async () => {
    const { customerId, revision } = await seedCustomer('LEVEL_2');
    const consentId = randomUUID();
    await dataSource.query(
      `INSERT INTO kyc_consents
         (id,customer_id,session_id,kind,notice_version,actor_id,identity_revision,provider,
          route_version,granted_at,expires_at)
       VALUES ($1,$2,NULL,'ADDR','a12-t3-v1',$2,$3,'DOJAH',1, clock_timestamp(),
               clock_timestamp() + interval '1 day')`,
      [consentId, customerId, revision],
    );
    await expect(
      dataSource.query(
        `INSERT INTO kyc_verification_attempts
           (id,customer_id,consent_id,request_id,kind,provider,policy_version,request_mac,
            identity_mac,mac_key_version,provider_route_version,outcome,identity_revision,
            completed_at,expires_at)
         VALUES (gen_random_uuid(),$1,$2,gen_random_uuid(),'ADDR','DOJAH','a12-t3-v1',
                 repeat('a',64),repeat('b',64),'test-v1',1,'MATCH',$3::bigint,clock_timestamp(),
                 clock_timestamp() + interval '1 day')`,
        [customerId, consentId, revision],
      ),
    ).rejects.toThrow(/lifetime_required_check/);
  });

  it('a pending address answer is recorded without an expiry and cannot be usable evidence', async () => {
    await seedAddressRoute();
    await seedLifetime('ADDR', 60 * 60 * 24 * 90);
    const { customerId } = await seedCustomer('LEVEL_2', '77 Pending Street');

    const result = await address.submitVerification(submitter, customerId, randomUUID());
    expect(result.outcome).toBe('REVIEW');
    // The policy is named (so the record says which lifetime governed it) but no expiry is written.
    expect(result.expiresAt).toBeNull();
    expect(result.evidenceLifetimePolicyId).toBeTruthy();

    const snapshot = await dataSource.transaction((manager) => reader.read(manager, customerId));
    const addressRows = snapshot!.evidence.filter((row) => row.type === 'ADDRESS_VERIFICATION');
    expect(addressRows.every((row) => row.status !== 'VERIFIED')).toBe(true);
  });

  it('the reviewer projection says what staff can rely on, and never calls an unconfirmed answer usable', async () => {
    await seedAddressRoute();
    await seedLifetime('ADDR', 60 * 60 * 24 * 90);

    // Nothing recorded yet: staff must be told "none", not shown an empty usable row.
    const empty = await seedCustomer('LEVEL_2', '5 Nothing Recorded Close');
    const before = await address.evidenceFor(empty.customerId);
    expect(before).toMatchObject({ latest: null, usable: false });

    // A verified answer is usable, carries the expiry the policy produced, and names the revision.
    const verified = await seedCustomer('LEVEL_2', '12 Arena Close');
    const result = await address.submitVerification(submitter, verified.customerId, randomUUID());
    expect(result.outcome).toBe('VERIFIED');
    const shown = await address.evidenceFor(verified.customerId);
    expect(shown.usable).toBe(true);
    expect(shown.latest).toMatchObject({ outcome: 'VERIFIED', expired: false });
    expect(shown.latest!.expiresAt).toBeTruthy();
    expect(new Date(shown.latest!.expiresAt!).getTime()).toBeGreaterThan(Date.now());
    expect(shown.identityRevision).toBe(verified.revision);

    // An unconfirmed answer is still REPORTED (staff need to know a visit happened) but is not usable.
    const pending = await seedCustomer('LEVEL_2', '77 Pending Street');
    await address.submitVerification(submitter, pending.customerId, randomUUID());
    const pendingShown = await address.evidenceFor(pending.customerId);
    expect(pendingShown.usable).toBe(false);
    expect(pendingShown.latest).toMatchObject({ outcome: 'REVIEW', expiresAt: null });
  });

  it('a completed visit without a positive indication is UNKNOWN, never VERIFIED', async () => {
    await seedAddressRoute();
    await seedLifetime('ADDR', 60 * 60 * 24 * 90);
    const { customerId } = await seedCustomer('LEVEL_2', '99 Unverified Street');
    const result = await address.submitVerification(submitter, customerId, randomUUID());
    expect(result.outcome).toBe('UNKNOWN');
    expect(result.expiresAt).toBeNull();
  });

  it('reports no lifetime for address evidence until one is approved, and never invents one', async () => {
    const before = await lifetimes.report();
    const addressBefore = before.find((row) => row.evidenceKind === 'ADDR')!;
    // No default period exists. Tier 3 stays shut, and staff are told why, until a decision lands.
    expect(addressBefore).toMatchObject({
      configured: false,
      lifetimeSeconds: null,
      approvedAt: null,
      approvedBy: null,
    });

    await seedLifetime('ADDR', 60 * 60 * 24 * 90);
    const after = await lifetimes.report();
    const addressAfter = after.find((row) => row.evidenceKind === 'ADDR')!;
    expect(addressAfter.configured).toBe(true);
    expect(addressAfter.lifetimeSeconds).toBe(60 * 60 * 24 * 90);
    // The lifetime names the person who approved it, and that person is not the requester:
    // a lifetime is a maker/checker decision, never a unilateral one.
    expect(addressAfter.approvedBy).toBe('a1200000-0000-4000-8000-000000000008');
    expect(addressAfter.approvedBy).not.toBe('a1200000-0000-4000-8000-000000000007');
    expect(addressAfter.approvedAt).not.toBeNull();
    // The synthetic policy is scoped to ADDR: it cannot silently license identity evidence.
    expect(after.find((row) => row.evidenceKind === 'BVN')!.configured).toBe(false);
  });

  it('verification refuses to run at all when no lifetime policy is approved', async () => {
    await seedAddressRoute();
    const { customerId } = await seedCustomer('LEVEL_2');
    await expect(address.submitVerification(submitter, customerId, randomUUID())).rejects.toThrow(
      /No approved evidence lifetime policy/,
    );
    const outcomes = await dataSource.query<Array<{ c: string }>>(
      `SELECT count(*)::text AS c FROM kyc_verification_attempts WHERE customer_id=$1 AND kind='ADDR'`,
      [customerId],
    );
    expect(outcomes[0]!.c).toBe('0');
  });

  it('verified, current address evidence is read as VERIFIED ADDRESS bound to the identity revision', async () => {
    await seedAddressRoute();
    await seedLifetime('ADDR', 60 * 60 * 24 * 90);
    const { customerId, revision } = await seedCustomer('LEVEL_2');
    const result = await address.submitVerification(submitter, customerId, randomUUID());
    expect(result.outcome).toBe('VERIFIED');
    expect(result.expiresAt).not.toBeNull();

    const snapshot = await dataSource.transaction((manager) => reader.read(manager, customerId));
    const row = snapshot!.evidence.find((item) => item.type === 'ADDRESS_VERIFICATION');
    expect(row).toMatchObject({ status: 'VERIFIED', identityRevision: revision });
    expect(row!.expiresAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('a customer whose address evidence stopped being current cannot reach Level 3', async () => {
    await seedAddressRoute();
    await seedLifetime('ADDR', 60 * 60 * 24 * 90);
    await seedTierPolicy(true);
    const { customerId, revision } = await seedCustomer('LEVEL_2');
    await seedIdentity(customerId, revision);
    await address.submitVerification(submitter, customerId, randomUUID());

    // The reader is the only thing that can report the tier; a lapsed window is invisible to it.
    const before = await dataSource.transaction((manager) => reader.read(manager, customerId));
    expect(
      before!.evidence.some((e) => e.type === 'ADDRESS_VERIFICATION' && e.status === 'VERIFIED'),
    ).toBe(true);

    await ageAddressEvidence(customerId);
    const after = await dataSource.transaction((manager) => reader.read(manager, customerId));
    expect(
      after!.evidence.some((e) => e.type === 'ADDRESS_VERIFICATION' && e.status === 'VERIFIED'),
    ).toBe(false);
  });

  it('the submitter cannot approve their own Tier 3 upgrade, even from another session', async () => {
    await seedAddressRoute();
    await seedLifetime('ADDR', 60 * 60 * 24 * 90);
    await seedTierPolicy(true);
    const { customerId, revision } = await seedCustomer('LEVEL_2');
    await seedIdentity(customerId, revision);
    await address.submitVerification(submitter, customerId, randomUUID());

    const request = await moduleRef
      .get(
        (await import('../src/kyc-verification/kyc-tier3-upgrade.service')).KycTier3UpgradeService,
      )
      .request(submitter, customerId, 'Customer supplied a provider-verified residential address');
    expect(request.approvalId).toBeTruthy();

    const upgrades = moduleRef.get(
      (await import('../src/kyc-verification/kyc-tier3-upgrade.service')).KycTier3UpgradeService,
    );

    // Same principal, different session.
    const selfDecision = await upgrades.approve(
      submitterSecondSession,
      request.requestId,
      'Self-approval attempt from a second session',
    );
    expect(selfDecision).toMatchObject({ approved: false, reason: 'SELF_APPROVAL_FORBIDDEN' });
    expect(selfDecision.tier).toBeNull();

    // And the governed approval service refuses it independently, by principal identity.
    const governed = await approvals.approve({
      principal: submitterSecondSession,
      approvalId: request.approvalId,
    });
    expect(governed).toMatchObject({ approved: false, reason: 'SELF_APPROVAL_FORBIDDEN' });

    // The customer is still Level 2.
    const customer = await dataSource.query<Array<{ kyc_level: string }>>(
      `SELECT kyc_level FROM customers WHERE id=$1`,
      [customerId],
    );
    expect(customer[0]!.kyc_level).toBe('LEVEL_2');
  });

  it('a customer with no address evidence at all cannot even request a Tier 3 upgrade', async () => {
    await seedAddressRoute();
    await seedLifetime('ADDR', 60 * 60 * 24 * 90);
    await seedTierPolicy(true);
    const { customerId, revision } = await seedCustomer('LEVEL_2');
    await seedIdentity(customerId, revision);
    // No address verification is submitted: the store holds nothing to rely on.

    const upgrades = moduleRef.get(
      (await import('../src/kyc-verification/kyc-tier3-upgrade.service')).KycTier3UpgradeService,
    );
    await expect(
      upgrades.request(submitter, customerId, 'Customer supplied a verified residential address'),
    ).rejects.toThrow(/No current verified address evidence/);

    const customer = await dataSource.query<Array<{ kyc_level: string }>>(
      `SELECT kyc_level FROM customers WHERE id=$1`,
      [customerId],
    );
    expect(customer[0]!.kyc_level).toBe('LEVEL_2');
    const requests = await dataSource.query<Array<{ count: string }>>(
      `SELECT count(*)::text AS count FROM kyc_tier3_address_upgrade_requests WHERE customer_id=$1`,
      [customerId],
    );
    expect(requests[0]!.count).toBe('0');
  });

  it('verified address evidence still cannot activate Tier 3 when the commercial configuration is missing', async () => {
    await seedAddressRoute();
    await seedLifetime('ADDR', 60 * 60 * 24 * 90);
    await seedTierPolicy(true);
    // A customer product IS enabled, so a missing class/fee is a genuine customer-configuration
    // gap (not the "no products configured at all" environment state the transition ignores).
    // Deliberately NO approved default class and NO fee rule.
    await dataSource.query(
      `INSERT INTO products (code, name, domain, status, enabled, configuration_status,
                             product_scope, currency, created_by)
       VALUES ('WALLET_TRANSFER','Wallet Transfer','CUSTOMER','ACTIVE',true,'CONFIGURED','V1','NGN','a12-t3')
       ON CONFLICT (code) DO UPDATE SET status='ACTIVE', enabled=true, configuration_status='CONFIGURED'`,
    );
    const { customerId, revision } = await seedCustomer('LEVEL_2');
    await seedIdentity(customerId, revision);
    await address.submitVerification(submitter, customerId, randomUUID());

    const upgrades = moduleRef.get(
      (await import('../src/kyc-verification/kyc-tier3-upgrade.service')).KycTier3UpgradeService,
    );
    const request = await upgrades.request(
      submitter,
      customerId,
      'Customer supplied a provider-verified residential address',
    );
    await upgrades.approve(checker, request.requestId, 'Independently checked');

    // The tier decision itself succeeds, and the runtime gate still refuses financial access:
    // a tier is not an entitlement while the commercial configuration is incomplete.
    const customer = await dataSource.query<Array<{ kyc_level: string }>>(
      `SELECT kyc_level FROM customers WHERE id=$1`,
      [customerId],
    );
    expect(customer[0]!.kyc_level).toBe('LEVEL_3');
    const restriction = await dataSource.query<Array<{ type: string; is_active: boolean }>>(
      `SELECT type, is_active FROM customer_restrictions WHERE customer_id=$1 AND is_active = true`,
      [customerId],
    );
    expect(restriction.some((row) => row.type === 'CONFIGURATION_REVIEW')).toBe(true);
    await expect(
      dataSource.transaction((manager) =>
        eligibility.require(manager, customerId, { lockMode: 'NONE' }),
      ),
    ).rejects.toThrow(/commercial configuration requires review/i);
  });

  it('an independent principal can approve, and the runtime ceiling follows the new tier', async () => {
    await seedAddressRoute();
    await seedLifetime('ADDR', 60 * 60 * 24 * 90);
    await seedTierPolicy(true);
    await dataSource.query(
      `INSERT INTO products (code, name, domain, status, enabled, configuration_status,
                             product_scope, currency, created_by)
       VALUES ('WALLET_TRANSFER','Wallet Transfer','CUSTOMER','ACTIVE',true,'CONFIGURED','V1','NGN','a12-t3')
       ON CONFLICT (code) DO UPDATE SET status='ACTIVE', enabled=true, configuration_status='CONFIGURED'`,
    );
    const institutionId = await createInstitution();
    await assignCheckerToInstitution(institutionId);
    for (const tier of ['LEVEL_1', 'LEVEL_2', 'LEVEL_3'] as const) {
      await seedLimitProfile(`A12_T3_TIER_CAP_${tier}`, CAPS[tier]);
    }
    await seedApprovedInstitutionTierPolicy(institutionId);
    await seedCommercialConfiguration();

    const { customerId, revision } = await seedCustomer('LEVEL_2');
    await seedIdentity(customerId, revision);
    await enrol(customerId, institutionId);
    await address.submitVerification(submitter, customerId, randomUUID());

    const upgrades = moduleRef.get(
      (await import('../src/kyc-verification/kyc-tier3-upgrade.service')).KycTier3UpgradeService,
    );
    const request = await upgrades.request(
      submitter,
      customerId,
      'Customer supplied a provider-verified residential address',
    );
    const approved = await upgrades.approve(checker, request.requestId, 'Independently checked');
    expect(approved).toMatchObject({ approved: true, tier: 'LEVEL_3' });

    const customer = await dataSource.query<Array<{ kyc_level: string }>>(
      `SELECT kyc_level FROM customers WHERE id=$1`,
      [customerId],
    );
    expect(customer[0]!.kyc_level).toBe('LEVEL_3');

    // The runtime gate now admits at the Level 3 approval, and the ceiling is the Level 3 profile.
    const tier = await dataSource.transaction((manager) =>
      eligibility.require(manager, customerId, { lockMode: 'NONE' }),
    );
    expect(tier).toBe('LEVEL_3');
    await expect(maxPerTx(customerId)).resolves.toEqual({
      minor: CAPS.LEVEL_3,
      source: 'TIER_POLICY',
    });
  });

  it('approval cannot promote once the address evidence has lapsed between request and decision', async () => {
    await seedAddressRoute();
    await seedLifetime('ADDR', 60 * 60 * 24 * 90);
    await seedTierPolicy(true);
    const { customerId, revision } = await seedCustomer('LEVEL_2');
    await seedIdentity(customerId, revision);
    await address.submitVerification(submitter, customerId, randomUUID());

    const upgrades = moduleRef.get(
      (await import('../src/kyc-verification/kyc-tier3-upgrade.service')).KycTier3UpgradeService,
    );
    const request = await upgrades.request(
      submitter,
      customerId,
      'Customer supplied a provider-verified residential address',
    );

    // The evidence lapses while the request is waiting for its checker.
    await ageAddressEvidence(customerId);

    await expect(upgrades.approve(checker, request.requestId, 'Checked')).rejects.toThrow(
      /Evidence requirements are not satisfied/,
    );
    const customer = await dataSource.query<Array<{ kyc_level: string }>>(
      `SELECT kyc_level FROM customers WHERE id=$1`,
      [customerId],
    );
    expect(customer[0]!.kyc_level).toBe('LEVEL_2');
    const decided = await dataSource.query<Array<{ status: string }>>(
      `SELECT status FROM kyc_tier3_address_upgrade_requests WHERE id=$1`,
      [request.requestId],
    );
    expect(decided[0]!.status).toBe('REFUSED');
  });

  /* --------------------------------------------------------------- governed helpers ------- */

  async function seedApprovedInstitutionTierPolicy(institutionId: string): Promise<void> {
    const { InstitutionKycLimitPolicyService } = await import(
      '../src/limit-catalog/institution-kyc-limit-policy.service'
    );
    const { ProtectedAuthorityService } = await import(
      '../src/authorization/protected-authority.service'
    );
    const authority = new ProtectedAuthorityService(dataSource, dataSource);
    const config = { get: () => true } as never;
    const governance = new InstitutionKycLimitPolicyService(
      dataSource,
      fixtureAuthorization,
      authority,
      config,
    );
    const policyMaker: AuthorizationPrincipal = {
      ...submitter,
      principalId: 'a1200000-0000-4000-8000-000000000003',
      scopes: ['limit.view', 'limit.modify'],
    };
    const policyChecker: AuthorizationPrincipal = {
      ...checker,
      principalId: 'a1200000-0000-4000-8000-000000000004',
      scopes: ['limit.view', 'limit.modify'],
    };
    const current = await governance.view(policyMaker, institutionId);
    const proposal = await governance.propose(policyMaker, {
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
          profileCode: `A12_T3_TIER_CAP_${tier}`,
        })),
      },
      reason: 'Arena 12 Tier 3: distinct approved cap per tier',
    } as never);
    await governance.decide(policyChecker, institutionId, proposal.id, true);
  }

  async function enrol(customerId: string, institutionId: string): Promise<void> {
    const approvalId = randomUUID();
    await dataSource.query(
      `INSERT INTO privileged_action_approvals
         (id, action_type, resource_type, resource_id, customer_id, action_fingerprint, policy,
          approval_scope, required_assurance, requester_principal_id, reason, status, is_emergency,
          requested_at, expires_at, version, created_at, updated_at)
       VALUES ($1,'CUSTOMER_INSTITUTION_ENROLMENT_CHANGE','CUSTOMER',$2::text,$2::uuid,$3,'{}'::jsonb,
               'privileged:approve','MFA','a12-t3-prepare',
               'Arena 12 Tier 3 synthetic enrolment','REQUESTED',FALSE,
               clock_timestamp(),clock_timestamp()+interval '1 hour',1,clock_timestamp(),
               clock_timestamp())`,
      [approvalId, customerId, randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64)],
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
                 'a12-t3',1,$5)`,
        [randomUUID(), customerId, institutionId, `a12t3-${customerId.slice(0, 8)}`, approvalId],
      );
    } finally {
      await dataSource.query(
        `ALTER TABLE customer_institution_enrolments ENABLE TRIGGER customer_institution_enrolment_guard`,
      );
    }
  }
});
