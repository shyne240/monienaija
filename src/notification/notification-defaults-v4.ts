import type { EntityManager, QueryRunner } from 'typeorm';

/**
 * Arena 22 adds a governed event for a workforce-authored, one-recipient PUSH message.
 *
 * Why an event at all: the delivery processor refuses to dispatch an event the registry does not
 * know (`requireDefinition` -> "Unknown notification event"). Registering the event is what makes
 * the workforce path dispatchable at all; without it every confirmed message would fail closed
 * forever, which is a defect rather than a safety property.
 *
 * The active PUSH template is only a registry default. The service stores the operator's exact
 * reviewed body on the delivery row (`message`), never interpolating this text — the same pattern
 * Arena 21 used for `customer.staff_message`.
 *
 * The CHANNEL row is seeded DISABLED. Enabling it is a governance action, not a side effect of
 * shipping this migration, so nothing dispatches until someone turns the event on.
 */
export const NOTIFICATION_WORKFORCE_PUSH_DEFAULT = {
  eventType: 'workforce.push_message',
  kind: 'INFORMATIONAL',
  variables: [] as const,
  body: 'You have a new message from MonieNaija. Please open the app to read it.',
} as const;

/** Seed missing registry rows without overwriting any operator-governed state. */
export async function seedNotificationDefaultsV4(
  query: Pick<EntityManager | QueryRunner, 'query'>,
): Promise<void> {
  const item = NOTIFICATION_WORKFORCE_PUSH_DEFAULT;
  // EVENT control row: enabled, because the event itself is the control the channel hangs from.
  await query.query(
    `INSERT INTO notification_event_configurations
       (event_type, channel, delivery_class, is_enabled, is_locked, version, updated_by)
     VALUES ($1,'EVENT',$2,true,false,1,'SYSTEM_SEED_01301')
     ON CONFLICT (event_type, channel) DO NOTHING`,
    [item.eventType, item.kind],
  );
  // PUSH channel row: DISABLED. Shipping the event does not authorize sending it.
  await query.query(
    `INSERT INTO notification_event_configurations
       (event_type, channel, delivery_class, is_enabled, is_locked, version, updated_by)
     VALUES ($1,'PUSH',$2,false,false,1,'SYSTEM_SEED_01301')
     ON CONFLICT (event_type, channel) DO NOTHING`,
    [item.eventType, item.kind],
  );
  await query.query(
    `INSERT INTO notification_templates
       (event_type, channel, locale, version, is_active, subject, body, created_by)
     SELECT $1::varchar,'PUSH','en-NG',1,true,NULL,$2::varchar,'SYSTEM_SEED_01301'
      WHERE NOT EXISTS (
        SELECT 1 FROM notification_templates
         WHERE event_type=$1::varchar AND channel='PUSH' AND locale='en-NG'
      )
     ON CONFLICT (event_type, channel, locale, version) DO NOTHING`,
    [item.eventType, item.body],
  );
}
