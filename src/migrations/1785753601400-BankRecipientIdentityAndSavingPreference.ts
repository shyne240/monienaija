import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ARENA 20 — BANK-IDENTITY-SAVING-PROPOSAL v2 (approved implementation, additive only).
 *
 * Identity: BANK_ACCOUNT recipients are identified by owner + canonical bank code +
 * account number (normalized identifier). Non-bank recipients keep the identifier-only
 * namespace. The two namespaces co-exist by design — cross-type sharing of one identifier
 * is intended, cross-bank sharing of one identifier is intended.
 *
 * Saving preference: `saved_at` is bookkeeping only; it never participates in
 * eligibility/status decisions (v2 Part B).
 *
 * Rollout is two-phase: this migration adds the generated identity column plus the FK and
 * required CHECK as NOT VALID (every NEW write is enforced immediately; pre-existing rows
 * are deferred to validation) and replaces the old single-namespace unique index with the
 * two namespace indexes. Migration 1785753601401 validates against live data and refuses
 * to run while violations exist — no automatic remediation, merge or deletion.
 *
 * - No bank rows are created anywhere in this file: the governed directory is the only
 *   source of bank records, and none are invented to satisfy the constraint.
 * - Historical migration files are not modified; identifiers were rechecked against the
 *   tree (highest pre-existing local timestamp 1785753601300; Arena 18's 1302 and Arena
 *   23's 1303 are reserved elsewhere and absent from this checkout), so this block starts
 *   at 1400 to clear the reserved range.
 * - The runner applies the pending set in a single transaction (`?? "all"`), so a failed
 *   run rolls back as a whole and preserves pre-failure data; re-running re-executes the
 *   pending set.
 */
export class BankRecipientIdentityAndSavingPreference1785753601400 implements MigrationInterface {
  name = 'BankRecipientIdentityAndSavingPreference1785753601400';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1) Saving preference column (additive, nullable). Guarded because this down()
    //    deliberately RETAINS saved_at (v2 B.5 — export-gated removal, never automatic),
    //    so a down→up roundtrip must not try to re-add an existing column.
    const savedAtColumn = (await queryRunner.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_name = 'customer_beneficiaries' AND column_name = 'saved_at'`,
    )) as unknown as unknown[];
    if (!savedAtColumn.length) {
      await queryRunner.query(`ALTER TABLE customer_beneficiaries ADD COLUMN saved_at TIMESTAMPTZ`);
    }

    // 2) Evidence-supported backfill — INTENT-GATED (v2 verification, point 1).
    //    A bare `CREATED` history record does NOT prove explicit saving: every pre-v2
    //    writer (generic create, wallet-resolution create, bank-accounts create) records
    //    `CREATED` with metadata `{type, reference}` only, which is indistinguishable
    //    from ordinary creation. Only a CREATED record whose metadata carries an explicit
    //    save-intent marker (`saved: true`) qualifies. No writer in this codebase has ever
    //    emitted that marker, so on existing datasets this statement backfills ZERO rows
    //    BY DESIGN: all pre-existing rows stay unclassified/NULL and are reported for
    //    owner decision (grandfather / accept / supply an intent source). Nothing is
    //    guessed, merged, deleted, or cleared here — no existing Saved entry is removed
    //    (list projections do not filter on the flag).
    await queryRunner.query(
      `UPDATE customer_beneficiaries b
          SET saved_at = b.created_at
        WHERE b.saved_at IS NULL
          AND EXISTS (
            SELECT 1 FROM beneficiary_histories h
             WHERE h.beneficiary_id = b.id
               AND h.action = 'CREATED'
               AND h.metadata ? 'saved'
               AND lower(h.metadata ->> 'saved') = 'true'
          )`,
    );

    // 3) Canonical bank identity: generated column + FK + required CHECK, all NOT VALID —
    //    pre-existing rows are inspected by 1401; every new write is enforced immediately.
    //    The generated column is pure derivation from beneficiary_type/destination_institution;
    //    it stores no new truth and invents no bank records.
    await queryRunner.query(
      `ALTER TABLE customer_beneficiaries
         ADD COLUMN destination_bank_code TEXT
         GENERATED ALWAYS AS (CASE WHEN beneficiary_type = 'BANK_ACCOUNT' THEN destination_institution END) STORED`,
    );
    await queryRunner.query(
      `ALTER TABLE customer_beneficiaries
         ADD CONSTRAINT fk_customer_beneficiaries_bank_identity
         FOREIGN KEY (destination_bank_code) REFERENCES banks(bank_code) NOT VALID`,
    );
    await queryRunner.query(
      `ALTER TABLE customer_beneficiaries
         ADD CONSTRAINT chk_customer_beneficiaries_bank_identity_required
         CHECK (beneficiary_type <> 'BANK_ACCOUNT' OR destination_bank_code IS NOT NULL) NOT VALID`,
    );

    // 4) Namespace indexes: create BOTH replacements first, then retire the old
    //    single-namespace index — the table is never left without a destination index.
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_customer_beneficiaries_customer_destination_nonbank
         ON customer_beneficiaries (customer_id, normalized_destination_identifier)
         WHERE deleted_at IS NULL AND beneficiary_type <> 'BANK_ACCOUNT'`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_customer_beneficiaries_customer_bank_destination
         ON customer_beneficiaries (customer_id, normalized_destination_identifier, destination_institution)
         WHERE deleted_at IS NULL AND beneficiary_type = 'BANK_ACCOUNT'`,
    );
    await queryRunner.query(`DROP INDEX uq_customer_beneficiaries_customer_destination`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Conflict gate: if ANY live pair would collide under the old single-namespace index
    // (any type, any status — SUSPENDED included), abort before touching the schema.
    // Cross-type/cross-bank pairs are expected under the approved design; resolving them
    // is an owner decision. No automatic merge, suspension or deletion is permitted.
    const conflicts = (await queryRunner.query(
      `SELECT customer_id::text, normalized_destination_identifier, count(*)::text AS cnt
         FROM customer_beneficiaries
        WHERE deleted_at IS NULL
        GROUP BY customer_id, normalized_destination_identifier
       HAVING count(*) > 1`,
    )) as unknown as Array<{
      customer_id: string;
      normalized_destination_identifier: string;
      cnt: string;
    }>;
    if (conflicts.length > 0) {
      const sample = conflicts[0]!;
      throw new Error(
        `Rollback blocked: ${conflicts.length} live duplicate-identifier pair(s) would violate ` +
          `uq_customer_beneficiaries_customer_destination ` +
          `(sample: customer ${sample.customer_id}, identifier ` +
          `${sample.normalized_destination_identifier}, ${sample.cnt} rows). ` +
          `Resolve manually (owner decision) — no automatic merge or deletion is permitted.`,
      );
    }

    await queryRunner.query(`DROP INDEX uq_customer_beneficiaries_customer_bank_destination`);
    await queryRunner.query(`DROP INDEX uq_customer_beneficiaries_customer_destination_nonbank`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_customer_beneficiaries_customer_destination
         ON customer_beneficiaries (customer_id, normalized_destination_identifier)
         WHERE deleted_at IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE customer_beneficiaries DROP CONSTRAINT chk_customer_beneficiaries_bank_identity_required`,
    );
    await queryRunner.query(
      `ALTER TABLE customer_beneficiaries DROP CONSTRAINT fk_customer_beneficiaries_bank_identity`,
    );
    await queryRunner.query(`ALTER TABLE customer_beneficiaries DROP COLUMN destination_bank_code`);
    // `saved_at` is DELIBERATELY retained: dropping it would destroy saving-preference
    // data. Column removal is an export-gated runbook step (v2 B.5), never automatic.
  }
}
