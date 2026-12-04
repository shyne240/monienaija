#!/usr/bin/env node
'use strict';

/**
 * Build the three customer-class subjects for the label check.
 *
 *   tierDefault : DRAFT customer, KYC tier approved, an APPROVED tier default class for that tier,
 *                 and NO `customer_class_assignments` row. The registration review resolves
 *                 `STANDARD — Standard (TIER_DEFAULT)`; the class card's `/class` read resolves
 *                 `null`. This is the reported contradiction.
 *   explicit    : ACTIVE customer that staff explicitly re-assigned (a real `POST .../class`
 *                 switch), so a live row carries an explicit staff source.
 *   none        : customer with no live assignment and no applicable tier default (KYC not yet
 *                 verified), so nothing resolves at all — the genuine "unresolved" state.
 *
 * The three states are made simultaneously valid so one browser run can visit all three.
 * Nothing here re-implements class resolution: it only arranges rows and prerequisite evidence,
 * then records what the two real endpoints answer.
 *
 * Refuses any database whose name is not disposable-patterned.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Client } = require('pg');

const DB = process.env.DB_NAME || '';
if (!/disposable/i.test(DB)) {
  console.error(`refusing DB_NAME "${DB}": the name must contain "disposable"`);
  process.exit(1);
}
if (process.env.CLASS_FIXTURE_CONFIRM !== 'disposable-database') {
  console.error('set CLASS_FIXTURE_CONFIRM=disposable-database to confirm a disposable target');
  process.exit(1);
}

const OUT = path.resolve(process.env.CLASS_OUT_DIR || 'docs/integration/evidence/class-labels');
const API = process.env.CLASS_API_URL || 'http://127.0.0.1:4800';
const ADMIN = [process.env.CLASS_ADMIN_EMAIL || '', process.env.CLASS_ADMIN_PASSWORD || ''].filter(
  Boolean,
);
const ADMIN_EMAIL = process.env.CLASS_ADMIN_EMAIL || '';
const ADMIN_PASSWORD = process.env.CLASS_ADMIN_PASSWORD || '';

const client = new Client({
  host: process.env.DB_HOST ?? '127.0.0.1',
  port: Number(process.env.DB_PORT ?? 5432),
  user: process.env.DB_USER ?? 'monienaija',
  password: process.env.DB_PASSWORD ?? 'monienaija-pw',
  database: DB,
});

async function api(method, urlPath, body, token) {
  const res = await fetch(`${API}${urlPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed };
}

async function token() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    throw new Error('CLASS_ADMIN_EMAIL and CLASS_ADMIN_PASSWORD must be supplied in the environment');
  }
  const res = await api('POST', '/api/v1/internal/a2/workforce/local-admin-sessions', {
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
  });
  if (![200, 201].includes(res.status) || !res.body?.accessToken) {
    throw new Error(`admin sign-in failed: ${res.status}`);
  }
  return res.body.accessToken;
}

const SUBJECTS = [
  {
    key: 'tierDefault',
    reference: 'cls-tier-default',
    businessName: 'Cls Synthetic Tier Default Traders',
    tier: 'LEVEL_1',
    phoneSuffix: '500001',
    activate: false,
    state: 'tier default only — no assignment row',
  },
  {
    key: 'explicit',
    reference: 'cls-explicit',
    businessName: 'Cls Synthetic Explicit Assignment Stores',
    tier: 'LEVEL_1',
    phoneSuffix: '500002',
    activate: true,
    state: 'explicit staff switch',
  },
  {
    key: 'none',
    reference: 'cls-none',
    businessName: 'Cls Synthetic Unresolved Class Services',
    tier: 'NONE',
    phoneSuffix: '500003',
    activate: false,
    state: 'nothing resolves',
  },
];

/**
 * KYC evidence the activation gate requires: an approved current assessment plus a VERIFIED BVN
 * claim bound to the live identity revision. Mirrors `scripts/b02-activation-fixture.ts`, which is
 * where this shape was proven, so an activated subject reaches ACTIVE through the product's own
 * lifecycle route rather than a status write.
 */
async function seedKycEvidence(customerId, tier) {
  await client.query(
    `INSERT INTO kyc_customer_identity_revisions (customer_id, revision) VALUES ($1, 1)
     ON CONFLICT (customer_id) DO NOTHING`,
    [customerId],
  );
  const revision = (
    await client.query(
      `SELECT revision::text AS revision FROM kyc_customer_identity_revisions WHERE customer_id = $1`,
      [customerId],
    )
  ).rows[0]?.revision;
  if (!revision) throw new Error(`no identity revision row for customer ${customerId}`);

  const existingCredentials = await client.query(
    `SELECT id FROM customer_authentication_credentials
      WHERE customer_id = $1 AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1`,
    [customerId],
  );
  let credentialId = existingCredentials.rows[0]?.id;
  if (!credentialId) {
    credentialId = crypto.randomUUID();
    await client.query(
      `INSERT INTO customer_authentication_credentials
         (id, customer_id, credential_type, password_hash, hash_algorithm, password_version, status)
       VALUES ($1,$2,'PASSWORD',$3,'BCRYPT',1,'ACTIVE')`,
      [credentialId, customerId, '$2b$10$clsfixtureplaceholderhash000000000000000000000000000000'],
    );
  }
  const sessionId = crypto.randomUUID();
  await client.query(
    `INSERT INTO authentication_sessions
       (id, customer_id, credential_id, token_hash, audience, status, issued_at, expires_at,
        last_seen_at, onboarding_password_version)
     VALUES ($1,$2,$3,$4,'customer-onboarding','ACTIVE',clock_timestamp(),
             clock_timestamp() + interval '2 hours',clock_timestamp(),1)`,
    [sessionId, customerId, credentialId, crypto.createHash('sha256').update(crypto.randomUUID()).digest('hex')],
  );

  await client.query('DELETE FROM kyc_identity_claims WHERE customer_id = $1', [customerId]);
  await client.query('DELETE FROM kyc_verification_attempts WHERE customer_id = $1', [customerId]);
  await client.query('DELETE FROM kyc_consents WHERE customer_id = $1', [customerId]);
  await client.query(
    `UPDATE customer_kyc_assessments SET is_current = FALSE
      WHERE customer_id = $1 AND is_current = TRUE`,
    [customerId],
  );
  await client.query(
    `INSERT INTO customer_kyc_assessments
       (id, customer_id, kyc_level, kyc_status, reason, assessed_by, is_current, expires_at)
     VALUES ($1, $2, $3, 'APPROVED', 'CLS SYNTHETIC PREREQUISITE', $4, TRUE,
             clock_timestamp() + interval '30 days')`,
    [crypto.randomUUID(), customerId, tier, 'cls-fixture-compliance'],
  );
  await client.query(
    `UPDATE customers SET kyc_level = $2, kyc_status = 'APPROVED', updated_at = clock_timestamp()
      WHERE id = $1`,
    [customerId, tier],
  );

  const consentId = crypto.randomUUID();
  await client.query(
    `INSERT INTO kyc_consents
       (id, customer_id, session_id, kind, notice_version, actor_id, identity_revision, provider,
        route_version, expires_at)
     VALUES ($1,$2,$3,'BVN','cls-labels-fixture-v1',$2,$4::bigint,'MONNIFY',1,
             clock_timestamp() + interval '2 hours')`,
    [consentId, customerId, sessionId, revision],
  );
  const attemptId = crypto.randomUUID();
  const identifierMac = crypto
    .createHmac('sha256', `cls-fixture-${customerId}-BVN`)
    .update(`synthetic-bvn-${customerId.slice(0, 8)}`)
    .digest('hex');
  await client.query(
    `INSERT INTO kyc_verification_attempts
       (id, customer_id, consent_id, request_id, kind, provider, policy_version, request_mac,
        identity_mac, mac_key_version, provider_route_version, outcome, identity_revision,
        completed_at, expires_at)
     VALUES ($1,$2,$3,$4,'BVN','MONNIFY','cls-labels-fixture-v1',$5,$5,'fixture-v1',1,'MATCH',
             $6::bigint, clock_timestamp(), clock_timestamp() + interval '2 hours')`,
    [
      attemptId,
      customerId,
      consentId,
      crypto.randomUUID(),
      crypto.createHash('sha256').update(`${customerId}:BVN:${revision}`).digest('hex'),
      revision,
    ],
  );
  await client.query(
    `INSERT INTO kyc_identity_claims (id, kind, identifier_mac, customer_id, attempt_id, status)
     VALUES ($1,'BVN',$2,$3,$4,'VERIFIED')`,
    [crypto.randomUUID(), identifierMac, customerId, attemptId],
  );
}

/** An existing customer for this reference, or a freshly created DRAFT one. */
async function ensureCustomer(subject) {
  const found = await client.query(
    `SELECT id, reference, status, customer_type, kyc_level FROM customers WHERE reference = $1`,
    [subject.reference],
  );
  let row = found.rows[0];
  if (!row) {
    const id = crypto.randomUUID();
    await client.query(
      `INSERT INTO customers
         (id, reference, customer_type, status, kyc_level, kyc_status, is_synthetic, version,
          created_at, updated_at)
       VALUES ($1,$2,'BUSINESS',$3,$4,$5,false,1,clock_timestamp(),clock_timestamp())`,
      [
        id,
        subject.reference,
        subject.activate ? 'DRAFT' : 'DRAFT',
        subject.tier === 'NONE' ? 'NONE' : subject.tier,
        subject.tier === 'NONE' ? 'NOT_STARTED' : 'APPROVED',
      ],
    );
    await client.query(
      `INSERT INTO customer_profiles (customer_id, display_name, is_active) VALUES ($1,$2,TRUE)`,
      [id, subject.businessName],
    );
    row = { id, reference: subject.reference, status: 'DRAFT' };
  } else {
    // Re-runs must converge on the subject's intended KYC state, not on whatever a previous
    // partial run left behind: the tier is what decides whether a tier default applies.
    await client.query(
      `UPDATE customers SET kyc_level = $2, kyc_status = $3, updated_at = clock_timestamp()
        WHERE id = $1`,
      [
        row.id,
        subject.tier === 'NONE' ? 'NONE' : subject.tier,
        subject.tier === 'NONE' ? 'NOT_STARTED' : 'APPROVED',
      ],
    );
  }

  // A verified primary phone is both an activation prerequisite and a real profile fact.
  const phone = `+2348099${subject.phoneSuffix}`;
  await client.query(
    `DELETE FROM customer_contact_methods WHERE customer_id = $1 AND type = 'PHONE'`,
    [row.id],
  );
  await client.query(
    `INSERT INTO customer_contact_methods
       (id, customer_id, type, value, normalized_value, is_primary, verified_at)
     VALUES ($1,$2,'PHONE',$3,$3,TRUE,clock_timestamp())`,
    [crypto.randomUUID(), row.id, phone],
  );
  return row;
}

async function approvedTierDefault(tier) {
  const rows = await client.query(
    `SELECT m.status, c.code, c.name, c.enabled, c.status AS class_status,
            c.configuration_status, c.deleted_at
       FROM customer_tier_default_classes m JOIN customer_classes c ON c.id = m.class_id
      WHERE m.tier = $1`,
    [tier],
  );
  return rows.rows[0] ?? null;
}

async function liveAssignmentVersion(customerId) {
  const rows = await client.query(
    `SELECT version FROM customer_class_assignments
      WHERE customer_id = $1 AND is_active = TRUE AND deleted_at IS NULL`,
    [customerId],
  );
  return rows.rows[0]?.version ?? null;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  await client.connect();
  const auth = await token();

  const summary = {
    task: 'Customer class labels — fixture for Customer 360 card vs registration review',
    database: DB,
    api: API,
    preparedAt: new Date().toISOString(),
    customers: {},
    subjects: {},
  };

  for (const subject of SUBJECTS) {
    const customer = await ensureCustomer(subject);
    summary.customers[subject.key] = { id: customer.id, reference: subject.reference };

    if (subject.tier !== 'NONE') {
      await seedKycEvidence(customer.id, subject.tier);
    }

    // A live assignment row would mask the tier-default-only state this subject exists to show.
    if (!subject.activate || subject.key === 'tierDefault') {
      await client.query(
        `UPDATE customer_class_assignments
            SET is_active = FALSE, effective_to = clock_timestamp(), updated_at = clock_timestamp()
          WHERE customer_id = $1 AND is_active = TRUE AND deleted_at IS NULL`,
        [customer.id],
      );
    }

    if (subject.activate) {
      const current = await client.query(`SELECT status FROM customers WHERE id = $1`, [customer.id]);
      if (current.rows[0]?.status !== 'ACTIVE') {
        // The product's own lifecycle route: this is also what commits the tier-default row.
        const patched = await api(
          'PATCH',
          `/api/v1/customers/${customer.id}`,
          { status: 'ACTIVE' },
          auth,
        );
        if (patched.status !== 200) {
          throw new Error(
            `${subject.reference}: activation failed ${patched.status} ${JSON.stringify(patched.body)}`,
          );
        }
      }
    }
  }

  // t1: an approved tier default must exist for the tier-default subject to have anything to show.
  const tierDefaultMapping = await approvedTierDefault('LEVEL_1');
  if (
    !tierDefaultMapping ||
    tierDefaultMapping.status !== 'APPROVED' ||
    !tierDefaultMapping.enabled ||
    tierDefaultMapping.class_status !== 'ACTIVE' ||
    tierDefaultMapping.configuration_status !== 'CONFIGURED' ||
    tierDefaultMapping.deleted_at !== null
  ) {
    throw new Error(`LEVEL_1 tier default is not usable: ${JSON.stringify(tierDefaultMapping)}`);
  }
  // t3: nothing resolves for the unverified-tier subject only if its tier has no default at all.
  if (await approvedTierDefault('NONE')) {
    throw new Error('unexpected tier default for NONE; the unresolved subject would not be unresolved');
  }

  // t2: staff explicitly switch the activated customer to a different usable class.
  const explicit = summary.customers.explicit;
  const premium = await client.query(
    `SELECT code FROM customer_classes
      WHERE code = 'PREMIUM' AND deleted_at IS NULL AND enabled = TRUE
        AND status = 'ACTIVE' AND configuration_status = 'CONFIGURED'`,
  );
  if (!premium.rows[0]) throw new Error('PREMIUM class is not usable');
  const expectedVersion = await liveAssignmentVersion(explicit.id);
  const assigned = await api(
    'POST',
    `/api/v1/internal/customers/${explicit.id}/class`,
    {
      classCode: premium.rows[0].code,
      reason: 'Synthetic explicit assignment for the class-label check',
      ...(expectedVersion === null ? {} : { expectedVersion }),
    },
    auth,
  );
  if (assigned.status !== 200) {
    throw new Error(`explicit assignment failed ${assigned.status} ${JSON.stringify(assigned.body)}`);
  }

  // Record exactly what both real surfaces answer for each subject.
  for (const subject of SUBJECTS) {
    const { id, reference } = summary.customers[subject.key];
    const panel = await api('GET', `/api/v1/internal/customers/${id}/class`, undefined, auth);
    const review = await api(
      'GET',
      `/api/v1/internal/customers/${id}/registration-review`,
      undefined,
      auth,
    );
    if (panel.status !== 200) throw new Error(`${reference}: /class ${panel.status}`);
    if (review.status !== 200) throw new Error(`${reference}: /registration-review ${review.status}`);
    const fromReview = review.body?.defaults?.customerClass ?? null;
    const live = await client.query(
      `SELECT a.source, c.code, a.version FROM customer_class_assignments a
         JOIN customer_classes c ON c.id = a.class_id
        WHERE a.customer_id = $1 AND a.is_active = TRUE AND a.deleted_at IS NULL`,
      [id],
    );
    summary.subjects[subject.key] = {
      reference,
      customerId: id,
      state: subject.state,
      liveAssignment: live.rows[0] ?? null,
      panelClass: panel.body,
      reviewClass: fromReview,
      expected: {
        classCode: fromReview?.configured ? fromReview.classCode : null,
        source: fromReview?.configured ? fromReview.source : null,
        explicitStaffAssignment: Boolean(
          live.rows[0] && ['MANUAL', 'SWITCH'].includes(live.rows[0].source),
        ),
      },
    };
  }

  fs.writeFileSync(path.join(OUT, 'fixture.json'), JSON.stringify(summary, null, 2));
  process.stdout.write(`${JSON.stringify(summary.subjects, null, 2)}\n`);
  await client.end();
}

main().catch(async (error) => {
  console.error(error.stack || error.message);
  await client.end().catch(() => undefined);
  process.exit(1);
});
