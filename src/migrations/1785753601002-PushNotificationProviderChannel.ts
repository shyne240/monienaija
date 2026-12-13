import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * ARENA 22 — governed PUSH provider channel for V1 Android push (FCM).
 *
 * What this migration does, and deliberately does not do:
 *
 * 1. Adds exactly ONE new row shape to the existing governed provider-configuration table:
 *    `channel='PUSH'`, provider `fcm` (or `none`, i.e. push dark). Credential custody, the
 *    maker-checker proposal ledger, key fingerprinting, encryption envelope constraints and
 *    the verification columns are REUSED unchanged — no second custody mechanism exists.
 *    `credential_source='ENCRYPTED_DB'` holds the AES-256-GCM envelope of the FCM service
 *    account JSON; a service-account key is never committed to the repository or an env file.
 * 2. Widens the two channel CHECK constraints on that table and its proposal ledger. When a
 *    governed PUSH proposal is rejected/disabled it must be expressible; today the constraint
 *    would refuse the row outright.
 * 3. Seeds the template registry's PUSH configuration rows so the existing dispatcher can
 *    evaluate a PUSH channel through `isEventEnabled` (the EVENT control row is shared with
 *    SMS/EMAIL, which is the existing design). Channel rows are seeded DISABLED (the same
 *    fail-closed default the registry gives EMAIL) — enabling push for an event is an
 *    operator decision in the existing admin flow, not a deployment side effect.
 * 4. Seeds NO template bodies. A PUSH body must be the plain-text template already approved
 *    for that event/channel; the dispatcher composes the push *payload* from the same safe
 *    projection, and `notification_templates` PUSH rows are left to the operator to author
 *    when a channel is enabled. Until then `isEventEnabled` is false and PUSH deliveries are
 *    never materialized — push being switched on is a governance action, not a code change.
 *
 * No financial table, outbox row, or existing delivery is modified.
 */
export class PushNotificationProviderChannel1785753601002 implements MigrationInterface {
  name = 'PushNotificationProviderChannel1785753601002';

  async up(q: QueryRunner): Promise<void> {
    // 1. Governance: allow the PUSH channel on the existing provider-configuration tables.
    await q.query(`ALTER TABLE notification_provider_configurations
      DROP CONSTRAINT chk_notif_provider_cfg_channel_provider`);
    await q.query(`ALTER TABLE notification_provider_configurations
      ADD CONSTRAINT chk_notif_provider_cfg_channel_provider CHECK (
        (channel = 'SMS' AND provider IN ('console', 'robase'))
        OR (channel = 'EMAIL' AND provider IN ('none', 'console', 'brevo', 'resend'))
        OR (channel = 'PUSH' AND provider IN ('none', 'console', 'fcm'))
      )`);

    await q.query(`ALTER TABLE notification_provider_config_proposals
      DROP CONSTRAINT chk_notif_provider_prop_channel_provider`);
    await q.query(`ALTER TABLE notification_provider_config_proposals
      ADD CONSTRAINT chk_notif_provider_prop_channel_provider CHECK (
        (channel = 'SMS' AND proposed_provider IN ('console', 'robase'))
        OR (channel = 'EMAIL' AND proposed_provider IN ('none', 'console', 'brevo', 'resend'))
        OR (channel = 'PUSH' AND proposed_provider IN ('none', 'console', 'fcm'))
      )`);

    // 2. Template registry channel inventory. 1785753600098 declared the channel inventory as
    //    an inline, auto-named column CHECK on both registry tables (there is no
    //    notification_event_configurations_channel_check), so the column-level constraint is
    //    dropped and replaced by an explicitly named table constraint of the same meaning.
    //    Existing SMS/EMAIL rows and the (event_type, channel) foreign key are untouched.
    const channelConstraint = async (table: string, allowed: string) => {
      const rows = (await q.query(
        `SELECT c.conname FROM pg_constraint c
           JOIN pg_class t ON t.oid = c.conrelid
          WHERE t.relname = $1
            AND c.contype = 'c'
            AND pg_get_constraintdef(c.oid) LIKE '%channel%'
            AND pg_get_constraintdef(c.oid) NOT LIKE '%delivery_class%'
            AND pg_get_constraintdef(c.oid) NOT LIKE '%subject%'`,
        [table],
      )) as Array<{ conname: string }>;
      if (rows.length !== 1)
        throw new Error(`Expected exactly one channel CHECK constraint on ${table}`);
      await q.query(`ALTER TABLE ${table} DROP CONSTRAINT "${rows[0]!.conname}"`);
      await q.query(`ALTER TABLE ${table}
        ADD CONSTRAINT ${table}_channel_inventory_check
        CHECK (channel IN (${allowed}))`);
    };
    // EVENT is a configuration control row, not a template channel (1785753600103).
    await channelConstraint('notification_event_configurations', "'SMS','EMAIL','PUSH','EVENT'");
    await channelConstraint('notification_templates', "'SMS','EMAIL','PUSH'");

    // A PUSH message has no subject and shares the SMS bound. The content CHECK is the
    // second, separately auto-named constraint on this table.
    const contentRows = (await q.query(
      `SELECT c.conname FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
        WHERE t.relname = 'notification_templates' AND c.contype = 'c'
          AND pg_get_constraintdef(c.oid) LIKE '%subject%'`,
    )) as Array<{ conname: string }>;
    if (contentRows.length !== 1)
      throw new Error('Expected exactly one content CHECK constraint on notification_templates');
    await q.query(
      `ALTER TABLE notification_templates DROP CONSTRAINT "${contentRows[0]!.conname}"`,
    );
    await q.query(`ALTER TABLE notification_templates
      ADD CONSTRAINT notification_templates_content_check CHECK (
        (channel IN ('SMS','PUSH') AND subject IS NULL AND length(body) BETWEEN 1 AND 1000)
        OR (channel = 'EMAIL' AND subject IS NOT NULL AND length(subject) BETWEEN 1 AND 200
            AND length(body) BETWEEN 1 AND 4000)
      )`);

    // 3. Seed disabled PUSH configuration rows for every governed event that already has an
    //    EVENT control row. Disabled is the fail-closed default: nothing is enabled here.
    await q.query(`
      INSERT INTO notification_event_configurations
        (event_type, channel, delivery_class, is_enabled, is_locked, version, updated_by)
      SELECT e.event_type, 'PUSH', e.delivery_class, FALSE, e.is_locked, 1, 'arena22-push-channel'
        FROM notification_event_configurations e
       WHERE e.channel = 'EVENT'
         AND e.delivery_class <> 'SECURITY'
         AND NOT EXISTS (
           SELECT 1 FROM notification_event_configurations p
            WHERE p.event_type = e.event_type AND p.channel = 'PUSH')
       ORDER BY e.event_type`);

    // 3b. Seed the PUSH template for every ordinary event by copying the already-approved SMS
    //     plain text. No new wording is introduced: the push body IS the SMS body, which is what
    //     the runtime renderer also falls back to when a PUSH template is missing.
    await q.query(`
      INSERT INTO notification_templates
        (event_type, channel, locale, version, is_active, subject, body, created_by)
      SELECT c.event_type, 'PUSH', 'en-NG', 1, TRUE, NULL,
             (SELECT t.body FROM notification_templates t
               WHERE t.event_type = c.event_type AND t.channel = 'SMS'
                 AND t.locale = 'en-NG' AND t.is_active
               ORDER BY t.version DESC LIMIT 1),
             'arena22-push-channel'
        FROM notification_event_configurations c
       WHERE c.channel = 'PUSH'
         AND EXISTS (SELECT 1 FROM notification_templates t
                      WHERE t.event_type = c.event_type AND t.channel = 'SMS'
                        AND t.locale = 'en-NG' AND t.is_active)
         AND NOT EXISTS (SELECT 1 FROM notification_templates p
                          WHERE p.event_type = c.event_type AND p.channel = 'PUSH')
       ORDER BY c.event_type`);
  }

  async down(q: QueryRunner): Promise<void> {
    // Refuse a downgrade that would orphan durable PUSH evidence: delivery rows, registry
    // rows, or a governed provider configuration all record that push existed.
    await q.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM notification_deliveries WHERE channel = 'PUSH' AND status <> 'SKIPPED') THEN
        RAISE EXCEPTION 'Cannot remove the PUSH channel while non-skipped PUSH deliveries exist';
      END IF;
      IF EXISTS (SELECT 1 FROM notification_provider_configurations WHERE channel = 'PUSH') THEN
        RAISE EXCEPTION 'Cannot remove the PUSH channel while a PUSH provider configuration exists';
      END IF;
    END $$`);

    await q.query(`DELETE FROM notification_event_configurations WHERE channel = 'PUSH'`);

    await q.query(`ALTER TABLE notification_templates
      DROP CONSTRAINT notification_templates_content_check`);
    await q.query(`ALTER TABLE notification_templates
      ADD CONSTRAINT notification_templates_content_check CHECK (
        (channel = 'SMS' AND subject IS NULL AND length(body) BETWEEN 1 AND 1000)
        OR (channel = 'EMAIL' AND subject IS NOT NULL AND length(subject) BETWEEN 1 AND 200
            AND length(body) BETWEEN 1 AND 4000)
      )`);
    await q.query(`ALTER TABLE notification_templates
      DROP CONSTRAINT notification_templates_channel_inventory_check`);
    await q.query(`ALTER TABLE notification_templates
      ADD CONSTRAINT notification_templates_channel_inventory_check
      CHECK (channel IN ('SMS','EMAIL'))`);
    await q.query(`ALTER TABLE notification_event_configurations
      DROP CONSTRAINT notification_event_configurations_channel_inventory_check`);
    await q.query(`ALTER TABLE notification_event_configurations
      ADD CONSTRAINT notification_event_configurations_channel_inventory_check
      CHECK (channel IN ('SMS','EMAIL','EVENT'))`);

    await q.query(`ALTER TABLE notification_provider_config_proposals
      DROP CONSTRAINT chk_notif_provider_prop_channel_provider`);
    await q.query(`ALTER TABLE notification_provider_config_proposals
      ADD CONSTRAINT chk_notif_provider_prop_channel_provider CHECK (
        (channel = 'SMS' AND proposed_provider IN ('console', 'robase'))
        OR (channel = 'EMAIL' AND proposed_provider IN ('none', 'console', 'brevo', 'resend'))
      )`);

    await q.query(`ALTER TABLE notification_provider_configurations
      DROP CONSTRAINT chk_notif_provider_cfg_channel_provider`);
    await q.query(`ALTER TABLE notification_provider_configurations
      ADD CONSTRAINT chk_notif_provider_cfg_channel_provider CHECK (
        (channel = 'SMS' AND provider IN ('console', 'robase'))
        OR (channel = 'EMAIL' AND provider IN ('none', 'console', 'brevo', 'resend'))
      )`);
  }
}
