import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Support cases get a short number people can read out, SUP-000001 upwards. Additive only. */
export class SupportCaseNumbers1785753601600 implements MigrationInterface {
  name = 'SupportCaseNumbers1785753601600';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE SEQUENCE support_case_number_sequence START WITH 1`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP SEQUENCE support_case_number_sequence`);
  }
}
