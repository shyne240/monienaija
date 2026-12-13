import type { EntityManager, QueryRunner } from 'typeorm';

import { NOTIFICATION_DEFAULTS_V1 } from './notification-defaults-v1';
import { NOTIFICATION_STAFF_MESSAGE_DEFAULT } from './notification-defaults-v3';
import { NOTIFICATION_WORKFORCE_PUSH_DEFAULT } from './notification-defaults-v4';

/**
 * Migration-0103's additive snapshot. The 0098 defaults remain frozen.
 * Deposit/withdrawal messages deliberately contain no journal, failure detail, amount or
 * untrusted recipient data. Their owner is resolved from the committed payment's wallet.
 */
export const NOTIFICATION_ADDITIONAL_DEFAULTS_V2 = [
  {
    eventType: 'deposit.completed',
    kind: 'TRANSACTIONAL',
    variables: [],
    body: 'Your deposit has been completed. Check your account for details.',
  },
  {
    eventType: 'deposit.failed',
    kind: 'TRANSACTIONAL',
    variables: [],
    body: 'Your deposit was not completed. Check your account for details.',
  },
  {
    eventType: 'withdrawal.completed',
    kind: 'TRANSACTIONAL',
    variables: [],
    body: 'Your withdrawal has been completed. Check your account for details.',
  },
  {
    eventType: 'withdrawal.failed',
    kind: 'TRANSACTIONAL',
    variables: [],
    body: 'Your withdrawal was not completed. Check your account for details.',
  },
  {
    eventType: 'transfer.unknown',
    kind: 'TRANSACTIONAL',
    variables: [],
    body: 'Your transfer status is being confirmed. Check your account for updates.',
  },
  {
    eventType: 'external_bank_transfer.pending',
    kind: 'TRANSACTIONAL',
    variables: ['reference', 'amount_clause'],
    body: 'Bank transfer{{amount_clause}} is being processed. Ref {{reference}}. Check status for updates.',
  },
  {
    eventType: 'external_bank_transfer.settled',
    kind: 'TRANSACTIONAL',
    variables: ['reference', 'amount_clause'],
    body: 'Bank transfer{{amount_clause}} completed. Ref {{reference}}.',
  },
  {
    eventType: 'external_bank_transfer.reversed',
    kind: 'TRANSACTIONAL',
    variables: ['reference', 'amount_clause'],
    body: 'Bank transfer{{amount_clause}} was reversed. Ref {{reference}}. Funds returned. Contact support.',
  },
] as const;

/**
 * Migration 0103's frozen ordinary-event snapshot. Historical migrations and their seeders must
 * keep producing exactly the rows they originally produced; later events (e.g. Arena 21's
 * `customer.staff_message`) seed their registry rows from their own migrations and must never
 * leak into 0103's output.
 */
export const NOTIFICATION_ORDINARY_DEFAULTS_AT_0103 = [
  ...NOTIFICATION_DEFAULTS_V1,
  ...NOTIFICATION_ADDITIONAL_DEFAULTS_V2,
] as const;

/** Every ordinary event the runtime knows, including post-0103 additions. */
export const NOTIFICATION_ORDINARY_DEFAULTS = [
  ...NOTIFICATION_ORDINARY_DEFAULTS_AT_0103,
  NOTIFICATION_STAFF_MESSAGE_DEFAULT,
  NOTIFICATION_WORKFORCE_PUSH_DEFAULT,
] as const;

/** Only financial outcomes are affected by the owner-approved removal of legacy locks. */
export const FINANCIAL_NOTIFICATION_EVENT_TYPES = [
  'customer.funding.requested',
  'customer.funding.approved',
  'customer.funding.rejected',
  'deposit.completed',
  'deposit.failed',
  'withdrawal.completed',
  'withdrawal.failed',
  'transfer.completed',
  'transfer.failed',
  'transfer.unknown',
  'cash_to_cash.created',
  'cash_to_cash.claimed',
  'cash_to_cash.expired',
  'external_bank_transfer.pending',
  'external_bank_transfer.settled',
  'external_bank_transfer.reversed',
] as const;

export const NEW_PAYMENT_NOTIFICATION_EVENTS: ReadonlySet<string> = new Set([
  'deposit.completed',
  'deposit.failed',
  'withdrawal.completed',
  'withdrawal.failed',
]);

/** Seed only absent 0103 reference rows; never overwrite existing governed choices. */
export async function seedNotificationDefaultsV2(
  query: Pick<EntityManager | QueryRunner, 'query'>,
): Promise<void> {
  const registryAcceptsPush = (
    (await query.query(
      `SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
         JOIN pg_class t ON t.oid = c.conrelid
        WHERE t.relname = 'notification_event_configurations' AND c.contype = 'c'`,
    )) as Array<{ def: string }>
  ).some((row) => typeof row.def === 'string' && row.def.includes('PUSH'));
  for (const item of NOTIFICATION_ADDITIONAL_DEFAULTS_V2) {
    // ARENA 22: PUSH is seeded exactly like EMAIL — a disabled channel row (and its approved
    // plain-text template) for every event that has one, so the governed registry can evaluate
    // the channel without a second, parallel configuration system.
    for (const channel of registryAcceptsPush
      ? (['SMS', 'EMAIL', 'PUSH'] as const)
      : (['SMS', 'EMAIL'] as const)) {
      // Before 0103, transfer.unknown used transfer.failed's channel configuration.
      // Copy its current setting once so upgrades preserve behavior, then decouple them.
      const inherited =
        item.eventType === 'transfer.unknown'
          ? ((await query.query(
              `SELECT is_enabled FROM notification_event_configurations WHERE event_type='transfer.failed' AND channel=$1`,
              [channel],
            )) as Array<{ is_enabled: boolean }>)
          : [];
      await query.query(
        `INSERT INTO notification_event_configurations
           (event_type, channel, delivery_class, is_enabled, is_locked, version, updated_by)
         VALUES ($1,$2,$3,$4,false,1,'SYSTEM_SEED_0103')
         ON CONFLICT (event_type, channel) DO NOTHING`,
        [item.eventType, channel, item.kind, inherited[0]?.is_enabled ?? false],
      );
      await query.query(
        `INSERT INTO notification_templates
           (event_type, channel, locale, version, is_active, subject, body, created_by)
         SELECT $1::varchar,$2::varchar,'en-NG',1,true,$3,$4,'SYSTEM_SEED_0103'
          WHERE NOT EXISTS (SELECT 1 FROM notification_templates
                             WHERE event_type=$1::varchar AND channel=$2::varchar AND locale='en-NG')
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
  // Frozen at the 0103 snapshot: this seeder is migration-owned history and only ever seeds the
  // ordinary events that existed when 0103 ran. Later events seed EVENT rows from their own
  // migration (see seedNotificationDefaultsV3).
  for (const item of NOTIFICATION_ORDINARY_DEFAULTS_AT_0103) {
    await query.query(
      `INSERT INTO notification_event_configurations
         (event_type, channel, delivery_class, is_enabled, is_locked, version, updated_by)
       VALUES ($1,'EVENT',$2,$3,false,1,'SYSTEM_SEED_0103')
       ON CONFLICT (event_type, channel) DO NOTHING`,
      [item.eventType, item.kind, !NEW_PAYMENT_NOTIFICATION_EVENTS.has(item.eventType)],
    );
  }
}
