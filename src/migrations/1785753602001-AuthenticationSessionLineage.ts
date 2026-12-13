import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ARENA 22 (hardening) — a session's *lineage*: the login, not the access token.
 *
 * `AuthenticationSessionService.rotate()` revokes the presented row and issues a new one, so a
 * session id changes on every token refresh. Push destination eligibility must survive a refresh
 * (a refresh is not a logout) but must end at logout, so it keys on this stable value. Existing
 * rows adopt their own id as their lineage, which makes the backfill deterministic and keeps the
 * change reversible without guessing.
 */
export class AuthenticationSessionLineage1785753602001 implements MigrationInterface {
  name = 'AuthenticationSessionLineage1785753602001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE authentication_sessions ADD COLUMN lineage_id uuid`);
    await queryRunner.query(
      `UPDATE authentication_sessions SET lineage_id = id WHERE lineage_id IS NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX idx_authentication_sessions_lineage ON authentication_sessions (lineage_id)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS idx_authentication_sessions_lineage`);
    await queryRunner.query(`ALTER TABLE authentication_sessions DROP COLUMN IF EXISTS lineage_id`);
  }
}
