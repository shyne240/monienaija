/**
 * Arena 12 — Tier 3 Admin Web fixture. DISPOSABLE DATABASE ONLY.
 *
 * Seeds exactly the authoritative state a real staffing pair needs to prove, from the shipped Admin
 * Web bundle over real HTTP:
 *
 *   1. an approved institution Tier policy with a DISTINCT cap per tier (so Tier 3's ceiling cannot
 *      be confused with Tier 2's);
 *   2. an approved tier policy whose Level 3 requires `ADDRESS_VERIFICATION` — the only non-identity
 *      evidence kind the store can hold;
 *   3. a governed Dojah `ADDRESS_VERIFICATION` route, proposed by SUPER_ADMIN and approved by
 *      COMPLIANCE through `KycProviderGovernanceService` (real maker/checker, not a written row);
 *   4. a customer at approved LEVEL_2 with the identity evidence, contact details, assessment and
 *      enrolment a real onboarding journey would have produced;
 *   5. two more customers, so the negative paths are proved on separate customers rather than by
 *      unwinding state: one whose commercial configuration is deliberately incomplete, and one that
 *      holds only identity evidence.
 *
 * DELIBERATELY ABSENT: any approved `ADDR` evidence lifetime. That is the owner's decision, and the
 * walkthrough first proves Tier 3 is blocked with the exact missing configuration, then approves a
 * lifetime through the governed maker/checker action and proves the upgrade. No default period is
 * ever written by this fixture.
 *
 * Usage (from the repo root, after `npm run build`):
 *   DB_NAME=monienaija_t3 TIER3_FIXTURE_CONFIRM=disposable-database \
 *     npx ts-node --transpile-only scripts/arena12-tier3-address-fixture.ts
 */
import 'dotenv/config';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';

import { DataSource } from 'typeorm';

import { AuditService } from '../src/operations/audit.service';
import { AuditEvent } from '../src/operations/audit-event.entity';
import { AuthorizationService } from '../src/authorization/authorization.service';
import { ProtectedAuthorityService } from '../src/authorization/protected-authority.service';
import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import { KycProviderGovernanceService } from '../src/kyc-verification/kyc-provider-governance.service';
import { KycTierPolicyService } from '../src/kyc-verification/kyc-tier-policy.service';
import { InstitutionKycLimitPolicyService } from '../src/limit-catalog/institution-kyc-limit-policy.service';
import type { ConfigService } from '@nestjs/config';
import type { Environment } from '../src/config/environment';

const CONFIRM = process.env.TIER3_FIXTURE_CONFIRM;
const DB_NAME = process.env.DB_NAME ?? 'monienaija';
const DISPOSABLE_PATTERN = /(^|[_-])t[0-9]+$|disposable|scratch|fixture/i;

/** Distinct approved ceiling per tier (kobo). A single shared profile would prove nothing. */
const TIER_CAPS: Record<'LEVEL_1' | 'LEVEL_2' | 'LEVEL_3', string> = {
  LEVEL_1: '500000000', // NGN 5,000,000
  LEVEL_2: '750000000', // NGN 7,500,000
  LEVEL_3: '2000000000', // NGN 20,000,000
};
const COMMERCIAL_CAP_MINOR = '5000000000'; // NGN 50,000,000 — higher, so it can never govern
const OTHER_LIMIT_MINOR = '900000000000';
const TIER_PROFILE = (tier: string) => `A12_T3_TIER_CAP_${tier}`;
const COMMERCIAL_PROFILE = 'A12_T3_COMMERCIAL_HIGH';
const CLASS_CODE = 'A12_T3_STANDARD';
const INSTITUTION_CODE = 'A12T3SYN';
const PRODUCT = 'WALLET_TRANSFER';
const ACTOR = 'arena12-tier3-fixture';

function fail(message: string): never {
  console.error(`ARENA12 TIER3 FIXTURE REFUSED: ${message}`);
  process.exit(1);
}
if (CONFIRM !== 'disposable-database') {
  fail('set TIER3_FIXTURE_CONFIRM=disposable-database only against a disposable database');
}
if (!DISPOSABLE_PATTERN.test(DB_NAME)) {
  fail(`database "${DB_NAME}" does not look disposable (expected a *_tN / disposable name)`);
}
if (process.env.NODE_ENV === 'production') fail('refused under NODE_ENV=production');

const dataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST === 'localhost' ? '127.0.0.1' : (process.env.DB_HOST ?? '127.0.0.1'),
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USER ?? 'monienaija',
  password: process.env.DB_PASSWORD ?? 'monienaija-pw',
  database: DB_NAME,
  synchronize: false,
  migrationsRun: false,
  entities: [`${__dirname}/../src/**/*.entity.ts`],
  migrations: [],
  logging: false,
});

const q = <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> =>
  dataSource.query(sql, params) as Promise<T[]>;

function mfaPrincipal(
  principalId: string,
  role: string,
  functions: string[],
): AuthorizationPrincipal {
  return {
    type: 'OPERATOR',
    principalId,
    sessionId: randomUUID(),
    roles: [role],
    scopes: functions,
    customerAccess: 'NONE',
    assuranceLevel: 'MFA',
  };
}

/** A permissive authorizer for seeding only: the governed services below still do their own work. */
const fixtureAuthorization = {
  authorize: async () => ({ allowed: true }),
} as unknown as AuthorizationService;

async function seedProductsAndLimits(): Promise<void> {
  await q(
    `INSERT INTO products (code,name,domain,status,enabled,configuration_status,product_scope,currency,created_by)
     VALUES ($1,'Wallet Transfer','CUSTOMER','ACTIVE',true,'CONFIGURED','V1','NGN',$2)
     ON CONFLICT (code) DO UPDATE SET status='ACTIVE',enabled=true,configuration_status='CONFIGURED'`,
    [PRODUCT, ACTOR],
  );
  const profiles: Array<[string, string]> = [
    [COMMERCIAL_PROFILE, COMMERCIAL_CAP_MINOR],
    ...(['LEVEL_1', 'LEVEL_2', 'LEVEL_3'] as const).map(
      (tier) => [TIER_PROFILE(tier), TIER_CAPS[tier]] as [string, string],
    ),
  ];
  for (const [code, cap] of profiles) {
    await q(
      `INSERT INTO limit_profiles(code,name,description,kind,status,enabled,configuration_status,created_by)
       VALUES ($1,$2,'Arena 12 Tier 3 fixture','UNIVERSAL','ACTIVE',true,'CONFIGURED',$3)
       ON CONFLICT (code) DO UPDATE SET status='ACTIVE',enabled=true,configuration_status='CONFIGURED'`,
      [code, `Arena 12 ${code}`, ACTOR],
    );
    await q(`DELETE FROM limit_rules WHERE limit_profile_code=$1`, [code]);
    for (const [dimension, minor] of [
      ['MAX_AMOUNT_PER_TX', cap],
      ['DAILY_AMOUNT', OTHER_LIMIT_MINOR],
      ['WEEKLY_AMOUNT', OTHER_LIMIT_MINOR],
      ['MONTHLY_AMOUNT', OTHER_LIMIT_MINOR],
      ['WALLET_BALANCE_MAX', OTHER_LIMIT_MINOR],
    ] as Array<[string, string]>) {
      await q(
        `INSERT INTO limit_rules(id,limit_profile_code,product,direction,channel,currency,dimension,
                                 limit_value_minor,limit_value_count,effective_from,effective_to,is_active,priority,created_by)
         VALUES ($1,$2,$3,'BOTH',NULL,'NGN',$4,$5,NULL,'2000-01-01T00:00:00.000Z',NULL,true,0,$6)`,
        [randomUUID(), code, PRODUCT, dimension, minor, ACTOR],
      );
    }
  }
  // The commercial profile is GLOBAL, so it is present but must never be the governing rule.
  await q(
    `INSERT INTO limit_assignments(id,limit_profile_code,subject_type,subject_id,segment_code,precedence,
                                   effective_from,effective_to,is_active,created_by)
     SELECT $1,$2,'GLOBAL',NULL,NULL,0,'2000-01-01T00:00:00.000Z',NULL,true,$3
     WHERE NOT EXISTS (SELECT 1 FROM limit_assignments WHERE subject_type='GLOBAL' AND is_active=true)`,
    [randomUUID(), COMMERCIAL_PROFILE, ACTOR],
  );
}

async function seedCommercialConfiguration(): Promise<string> {
  const existingClass = await q<{ id: string }>(`SELECT id FROM customer_classes WHERE code=$1`, [
    CLASS_CODE,
  ]);
  const classId = existingClass[0]?.id ?? randomUUID();
  if (!existingClass[0]) {
    await q(
      `INSERT INTO customer_classes(id,reference,code,name,kind,status,enabled,configuration_status,
                                    is_default,created_by,version,created_at,updated_at)
       VALUES ($1,$2,$3,'Arena 12 Tier 3 standard','CUSTOMER','ACTIVE',true,'CONFIGURED',false,$4,1,
               clock_timestamp(),clock_timestamp())`,
      [classId, `cc-${classId.slice(0, 8)}`, CLASS_CODE, ACTOR],
    );
  }
  for (const tier of ['LEVEL_1', 'LEVEL_2', 'LEVEL_3'] as const) {
    await q(
      `INSERT INTO customer_tier_default_classes(tier,class_id,status,approved_at,approved_by,reason,
                                                 created_by,updated_by,version,created_at,updated_at)
       VALUES ($1,$2,'APPROVED',clock_timestamp(),$3,'Arena 12 Tier 3 default class',$3,$3,1,
               clock_timestamp(),clock_timestamp())
       ON CONFLICT (tier) DO UPDATE SET class_id=EXCLUDED.class_id,status='APPROVED',
         approved_at=clock_timestamp(),updated_at=clock_timestamp()`,
      [tier, classId, ACTOR],
    );
  }
  await q(`DELETE FROM fee_rules WHERE product_code=$1`, [PRODUCT]);
  await q(
    `INSERT INTO fee_rules(id,product_code,currency,flat_fee_minor,percentage_bps,minimum_fee_minor,
                           maximum_fee_minor,vat_bps,effective_from,effective_to,priority,is_active,
                           created_by,version,created_at,updated_at,customer_class_code)
     VALUES ($1,$2,'NGN',10000,0,0,0,0,clock_timestamp()-interval '1 day',NULL,100,true,$3,1,
             clock_timestamp(),clock_timestamp(),$4)`,
    [randomUUID(), PRODUCT, ACTOR, CLASS_CODE],
  );
  return classId;
}

/**
 * A customer class that is deliberately NOT commercially complete: it exists and is approved, but
 * no fee rule is configured for it and no tier maps to it, so the effective-configuration
 * evaluation for a customer in this class reports a real gap.
 */
async function seedUnconfiguredClass(): Promise<string> {
  const code = 'A12_T3_UNCONFIGURED';
  const existing = await q<{ id: string }>(`SELECT id FROM customer_classes WHERE code=$1`, [code]);
  if (existing[0]) return existing[0].id;
  const id = randomUUID();
  await q(
    `INSERT INTO customer_classes(id,reference,code,name,kind,status,enabled,configuration_status,
                                  is_default,created_by,version,created_at,updated_at)
     VALUES ($1,$2,$3,'Arena 12 Tier 3 unconfigured','CUSTOMER','ACTIVE',true,'CONFIGURED',false,$4,1,
             clock_timestamp(),clock_timestamp())`,
    [id, `cc-${id.slice(0, 8)}`, code, ACTOR],
  );
  return id;
}

async function seedInstitution(): Promise<string> {
  const existing = await q<{ id: string }>(`SELECT id FROM financial_institutions WHERE code=$1`, [
    INSTITUTION_CODE,
  ]);
  if (existing[0]) return existing[0].id;
  const id = randomUUID();
  // Disposable DB only: the lifecycle guard has no route that approves an institution without a
  // live ceremony, so it is disabled for this single insert and immediately restored.
  await q(`ALTER TABLE financial_institutions DISABLE TRIGGER financial_institution_guard`);
  try {
    await q(
      `INSERT INTO financial_institutions
         (id,reference,code,legal_name,institution_type,status,created_by,version,created_at,updated_at,
          operational_approved_at,operational_approved_by)
       VALUES ($1,$2,$3,'Arena 12 Tier 3 synthetic institution','COMMERCIAL_BANK','APPROVED',$4,1,
               clock_timestamp(),clock_timestamp(),clock_timestamp(),$4)`,
      [id, `ref-${id.slice(0, 8)}`, INSTITUTION_CODE, ACTOR],
    );
  } finally {
    await q(`ALTER TABLE financial_institutions ENABLE TRIGGER financial_institution_guard`);
  }
  return id;
}

async function approveTierPolicies(institutionId: string): Promise<void> {
  const authority = new ProtectedAuthorityService(dataSource, dataSource);
  const config = { get: () => true } as unknown as ConfigService<Environment, true>;

  // 1) The tier decision policy: Level 3 requires provider-verified address evidence.
  const makerId = 'a12-t3-admin-maker';
  const checkerId = 'a12-t3-admin-checker';
  const empty = { all: [] as string[], any: [] as string[][] };
  const tierPolicy = new KycTierPolicyService(dataSource, fixtureAuthorization, authority);
  const versions = await tierPolicy.view(mfaPrincipal(makerId, 'SUPER_ADMIN', ['kyc.policy.view']));
  const head = await q<{ version: number }>(
    'SELECT version FROM kyc_tier_policy_head WHERE singleton=true',
  );
  if ((head[0]?.version ?? 0) === 0) {
    const proposal = await tierPolicy.propose(
      mfaPrincipal(makerId, 'SUPER_ADMIN', ['kyc.policy.propose']),
      {
        requestId: randomUUID(),
        expectedVersion: 0,
        definition: {
          regulatoryRequirementsConfirmed: true,
          effectiveFrom: '2020-01-01T00:00:00.000Z',
          effectiveUntil: null,
          regulatory: { LEVEL_1: empty, LEVEL_2: empty, LEVEL_3: empty },
          operator: {
            LEVEL_1: empty,
            LEVEL_2: empty,
            LEVEL_3: { all: ['ADDRESS_VERIFICATION'], any: [] },
          },
        },
      },
    );
    await tierPolicy.decide(
      mfaPrincipal(checkerId, 'COMPLIANCE', ['kyc.policy.approve']),
      proposal.id,
      true,
    );
  }
  void versions;

  // 2) The institution policy: one distinct approved profile per tier.
  const governance = new InstitutionKycLimitPolicyService(
    dataSource,
    fixtureAuthorization,
    authority,
    config,
  );
  const view = await governance.view(
    mfaPrincipal(makerId, 'SUPER_ADMIN', ['kyc.limits.view']),
    institutionId,
  );
  if (view.currentVersion === 0) {
    const proposal = await governance
      .propose(mfaPrincipal(makerId, 'SUPER_ADMIN', ['kyc.limits.propose']), {
        institutionId,
        requestId: randomUUID(),
        expectedVersion: view.currentVersion,
        reason: 'Arena 12 Tier 3 fixture: a distinct approved ceiling per tier',
        definition: {
          schemaVersion: 1,
          enabled: true,
          effectiveFrom: '2000-01-01T00:00:00.000Z',
          effectiveUntil: null,
          mappings: (['LEVEL_1', 'LEVEL_2', 'LEVEL_3'] as const).map((tier) => ({
            product: PRODUCT,
            currency: 'NGN',
            serviceClass: null,
            tier,
            disposition: 'PROFILE' as const,
            profileCode: TIER_PROFILE(tier),
          })),
        },
      })
      .catch(() => null);
    if (proposal) {
      await governance.decide(
        mfaPrincipal(checkerId, 'COMPLIANCE', ['kyc.limits.approve']),
        institutionId,
        (proposal as { id: string }).id,
        true,
      );
    }
  }
}

async function seedAddressRoute(): Promise<void> {
  const authority = new ProtectedAuthorityService(dataSource, dataSource);
  const governance = new KycProviderGovernanceService(dataSource, fixtureAuthorization, authority, {
    MONNIFY: false,
    DOJAH: false,
    PREMBLY: false,
    SYNTHETIC: false,
  });
  const maker = mfaPrincipal('a12-t3-provider-maker', 'SUPER_ADMIN', ['kyc.provider.propose']);
  const checker = mfaPrincipal('a12-t3-provider-checker', 'COMPLIANCE', ['kyc.provider.approve']);
  const view = await governance.view(maker);
  const proposal = await governance.propose(maker, {
    requestId: randomUUID(),
    expectedVersion: view.version,
    reason: 'ROUTING_CHANGE',
    configuration: {
      providers: {
        DOJAH: { enabled: true, capabilities: ['ADDRESS_VERIFICATION'] },
        MONNIFY: { enabled: false, capabilities: [] },
        SYNTHETIC: { enabled: false, capabilities: [] },
      },
      routes: {
        BVN: { primary: null, fallback: null },
        NIN: { primary: null, fallback: null },
        ADDRESS_VERIFICATION: { primary: 'DOJAH', fallback: null },
        ENHANCED_DUE_DILIGENCE: { primary: null, fallback: null },
      },
    },
  });
  await governance.decide(checker, proposal.id, true);
}

const ADDRESSES = {
  verified: { lineOne: '12 Arena Close', street: '12 Arena Close' },
  pending: { lineOne: '77 Pending Street', street: '77 Pending Street' },
  unverified: { lineOne: '9 Unverified Avenue', street: '9 Unverified Avenue' },
} as const;

async function seedCustomer(
  reference: string,
  tier: 'LEVEL_1' | 'LEVEL_2',
  street: string,
  withIdentityEvidence: boolean,
): Promise<string> {
  // Re-seeding RESETS the fixture customer in place rather than deleting it. Deleting a customer is
  // not always permitted — institution enrolments are protected by a trigger that requires them to
  // be closed, and several dozen tables RESTRICT the customer row — so the fixture clears only the
  // state it owns and keeps the identity. The business reference therefore stays stable across runs,
  // which is also what the browser acceptance navigates by.
  const prior = await q<{ id: string }>(`SELECT id FROM customers WHERE reference=$1`, [reference]);
  const customerId = prior[0]?.id ?? randomUUID();
  const existed = Boolean(prior[0]);

  if (existed) {
    await q(`DELETE FROM kyc_tier3_address_upgrade_requests WHERE customer_id=$1`, [customerId]);
    await q(`DELETE FROM kyc_identity_claims WHERE customer_id=$1`, [customerId]);
    await q(`DELETE FROM kyc_verification_attempts WHERE customer_id=$1`, [customerId]);
    await q(`DELETE FROM kyc_consents WHERE customer_id=$1`, [customerId]);
    await q(`DELETE FROM customer_kyc_assessments WHERE customer_id=$1`, [customerId]);
    // Reused customers keep their credentials and sessions, so a re-seed must not insert a second
    // active password credential — it reuses the existing one instead.
    await q(`DELETE FROM kyc_evaluation_refresh WHERE customer_id=$1`, [customerId]);
    // Class assignment is unique while active, so the previous one is cleared before re-assigning.
    await q(`DELETE FROM customer_class_assignments WHERE customer_id=$1`, [customerId]);
    await q(`UPDATE customers SET kyc_level=$2, kyc_status='APPROVED' WHERE id=$1`, [
      customerId,
      tier,
    ]);
    // A reused customer must still have an identity revision, and an existing one is never rewound:
    // the revision is monotonic in production, so the fixture only ever creates the missing row.
    await q(
      `INSERT INTO kyc_customer_identity_revisions(customer_id,revision) VALUES($1,1)
       ON CONFLICT (customer_id) DO NOTHING`,
      [customerId],
    );
  } else {
    await q(
      `INSERT INTO customers (id,reference,customer_type,status,kyc_level,kyc_status,is_synthetic,version)
     VALUES ($1,$2,'INDIVIDUAL','ACTIVE',$3,'APPROVED',false,1)`,
      [customerId, reference, tier],
    );
    // profile is restored below for new and reused customers alike
    await q(
      `INSERT INTO customer_contact_methods(customer_id,type,value,normalized_value,is_primary,verified_at)
     VALUES ($1,'PHONE',$2,$2,true,clock_timestamp())`,
      [customerId, `+2348${Math.floor(1000000000 + Math.random() * 899999999)}`],
    );
    await q(
      `INSERT INTO customer_addresses(id,customer_id,type,line_one,city,state,country,is_primary)
     VALUES ($1,$2,'RESIDENTIAL',$3,'Kano Municipal','Kano','NG',true)`,
      [randomUUID(), customerId, street],
    );
    await q(
      `INSERT INTO kyc_customer_identity_revisions(customer_id,revision) VALUES($1,1)
     ON CONFLICT (customer_id) DO NOTHING`,
      [customerId],
    );
  }

  // The directory row is only legible if the customer has a name, so the profile is restored for a
  // reused customer too — a reset must not leave the reference without a human label.
  // `customer_profiles` has no unique constraint on customer_id (only a primary key on id), so this
  // is an explicit update-then-insert rather than an upsert.
  const existingProfile = await q<{ id: string }>(
    `SELECT id FROM customer_profiles WHERE customer_id=$1 LIMIT 1`,
    [customerId],
  );
  if (existingProfile[0]) {
    await q(
      `UPDATE customer_profiles
          SET display_name='Arena 12 Tier 3', first_name='Arena', last_name='Three', is_active=true
        WHERE id=$1`,
      [existingProfile[0].id],
    );
  } else {
    await q(
      `INSERT INTO customer_profiles(customer_id,display_name,first_name,last_name,date_of_birth,is_active)
       VALUES ($1,'Arena 12 Tier 3','Arena','Three','1990-01-01',true)`,
      [customerId],
    );
  }

  // The provider-verification path refuses without a residential address on file, so the address
  // is restored for a reused customer too (the reset must not silently remove the thing under test).
  const existingAddress = await q<{ id: string }>(
    `SELECT id FROM customer_addresses WHERE customer_id=$1 AND type='RESIDENTIAL' LIMIT 1`,
    [customerId],
  );
  if (existingAddress[0]) {
    await q(
      `UPDATE customer_addresses
          SET line_one=$2, city='Kano Municipal', state='Kano', country='NG', is_primary=true
        WHERE id=$1`,
      [existingAddress[0].id, street],
    );
  } else {
    await q(
      `INSERT INTO customer_addresses(id,customer_id,type,line_one,city,state,country,is_primary)
       VALUES ($1,$2,'RESIDENTIAL',$3,'Kano Municipal','Kano','NG',true)`,
      [randomUUID(), customerId, street],
    );
  }
  // A primary contact is what the directory shows; restored for the same reason.
  const existingContact = await q<{ id: string }>(
    `SELECT id FROM customer_contact_methods WHERE customer_id=$1 AND is_primary=true LIMIT 1`,
    [customerId],
  );
  if (!existingContact[0]) {
    const phone = `+2348${Math.floor(1000000000 + Math.random() * 899999999)}`;
    await q(
      `INSERT INTO customer_contact_methods(customer_id,type,value,normalized_value,is_primary,verified_at)
       VALUES ($1,'PHONE',$2,$2,true,clock_timestamp())`,
      [customerId, phone],
    );
  }

  // A current assessment is required for the KYC workspace to render at all, so every re-seed
  // leaves one behind — a reset that dropped it made the panel silently disappear.
  await q(
    `INSERT INTO customer_kyc_assessments(id,customer_id,kyc_level,kyc_status,reason,assessed_by,is_current,expires_at)
     VALUES ($1,$2,$3,'APPROVED','ARENA12_TIER3_FIXTURE',$4,true,clock_timestamp()+interval '30 days')`,
    [randomUUID(), customerId, tier, ACTOR],
  );

  if (withIdentityEvidence) {
    // BVN + NIN as a completed onboarding journey leaves them: live consent, MATCH attempt bound to
    // the current revision and provider route version, and a VERIFIED claim.
    const revision = (
      await q<{ revision: string }>(
        `SELECT revision FROM kyc_customer_identity_revisions WHERE customer_id=$1`,
        [customerId],
      )
    )[0]!.revision;
    // The trusted reader only treats a customer-granted consent as genuine when it was recorded
    // from a live customer session (session_id set, actor = the customer, session audience
    // customer-api/customer-onboarding). A consent row with a NULL session and the customer as
    // actor is deliberately unreadable, so the fixture reproduces the same shape a real completed
    // onboarding leaves behind — exactly as the acceptance suite does.
    const sessionId = randomUUID();
    // Reuse the existing active credential on a re-seed: only one may exist per customer.
    const existingCredential = await q<{ id: string }>(
      `SELECT id FROM customer_authentication_credentials
        WHERE customer_id=$1 AND credential_type='PASSWORD' AND status='ACTIVE' LIMIT 1`,
      [customerId],
    );
    const credentialId = existingCredential[0]?.id ?? randomUUID();
    if (!existingCredential[0]) {
      await q(
        `INSERT INTO customer_authentication_credentials
           (id,customer_id,credential_type,password_hash,hash_algorithm,password_version)
         VALUES ($1,$2,'PASSWORD','$argon2id$v=19$m=65536,t=3,p=4$arena12$tier3fixture','ARGON2ID',1)`,
        [credentialId, customerId],
      );
    }
    await q(
      `INSERT INTO authentication_sessions
         (id,customer_id,credential_id,token_hash,audience,status,issued_at,expires_at,last_seen_at)
       VALUES ($1,$2,$3,$4,'customer-api','ACTIVE',clock_timestamp()-interval '1 hour',
               clock_timestamp()+interval '1 day',clock_timestamp())`,
      [
        sessionId,
        customerId,
        credentialId,
        randomUUID().replace(/-/g, '').padEnd(64, 'a').slice(0, 64),
      ],
    );
    for (const kind of ['BVN', 'NIN'] as const) {
      const consentId = randomUUID();
      await q(
        `INSERT INTO kyc_consents(id,customer_id,session_id,kind,notice_version,actor_id,granted_at,
                                  expires_at,identity_revision,provider,route_version)
         VALUES ($1,$2,$3,$4,'arena12-tier3-v1',$2,clock_timestamp()-interval '1 hour',
                 clock_timestamp()+interval '30 days',$5,'MONNIFY',1)`,
        [consentId, customerId, sessionId, kind, revision],
      );
      const mac = randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64);
      const attemptId = randomUUID();
      await q(
        `INSERT INTO kyc_verification_attempts
           (id,customer_id,consent_id,request_id,kind,provider,policy_version,request_mac,identity_mac,
            mac_key_version,provider_route_version,outcome,identity_revision,completed_at,expires_at)
         VALUES ($1,$2,$3,$4,$5,'MONNIFY','arena12-tier3-v1',$6,$6,'test-v1',1,'MATCH',$7,
                 clock_timestamp(),clock_timestamp()+interval '30 days')`,
        [attemptId, customerId, consentId, randomUUID(), kind, mac, revision],
      );
      await q(
        `INSERT INTO kyc_identity_claims(id,kind,identifier_mac,customer_id,attempt_id,status)
         VALUES ($1,$2,$3,$4,$5,'VERIFIED')`,
        [randomUUID(), kind, mac, customerId, attemptId],
      );
    }
  }
  return customerId;
}

/**
 * Enrols the customer through the governed shape: a REQUESTED change approval plus an ACTIVE
 * enrolment referencing it. The guard trigger is disabled only for the insert, exactly as the
 * ceiling-coverage suite does, because no disposable-only route can approve an enrolment ceremony.
 */
async function enrol(customerId: string, institutionId: string): Promise<void> {
  const prior = await q<{ id: string }>(
    `SELECT id FROM customer_institution_enrolments WHERE customer_id=$1 AND institution_id=$2`,
    [customerId, institutionId],
  );
  if (prior[0]) return;
  const approvalId = randomUUID();
  await q(
    `INSERT INTO privileged_action_approvals
       (id, action_type, resource_type, resource_id, customer_id, action_fingerprint, policy,
        approval_scope, required_assurance, requester_principal_id, reason, status, is_emergency,
        requested_at, expires_at, version, created_at, updated_at)
     VALUES ($1,'CUSTOMER_INSTITUTION_ENROLMENT_CHANGE','CUSTOMER',$2::text,$2::uuid,$3,'{}'::jsonb,
             'privileged:approve','MFA','a12-t3-prepare','Arena 12 Tier 3 synthetic enrolment',
             'REQUESTED',false,clock_timestamp(),clock_timestamp()+interval '1 hour',1,
             clock_timestamp(),clock_timestamp())`,
    [approvalId, customerId, randomUUID().replace(/-/g, '').padEnd(64, '0').slice(0, 64)],
  );
  await q(
    `ALTER TABLE customer_institution_enrolments DISABLE TRIGGER customer_institution_enrolment_guard`,
  );
  try {
    await q(
      `INSERT INTO customer_institution_enrolments
         (id,customer_id,institution_id,reference,status,financial_eligibility,kyc_reuse_authorized,
          effective_from,created_by,version,approval_id)
       VALUES ($1,$2,$3,$4,'ACTIVE','ELIGIBLE',false,clock_timestamp()-interval '1 day',$5,1,$6)`,
      [
        randomUUID(),
        customerId,
        institutionId,
        `a12t3-${customerId.slice(0, 8)}`,
        ACTOR,
        approvalId,
      ],
    );
  } finally {
    await q(
      `ALTER TABLE customer_institution_enrolments ENABLE TRIGGER customer_institution_enrolment_guard`,
    );
  }
}

async function main(): Promise<void> {
  await dataSource.initialize();
  const applied = await q<{ count: string }>(
    `SELECT count(*)::text AS count FROM typeorm_migrations WHERE name LIKE 'KycAddressEvidenceAndLifetime%'`,
  );
  if (applied[0]?.count !== '1') {
    fail('the Arena 12 address-evidence migration is not applied to this database');
  }

  await seedProductsAndLimits();
  const classId = await seedCommercialConfiguration();
  const institutionId = await seedInstitution();
  await approveTierPolicies(institutionId);
  await seedAddressRoute();

  const positive = await seedCustomer(
    'a12-t3-positive',
    'LEVEL_2',
    ADDRESSES.verified.street,
    true,
  );
  const missingConfig = await seedCustomer(
    'a12-t3-missing-config',
    'LEVEL_2',
    ADDRESSES.verified.street,
    true,
  );
  const identityOnly = await seedCustomer(
    'a12-t3-identity-only',
    'LEVEL_2',
    ADDRESSES.verified.street,
    true,
  );
  // Dedicated customers for the two "unusable provider answer" cases. Each has its own address in
  // the state under test, so the negative cases never have to rewrite the positive customer and
  // every run starts from the same fixture rather than from whatever an earlier run left behind.
  const pendingAddress = await seedCustomer(
    'a12-t3-pending-address',
    'LEVEL_2',
    ADDRESSES.pending.street,
    true,
  );
  const unverifiedAddress = await seedCustomer(
    'a12-t3-unverified-address',
    'LEVEL_2',
    ADDRESSES.unverified.street,
    true,
  );
  // Two more dedicated customers for the "was verified, is no longer usable" cases: the walkthrough
  // expires one customer's evidence and supersedes the other's with a later unusable answer, so the
  // positive customer is never touched by a negative case.
  const expiredEvidence = await seedCustomer(
    'a12-t3-expired-evidence',
    'LEVEL_2',
    ADDRESSES.verified.street,
    true,
  );
  const supersededEvidence = await seedCustomer(
    'a12-t3-superseded-evidence',
    'LEVEL_2',
    ADDRESSES.verified.street,
    true,
  );
  for (const id of [
    positive,
    missingConfig,
    identityOnly,
    pendingAddress,
    unverifiedAddress,
    expiredEvidence,
    supersededEvidence,
  ])
    await enrol(id, institutionId);

  // The "commercial configuration missing" customer gets its OWN class, which deliberately has no
  // fee rule for the product: a genuine per-customer gap (the product IS enabled), not the "no
  // products at all" environment state the transition deliberately ignores.
  //
  // It must NOT be expressed by deleting the shared fee rule. That rule is what makes the positive
  // customer's configuration complete, so deleting it made the positive path fail the
  // CONFIGURATION_REVIEW gate and no Tier 3 promotion could ever be demonstrated.
  const gapClassId = await seedUnconfiguredClass();
  // Real columns only, and no swallowed error: a failing insert here previously did nothing and
  // said nothing, so this customer silently kept a complete configuration and the case was
  // untestable.
  await q(
    `INSERT INTO customer_class_assignments(id,customer_id,class_id,is_active,effective_from,
                                            effective_to,source,reason,created_by,updated_by,
                                            version,created_at,updated_at)
     VALUES ($1,$2,$3,true,clock_timestamp()-interval '1 day',NULL,'MANUAL',
             'Arena 12 Tier 3 unconfigured class',$4,$4,1,clock_timestamp(),clock_timestamp())`,
    [randomUUID(), missingConfig, gapClassId, ACTOR],
  );
  // The positive customer is explicitly placed in the fully configured class, so the two cases
  // differ only in commercial configuration.
  await q(
    `INSERT INTO customer_class_assignments(id,customer_id,class_id,is_active,effective_from,
                                            effective_to,source,reason,created_by,updated_by,
                                            version,created_at,updated_at)
     VALUES ($1,$2,$3,true,clock_timestamp()-interval '1 day',NULL,'MANUAL',
             'Arena 12 Tier 3 configured class',$4,$4,1,clock_timestamp(),clock_timestamp())`,
    [randomUUID(), positive, classId, ACTOR],
  );

  const summary = {
    generatedAt: new Date().toISOString(),
    database: DB_NAME,
    institutionId,
    addressFixtureKey: {
      verified: ADDRESSES.verified.street,
      pending: ADDRESSES.pending.street,
      unverified: ADDRESSES.unverified.street,
    },
    customers: {
      positive: { id: positive, reference: 'a12-t3-positive', expectedTier: 'LEVEL_3' },
      missingConfig: { id: missingConfig, reference: 'a12-t3-missing-config' },
      identityOnly: { id: identityOnly, reference: 'a12-t3-identity-only' },
      pendingAddress: { id: pendingAddress, reference: 'a12-t3-pending-address' },
      unverifiedAddress: { id: unverifiedAddress, reference: 'a12-t3-unverified-address' },
      expiredEvidence: { id: expiredEvidence, reference: 'a12-t3-expired-evidence' },
      supersededEvidence: { id: supersededEvidence, reference: 'a12-t3-superseded-evidence' },
    },
    approvedTierCaps: TIER_CAPS,
    commercialCapMinor: COMMERCIAL_CAP_MINOR,
    tierProfiles: {
      LEVEL_1: TIER_PROFILE('LEVEL_1'),
      LEVEL_2: TIER_PROFILE('LEVEL_2'),
      LEVEL_3: TIER_PROFILE('LEVEL_3'),
    },
    classCode: CLASS_CODE,
    /** No lifetime exists yet: the walkthrough must prove Tier 3 is blocked, then approve one. */
    addressLifetimeApproved: false,
  };

  const out = path.resolve(process.env.ARENA12_T3_OUT || 'docs/integration/evidence/arena12-tier3');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'tier3-fixture.json'), `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  await dataSource.destroy();
}

main().catch((error) => {
  process.stderr.write(`${error && error.stack ? error.stack : String(error)}\n`);
  process.exit(1);
});
