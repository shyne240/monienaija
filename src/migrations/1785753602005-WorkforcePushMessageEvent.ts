import type { MigrationInterface, QueryRunner } from 'typeorm';

import { seedNotificationDefaultsV4 } from '../notification/notification-defaults-v4';

/**
 * ARENA 22 — register the governed event the workforce push path dispatches under.
 *
 * Without an event definition the delivery processor rejects the delivery as "Unknown notification
 * event", so a confirmed message could never be sent. This migration registers the event and a
 * registry-default PUSH template, and seeds the PUSH channel row DISABLED: the capability is still
 * ungranted, and enabling the channel remains a separate governance action.
 */
export class WorkforcePushMessageEvent1785753602005 implements MigrationInterface {
  name = 'WorkforcePushMessageEvent1785753602005';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await seedNotificationDefaultsV4(queryRunner);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM notification_templates
        WHERE event_type = 'workforce.push_message' AND created_by = 'SYSTEM_SEED_01301'`,
    );
    await queryRunner.query(
      `DELETE FROM notification_event_configurations WHERE event_type = 'workforce.push_message'`,
    );
  }
}
