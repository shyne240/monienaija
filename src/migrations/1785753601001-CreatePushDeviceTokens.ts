import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ARENA 22 — V1 Android push notification device-token store (FCM, additive).
 *
 * Scope decisions encoded here:
 *
 * 1. A token row belongs to ONE (customer, app installation) pair. `installation_id` is minted
 *    by the app and stored in the platform keystore, so a reinstall/rotation of the FCM
 *    registration token UPDATES this row instead of creating a second live destination.
 * 2. `app_scope` is closed to this implementation: only the Android customer application may
 *    register. iOS is explicitly out of scope for Arena 22, and the agent app has no push
 *    surface yet; a future channel is a migration, not a string.
 * 3. Revocation is a timestamp, never a delete: an invalidated token stays as evidence so a
 *    late provider result can still be attributed and so the same token can never silently
 *    become valid again for another principal.
 * 4. `token_hash` is a SHA-256 fingerprint of the FCM token. The raw token lives only in
 *    `device_token`, which is the delivery destination and is never projected to any read API.
 *    The unique index is on the fingerprint so token lookups never scan plaintext.
 * 5. Account switching: `customer_id` is the authenticated principal at registration time. The
 *    partial unique index makes a token addressable by exactly one owning customer at a time;
 *    registration by a different customer REVOKES the previous row first (see the service).
 *
 * No existing table, constraint or row is modified. `notification_deliveries` is untouched:
 * PUSH was already an allowed channel there (1785753600097).
 */
export class CreatePushDeviceTokens1785753601001 implements MigrationInterface {
  name = 'CreatePushDeviceTokens1785753601001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE push_device_tokens (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
        installation_id uuid NOT NULL,
        app_scope varchar(32) NOT NULL CHECK (app_scope IN ('CUSTOMER_ANDROID')),
        platform varchar(16) NOT NULL DEFAULT 'ANDROID' CHECK (platform = 'ANDROID'),
        provider varchar(16) NOT NULL DEFAULT 'FCM' CHECK (provider = 'FCM'),
        device_token text NOT NULL CHECK (length(device_token) BETWEEN 20 AND 4096),
        token_hash char(64) NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
        app_version varchar(64),
        device_model varchar(120),
        locale varchar(16) NOT NULL DEFAULT 'en-NG',
        last_seen_at timestamptz NOT NULL DEFAULT NOW(),
        registered_at timestamptz NOT NULL DEFAULT NOW(),
        last_refreshed_at timestamptz NOT NULL DEFAULT NOW(),
        revoked_at timestamptz,
        revoked_reason varchar(48) CHECK (revoked_reason IS NULL OR revoked_reason IN (
          'USER_LOGOUT',
          'ACCOUNT_SWITCH',
          'TOKEN_ROTATED',
          'PROVIDER_INVALID_TOKEN',
          'SESSION_EXPIRED',
          'ADMIN_REVOKED'
        )),
        last_provider_outcome varchar(32) CHECK (
          last_provider_outcome IS NULL OR last_provider_outcome IN (
            'SENT', 'FAILED_RETRYABLE', 'FAILED_PERMANENT', 'UNKNOWN'
          )
        ),
        last_provider_outcome_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT NOW(),
        updated_at timestamptz NOT NULL DEFAULT NOW(),
        CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL)),
        CHECK ((last_provider_outcome IS NULL) = (last_provider_outcome_at IS NULL))
      )
    `);

    // One live row per installation: rotation updates in place, a re-registration after
    // logout creates a new row only because the old one is revoked.
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_push_device_tokens_installation_live
         ON push_device_tokens (installation_id)
        WHERE revoked_at IS NULL`,
    );
    // One live owner per token fingerprint: a second customer can never address the same device.
    await queryRunner.query(
      `CREATE UNIQUE INDEX uq_push_device_tokens_token_live
         ON push_device_tokens (token_hash)
        WHERE revoked_at IS NULL`,
    );
    // Reservation resolver lookup: the newest live token for a customer.
    await queryRunner.query(
      `CREATE INDEX idx_push_device_tokens_customer_live
         ON push_device_tokens (customer_id, last_seen_at DESC)
        WHERE revoked_at IS NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX idx_push_device_tokens_revoked
         ON push_device_tokens (revoked_at)
        WHERE revoked_at IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Token rows are delivery evidence (which device was addressable, when, and why it was
    // invalidated). Refuse the downgrade rather than destroy it.
    await queryRunner.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM push_device_tokens) THEN
        RAISE EXCEPTION 'Cannot drop push_device_tokens while device-token rows exist';
      END IF;
    END $$`);
    await queryRunner.query(`DROP TABLE push_device_tokens`);
  }
}
