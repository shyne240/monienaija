import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ARENA 20 — BANK-IDENTITY-SAVING-PROPOSAL v2, phase 2 of the identity rollout.
 *
 * Validates the NOT VALID constraints added by 1785753601400 against live data. The
 * preflight counts violations first and REFUSES to run (without modifying anything) while
 * any exist: remediation of pre-existing rows requires an owner decision — directory
 * correction or row correction — and automatic merge, deletion or invention of bank
 * records is never performed. Because the runner applies the pending set in one
 * transaction, a refusal rolls the whole run back and preserves the data as-is; a re-run
 * re-executes the pending set once the data is resolved.
 */
export class ValidateBankRecipientIdentity1785753601401 implements MigrationInterface {
  name = 'ValidateBankRecipientIdentity1785753601401';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Preflight — mirrors exactly what VALIDATE CONSTRAINT would scan:
    //   * FK:      BANK_ACCOUNT rows whose destination_institution is absent from banks;
    //   * CHECK:   BANK_ACCOUNT rows with NULL destination_institution.
    const violations = (await queryRunner.query(
      `SELECT count(*)::text AS cnt,
              coalesce(string_agg(
                b.id::text || '=' || coalesce(b.destination_institution, '<NULL>'),
                '; '), '') AS sample
         FROM customer_beneficiaries b
        WHERE b.deleted_at IS NULL
          AND b.beneficiary_type = 'BANK_ACCOUNT'
          AND (b.destination_institution IS NULL
               OR NOT EXISTS (
                 SELECT 1 FROM banks k WHERE k.bank_code = b.destination_institution
               ))`,
    )) as unknown as Array<{ cnt: string; sample: string }>;
    const count = Number(violations[0]?.cnt ?? '0');
    if (count > 0) {
      throw new Error(
        `Bank-identity validation refused: ${count} live BANK_ACCOUNT row(s) reference a canonical ` +
          `bank code missing from the governed directory (sample: ${violations[0]!.sample}). ` +
          `No rows were modified. Remediation requires an owner decision — automatic merge, ` +
          `deletion or invention of bank records is not permitted.`,
      );
    }

    await queryRunner.query(
      `ALTER TABLE customer_beneficiaries VALIDATE CONSTRAINT fk_customer_beneficiaries_bank_identity`,
    );
    await queryRunner.query(
      `ALTER TABLE customer_beneficiaries VALIDATE CONSTRAINT chk_customer_beneficiaries_bank_identity_required`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Un-validate = drop + re-add NOT VALID, restoring the exact post-1400 state.
    await queryRunner.query(
      `ALTER TABLE customer_beneficiaries DROP CONSTRAINT chk_customer_beneficiaries_bank_identity_required`,
    );
    await queryRunner.query(
      `ALTER TABLE customer_beneficiaries DROP CONSTRAINT fk_customer_beneficiaries_bank_identity`,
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
  }
}
