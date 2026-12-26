import type { EntityManager, QueryRunner } from 'typeorm';

/** The first email a new customer gets. Email only; its wording is changed under Email wording. */
export const NOTIFICATION_WELCOME_DEFAULT = {
  eventType: 'customer.welcome',
  kind: 'INFORMATIONAL',
  variables: [] as const,
  subject: 'Welcome to MonieNaija',
  body: 'Welcome to MonieNaija. Your account is open.\n\nYou can now add money to your wallet, send money to any bank or to another MonieNaija customer, and see every transaction in the app.\n\nKeep your account safe: nobody from MonieNaija will ever ask for the numbers you sign in or pay with.\n\nIf you need help, open Support in the app.',
} as const;

/** Seed missing rows without touching anything staff have already changed. */
export async function seedNotificationDefaultsV4(
  query: Pick<EntityManager | QueryRunner, 'query'>,
): Promise<void> {
  const item = NOTIFICATION_WELCOME_DEFAULT;
  for (const channel of ['EVENT', 'EMAIL'])
    await query.query(
      `INSERT INTO notification_event_configurations
         (event_type, channel, delivery_class, is_enabled, is_locked, version, updated_by)
       VALUES ($1,$2,$3,true,false,1,'SYSTEM_SEED_02400')
       ON CONFLICT (event_type, channel) DO NOTHING`,
      [item.eventType, channel, item.kind],
    );
  await query.query(
    `INSERT INTO notification_templates
       (event_type, channel, locale, version, is_active, subject, body, created_by)
     SELECT $1::varchar,'EMAIL','en-NG',1,true,$2::varchar,$3,'SYSTEM_SEED_02400'
      WHERE NOT EXISTS (
        SELECT 1 FROM notification_templates
         WHERE event_type=$1::varchar AND channel='EMAIL' AND locale='en-NG'
      )
     ON CONFLICT (event_type, channel, locale, version) DO NOTHING`,
    [item.eventType, item.subject, item.body],
  );
}
