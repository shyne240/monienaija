import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ARENA 22 (expansion) — one push store, three audiences.
 *
 * The owner approved push for customers, ordinary agents and staff. The existing table already
 * stores a *destination* (device token, installation, owner, lineage); none of that is
 * customer-specific. So this is a widening of the existing store, not a second one:
 *
 *   1. `app_scope` grows from ('CUSTOMER_ANDROID') to also allow 'AGENT_ANDROID' and 'STAFF_WEB'.
 *      Scope is what selects the FCM platform block at send time, so a destination can never be
 *      addressed through the wrong platform's shape.
 *   2. `customer_id` becomes nullable and is joined by `agent_id` / `staff_principal_id`, with a
 *      CHECK enforcing exactly one owner per row. A destination belongs to exactly one principal;
 *      that invariant is what makes "one live row per installation" meaningful across audiences.
 *   3. `notification_deliveries.recipient_type` gains 'STAFF'.
 *
 * Deliberately NOT done here:
 *
 * - No per-audience session foreign key. Eligibility differs per audience (customer sessions have
 *   `lineage_id`; agent sessions do not rotate at all; staff web sessions are `a2_workforce_sessions`
 *   keyed by a non-UUID principal id), so eligibility is expressed per scope in the resolver, where
 *   each audience's real lifecycle is visible. A single FK would have to be wrong for two of them.
 * - No new revocation reasons. The approved lifecycle set (logout, switch, rotated, provider
 *   invalid, session expired, admin) already covers the behaviour being implemented.
 * - No data rewrite. Every existing row is a CUSTOMER_ANDROID row with a non-null customer_id, so
 *   both new constraints hold over existing data without a backfill.
 */
export class ExpandPushAppScopesAndAudiences1785753602003 implements MigrationInterface {
  name = 'ExpandPushAppScopesAndAudiences1785753602003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Owner columns: customer_id relaxes, agent/staff are added. Exactly one owner per row.
    await queryRunner.query(
      `ALTER TABLE push_device_tokens
         ALTER COLUMN customer_id DROP NOT NULL,
         ADD COLUMN agent_id uuid,
         ADD COLUMN staff_principal_id varchar(160)`,
    );
    await queryRunner.query(
      `ALTER TABLE push_device_tokens
         ADD CONSTRAINT chk_push_device_tokens_single_owner CHECK (
           (CASE WHEN customer_id      IS NOT NULL THEN 1 ELSE 0 END) +
           (CASE WHEN agent_id         IS NOT NULL THEN 1 ELSE 0 END) +
           (CASE WHEN staff_principal_id IS NOT NULL THEN 1 ELSE 0 END) = 1
         )`,
    );
    // Scope and owner must agree, so a staff row can never be treated as a customer destination
    // (or vice versa) even if a writer sets the wrong pair.
    await queryRunner.query(
      `ALTER TABLE push_device_tokens
         ADD CONSTRAINT chk_push_device_tokens_scope_owner CHECK (
           (app_scope = 'CUSTOMER_ANDROID' AND customer_id      IS NOT NULL) OR
           (app_scope = 'AGENT_ANDROID'    AND agent_id         IS NOT NULL) OR
           (app_scope = 'STAFF_WEB'        AND staff_principal_id IS NOT NULL)
         )`,
    );

    // 2. Widen the closed scope set.
    await queryRunner.query(
      `ALTER TABLE push_device_tokens DROP CONSTRAINT IF EXISTS push_device_tokens_app_scope_check`,
    );
    await queryRunner.query(
      `ALTER TABLE push_device_tokens
         ADD CONSTRAINT chk_push_device_tokens_app_scope
         CHECK (app_scope IN ('CUSTOMER_ANDROID', 'AGENT_ANDROID', 'STAFF_WEB'))`,
    );

    // 3. Recipient type gains STAFF so a staff delivery row is a first-class record rather than a
    //    customer row with a staff id in it.
    await queryRunner.query(
      `ALTER TABLE notification_deliveries DROP CONSTRAINT IF EXISTS chk_notification_deliveries_recipient_type`,
    );
    await queryRunner.query(
      `ALTER TABLE notification_deliveries
         ADD CONSTRAINT chk_notification_deliveries_recipient_type
         CHECK (recipient_type IN ('CUSTOMER', 'AGENT', 'PHONE', 'STAFF'))`,
    );

    // 4. Platform widens with scope: staff browser push is not an ANDROID destination, and the
    //    original inline CHECK (`platform = 'ANDROID'`) would have rejected every staff row. The
    //    constraint is dropped by name and replaced with a scope-consistent pair, so platform and
    //    app_scope can never disagree.
    await queryRunner.query(
      `ALTER TABLE push_device_tokens DROP CONSTRAINT IF EXISTS push_device_tokens_platform_check`,
    );
    await queryRunner.query(
      `ALTER TABLE push_device_tokens
         ADD CONSTRAINT chk_push_device_tokens_platform
         CHECK (
           (app_scope IN ('CUSTOMER_ANDROID', 'AGENT_ANDROID') AND platform = 'ANDROID') OR
           (app_scope = 'STAFF_WEB' AND platform = 'WEB')
         )`,
    );

    // 5. Lookup indexes for the two new audiences, mirroring the customer one.
    await queryRunner.query(
      `CREATE INDEX idx_push_device_tokens_agent_live
         ON push_device_tokens (agent_id, last_seen_at DESC)
        WHERE revoked_at IS NULL AND agent_id IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX idx_push_device_tokens_staff_live
         ON push_device_tokens (staff_principal_id, last_seen_at DESC)
        WHERE revoked_at IS NULL AND staff_principal_id IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Refuse to narrow the schema while rows exist that it could no longer represent: dropping
    // the agent/staff columns would silently destroy live delivery destinations.
    await queryRunner.query(`DO $$ BEGIN
      IF EXISTS (
        SELECT 1 FROM push_device_tokens
         WHERE agent_id IS NOT NULL OR staff_principal_id IS NOT NULL
      ) THEN
        RAISE EXCEPTION 'Cannot narrow push_device_tokens while agent/staff destinations exist';
      END IF;
    END $$`);

    await queryRunner.query(`DROP INDEX IF EXISTS idx_push_device_tokens_staff_live`);
    await queryRunner.query(
      `ALTER TABLE push_device_tokens DROP CONSTRAINT IF EXISTS chk_push_device_tokens_platform`,
    );
    await queryRunner.query(
      `ALTER TABLE push_device_tokens ADD CONSTRAINT push_device_tokens_platform_check CHECK (platform = 'ANDROID')`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS idx_push_device_tokens_agent_live`);

    await queryRunner.query(
      `ALTER TABLE notification_deliveries DROP CONSTRAINT IF EXISTS chk_notification_deliveries_recipient_type`,
    );
    await queryRunner.query(
      `ALTER TABLE notification_deliveries
         ADD CONSTRAINT chk_notification_deliveries_recipient_type
         CHECK (recipient_type IN ('CUSTOMER', 'AGENT', 'PHONE'))`,
    );

    await queryRunner.query(
      `ALTER TABLE push_device_tokens DROP CONSTRAINT IF EXISTS chk_push_device_tokens_app_scope`,
    );
    await queryRunner.query(
      `ALTER TABLE push_device_tokens DROP CONSTRAINT IF EXISTS chk_push_device_tokens_scope_owner`,
    );
    await queryRunner.query(
      `ALTER TABLE push_device_tokens DROP CONSTRAINT IF EXISTS chk_push_device_tokens_single_owner`,
    );
    await queryRunner.query(
      `ALTER TABLE push_device_tokens
         DROP COLUMN IF EXISTS staff_principal_id,
         DROP COLUMN IF EXISTS agent_id`,
    );
    await queryRunner.query(`ALTER TABLE push_device_tokens ALTER COLUMN customer_id SET NOT NULL`);
    await queryRunner.query(
      `ALTER TABLE push_device_tokens
         ADD CONSTRAINT push_device_tokens_app_scope_check
         CHECK (app_scope IN ('CUSTOMER_ANDROID'))`,
    );
  }
}
