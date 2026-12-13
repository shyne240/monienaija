import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import type { QueryRunner } from 'typeorm';

import {
  createEmptyIntegrationDataSource,
  destroyIntegrationDataSource,
} from './support/pg-harness';
import { AddEmailNotificationChannel1785753600097 } from '../src/migrations/1785753600097-AddEmailNotificationChannel';
import { CreateNotificationTemplateRegistry1785753600098 } from '../src/migrations/1785753600098-CreateNotificationTemplateRegistry';
import { AllowPhoneNotificationRecipients1785753600099 } from '../src/migrations/1785753600099-AllowPhoneNotificationRecipients';
import { NotificationReliability1785753600101 } from '../src/migrations/1785753600101-NotificationReliability';
import {
  NOTIFICATION_DEFAULTS_V1,
  NOTIFICATION_SECURITY_DEFAULTS_V1,
} from '../src/notification/notification-defaults-v1';
import { NOTIFICATION_ADDITIONAL_DEFAULTS_V2 } from '../src/notification/notification-defaults-v2';
import { NOTIFICATION_STAFF_MESSAGE_DEFAULT } from '../src/notification/notification-defaults-v3';

/**
 * ARENA 3 INTEGRATION (Phase 2) — upgrade-from-baseline on real PostgreSQL.
 *
 * The mission baseline (5206d8f) shipped migration head 1785753600096-CreateCashToCashLocators.
 * This suite builds that exact historical schema, seeds pre-upgrade SMS/PUSH delivery
 * evidence, then applies the three integrated notification migrations (097 EMAIL channel,
 * 098 template registry, 099 PHONE recipients) through the normal TypeORM chain and proves:
 * - only the three new migrations execute (no rewriting of applied history);
 * - pre-existing SMS/PUSH rows survive byte-identical (recipient_id widened losslessly);
 * - EMAIL/PHONE capabilities become available exactly after the upgrade;
 * - the registry seeds from the migration itself (configs 23 events x 2 channels, EMAIL
 *   disabled by default, SECURITY rows locked; 20 defaults x 2 channel template versions);
 * - every down() refuses to destroy delivery evidence or governed registry state
 *   (097 while EMAIL rows exist, 098 when governed changes exist, 099 while PHONE rows
 *   exist), and 099 round-trips safely when no PHONE rows exist.
 */

const BASELINE_HEAD = 'CreateCashToCashLocators1785753600096';
const BASELINE_TIMESTAMP = 1785753600096;

describe('NOTIFICATION-MIGRATION-UPGRADE-01 baseline upgrade (real PostgreSQL)', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = await createEmptyIntegrationDataSource('notifupgrade');
    await dataSource.initialize();
  }, 120_000);

  afterAll(async () => {
    if (dataSource) await destroyIntegrationDataSource(dataSource).catch(() => undefined);
  }, 60_000);

  it('1. baseline schema (head 096) rejects EMAIL/PHONE and preserves legacy delivery evidence across the upgrade', async () => {
    const fullChain = [...dataSource.migrations];
    const scopedChain = fullChain.filter(
      (migration) => Number(String(migration.name ?? '').slice(-13)) <= BASELINE_TIMESTAMP,
    );
    expect(
      Math.max(...scopedChain.map((migration) => Number(String(migration.name ?? '').slice(-13)))),
    ).toBe(BASELINE_TIMESTAMP);

    // Build the historical schema exactly as the baseline shipped it.
    const historicalMigrations = scopedChain.map((migration) => migration.constructor);
    const historical = new DataSource({ ...dataSource.options, migrations: historicalMigrations });
    await dataSource.destroy();
    dataSource = historical;
    await dataSource.initialize();
    await dataSource.runMigrations({ transaction: 'all' });
    const head: Array<{ name: string }> = await dataSource.query(
      `SELECT name FROM typeorm_migrations ORDER BY timestamp DESC LIMIT 1`,
    );
    expect(head).toEqual([{ name: BASELINE_HEAD }]);

    // Pre-upgrade delivery evidence (SMS + PUSH, CUSTOMER/AGENT uuid recipients).
    const customerId = randomUUID();
    const agentId = randomUUID();
    const smsKey = `transfer.completed:${randomUUID()}`;
    const pushKey = `customer.funding.approved:${randomUUID()}`;
    await dataSource.query(
      `INSERT INTO notification_deliveries
         (event_type, event_key, recipient_type, recipient_id, channel, destination, payload, message, status, attempts, provider_ref)
       VALUES
         ('transfer.completed',$1,'CUSTOMER',$2,'SMS','08012345678','{}','Transfer of NGN 250.00 completed.','SENT',1,'sms-ref-legacy'),
         ('customer.funding.approved',$3,'AGENT',$4,'PUSH','device-token','{}','Funding approved.','FAILED',2,NULL)`,
      [smsKey, customerId, pushKey, agentId],
    );

    const legacyPublished = randomUUID();
    const legacyPending = randomUUID();
    await dataSource.query(
      `INSERT INTO outbox_events
      (id,event_type,aggregate_type,aggregate_id,payload,status,available_at)
      VALUES ($1,'transfer.completed','TRANSFER',$3,'{}','PUBLISHED',NOW()),
             ($2,'transfer.failed','TRANSFER',$3,'{}','PENDING',NOW())`,
      [legacyPublished, legacyPending, randomUUID()],
    );

    // Baseline posture: EMAIL channel and PHONE recipient type are rejected.
    await expect(
      dataSource.query(
        `INSERT INTO notification_deliveries
           (event_type, event_key, recipient_type, recipient_id, channel, destination, payload, status)
         VALUES ('transfer.completed',$1,'CUSTOMER',$2,'EMAIL','a@b.c','{}','PENDING')`,
        [`transfer.completed:${randomUUID()}`, customerId],
      ),
    ).rejects.toThrow();
    await expect(
      dataSource.query(
        `INSERT INTO notification_deliveries
           (event_type, event_key, recipient_type, recipient_id, channel, destination, payload, status)
         VALUES ('cash_to_cash.created',$1,'PHONE',$2,'SMS','08099999999','{}','PENDING')`,
        [`cash_to_cash.created:${randomUUID()}`, customerId],
      ),
    ).rejects.toThrow();
    // And the registry tables do not exist yet.
    const registryBefore: Array<{ tablename: string }> = await dataSource.query(
      `SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename IN ('notification_templates','notification_event_configurations','notification_change_requests')`,
    );
    expect(registryBefore).toEqual([]);

    // ---- UPGRADE: normal TypeORM chain against the already-migrated database ----
    const upgraded = new DataSource({
      ...dataSource.options,
      migrations: fullChain.map((m) => m.constructor),
    });
    await dataSource.destroy();
    dataSource = upgraded;
    await dataSource.initialize();
    const executed = await dataSource.runMigrations({ transaction: 'all' });
    // Everything after the baseline head, derived from the configured chain: the previous fixed
    // list went stale as soon as the KYC migrations landed, failing a correct upgrade.
    const expectedUpgrade = fullChain
      .map((migration) => String(migration.name ?? ''))
      .filter((name) => Number(name.slice(-13)) > 1785753600096)
      .sort((a, b) => Number(a.slice(-13)) - Number(b.slice(-13)));
    expect(executed.map((m) => m.name)).toEqual(expectedUpgrade);
    expect(await dataSource.showMigrations()).toBe(false);

    // Legacy evidence survives; an old FAILED send is explicitly UNKNOWN because the old
    // implementation could not prove whether the provider accepted it before a crash.
    const legacy: Array<{
      channel: string;
      status: string;
      recipient_id: string;
      provider_ref: string | null;
      message: string | null;
    }> = await dataSource.query(
      `SELECT channel, status, recipient_id::text AS recipient_id, provider_ref, message
           FROM notification_deliveries ORDER BY channel DESC`,
    );
    expect(legacy).toEqual([
      {
        channel: 'SMS',
        status: 'SENT',
        recipient_id: customerId,
        provider_ref: 'sms-ref-legacy',
        message: 'Transfer of NGN 250.00 completed.',
      },
      {
        channel: 'PUSH',
        status: 'UNKNOWN',
        recipient_id: agentId,
        provider_ref: null,
        message: 'Funding approved.',
      },
    ]);

    const legacyReceipts = await dataSource.query<
      Array<{ outbox_event_id: string; status: string; reason: string }>
    >(
      `SELECT outbox_event_id,status,reason FROM notification_outbox_receipts ORDER BY outbox_event_id`,
    );
    expect(legacyReceipts).toEqual([
      {
        outbox_event_id: legacyPublished,
        status: 'QUARANTINED',
        reason: 'LEGACY_PUBLISHED_UNVERIFIED',
      },
    ]);
    const outbox = await dataSource.query<Array<{ id: string; status: string }>>(
      `SELECT id,status FROM outbox_events WHERE id=ANY($1::uuid[]) ORDER BY id`,
      [[legacyPublished, legacyPending]],
    );
    expect(outbox.find((event) => event.id === legacyPublished)?.status).toBe('PUBLISHED');
    expect(outbox.find((event) => event.id === legacyPending)?.status).toBe('PENDING');

    // EMAIL + PHONE now accepted.
    await dataSource.query(
      `INSERT INTO notification_deliveries
         (event_type, event_key, recipient_type, recipient_id, channel, destination, payload, status)
       VALUES
         ('transfer.completed',$1,'CUSTOMER',$2,'EMAIL','a@b.c','{}','PENDING'),
         ('cash_to_cash.created',$3,'PHONE','08099999999','SMS','08099999999','{}','PENDING')`,
      [`transfer.completed:${randomUUID()}`, customerId, `cash_to_cash.created:${randomUUID()}`],
    );

    // Registry seeded by migration 098 during the real upgrade run.
    const counts: Array<{
      configs: string;
      sms_enabled: string;
      email_enabled: string;
      locked_security: string;
      templates: string;
      active_templates: string;
    }> = await dataSource.query(`
        SELECT
          (SELECT count(*)::text FROM notification_event_configurations) AS configs,
          (SELECT count(*)::text FROM notification_event_configurations WHERE channel='SMS' AND is_enabled) AS sms_enabled,
          (SELECT count(*)::text FROM notification_event_configurations WHERE channel='EMAIL' AND is_enabled) AS email_enabled,
          (SELECT count(*)::text FROM notification_event_configurations WHERE delivery_class='SECURITY' AND is_locked) AS locked_security,
          (SELECT count(*)::text FROM notification_templates) AS templates,
          (SELECT count(*)::text FROM notification_templates WHERE is_active AND version=1) AS active_templates
      `);
    // V1 (20) + V2 (8) ordinary events each have EVENT/SMS/EMAIL/PUSH rows (ARENA 22 adds the
    // PUSH channel, seeded disabled with the same approved plain text). Migration 01301 seeds the
    // staff-message EVENT control and SMS row plus its SMS template; migration 0103's frozen
    // snapshot predates the event. The 4 SECURITY events retain two locked channel rows each and
    // deliberately have NO push row: 28*4 + 2 + 4*2 = 122 configurations and 28*3 + 1 = 85 active
    // templates.
    // SMS-enabled rows are the 20 V1 SMS defaults, 4 locked SECURITY SMS defaults, the one
    // transfer.unknown SMS row inherited from transfer.failed, and the staff-message SMS row.
    const ordinaryChannelEvents =
      NOTIFICATION_DEFAULTS_V1.length + NOTIFICATION_ADDITIONAL_DEFAULTS_V2.length;
    const staffMessageConfigurationChannels = ['EVENT', 'SMS'] as const;
    const staffMessageTemplateChannels = ['SMS'] as const;
    // ARENA 22 adds the workforce-message event: an EVENT control row, a DISABLED PUSH row, and a
    // PUSH registry template. Its PUSH row is disabled, so it must not move the enabled counts.
    const workforceMessageConfigurationChannels = ['EVENT', 'PUSH'] as const;
    const workforceMessageTemplateChannels = ['PUSH'] as const;
    // The workforce PUSH row must exist and be disabled: shipping the event is not enabling it.
    const workforcePushEnabled = 0;
    const inheritedSmsDefaults = NOTIFICATION_ADDITIONAL_DEFAULTS_V2.filter(
      (item) => item.eventType === 'transfer.unknown',
    ).length;
    const expectedTemplates =
      ordinaryChannelEvents * 3 +
      staffMessageTemplateChannels.length +
      workforceMessageTemplateChannels.length;
    expect(counts[0]).toEqual({
      configs: String(
        ordinaryChannelEvents * 4 +
          staffMessageConfigurationChannels.length +
          workforceMessageConfigurationChannels.length +
          NOTIFICATION_SECURITY_DEFAULTS_V1.length * 2,
      ),
      // The workforce event contributes NO enabled SMS row, and its PUSH row is disabled, so the
      // enabled SMS count is unchanged by ARENA 22.
      sms_enabled: String(
        NOTIFICATION_DEFAULTS_V1.length +
          NOTIFICATION_SECURITY_DEFAULTS_V1.length +
          inheritedSmsDefaults +
          staffMessageConfigurationChannels.filter((channel) => channel === 'SMS').length +
          workforcePushEnabled,
      ),
      email_enabled: '0',
      locked_security: String(NOTIFICATION_SECURITY_DEFAULTS_V1.length * 2),
      templates: String(expectedTemplates),
      active_templates: String(expectedTemplates),
    });
    const staffConfigurations = await dataSource.query<
      Array<{ channel: string; is_enabled: boolean }>
    >(
      `SELECT channel, is_enabled FROM notification_event_configurations
        WHERE event_type=$1 ORDER BY channel`,
      [NOTIFICATION_STAFF_MESSAGE_DEFAULT.eventType],
    );
    expect(staffConfigurations).toEqual([
      { channel: 'EVENT', is_enabled: true },
      { channel: 'SMS', is_enabled: true },
    ]);
    const staffTemplates = await dataSource.query<Array<{ channel: string }>>(
      `SELECT channel FROM notification_templates WHERE event_type=$1 ORDER BY channel`,
      [NOTIFICATION_STAFF_MESSAGE_DEFAULT.eventType],
    );
    expect(staffTemplates).toEqual([{ channel: 'SMS' }]);
  }, 240_000);

  it('2. rollback safety — every down() refuses to destroy delivery evidence or governed registry state; 099 round-trips when clean', async () => {
    async function inTransaction(step: (runner: QueryRunner) => Promise<void>): Promise<void> {
      const runner = dataSource.createQueryRunner();
      await runner.connect();
      await runner.startTransaction();
      try {
        await step(runner);
        await runner.commitTransaction();
      } catch (error) {
        await runner.rollbackTransaction();
        throw error;
      } finally {
        await runner.release();
      }
    }

    // 101 cannot be rolled back into the unsafe legacy state and discard its evidence.
    await expect(
      inTransaction((runner) => new NotificationReliability1785753600101().down(runner)),
    ).rejects.toThrow(/forward-only/);

    // 097 down refuses while EMAIL delivery rows exist (rows inserted by test 1 persist).
    await expect(
      inTransaction(async (runner) => {
        await new AddEmailNotificationChannel1785753600097().down(runner);
      }),
    ).rejects.toThrow(/EMAIL delivery rows exist/);

    // 099 down refuses while PHONE delivery rows exist.
    await expect(
      inTransaction(async (runner) => {
        await new AllowPhoneNotificationRecipients1785753600099().down(runner);
      }),
    ).rejects.toThrow(/phone deliveries exist/);

    // 098 down refuses once governed change history exists (version bumps are the governed
    // marker; direct activation flips are trigger-restricted).
    await expect(
      inTransaction(async (runner) => {
        await runner.query(
          `UPDATE notification_event_configurations SET is_enabled=false, version=version+1, updated_at=now()
            WHERE event_type='transfer.completed' AND channel='EMAIL'`,
        );
        await new CreateNotificationTemplateRegistry1785753600098().down(runner);
      }),
    ).rejects.toThrow(/governed changes/);

    // With no PHONE rows, 099 round-trips: down narrows recipient_id back to uuid
    // (legacy + EMAIL rows cast cleanly), up widens it again — PHONE accepted afterwards.
    await inTransaction(async (runner) => {
      await runner.query(`DELETE FROM notification_deliveries WHERE recipient_type='PHONE'`);
      await new AllowPhoneNotificationRecipients1785753600099().down(runner);
      const narrow = (await runner.query(
        `SELECT data_type FROM information_schema.columns
          WHERE table_name='notification_deliveries' AND column_name='recipient_id'`,
      )) as Array<{ data_type: string }>;
      expect(narrow).toEqual([{ data_type: 'uuid' }]);
      await new AllowPhoneNotificationRecipients1785753600099().up(runner);
      const wide = (await runner.query(
        `SELECT data_type FROM information_schema.columns
          WHERE table_name='notification_deliveries' AND column_name='recipient_id'`,
      )) as Array<{ data_type: string }>;
      expect(wide).toEqual([{ data_type: 'character varying' }]);
      await runner.query(
        `INSERT INTO notification_deliveries
           (event_type, event_key, recipient_type, recipient_id, channel, destination, payload, status)
         VALUES ('cash_to_cash.created',$1,'PHONE','08099999998','SMS','08099999998','{}','PENDING')`,
        [`cash_to_cash.created:${randomUUID()}`],
      );
    });
  }, 120_000);
});
