import type { EntityManager, QueryRunner } from 'typeorm';

/**
 * Arena 21 adds a separately governed event for a staff-authored, one-customer SMS.
 * The active template row is a safe registry default; the preview service stores the
 * operator's exact reviewed body in the delivery row instead of interpolating this text.
 */
export const NOTIFICATION_STAFF_MESSAGE_DEFAULT = {
  eventType: 'customer.staff_message',
  kind: 'INFORMATIONAL',
  variables: [] as const,
  body: 'You have a new message from MonieNaija. Please sign in to your account.',
} as const;

/** Seed missing registry rows without overwriting any operator-governed state. */
export async function seedNotificationDefaultsV3(
  query: Pick<EntityManager | QueryRunner, 'query'>,
): Promise<void> {
  const item = NOTIFICATION_STAFF_MESSAGE_DEFAULT;
  await query.query(
    `INSERT INTO notification_event_configurations
       (event_type, channel, delivery_class, is_enabled, is_locked, version, updated_by)
     VALUES ($1,'EVENT',$2,true,false,1,'SYSTEM_SEED_01301')
     ON CONFLICT (event_type, channel) DO NOTHING`,
    [item.eventType, item.kind],
  );
  await query.query(
    `INSERT INTO notification_event_configurations
       (event_type, channel, delivery_class, is_enabled, is_locked, version, updated_by)
     VALUES ($1,'SMS',$2,true,false,1,'SYSTEM_SEED_01301')
     ON CONFLICT (event_type, channel) DO NOTHING`,
    [item.eventType, item.kind],
  );
  await query.query(
    `INSERT INTO notification_templates
       (event_type, channel, locale, version, is_active, subject, body, created_by)
     SELECT $1::varchar,'SMS','en-NG',1,true,NULL,$2::varchar,'SYSTEM_SEED_01301'
      WHERE NOT EXISTS (
        SELECT 1 FROM notification_templates
         WHERE event_type=$1::varchar AND channel='SMS' AND locale='en-NG'
      )
     ON CONFLICT (event_type, channel, locale, version) DO NOTHING`,
    [item.eventType, item.body],
  );
}
