/**
 * B02 — synthetic prerequisites for the staff activation walkthrough. DISPOSABLE DATABASE ONLY.
 *
 * It builds on `scripts/tier1-admin-web-fixture.ts` (run that first; it seeds the tier policy,
 * customer classes, fee/limit profiles and the Tier 1 sender the tier-1 ceiling proof uses) and adds
 * exactly the three subjects the B02 acceptance run needs:
 *
 *   1. `unverifiedPhone` — a BUSINESS draft registered by staff with an UNVERIFIED primary phone and
 *      approved KYC evidence, so the refusal staff see is the verified-primary-phone gate and not a
 *      KYC or configuration problem.
 *   2. `tierOne` — an eligible Tier 1 BUSINESS draft with its own business NAME, so the directory can
 *      be searched by name as well as by business reference.
 *   3. `tierTwo` — the same for Tier 2 (BVN + NIN evidence, its own approved tier policy profile).
 *
 * Every subject is unmistakably synthetic: `is_synthetic` stays FALSE because the activation gate
 * refuses synthetic customers outright — instead the name, reference and phone range are all
 * labelled, and the run is confined to a database whose name matches the disposable pattern.
 *
 * Rules preserved: nothing here activates a customer, creates a wallet, issues a passcode/PIN, or
 * writes any commercial configuration. The KYC evidence it writes has the same shape the Customer
 * App's onboarding journey produces, because that is the state staff activation starts from.
 *
 * Usage (repo root, after `npm run build` and the tier-1 fixture):
 *   DB_NAME=monienaija_t1 B02_FIXTURE_CONFIRM=disposable-database \
 *     npx ts-node --transpile-only scripts/b02-activation-fixture.ts
 */
import 'dotenv/config';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, createHmac, randomUUID } from 'node:crypto';

import { DataSource } from 'typeorm';

import { AuditEvent } from '../src/operations/audit-event.entity';
import { AuditService } from '../src/operations/audit.service';
import { Customer } from '../src/customer/customer.entity';
import { CustomerAddress } from '../src/customer/customer-address.entity';
import { CustomerContactMethod } from '../src/customer/customer-contact-method.entity';
import { CustomerIdentityDocument } from '../src/customer/customer-identity-document.entity';
import { CustomerKycAssessment } from '../src/customer/customer-kyc-assessment.entity';
import { CustomerProfile } from '../src/customer/customer-profile.entity';
import { CustomerService } from '../src/customer/customer.service';

const CONFIRM = process.env.B02_FIXTURE_CONFIRM;
const DB_NAME = process.env.DB_NAME ?? 'monienaija';
const DISPOSABLE_PATTERN = /(^|[_-])t[0-9]+$|disposable|scratch|fixture|b02/i;
const ACTOR = 'b02-activation-fixture';
const OUT = path.resolve(process.env.B02_OUT_DIR || 'docs/integration/evidence/b02-activation');
const TIER1_OUT = path.resolve('docs/integration/evidence/tier1-admin-web/fixture.json');

type Tier = 'LEVEL_1' | 'LEVEL_2';

interface Subject {
  key: 'unverifiedPhone' | 'tierOne' | 'tierTwo';
  businessName: string;
  reference: string;
  phone: string;
  tier: Tier;
  verifyPhone: boolean;
  idNumber: string;
}

const SUBJECTS: Subject[] = [
  {
    key: 'unverifiedPhone',
    businessName: 'B02 Synthetic Unverified Phone Stores',
    reference: 'b02-unverified-phone',
    phone: '+2348099100001',
    tier: 'LEVEL_1',
    verifyPhone: false,
    idNumber: '22222222201',
  },
  {
    key: 'tierOne',
    businessName: 'B02 Synthetic Tier One Traders',
    reference: 'b02-tier1-eligible',
    phone: '+2348099100002',
    tier: 'LEVEL_1',
    verifyPhone: true,
    idNumber: '22222222202',
  },
  {
    key: 'tierTwo',
    businessName: 'B02 Synthetic Tier Two Logistics',
    reference: 'b02-tier2-eligible',
    phone: '+2348099100003',
    tier: 'LEVEL_2',
    verifyPhone: true,
    idNumber: '22222222203',
  },
];

function fail(message: string): never {
  console.error(`B02 FIXTURE REFUSED: ${message}`);
  process.exit(1);
}

if (CONFIRM !== 'disposable-database') {
  fail('set B02_FIXTURE_CONFIRM=disposable-database only against a disposable database');
}
if (!DISPOSABLE_PATTERN.test(DB_NAME)) {
  fail(`database "${DB_NAME}" does not look disposable (expected a *_tN / disposable name)`);
}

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
const one = async <T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T | undefined> => (await q<T>(sql, params))[0];

/** Creates (or reuses) the draft through the product's own governed creation path. */
async function ensureDraft(subject: Subject): Promise<{ id: string; reference: string }> {
  const existing = await one<{ id: string; reference: string }>(
    `SELECT id, reference FROM customers WHERE reference = $1`,
    [subject.reference],
  );
  if (existing) return existing;
  const customers = new CustomerService(
    dataSource.getRepository(Customer),
    dataSource.getRepository(CustomerProfile),
    dataSource.getRepository(CustomerAddress),
    dataSource.getRepository(CustomerContactMethod),
    dataSource.getRepository(CustomerIdentityDocument),
    dataSource.getRepository(CustomerKycAssessment),
    dataSource,
    new AuditService(dataSource.getRepository(AuditEvent)),
    undefined as never,
  );
  const created = await customers.create({
    type: 'BUSINESS' as never,
    reference: subject.reference,
    actor: ACTOR,
  });
  return { id: created.id, reference: created.reference };
}

/**
 * The state a completed Customer App onboarding leaves behind, written directly because these rows
 * have no workforce HTTP route: the business profile name, one primary phone (verified or not), a
 * live consent, a provider MATCH attempt bound to the current identity revision, a VERIFIED
 * ownership claim, identity documents and a current APPROVED assessment at the target tier.
 */
async function seedOnboardingState(subject: Subject, customerId: string): Promise<void> {
  // A business draft's profile is written by the registration wizard; the fixture writes the same
  // row directly so the directory can resolve the business NAME staff search by.
  await q(
    `INSERT INTO customer_profiles
       (id, customer_id, display_name, legal_name, is_active, created_at, updated_at)
     VALUES ($1, $2, $3, $3, TRUE, clock_timestamp(), clock_timestamp())
     ON CONFLICT (customer_id) WHERE is_active = TRUE AND deleted_at IS NULL
     DO UPDATE SET display_name = EXCLUDED.display_name, legal_name = EXCLUDED.legal_name,
                   updated_at = clock_timestamp()`,
    [randomUUID(), customerId, subject.businessName],
  );
  await q(
    `UPDATE customers SET customer_type = 'BUSINESS', updated_at = clock_timestamp()
      WHERE id = $1 AND customer_type <> 'BUSINESS'`,
    [customerId],
  );
  await q(`DELETE FROM customer_addresses WHERE customer_id = $1`, [customerId]);
  await q(
    `INSERT INTO customer_addresses
       (id, customer_id, type, line_one, city, state, country, postal_code, is_primary,
        created_at, updated_at)
     VALUES ($1, $2, 'BUSINESS', '1 Synthetic Activation Way', 'Kano', 'Kano', 'NG', '700001',
             TRUE, clock_timestamp(), clock_timestamp())`,
    [randomUUID(), customerId],
  ).catch((error) => {
    throw new Error(`could not seed the registered address: ${String(error.message)}`);
  });
  await q(`DELETE FROM customer_contact_methods WHERE customer_id = $1 AND type = 'PHONE'`, [
    customerId,
  ]);
  await q(
    `INSERT INTO customer_contact_methods
       (id, customer_id, type, value, normalized_value, is_primary, verified_at, created_at,
        updated_at)
     VALUES ($1, $2, 'PHONE', $3, $3, TRUE, ${subject.verifyPhone ? 'clock_timestamp()' : 'NULL'},
             clock_timestamp(), clock_timestamp())`,
    [randomUUID(), customerId, subject.phone],
  );

  // Identity documents back the onboarding workflow steps; the activation gate reads the trusted
  // evidence above, so a document row is bookkeeping rather than a second authority.
  await q(`DELETE FROM customer_identity_documents WHERE customer_id = $1`, [customerId]);
  await q(
    `INSERT INTO customer_identity_documents
       (id, customer_id, type, document_number, issuing_country, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 'NG', clock_timestamp(), clock_timestamp())`,
    [randomUUID(), customerId, subject.tier === 'LEVEL_2' ? 'NIN' : 'BVN', subject.idNumber],
  );
  // Identity revision is database-managed and ADVANCES on every identity-affecting write above
  // (profile, address, phone, documents). It is therefore read only now, after all of them, so the
  // evidence below binds to the revision the trusted reader will actually find.
  await q(
    `INSERT INTO kyc_customer_identity_revisions (customer_id, revision) VALUES ($1, 1)
     ON CONFLICT (customer_id) DO NOTHING`,
    [customerId],
  );
  const revisionRow = (
    await q<{ revision: string }>(
      `SELECT revision::text AS revision FROM kyc_customer_identity_revisions WHERE customer_id = $1`,
      [customerId],
    )
  )[0];
  if (!revisionRow) throw new Error(`no identity revision row for customer ${customerId}`);
  const revision = String(revisionRow.revision);

  // The registration (pre-claim) session the provider store writes: audience
  // `customer-onboarding`, owned by a decorative placeholder credential. NO passcode and NO
  // transaction PIN are created, so the account stays unclaimed.
  const credentialRows = await q<{ id: string }>(
    `SELECT id FROM customer_authentication_credentials
      WHERE customer_id = $1 AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1`,
    [customerId],
  );
  let credentialId = credentialRows[0]?.id;
  if (!credentialId) {
    credentialId = randomUUID();
    await q(
      `INSERT INTO customer_authentication_credentials
         (id, customer_id, credential_type, password_hash, hash_algorithm, password_version, status)
       VALUES ($1, $2, 'PASSWORD', $3, 'BCRYPT', 1, 'ACTIVE')`,
      [
        credentialId,
        customerId,
        '$2b$10$b02fixtureplaceholderhashvalue00000000000000000000000000000',
      ],
    );
  }
  const sessionId = randomUUID();
  await q(
    `INSERT INTO authentication_sessions
       (id, customer_id, credential_id, token_hash, audience, status, issued_at, expires_at,
        last_seen_at, onboarding_password_version)
     VALUES ($1, $2, $3, $4, 'customer-onboarding', 'ACTIVE', clock_timestamp(),
             clock_timestamp() + interval '2 hours', clock_timestamp(), 1)`,
    [sessionId, customerId, credentialId, createHash('sha256').update(randomUUID()).digest('hex')],
  );

  await q(`DELETE FROM kyc_identity_claims WHERE customer_id = $1`, [customerId]);
  await q(`DELETE FROM kyc_verification_attempts WHERE customer_id = $1`, [customerId]);
  await q(`DELETE FROM kyc_consents WHERE customer_id = $1`, [customerId]);
  await q(
    `UPDATE customer_kyc_assessments SET is_current = FALSE WHERE customer_id = $1 AND is_current = TRUE`,
    [customerId],
  );
  await q(
    `INSERT INTO customer_kyc_assessments
       (id, customer_id, kyc_level, kyc_status, reason, assessed_by, is_current, expires_at)
     VALUES ($1, $2, $3, 'APPROVED', 'B02 SYNTHETIC PREREQUISITE', $4, TRUE,
             clock_timestamp() + interval '30 days')`,
    [randomUUID(), customerId, subject.tier, 'b02-fixture-compliance'],
  );
  await q(
    `UPDATE customers SET kyc_level = $2, kyc_status = 'APPROVED', updated_at = clock_timestamp()
      WHERE id = $1`,
    [customerId, subject.tier],
  );

  // Tier 1 is satisfied by BVN alone; Tier 2 additionally requires NIN.
  const kinds: Array<'BVN' | 'NIN'> = subject.tier === 'LEVEL_2' ? ['BVN', 'NIN'] : ['BVN'];
  for (const kind of kinds) {
    const consentId = randomUUID();
    await q(
      `INSERT INTO kyc_consents
         (id, customer_id, session_id, kind, notice_version, actor_id, identity_revision, provider,
          route_version, expires_at)
       VALUES ($1, $2, $3, $4, 'b02-activation-fixture-v1', $2, $5::bigint, 'MONNIFY', $6,
               clock_timestamp() + interval '2 hours')`,
      [consentId, customerId, sessionId, kind, revision, 1],
    );
    const attemptId = randomUUID();
    const identifierMac = createHmac('sha256', `b02-fixture-${customerId}-${kind}`)
      .update(`synthetic-${kind.toLowerCase()}-${customerId.slice(0, 8)}`)
      .digest('hex');
    await q(
      `INSERT INTO kyc_verification_attempts
         (id, customer_id, consent_id, request_id, kind, provider, policy_version, request_mac,
          identity_mac, mac_key_version, provider_route_version, outcome, identity_revision,
          completed_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, 'MONNIFY', 'b02-activation-fixture-v1', $6, $6, 'fixture-v1',
               1, 'MATCH', $7::bigint, clock_timestamp(), clock_timestamp() + interval '2 hours')`,
      [
        attemptId,
        customerId,
        consentId,
        randomUUID(),
        kind,
        createHash('sha256').update(`${customerId}:${kind}:${revision}`).digest('hex'),
        revision,
      ],
    );
    await q(
      `INSERT INTO kyc_identity_claims (id, kind, identifier_mac, customer_id, attempt_id, status)
       VALUES ($1, $2, $3, $4, $5, 'VERIFIED')`,
      [randomUUID(), kind, identifierMac, customerId, attemptId],
    );
  }
}

/** Returns the customer to the pre-decision state so the run is repeatable, not a one-shot pass. */
async function rewind(customerId: string): Promise<void> {
  await q(
    `UPDATE customer_class_assignments
        SET is_active = FALSE, effective_to = clock_timestamp(), updated_at = clock_timestamp()
      WHERE customer_id = $1 AND is_active = TRUE AND source = 'TIER_DEFAULT'`,
    [customerId],
  );
  await q(
    `UPDATE customers SET status = 'DRAFT', updated_at = clock_timestamp()
      WHERE id = $1 AND status NOT IN ('DRAFT', 'CLOSED')`,
    [customerId],
  );
  await q(`DELETE FROM wallet_accounts WHERE customer_id = $1`, [customerId]);
}

async function countable(sql: string, params: unknown[] = []): Promise<number> {
  return Number((await one<{ n: string }>(sql, params))?.n ?? 0);
}

async function main(): Promise<void> {
  if (!fs.existsSync(TIER1_OUT)) {
    fail(`missing ${TIER1_OUT}; run scripts/tier1-admin-web-fixture.ts first`);
  }
  await dataSource.initialize();
  try {
    const summary: Record<string, unknown> = {};
    for (const subject of SUBJECTS) {
      const customer = await ensureDraft(subject);
      await rewind(customer.id);
      await seedOnboardingState(subject, customer.id);
      summary[subject.key] = {
        id: customer.id,
        reference: subject.reference,
        businessName: subject.businessName,
        phone: subject.phone,
        tier: subject.tier,
        phoneVerified: subject.verifyPhone,
        status: (
          await one<{ status: string }>(`SELECT status FROM customers WHERE id = $1`, [customer.id])
        )?.status,
      };
    }

    const walletStateBefore = {
      wallets: await countable(`SELECT count(*)::text AS n FROM wallet_accounts`),
      customerSignIns: await countable(
        `SELECT count(*)::text AS n FROM customer_sessions WHERE audience = 'customer-api'`,
      ).catch(async () => 0),
      transactionPins: await countable(
        `SELECT count(*)::text AS n FROM customer_transaction_pins`,
      ).catch(async () => 0),
      claimCredentials: await countable(
        `SELECT count(*)::text AS n FROM customer_credentials`,
      ).catch(async () => 0),
    };

    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(
      path.join(OUT, 'fixture.json'),
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          actor: ACTOR,
          database: DB_NAME,
          basis: path.relative(process.cwd(), TIER1_OUT),
          customers: summary,
          walletStateBefore,
        },
        null,
        2,
      ),
    );
    process.stdout.write(`${JSON.stringify({ customers: summary, walletStateBefore }, null, 2)}\n`);
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error) => {
  process.stderr.write(`B02 FIXTURE FAILED\n${error.stack || error.message}\n`);
  process.exit(1);
});
