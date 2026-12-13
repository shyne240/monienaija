import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ARENA 22 (hardening) — bind push destination eligibility to the INSTALLATION and its SESSION
 * LINEAGE, and make an offline logout recoverable instead of merely documented.
 *
 * Before this migration a row was addressed whenever its owner had *any* live customer-api session.
 * That is the defect the review found: customer signed in on devices A and B, A logs out offline,
 * B keeps a session, so A's row stayed deliverable indefinitely — B could renew its session forever
 * and A never became unreachable.
 *
 * Two additions fix that:
 *
 * 1. `session_id` — the session the registration was made under. Eligibility becomes
 *    "this installation's session lineage is still live", not "the customer has some session".
 *
 * 2. `lineage_id` — a stable identifier for the *login* rather than the access token. An access
 *    token rotation (`AuthenticationSessionService.rotate()`) revokes the old session row and
 *    issues a NEW one, so keying eligibility on `session_id` alone would revoke every device on
 *    every token refresh. The lineage is threaded through rotation, so a renewed session keeps the
 *    same lineage and the device stays reachable — while a genuine logout ends it.
 *
 * Both columns are nullable: rows registered before this migration have no recorded lineage, and
 * are treated conservatively (see `PushDeviceTokenService.revokeStranded`) rather than assumed
 * eligible.
 */
export class BindPushTokenToInstallationSession1785753602000 implements MigrationInterface {
  name = 'BindPushTokenToInstallationSession1785753602000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE push_device_tokens
         ADD COLUMN session_id uuid,
         ADD COLUMN lineage_id uuid`,
    );

    // Eligibility lookup: live rows grouped by the installation that owns them.
    await queryRunner.query(
      `CREATE INDEX idx_push_device_tokens_lineage_live
         ON push_device_tokens (customer_id, lineage_id)
        WHERE revoked_at IS NULL`,
    );

    // Backfill: attribute each live row to its owner's newest live customer-api session. That is
    // the best available approximation for rows registered before the column existed, and it is
    // strictly no looser than the previous "any live session" rule.
    await queryRunner.query(
      `UPDATE push_device_tokens t
          SET session_id = s.id,
              lineage_id = s.id
         FROM (
           SELECT DISTINCT ON (customer_id) id, customer_id
             FROM authentication_sessions
            WHERE audience = 'customer-api'
              AND status = 'ACTIVE'
              AND revoked_at IS NULL
              AND expires_at > NOW()
            ORDER BY customer_id, issued_at DESC
         ) s
        WHERE t.customer_id = s.customer_id
          AND t.revoked_at IS NULL
          AND t.lineage_id IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS idx_push_device_tokens_lineage_live`);
    await queryRunner.query(
      `ALTER TABLE push_device_tokens DROP COLUMN IF EXISTS lineage_id, DROP COLUMN IF EXISTS session_id`,
    );
  }
}
