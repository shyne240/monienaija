import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ARENA 22 (hardening) — durable, credential-free pending revocations.
 *
 * The offline-logout problem: the device cannot reach the API at logout time, so the server-side
 * destination stays addressable. The obvious client-side fix — remember the access token and
 * retry the authenticated DELETE later — is worse than the gap it closes, because it means
 * retaining a bearer credential specifically in order to perform a security cleanup, on a handset
 * that may have just changed hands.
 *
 * This table is the alternative. The app obtains a single-purpose, short-lived receipt *before*
 * it drops the session, persists only the receipt, and redeems it after the next sign-in. The row
 * stores a hash of the receipt, never the credential, and is single-use (`claimed_at`).
 */
export class PushPendingRevocations1785753602002 implements MigrationInterface {
  name = 'PushPendingRevocations1785753602002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE push_pending_revocations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
        installation_id uuid NOT NULL,
        receipt_hash char(64) NOT NULL CHECK (receipt_hash ~ '^[0-9a-f]{64}$'),
        reason varchar(48) NOT NULL CHECK (reason IN (
          'USER_LOGOUT', 'ACCOUNT_SWITCH', 'SESSION_EXPIRED'
        )),
        expires_at timestamptz NOT NULL,
        claimed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT NOW(),
        updated_at timestamptz NOT NULL DEFAULT NOW(),
        CHECK (expires_at > created_at),
        CHECK (claimed_at IS NULL OR claimed_at >= created_at)
      )
    `);

    // One live receipt per installation: a second offline logout replaces the first rather than
    // accumulating rows a device can never redeem.
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_push_pending_revocations_installation_live
         ON push_pending_revocations (installation_id)
        WHERE claimed_at IS NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_push_pending_revocations_receipt
         ON push_pending_revocations (receipt_hash)`,
    );
    await queryRunner.query(
      `CREATE INDEX idx_push_pending_revocations_expiry
         ON push_pending_revocations (expires_at)
        WHERE claimed_at IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Same rule as the token table: this is revocation evidence, so refuse to destroy it.
    await queryRunner.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM push_pending_revocations) THEN
        RAISE EXCEPTION 'Cannot drop push_pending_revocations while rows exist';
      END IF;
    END $$`);
    await queryRunner.query(`DROP TABLE push_pending_revocations`);
  }
}
