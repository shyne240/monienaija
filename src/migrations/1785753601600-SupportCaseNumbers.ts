import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Short numbers people can read out: support cases get SUP-000001 upwards, and transaction
 * references may be a plain number (000109) as well as the earlier MN form. Existing rows are
 * untouched.
 */
export class SupportCaseNumbers1785753601600 implements MigrationInterface {
  name = 'SupportCaseNumbers1785753601600';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE SEQUENCE support_case_number_sequence START WITH 1`);
    await queryRunner.query(
      `ALTER TABLE payment_references DROP CONSTRAINT chk_payment_references_format`,
    );
    await queryRunner.query(
      `ALTER TABLE payment_references ADD CONSTRAINT chk_payment_references_format CHECK (reference ~ '^(MN)?[0-9]+$')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE payment_references DROP CONSTRAINT chk_payment_references_format`,
    );
    // NOT VALID: plain references issued meanwhile stay readable after going back.
    await queryRunner.query(
      `ALTER TABLE payment_references ADD CONSTRAINT chk_payment_references_format CHECK (reference ~ '^MN[0-9]+$') NOT VALID`,
    );
    await queryRunner.query(`DROP SEQUENCE support_case_number_sequence`);
  }
}
