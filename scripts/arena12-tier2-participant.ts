/**
 * Arena 12 — second Tier 2 participant (recipient of the synthetic ceiling transfers).
 * DISPOSABLE DATABASE ONLY.
 *
 * The runtime ceiling proof needs a recipient that is itself a live, trusted identity, because
 * `TransferService` evaluates the INCOMING leg against the recipient and refuses the transfer
 * unless both customers are ACTIVE. Reusing the Tier 1 `receiver` customer (silently DRAFT/NONE)
 * would fail the walkthrough for a reason unrelated to the tier ceiling.
 *
 * The evidence triad written here is byte-for-byte the shape `scripts/tier1-admin-web-fixture.ts`
 * proves the governed reader accepts (`KycTierEvidenceReader`): a live consent bound to a
 * `customer-onboarding` session the customer owns, a completed MATCH attempt carrying the current
 * identity revision and provider route version, and a VERIFIED identity claim. If that reader ever
 * stops admitting this shape, this participant stops resolving LEVEL_2 and the walkthrough fails
 * loudly instead of silently weakening the check.
 *
 * Idempotent: removes and re-asserts only this customer's own evidence rows.
 *
 * Usage (from the repo root):
 *   DB_NAME=monienaija_t1 TIER12_FIXTURE_CONFIRM=disposable-database \
 *     npx ts-node --transpile-only scripts/arena12-tier2-participant.ts
 */
import 'dotenv/config';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';

import { AuditEvent } from '../src/operations/audit-event.entity';
import { AuditService } from '../src/operations/audit.service';
import { AuthorizationService } from '../src/authorization/authorization.service';
import { ProtectedAuthorityService } from '../src/authorization/protected-authority.service';
import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import { PrivilegedActionApproval } from '../src/authorization/privileged-action-approval.entity';
import { PrivilegedActionApprovalService } from '../src/authorization/privileged-action-approval.service';
import { SecurityEventHistory } from '../src/customer-authentication/security-event-history.entity';
import { CustomerInstitutionEnrolmentService } from '../src/institution/customer-institution-enrolment.service';

const CONFIRM = process.env.TIER12_FIXTURE_CONFIRM;
const DB_NAME = process.env.DB_NAME ?? 'monienaija';
const DISPOSABLE_PATTERN = /(^|[_-])t[0-9]+$|disposable|scratch|fixture/i;
const REFERENCE = 'a12-tier2-partner';
const PHONE = '+2348099000042';
const PROVIDER_ROUTE_VERSION = 1;
const POLICY_VERSION = 'arena12-tier2-participant-v1';

if (CONFIRM !== 'disposable-database') {
  console.error('REFUSED: set TIER12_FIXTURE_CONFIRM=disposable-database (disposable DB only)');
  process.exit(1);
}
if (!DISPOSABLE_PATTERN.test(DB_NAME)) {
  console.error(`REFUSED: database "${DB_NAME}" does not look disposable`);
  process.exit(1);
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

/**
 * Enrols the participant at the institution through the REAL governed maker/checker route
 * (`requestChange` → independent approval → `executeChange`), exactly as
 * `scripts/tier1-admin-web-fixture.ts` enrols its own customers. Transfer admission refuses a
 * half-attributed wallet pair, so a recipient without an ACTIVE enrolment cannot take part in the
 * ceiling proof at all.
 */
async function enrol(customerId: string, institutionId: string): Promise<string> {
  const auth = new AuthorizationService(
    dataSource,
    new AuditService(dataSource.getRepository(AuditEvent)),
  );
  const authority = new ProtectedAuthorityService(dataSource, dataSource);
  const audit = new AuditService(dataSource.getRepository(AuditEvent));
  const approvals = new PrivilegedActionApprovalService(
    dataSource.getRepository(PrivilegedActionApproval),
    dataSource.getRepository(SecurityEventHistory),
    dataSource,
    audit,
    auth,
    authority,
  );
  const enrolments = new CustomerInstitutionEnrolmentService(
    dataSource,
    approvals,
    audit,
    authority,
  );
  const existing = await dataSource.query<Array<{ id: string }>>(
    `SELECT id FROM customer_institution_enrolments
      WHERE customer_id = $1 AND institution_id = $2 AND status = 'ACTIVE' LIMIT 1`,
    [customerId, institutionId],
  );
  if (existing[0]) return existing[0].id;

  const reference = `a12-enrol-${customerId.slice(0, 8)}`;
  const statusReason = 'Synthetic Arena 12 Tier 2 participant enrolment';
  const requested = await enrolments.requestChange({
    customerId,
    institutionId,
    reference,
    targetStatus: 'ACTIVE' as never,
    statusReason,
    kycReuse: null,
    expiresInSeconds: 3600,
    principal: mfaPrincipal('arena12-fixture-ann-manager', 'AGENT_NETWORK_MANAGER', [
      'institution.enrolment.prepare',
    ]),
  });
  const approved = await approvals.approve({
    principal: mfaPrincipal('arena12-fixture-finance-controller', 'FINANCE_CONTROLLER', [
      'institution.enrolment.approve',
      // `privileged:approve` is the approval scope the governed registry stamps on this action;
      // a checker principal must carry it to decide the request.
      'privileged:approve',
    ]),
    approvalId: requested.approvalId,
    comment: 'Synthetic Arena 12 participant: approved enrolment',
  });
  if (!approved.approved) {
    throw new Error(`participant enrolment approval rejected: ${approved.reason ?? 'UNKNOWN'}`);
  }
  await enrolments.executeChange({
    customerId,
    institutionId,
    reference,
    targetStatus: 'ACTIVE' as never,
    statusReason,
    kycReuse: null,
    approvalId: requested.approvalId,
    expiresInSeconds: 3600,
    principal: mfaPrincipal('arena12-fixture-finance-controller', 'FINANCE_CONTROLLER', [
      'institution.enrolment.approve',
      'privileged:approve',
    ]),
  });
  const rows = await dataSource.query<Array<{ id: string }>>(
    `SELECT id FROM customer_institution_enrolments
      WHERE customer_id = $1 AND institution_id = $2 AND status = 'ACTIVE' LIMIT 1`,
    [customerId, institutionId],
  );
  if (!rows[0]) throw new Error('participant enrolment did not reach ACTIVE');
  return rows[0].id;
}

async function main(): Promise<void> {
  await dataSource.initialize();
  try {
    const existing = await dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM customers WHERE reference = $1 LIMIT 1`,
      [REFERENCE],
    );
    const customerId = existing[0]?.id ?? randomUUID();

    if (!existing[0]) {
      await dataSource.query(
        `INSERT INTO customers
           (id, reference, customer_type, status, kyc_level, kyc_status, is_synthetic, version,
            created_at, updated_at)
         VALUES ($1,$2,'INDIVIDUAL','ACTIVE','LEVEL_2','APPROVED',FALSE,1,
                 clock_timestamp(),clock_timestamp())`,
        [customerId, REFERENCE],
      );
      await dataSource.query(
        `INSERT INTO customer_profiles
           (id, customer_id, display_name, legal_name, first_name, date_of_birth, nationality,
            is_active, created_at, updated_at)
         VALUES ($1,$2,'Arena 12 tier two partner','Arena 12 tier two partner','Partner',
                 '1991-02-14','NG',TRUE,clock_timestamp(),clock_timestamp())`,
        [randomUUID(), customerId],
      );
      await dataSource.query(
        `INSERT INTO customer_contact_methods
           (customer_id, type, value, normalized_value, is_primary, verified_at, created_at, updated_at)
         VALUES ($1,'PHONE',$2,$2,TRUE,clock_timestamp(),clock_timestamp(),clock_timestamp())`,
        [customerId, PHONE],
      );
    } else {
      await dataSource.query(`UPDATE customers SET status = 'ACTIVE' WHERE id = $1`, [customerId]);
    }

    // Idempotent re-assertion of this customer's own evidence.
    await dataSource.query(
      `DELETE FROM kyc_identity_claims WHERE customer_id = $1
         AND attempt_id IN (SELECT id FROM kyc_verification_attempts WHERE customer_id = $1)`,
      [customerId],
    );
    await dataSource.query(`DELETE FROM kyc_verification_attempts WHERE customer_id = $1`, [
      customerId,
    ]);
    await dataSource.query(`DELETE FROM kyc_consents WHERE customer_id = $1`, [customerId]);
    await dataSource.query(
      `UPDATE customer_kyc_assessments SET is_current = FALSE
        WHERE customer_id = $1 AND is_current = TRUE`,
      [customerId],
    );
    await dataSource.query(
      `INSERT INTO customer_kyc_assessments
         (id, customer_id, kyc_level, kyc_status, reason, assessed_by, is_current, expires_at)
       VALUES ($1,$2,'LEVEL_2','APPROVED','ARENA12_TIER2_PARTICIPANT','arena12-participant',TRUE,
               clock_timestamp() + interval '30 days')`,
      [randomUUID(), customerId],
    );
    await dataSource.query(
      `UPDATE customers SET kyc_level='LEVEL_2', kyc_status='APPROVED', updated_at=clock_timestamp()
        WHERE id = $1`,
      [customerId],
    );

    await dataSource.query(
      `INSERT INTO kyc_customer_identity_revisions (customer_id, revision) VALUES ($1, 1)
       ON CONFLICT (customer_id) DO NOTHING`,
      [customerId],
    );
    const revisionRows = await dataSource.query<Array<{ revision: string }>>(
      `SELECT revision::text AS revision FROM kyc_customer_identity_revisions WHERE customer_id = $1`,
      [customerId],
    );
    const revision = String(revisionRows[0]?.revision);
    if (!revision) throw new Error('no identity revision row for the Arena 12 partner participant');

    const credentialRows = await dataSource.query<Array<{ id: string }>>(
      `SELECT id FROM customer_authentication_credentials
        WHERE customer_id = $1 AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1`,
      [customerId],
    );
    let credentialId = credentialRows[0]?.id;
    if (!credentialId) {
      credentialId = randomUUID();
      await dataSource.query(
        `INSERT INTO customer_authentication_credentials
           (id, customer_id, credential_type, password_hash, hash_algorithm, password_version, status)
         VALUES ($1,$2,'PASSWORD',
                 '$2b$10$arena12participantnotabcryptofanypassword000000000000000000000',
                 'BCRYPT',1,'ACTIVE')`,
        [credentialId, customerId],
      );
    }
    const sessionId = randomUUID();
    await dataSource.query(
      `INSERT INTO authentication_sessions
         (id, customer_id, credential_id, token_hash, audience, status, issued_at, expires_at,
          last_seen_at, onboarding_password_version)
       VALUES ($1,$2,$3,$4,'customer-onboarding','ACTIVE',clock_timestamp(),
               clock_timestamp() + interval '2 hours',clock_timestamp(),1)`,
      [
        sessionId,
        customerId,
        credentialId,
        createHash('sha256').update(randomUUID()).digest('hex'),
      ],
    );

    for (const kind of ['BVN', 'NIN'] as const) {
      const consentId = randomUUID();
      await dataSource.query(
        `INSERT INTO kyc_consents
           (id, customer_id, session_id, kind, notice_version, actor_id, identity_revision, provider,
            route_version, expires_at)
         VALUES ($1,$2,$3,$4,$5,$2,$6::bigint,'MONNIFY',$7,clock_timestamp() + interval '2 hours')`,
        [consentId, customerId, sessionId, kind, POLICY_VERSION, revision, PROVIDER_ROUTE_VERSION],
      );
      const attemptId = randomUUID();
      const identifierMac = createHmac(
        'sha256',
        `arena12-participant-${customerId}-${kind}-${randomUUID()}`,
      )
        .update(`synthetic-${kind.toLowerCase()}-${customerId.slice(0, 8)}`)
        .digest('hex');
      await dataSource.query(
        `INSERT INTO kyc_verification_attempts
           (id, customer_id, consent_id, request_id, kind, provider, policy_version, request_mac,
            identity_mac, mac_key_version, provider_route_version, outcome, identity_revision,
            completed_at, expires_at)
         VALUES ($1,$2,$3,$4,$5,'MONNIFY',$6,$7,$7,'fixture-v1',$8,'MATCH',$9::bigint,
                 clock_timestamp(),clock_timestamp() + interval '2 hours')`,
        [
          attemptId,
          customerId,
          consentId,
          randomUUID(),
          kind,
          POLICY_VERSION,
          createHash('sha256').update(`${customerId}:${kind}:${revision}`).digest('hex'),
          PROVIDER_ROUTE_VERSION,
          revision,
        ],
      );
      await dataSource.query(
        `INSERT INTO kyc_identity_claims (id, kind, identifier_mac, customer_id, attempt_id, status)
         VALUES ($1,$2,$3,$4,$5,'VERIFIED')`,
        [randomUUID(), kind, identifierMac, customerId, attemptId],
      );
    }

    // Enrol at the institution the Tier 2 subject is enrolled in, so both wallets share one
    // institutional context (transfer admission refuses a half-attributed pair).
    const institution = await dataSource.query<Array<{ institution_id: string }>>(
      `SELECT institution_id FROM customer_institution_enrolments
        WHERE customer_id = $1 AND status = 'ACTIVE' LIMIT 1`,
      [process.env.ARENA12_SUBJECT_CUSTOMER_ID ?? ''],
    );
    if (!institution[0]) {
      throw new Error(
        'ARENA12_SUBJECT_CUSTOMER_ID must name an enrolled customer (the Tier 2 subject)',
      );
    }
    await enrol(customerId, institution[0].institution_id);

    process.stdout.write(`ARENA12_PARTICIPANT ${customerId}\n`);
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exit(1);
});
