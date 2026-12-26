import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Lets Admin Web add a staff login on a test copy. Logins added there carry who added them and the
 * identity roles are given to, and must have their temporary password replaced at first sign-in.
 * Logins that already exist are left as they are.
 */
export class StaffLogins1785753602100 implements MigrationInterface {
  name = 'StaffLogins1785753602100';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE local_admin_credentials
        ADD COLUMN principal_id varchar(160),
        ADD COLUMN created_by varchar(160),
        ADD COLUMN must_change_password boolean NOT NULL DEFAULT false`);
    await q.query(`
      CREATE UNIQUE INDEX uq_local_admin_credentials_principal
        ON local_admin_credentials (principal_id) WHERE principal_id IS NOT NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE local_admin_credentials
        DROP COLUMN principal_id, DROP COLUMN created_by, DROP COLUMN must_change_password`);
  }
}
