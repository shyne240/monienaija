import type { MigrationInterface, QueryRunner } from 'typeorm';

import { seedNotificationDefaultsV4 } from '../notification/notification-defaults-v4';

/** The welcome email for new customers. */
export class WelcomeEmail1785753602400 implements MigrationInterface {
  name = 'WelcomeEmail1785753602400';

  public async up(q: QueryRunner): Promise<void> {
    await seedNotificationDefaultsV4(q);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DELETE FROM notification_templates WHERE event_type='customer.welcome'`);
    await q.query(
      `DELETE FROM notification_event_configurations WHERE event_type='customer.welcome'`,
    );
  }
}
