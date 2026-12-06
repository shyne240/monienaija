import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Shared customer-level daily outbound usage for confirmed Wallet Transfer and Wallet→Cash.
 *
 * Policy usage is separated from route/profile identity while the paired reservation retains its
 * original product as route provenance. Wallet→Bank is deliberately not admitted by the scope
 * constraint; its reserve-account attribution blocker remains a separate ledger decision.
 */
export class SharedCustomerDailyOutboundAllowance1785753601300 implements MigrationInterface {
  name = 'SharedCustomerDailyOutboundAllowance1785753601300';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO limit_profiles (
        code, name, description, kind, status, enabled, configuration_status, created_by
      ) VALUES (
        'CUSTOMER_SHARED_OUTBOUND',
        'Internal shared customer outbound usage',
        'System-owned stable identity for the customer shared daily outbound counter; not an operator-authored profile.',
        'SYSTEM', 'ACTIVE', true, 'NOT_CONFIGURED', 'migration:1785753601300'
      ) ON CONFLICT (code) DO NOTHING
    `);

    await queryRunner.query(`ALTER TABLE limit_usages ADD COLUMN policy_scope VARCHAR(80)`);
    // Preserve the existing profile/product uniqueness for ordinary rows, while allowing shared
    // policy rows to use their profile-independent identity below.
    await queryRunner.query(`DROP INDEX uq_limit_usages_window`);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_limit_usages_window
      ON limit_usages (
        principal_type, principal_id, limit_profile_code, product,
        COALESCE(direction,''), COALESCE(channel,''), dimension, currency, window_key
      ) WHERE policy_scope IS NULL
    `);
    await queryRunner.query(`
      ALTER TABLE limit_usages
      ADD CONSTRAINT chk_limit_usages_policy_scope_identity CHECK (
        policy_scope IS NULL OR (
          policy_scope = 'CUSTOMER_DAILY_OUTBOUND_V1'
          AND principal_type = 'CUSTOMER'
          AND limit_profile_code = 'CUSTOMER_SHARED_OUTBOUND'
          AND product = 'CUSTOMER_SHARED_OUTBOUND'
          AND direction = 'OUTGOING'
          AND channel IS NULL
          AND dimension = 'DAILY_AMOUNT'
        )
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_limit_usages_policy_scope_window
      ON limit_usages (principal_type, principal_id, policy_scope, currency, window_key)
      WHERE policy_scope IS NOT NULL
    `);

    await queryRunner.query(`ALTER TABLE limit_reservations ADD COLUMN policy_scope VARCHAR(80)`);
    await queryRunner.query(`
      ALTER TABLE limit_reservations
      ADD CONSTRAINT chk_limit_reservations_policy_scope_identity CHECK (
        policy_scope IS NULL OR (
          policy_scope = 'CUSTOMER_DAILY_OUTBOUND_V1'
          AND principal_type = 'CUSTOMER'
          AND limit_profile_code = 'CUSTOMER_SHARED_OUTBOUND'
          AND product IN ('WALLET_TRANSFER', 'WALLET_TO_CASH')
          AND direction = 'OUTGOING'
          AND channel IS NULL
          AND dimension = 'DAILY_AMOUNT'
        )
      )
    `);
    await queryRunner.query(`
      CREATE INDEX idx_limit_reservations_policy_scope
      ON limit_reservations (policy_scope, principal_id, currency, window_key)
      WHERE policy_scope IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS idx_limit_reservations_policy_scope`);
    await queryRunner.query(
      `ALTER TABLE limit_reservations DROP CONSTRAINT IF EXISTS chk_limit_reservations_policy_scope_identity`,
    );
    await queryRunner.query(`ALTER TABLE limit_reservations DROP COLUMN IF EXISTS policy_scope`);
    await queryRunner.query(`DROP INDEX IF EXISTS uq_limit_usages_policy_scope_window`);
    await queryRunner.query(`DROP INDEX IF EXISTS uq_limit_usages_window`);
    await queryRunner.query(
      `ALTER TABLE limit_usages DROP CONSTRAINT IF EXISTS chk_limit_usages_policy_scope_identity`,
    );
    await queryRunner.query(`ALTER TABLE limit_usages DROP COLUMN IF EXISTS policy_scope`);
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_limit_usages_window
      ON limit_usages (
        principal_type, principal_id, limit_profile_code, product,
        COALESCE(direction,''), COALESCE(channel,''), dimension, currency, window_key
      )
    `);
    // Keep the internal profile while usage history still references it.
    await queryRunner.query(`
      DELETE FROM limit_profiles p
      WHERE p.code='CUSTOMER_SHARED_OUTBOUND'
        AND NOT EXISTS (SELECT 1 FROM limit_usages u WHERE u.limit_profile_code=p.code)
    `);
  }
}
