import type { EntityManager, QueryRunner } from 'typeorm';

/**
 * Frozen migration-0098 seed snapshot. Do not edit after release; add a new migration for changes.
 * Only these explicitly named ordinary events have editable templates. Security events are
 * represented in the configuration catalogue but never have a template row.
 */
export const NOTIFICATION_DEFAULTS_V1 = [
  {
    eventType: 'customer.funding.approved',
    kind: 'TRANSACTIONAL',
    variables: ['reference', 'amount_clause'],
    body: 'Your funding{{amount_clause}} has been approved. Ref {{reference}}.',
  },
  {
    eventType: 'customer.funding.rejected',
    kind: 'TRANSACTIONAL',
    variables: ['reference', 'amount_clause'],
    body: 'Your funding{{amount_clause}} was not approved. Ref {{reference}}. Contact support.',
  },
  {
    eventType: 'customer.funding.requested',
    kind: 'INFORMATIONAL',
    variables: ['reference', 'amount_clause'],
    body: 'Funding request{{amount_clause}} received. Ref {{reference}}. Awaiting review.',
  },
  {
    eventType: 'transfer.completed',
    kind: 'TRANSACTIONAL',
    variables: ['reference', 'amount_clause'],
    body: 'Transfer{{amount_clause}} completed. Ref {{reference}}.',
  },
  {
    eventType: 'transfer.failed',
    kind: 'TRANSACTIONAL',
    variables: ['reference', 'amount_clause'],
    body: 'Transfer{{amount_clause}} failed. Ref {{reference}}. Contact support.',
  },
  {
    eventType: 'support.ticket.created',
    kind: 'TRANSACTIONAL',
    variables: ['reference'],
    body: "Support ticket {{reference}} created. We'll update you soon.",
  },
  {
    eventType: 'support.ticket.assigned',
    kind: 'TRANSACTIONAL',
    variables: ['reference'],
    body: 'Your support ticket {{reference}} has been assigned.',
  },
  {
    eventType: 'support.ticket.status_changed',
    kind: 'TRANSACTIONAL',
    variables: ['reference', 'status'],
    body: 'Your support ticket {{reference}} status changed to {{status}}.',
  },
  {
    eventType: 'support.ticket.resolved',
    kind: 'TRANSACTIONAL',
    variables: ['reference'],
    body: 'Your support ticket {{reference}} has been resolved.',
  },
  {
    eventType: 'support.ticket.closed',
    kind: 'TRANSACTIONAL',
    variables: ['reference'],
    body: 'Your support ticket {{reference}} has been closed.',
  },
  {
    eventType: 'support.ticket.message_added',
    kind: 'TRANSACTIONAL',
    variables: ['reference'],
    body: 'New update on support ticket {{reference}}. Check your dashboard.',
  },
  // INTEGRATION (Arena 4 beneficiary contract, unified into the Arena 1 registry): the
  // cash_to_cash.created SMS goes to the unregistered beneficiary PHONE recipient. Only the
  // verified sender display name, the committed transfer amount and the configured HTTPS
  // locator URL may render — never the transfer number, sender phone, secret transfer code,
  // transaction reference or beneficiary phone (see redactPayload/resolveVariables).
  {
    eventType: 'cash_to_cash.created',
    kind: 'INFORMATIONAL',
    variables: ['sender_name', 'amount', 'locator_clause'],
    body: 'Cash-to-Cash: {{sender_name}} sent you {{amount}}. Visit an active agent outlet to collect.{{locator_clause}}',
  },
  {
    eventType: 'cash_to_cash.claimed',
    kind: 'INFORMATIONAL',
    variables: ['reference', 'amount_clause'],
    body: 'Cash-to-cash transfer {{reference}} claimed{{amount_clause}}.',
  },
  {
    eventType: 'cash_to_cash.expired',
    kind: 'INFORMATIONAL',
    variables: ['reference', 'amount_clause'],
    body: 'Cash-to-cash transfer {{reference}} expired{{amount_clause}}. Contact support.',
  },
  {
    eventType: 'agent.application.approved',
    kind: 'INFORMATIONAL',
    variables: ['reference'],
    body: 'Agent application {{reference}} approved.',
  },
  {
    eventType: 'agent.application.rejected',
    kind: 'INFORMATIONAL',
    variables: ['reference'],
    body: 'Agent application {{reference}} not approved.',
  },
  {
    eventType: 'agent.activated',
    kind: 'INFORMATIONAL',
    variables: ['reference'],
    body: 'Agent {{reference}} activated.',
  },
  {
    eventType: 'agent.suspended',
    kind: 'INFORMATIONAL',
    variables: ['reference'],
    body: 'Agent {{reference}} suspended. Contact support.',
  },
  {
    eventType: 'agent.terminated',
    kind: 'INFORMATIONAL',
    variables: ['reference'],
    body: 'Agent {{reference}} terminated.',
  },
  {
    eventType: 'agent.reactivated',
    kind: 'INFORMATIONAL',
    variables: ['reference'],
    body: 'Agent {{reference}} reactivated.',
  },
] as const;

export const NOTIFICATION_SECURITY_DEFAULTS_V1 = [
  'customer.registration.phone_verification',
  'customer.credentials.temporary_credential',
  'agent.desk.customer_otp',
  'customer.credentials.recovery_otp',
] as const;

/**
 * ARENA 22 — the PUSH channel is only seeded once the registry actually accepts it
 * (migration 1785753601002 widens the channel CHECK). This migration-chain ordering matters:
 * 1785753600098 seeds the registry BEFORE the PUSH migration runs, so seeding PUSH there would
 * violate the then-current constraint. The probe keeps one seeder valid at every point in the
 * chain instead of forking the code path.
 */
async function pushChannelSeededInRegistry(
  query: Pick<EntityManager | QueryRunner, 'query'>,
): Promise<boolean> {
  const rows = (await query.query(
    `SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
       JOIN pg_class t ON t.oid = c.conrelid
      WHERE t.relname = 'notification_event_configurations' AND c.contype = 'c'`,
  )) as Array<{ def: string }>;
  return rows.some((row) => typeof row.def === 'string' && row.def.includes('PUSH'));
}

/** Used by the migration and the test harness after it truncates reference data. */
export async function seedNotificationDefaultsV1(
  query: Pick<EntityManager | QueryRunner, 'query'>,
): Promise<void> {
  const channelList: ReadonlyArray<'SMS' | 'EMAIL' | 'PUSH'> = (await pushChannelSeededInRegistry(
    query,
  ))
    ? (['SMS', 'EMAIL', 'PUSH'] as const)
    : (['SMS', 'EMAIL'] as const);
  for (const item of NOTIFICATION_DEFAULTS_V1) {
    // ARENA 22: ordinary events also get a PUSH row, seeded DISABLED with the same approved
    // plain-text body as SMS. Security events below deliberately get NO push row at all — an
    // OTP/credential must never be pushable.
    for (const channel of channelList) {
      await query.query(
        `INSERT INTO notification_event_configurations
           (event_type, channel, delivery_class, is_enabled, is_locked, version, updated_by)
         VALUES ($1,$2,$3,$4,false,1,'SYSTEM_SEED')
         ON CONFLICT (event_type, channel) DO NOTHING`,
        // PUSH is seeded disabled exactly like EMAIL: enabling a channel is a governed action.
        [item.eventType, channel, item.kind, channel === 'SMS'],
      );
      await query.query(
        `INSERT INTO notification_templates
           (event_type, channel, locale, version, is_active, subject, body, created_by)
         VALUES ($1,$2,'en-NG',1,true,$3,$4,'SYSTEM_SEED')
         ON CONFLICT (event_type, channel, locale, version) DO NOTHING`,
        [
          item.eventType,
          channel,
          channel === 'EMAIL' ? 'MonieNaija account update' : null,
          item.body,
        ],
      );
    }
  }
  for (const eventType of NOTIFICATION_SECURITY_DEFAULTS_V1) {
    for (const channel of ['SMS', 'EMAIL'] as const) {
      await query.query(
        `INSERT INTO notification_event_configurations
           (event_type, channel, delivery_class, is_enabled, is_locked, version, updated_by)
         VALUES ($1,$2,'SECURITY',$3,true,1,'SYSTEM_SEED')
         ON CONFLICT (event_type, channel) DO NOTHING`,
        [eventType, channel, channel === 'SMS'],
      );
    }
  }
}
