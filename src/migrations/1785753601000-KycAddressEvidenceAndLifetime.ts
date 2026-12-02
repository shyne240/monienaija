import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Arena 12 — Tier 3 trusted address evidence.
 *
 * The KYC evidence store was built for two identity kinds: `kyc_consents.kind`,
 * `kyc_verification_attempts.kind` and `kyc_identity_claims.kind` are all
 * `character varying(3)` constrained to `BVN`/`NIN`. A Tier 3 requirement for trusted address
 * evidence was therefore unsatisfiable by construction, not merely unimplemented. This migration
 * widens the shared store so a provider-verified residential address can be recorded as first-class
 * evidence with the same consent → attempt → claim → identity-revision binding that BVN/NIN get.
 *
 * Deliberately narrow:
 *   1. `kind` widens to 4 characters and the CHECK admits exactly one new code: `ADDR`. No
 *      biometric, utility, GPS, selfie or free-text kind is admitted.
 *   2. `kyc_evidence_lifetime_policies` (append-only, maker/checker approved) is the approved
 *      source of evidence lifetime. `kyc_verification_attempts` gains an `evidence_lifetime_policy_id`
 *      plus a `kind = 'ADDR'` guard requiring one, so no address evidence can exist whose validity
 *      was decided by a hard-coded default.
 *   3. `kyc_tier3_address_upgrade_requests` records who submitted a Tier 3 upgrade and who decided
 *      it, with the database refusing an approval by the submitter.
 *   4. A trigger refuses to extend an already-recorded expiry downward or upward: the lifetime of
 *      recorded evidence is immutable once written.
 *
 * Existing rows are untouched: BVN/NIN attempts keep their current `expires_at` and carry a NULL
 * lifetime policy (the identity provider route still supplies their validity). Nothing here
 * rewrites, re-validates or re-promotes historical evidence.
 */
export class KycAddressEvidenceAndLifetime1785753601000 implements MigrationInterface {
  name = 'KycAddressEvidenceAndLifetime1785753601000';

  public async up(q: QueryRunner): Promise<void> {
    // ------------------------------------------------- 1. widen the shared evidence kind
    for (const table of ['kyc_consents', 'kyc_verification_attempts', 'kyc_identity_claims']) {
      await q.query(`ALTER TABLE ${table} ALTER COLUMN kind TYPE varchar(4)`);
      const constraints = (await q.query(
        `SELECT conname FROM pg_constraint
          WHERE conrelid = $1::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%kind%'`,
        [table],
      )) as Array<{ conname: string }>;
      for (const { conname } of constraints) {
        if (!/^[a-z0-9_]+$/.test(conname)) throw new Error('unexpected constraint identifier');
        await q.query(`ALTER TABLE ${table} DROP CONSTRAINT ${conname}`);
      }
      await q.query(
        `ALTER TABLE ${table} ADD CONSTRAINT ${table}_kind_check
           CHECK (kind::text IN ('BVN', 'NIN', 'ADDR'))`,
      );
    }

    // ------------------------------------------------- 2. approved evidence lifetime
    await q.query(`
      CREATE TABLE kyc_evidence_lifetime_policies (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        evidence_kind varchar(16) NOT NULL CHECK (evidence_kind IN ('BVN', 'NIN', 'ADDR')),
        lifetime_seconds integer NOT NULL CHECK (lifetime_seconds BETWEEN 60 AND 31536000),
        -- A policy exists only to answer one question for one evidence kind at a time; a single
        -- effective row per kind keeps "which lifetime applied" answerable without a join graph.
        is_effective boolean NOT NULL DEFAULT false,
        effective_from timestamptz NOT NULL,
        effective_until timestamptz NULL,
        approved_at timestamptz NOT NULL,
        approved_by varchar(160) NOT NULL,
        approval_id uuid NOT NULL REFERENCES privileged_action_approvals(id) ON DELETE RESTRICT,
        proposed_by varchar(160) NOT NULL,
        reason varchar(500) NOT NULL CHECK (length(btrim(reason)) > 0),
        created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        -- Maker and checker are never the same principal, and approval metadata is mandatory.
        CHECK (approved_by <> proposed_by),
        CHECK (effective_until IS NULL OR effective_until > effective_from)
      )
    `);
    await q.query(`
      CREATE UNIQUE INDEX uq_kyc_evidence_lifetime_effective
        ON kyc_evidence_lifetime_policies (evidence_kind)
        WHERE is_effective
    `);
    await q.query(`
      CREATE INDEX idx_kyc_evidence_lifetime_kind_approved
        ON kyc_evidence_lifetime_policies (evidence_kind, approved_at DESC)
    `);

    // ------------------------------------------------- 3. bind a lifetime to address evidence
    await q.query(`
      ALTER TABLE kyc_verification_attempts
        ADD COLUMN evidence_lifetime_policy_id uuid NULL
          REFERENCES kyc_evidence_lifetime_policies(id) ON DELETE RESTRICT
    `);

    // Address evidence must name the approved lifetime it was recorded under, so no address
    // evidence can exist whose validity was decided by a hard-coded default. The expiry itself is
    // governed by the pre-existing constraints (`expires_at` present exactly when the outcome is
    // MATCH), which is what makes a pending answer structurally unusable rather than merely unused.
    await q.query(`
      ALTER TABLE kyc_verification_attempts
        ADD CONSTRAINT kyc_verification_attempts_lifetime_required_check
        CHECK (kind::text NOT IN ('ADDR') OR evidence_lifetime_policy_id IS NOT NULL)
    `);

    // The existing schema permits an expiry only on a MATCH attempt. Address evidence that is not a
    // MATCH (REVIEW / UNKNOWN) must therefore be recorded without one - which is exactly why a
    // non-MATCH address attempt can never be usable evidence. Assert that invariant explicitly so
    // a future relaxation cannot silently make pending address evidence look valid.
    await q.query(`
      ALTER TABLE kyc_verification_attempts
        ADD CONSTRAINT kyc_verification_attempts_addr_match_only_expiry_check
        CHECK (
          expires_at IS NULL
          OR outcome = 'MATCH'
          OR kind::text NOT IN ('ADDR')
        )
    `);

    // A recorded ADDRESS expiry is immutable. Correcting an address lifetime is a new policy, never
    // a rewritten row — the address expiry is what makes Tier 3 usable, so editing it would silently
    // extend a decision. Scoped to ADDR deliberately: identity evidence keeps its existing
    // semantics, so no earlier behaviour or fixture is changed by this migration.
    await q.query(`
      CREATE FUNCTION kyc_verification_attempts_expiry_immutable() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD.kind::text = 'ADDR' AND OLD.expires_at IS DISTINCT FROM NEW.expires_at THEN
          RAISE EXCEPTION 'recorded address evidence expiry is immutable'
            USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await q.query(`
      CREATE TRIGGER kyc_verification_attempts_expiry_immutable
        BEFORE UPDATE ON kyc_verification_attempts
        FOR EACH ROW EXECUTE FUNCTION kyc_verification_attempts_expiry_immutable()
    `);

    // ------------------------------------------------- 4. Tier 3 upgrade requests
    await q.query(`
      CREATE TABLE kyc_tier3_address_upgrade_requests (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
        approval_id uuid NOT NULL UNIQUE REFERENCES privileged_action_approvals(id) ON DELETE RESTRICT,
        target_level varchar(10) NOT NULL CHECK (target_level = 'LEVEL_3'),
        evidence_attempt_id uuid NOT NULL
          REFERENCES kyc_verification_attempts(id) ON DELETE RESTRICT,
        submitted_by varchar(160) NOT NULL,
        submitted_session_id uuid NOT NULL,
        note varchar(500) NOT NULL CHECK (length(btrim(note)) >= 10),
        status varchar(16) NOT NULL DEFAULT 'REQUESTED'
          CHECK (status IN ('REQUESTED', 'APPROVED', 'REFUSED', 'CANCELLED')),
        decided_by varchar(160) NULL,
        decided_at timestamptz NULL,
        decision_reason varchar(500) NULL,
        assessment_id uuid NULL REFERENCES customer_kyc_assessments(id) ON DELETE RESTRICT,
        created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        -- The submitter may never also be the approver. A second session of the same person is the
        -- same principal id, so this single predicate covers "same session" and "another session".
        CHECK (decided_by IS NULL OR decided_by <> submitted_by),
        CHECK (
          (status = 'REQUESTED' AND decided_by IS NULL AND decided_at IS NULL AND decision_reason IS NULL)
          OR (status IN ('APPROVED', 'REFUSED', 'CANCELLED') AND decided_by IS NOT NULL AND decided_at IS NOT NULL AND decision_reason IS NOT NULL)
        )
      )
    `);
    await q.query(`
      CREATE INDEX idx_kyc_tier3_upgrade_customer_created
        ON kyc_tier3_address_upgrade_requests (customer_id, created_at DESC)
    `);
    await q.query(`
      CREATE UNIQUE INDEX uq_kyc_tier3_upgrade_open
        ON kyc_tier3_address_upgrade_requests (customer_id)
        WHERE status = 'REQUESTED'
    `);

    // ------------------------------------------------- 5. reported suitability (read-only)
    await q.query(`
      CREATE VIEW kyc_evidence_lifetime_effective AS
      SELECT evidence_kind, lifetime_seconds, approved_at, approved_by, approval_id, effective_from
        FROM kyc_evidence_lifetime_policies
       WHERE is_effective
         AND effective_from <= clock_timestamp()
         AND (effective_until IS NULL OR effective_until > clock_timestamp())
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP VIEW IF EXISTS kyc_evidence_lifetime_effective`);
    await q.query(
      `DROP TRIGGER IF EXISTS kyc_verification_attempts_expiry_immutable ON kyc_verification_attempts`,
    );
    await q.query(`DROP FUNCTION IF EXISTS kyc_verification_attempts_expiry_immutable()`);
    await q.query(`
      ALTER TABLE kyc_verification_attempts
        DROP CONSTRAINT IF EXISTS kyc_verification_attempts_addr_match_only_expiry_check,
        DROP CONSTRAINT IF EXISTS kyc_verification_attempts_lifetime_required_check,
        DROP COLUMN IF EXISTS evidence_lifetime_policy_id
    `);
    await q.query(`DROP TABLE IF EXISTS kyc_tier3_address_upgrade_requests`);
    await q.query(`DROP TABLE IF EXISTS kyc_evidence_lifetime_policies`);
    // Narrowing back is only possible when no address evidence was recorded; refuse otherwise
    // rather than deleting evidence that a decision may already rest on.
    const rows = (await q.query(
      `SELECT count(*)::text AS count FROM kyc_verification_attempts WHERE kind::text = 'ADDR'`,
    )) as Array<{ count: string }>;
    if (rows[0] && rows[0].count !== '0') {
      throw new Error(
        'Cannot narrow KYC evidence kind: address evidence exists and must be retained',
      );
    }
    for (const table of ['kyc_consents', 'kyc_verification_attempts', 'kyc_identity_claims']) {
      await q.query(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${table}_kind_check`);
      await q.query(
        `ALTER TABLE ${table} ADD CONSTRAINT ${table}_kind_check CHECK (kind::text IN ('BVN', 'NIN'))`,
      );
      await q.query(`ALTER TABLE ${table} ALTER COLUMN kind TYPE varchar(3)`);
    }
  }
}
