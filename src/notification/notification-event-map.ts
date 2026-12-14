import { sanitizeDiagnosticIdentifier } from '../common/sensitive-data-redaction';
import { normalizeNigerianPhone } from '../customer-registration/phone-normalization';
import type { NotificationIntent } from './notification.types';
import { canonicalNotificationEvent } from './notification-template.service';

/**
 * Event catalogue → recipient/channel/template mapping. Financial events are
 * independently configurable, not mandatory. Actual delivery additionally requires the
 * event and channel controls, a valid recipient, preferences and provider readiness.
 */

export function mapEventToIntents(
  eventType: string,
  payload: Record<string, unknown>,
  outbox: { correlationId: string | null; causationId: string | null },
): NotificationIntent[] {
  // Report 26 (N-02): correlation ids persisted on outbox rows by
  // pre-remediation producers (or any future non-choke-point writer) are
  // sanitized here so every generated intent — and thus every delivery record
  // and provider log derived from it — can only carry a bounded, redacted
  // value. Deterministic: legitimate ids pass through byte-for-byte.
  const correlationId = sanitizeDiagnosticIdentifier(outbox.correlationId) ?? null;
  const causationId = sanitizeDiagnosticIdentifier(outbox.causationId) ?? null;

  // Customer funding approved / rejected — single CUSTOMER SMS
  if (eventType === 'customer.funding.approved' || eventType === 'customer.funding.rejected') {
    const customerId = payload.customerId as string | undefined;
    if (!customerId) return [];
    return [
      {
        recipientType: 'CUSTOMER',
        recipientId: customerId,
        channel: 'SMS',
        templateKey: eventType,
        correlationId,
        causationId,
      },
    ];
  }

  if (eventType === 'customer.funding.requested') {
    const customerId = payload.customerId as string | undefined;
    if (!customerId) return [];
    return [
      {
        recipientType: 'CUSTOMER',
        recipientId: customerId,
        channel: 'SMS',
        templateKey: eventType,
        correlationId,
        causationId,
      },
    ];
  }

  // Payment recipients are supplied by the dispatcher only after resolving the committed
  // deposit/withdrawal wallet owner; an outbox payload is not authority for ownership.
  if (
    ['deposit.completed', 'deposit.failed', 'withdrawal.completed', 'withdrawal.failed'].includes(
      eventType,
    )
  ) {
    const customerId = payload.customerId as string | undefined;
    if (!customerId) return [];
    return [
      {
        recipientType: 'CUSTOMER',
        recipientId: customerId,
        channel: 'SMS',
        templateKey: eventType,
        correlationId,
        causationId,
      },
    ];
  }

  // Typed wallet-transfer identities have already been resolved from the committed transfer
  // and wallet rows by the dispatcher; they are never inferred from an outbox payload alone.
  if (eventType === 'wallet_transfer.completed' || eventType === 'wallet_transfer.failed') {
    const candidates = eventType.endsWith('.completed')
      ? [payload.sourceParticipant, payload.destinationParticipant]
      : [payload.sourceParticipant];
    const intents: NotificationIntent[] = [];
    for (const candidate of candidates) {
      if (!candidate || typeof candidate !== 'object') continue;
      const { type, id } = candidate as { type?: unknown; id?: unknown };
      if ((type !== 'CUSTOMER' && type !== 'AGENT') || typeof id !== 'string') continue;
      if (intents.some((intent) => intent.recipientType === type && intent.recipientId === id))
        continue;
      intents.push({
        recipientType: type,
        recipientId: id,
        channel: 'SMS',
        templateKey: eventType.endsWith('.completed') ? 'transfer.completed' : 'transfer.failed',
        correlationId,
        causationId,
      });
    }
    return intents;
  }

  // Transfer events — internal transfer completed
  if (eventType === 'transfer.completed') {
    const sourceCustomerId = payload.sourceCustomerId as string | undefined;
    const destinationCustomerId = payload.destinationCustomerId as string | undefined;
    const intents: NotificationIntent[] = [];
    if (sourceCustomerId) {
      intents.push({
        recipientType: 'CUSTOMER',
        recipientId: sourceCustomerId,
        channel: 'SMS',
        templateKey: 'transfer.completed',
        correlationId,
        causationId,
      });
    }
    // Avoid duplicate if same customer (self-transfer edge)
    if (destinationCustomerId && destinationCustomerId !== sourceCustomerId) {
      intents.push({
        recipientType: 'CUSTOMER',
        recipientId: destinationCustomerId,
        channel: 'SMS',
        templateKey: 'transfer.completed',
        correlationId,
        causationId,
      });
    }
    return intents;
  }

  if (eventType === 'transfer.failed' || eventType === 'transfer.unknown') {
    const sourceCustomerId =
      (payload.sourceCustomerId as string | undefined) ??
      (payload.customerId as string | undefined);
    if (!sourceCustomerId) return [];
    return [
      {
        recipientType: 'CUSTOMER',
        recipientId: sourceCustomerId,
        channel: 'SMS',
        templateKey: eventType,
        correlationId,
        causationId,
      },
    ];
  }

  // Support ticket events
  const supportMap: Record<string, boolean> = {
    'support.ticket.created': true,
    'support.ticket.assigned': true,
    'support.ticket.status_changed': true,
    'support.ticket.resolved': true,
    'support.ticket.closed': true,
    'support.ticket.message_added': true,
  };
  if (supportMap[eventType]) {
    // Unknown visibility is never evidence of a public message. The dispatcher also
    // verifies the committed message and ticket binding before using these intents.
    if (eventType === 'support.ticket.message_added' && payload.isInternal !== false) {
      return [];
    }

    const customerId = payload.customerId as string | undefined | null;
    const agentId = payload.agentId as string | undefined | null;
    const intents: NotificationIntent[] = [];

    // Status mapping: status_changed with status RESOLVED/CLOSED should use resolved/closed template
    let templateKey = eventType;
    if (eventType === 'support.ticket.status_changed') {
      const status =
        (payload.status as string | undefined) ?? (payload.newStatus as string | undefined);
      if (status === 'RESOLVED') templateKey = 'support.ticket.resolved';
      else if (status === 'CLOSED') templateKey = 'support.ticket.closed';
    }

    if (customerId) {
      intents.push({
        recipientType: 'CUSTOMER',
        recipientId: customerId,
        channel: 'SMS',
        templateKey,
        correlationId,
        causationId,
      });
    }
    if (agentId) {
      intents.push({
        recipientType: 'AGENT',
        recipientId: agentId,
        channel: 'SMS',
        templateKey,
        correlationId,
        causationId,
      });
    }
    // If no customer/agent bound (operational ticket), notify assigned_to or creator? For V1, skip.
    return intents;
  }

  // Cash-to-cash initiation targets a phone directly so registration is not a prerequisite.
  // The phone is used as a recipient key only; template output is limited to explicit safe vars.
  if (eventType === 'cash_to_cash.created') {
    let beneficiaryPhone: string;
    try {
      if (typeof payload.beneficiaryPhone !== 'string') return [];
      beneficiaryPhone = normalizeNigerianPhone(payload.beneficiaryPhone).canonical;
    } catch {
      return [];
    }
    return [
      {
        recipientType: 'PHONE',
        recipientId: beneficiaryPhone,
        channel: 'SMS',
        templateKey: 'cash_to_cash.created',
        correlationId,
        causationId,
      },
    ];
  }

  // Cash-to-cash
  if (
    eventType === 'cash_to_cash.claimed' ||
    eventType === 'cash_to_cash.expired' ||
    eventType === 'cash-to-cash.claimed' ||
    eventType === 'cash-to-cash.expired'
  ) {
    // beneficiaryPhone not a customer ID — we need to resolve via phone? But recipient is not known as customer.
    // For V1, use claimantCustomerId or agentId if present.
    const claimantCustomerId = payload.claimantCustomerId as string | undefined;
    const beneficiaryId = payload.beneficiaryId as string | undefined;
    const agentId = payload.agentId as string | undefined;
    const intents: NotificationIntent[] = [];
    if (claimantCustomerId) {
      intents.push({
        recipientType: 'CUSTOMER',
        recipientId: claimantCustomerId,
        channel: 'SMS',
        templateKey: canonicalNotificationEvent(eventType),
        correlationId,
        causationId,
      });
    } else if (beneficiaryId) {
      intents.push({
        recipientType: 'CUSTOMER',
        recipientId: beneficiaryId,
        channel: 'SMS',
        templateKey: canonicalNotificationEvent(eventType),
        correlationId,
        causationId,
      });
    }
    if (agentId) {
      intents.push({
        recipientType: 'AGENT',
        recipientId: agentId,
        channel: 'SMS',
        templateKey: canonicalNotificationEvent(eventType),
        correlationId,
        causationId,
      });
    }
    return intents;
  }

  // Agent lifecycle — future outbox events like agent.suspended etc.
  const agentLifecycleMap: Record<string, string> = {
    'agent.activated': 'agent.activated',
    'agent.suspended': 'agent.suspended',
    'agent.terminated': 'agent.terminated',
    'agent.reactivated': 'agent.reactivated',
    'agent.application.approved': 'agent.application.approved',
    'agent.application.rejected': 'agent.application.rejected',
  };
  if (agentLifecycleMap[eventType]) {
    const agentId =
      (payload.agentId as string | undefined) ??
      (payload.aggregateId as string | undefined) ??
      (payload.applicantReference as string | undefined);
    if (!agentId) return [];
    // agentId may be reference string, but we expect UUID; if not UUID, skip V1
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(agentId)) return [];
    return [
      {
        recipientType: 'AGENT',
        recipientId: agentId,
        channel: 'SMS',
        templateKey: agentLifecycleMap[eventType],
        correlationId,
        causationId,
      },
    ];
  }

  // External bank transfer (customer + agent, one engine) — owner resolved from committed commitment/operation, never from untrusted payload alone
  if (
    eventType === 'external_bank_transfer.pending' ||
    eventType === 'external_bank_transfer.settled' ||
    eventType === 'external_bank_transfer.reversed'
  ) {
    const customerId = payload.customerId as string | undefined;
    const agentId = payload.agentId as string | undefined;
    const intents: NotificationIntent[] = [];
    if (
      customerId &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(customerId)
    ) {
      intents.push({
        recipientType: 'CUSTOMER',
        recipientId: customerId,
        channel: 'SMS',
        templateKey: eventType,
        correlationId,
        causationId,
      });
    }
    if (
      agentId &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(agentId)
    ) {
      intents.push({
        recipientType: 'AGENT',
        recipientId: agentId,
        channel: 'SMS',
        templateKey: eventType,
        correlationId,
        causationId,
      });
    }
    return intents;
  }

  // Fallback: unknown event — no notification (not every audit generates notification)
  return [];
}

/**
 * ARENA3-NOTIFICATION-EMAIL — EMAIL intent augmentation for CUSTOMER recipients.
 *
 * `mapEventToIntents` above is deliberately UNCHANGED (SMS/PUSH-only, byte-preserved —
 * requirement: preserve all existing SMS behaviour). The dispatcher calls this helper
 * ONLY when an email provider is configured (NOTIFICATION_EMAIL_PROVIDER != none);
 * while email is dark, no EMAIL intents are generated at all (no SKIPPED-row churn).
 *
 * Scope: events with a valid CUSTOMER recipient. Cash-to-cash claim/expiry customer
 * recipients can use email; unregistered PHONE beneficiaries and AGENT contacts have no
 * authoritative email source and are not invented here. SMS intents are not modified.
 */
const EMAIL_ENABLED_CUSTOMER_EVENTS: ReadonlySet<string> = new Set([
  'customer.funding.requested',
  'customer.funding.approved',
  'customer.funding.rejected',
  'deposit.completed',
  'deposit.failed',
  'withdrawal.completed',
  'withdrawal.failed',
  'cash_to_cash.claimed',
  'cash_to_cash.expired',
  'cash-to-cash.claimed',
  'cash-to-cash.expired',
  'transfer.completed',
  'transfer.failed',
  'wallet_transfer.completed',
  'wallet_transfer.failed',
  'transfer.unknown',
  'external_bank_transfer.pending',
  'external_bank_transfer.settled',
  'external_bank_transfer.reversed',
  'support.ticket.created',
  'support.ticket.assigned',
  'support.ticket.status_changed',
  'support.ticket.resolved',
  'support.ticket.closed',
  'support.ticket.message_added',
]);

/**
 * ARENA 22 — PUSH intent augmentation for CUSTOMER recipients.
 *
 * Same deliberate posture as the EMAIL helper above: `mapEventToIntents` is byte-preserved, and
 * PUSH copies are only produced for events that already have an eligible CUSTOMER intent. The
 * event/channel governance row and the customer's `notification_push_enabled` preference are
 * still evaluated downstream by the dispatcher and resolver, so an OFF push channel yields a
 * SKIPPED row (or nothing at all) — never a delivery.
 *
 * The event set is the same one EMAIL uses: those are the events with a proven CUSTOMER
 * recipient. No notification event is invented here.
 */
export function appendCustomerPushIntents(
  eventType: string,
  intents: NotificationIntent[],
  pushEnabled: boolean,
): NotificationIntent[] {
  if (!pushEnabled) return intents;
  if (!EMAIL_ENABLED_CUSTOMER_EVENTS.has(eventType)) return intents;
  const copies: NotificationIntent[] = [];
  for (const intent of intents) {
    if (intent.recipientType !== 'CUSTOMER' || intent.channel !== 'SMS') continue;
    copies.push({ ...intent, channel: 'PUSH' });
  }
  return copies.length > 0 ? [...intents, ...copies] : intents;
}

export function appendCustomerEmailIntents(
  eventType: string,
  intents: NotificationIntent[],
): NotificationIntent[] {
  if (!EMAIL_ENABLED_CUSTOMER_EVENTS.has(eventType)) return intents;
  const copies: NotificationIntent[] = [];
  for (const intent of intents) {
    if (intent.recipientType !== 'CUSTOMER' || intent.channel !== 'SMS') continue;
    copies.push({ ...intent, channel: 'EMAIL' });
  }
  return copies.length > 0 ? [...intents, ...copies] : intents;
}

/**
 * Full catalogue documentation for V1-005 verification.
 */
export const NOTIFICATION_EVENT_CATALOGUE: Array<{
  eventType: string;
  recipient: string;
  channel: string;
  templateKey: string;
  required: boolean;
  possible: boolean;
  fallback: string;
}> = [
  // CUSTOMER
  {
    eventType: 'customer.funding.approved',
    recipient: 'CUSTOMER (customerId from payload)',
    channel: 'SMS and/or EMAIL for an eligible CUSTOMER, according to event configuration',
    templateKey: 'customer.funding.approved',
    required: false,
    possible: true,
    fallback: 'If phone missing: delivery SKIPPED with reason CUSTOMER_PHONE_MISSING, audit only',
  },
  {
    eventType: 'customer.funding.rejected',
    recipient: 'CUSTOMER',
    channel: 'SMS and/or EMAIL for an eligible CUSTOMER, according to event configuration',
    templateKey: 'customer.funding.rejected',
    required: false,
    possible: true,
    fallback: 'Same as approved',
  },
  {
    eventType: 'transfer.completed',
    recipient: 'CUSTOMER (sourceCustomerId AND destinationCustomerId)',
    channel: 'SMS and/or EMAIL to each eligible CUSTOMER, according to event configuration',
    templateKey: 'transfer.completed',
    required: false,
    possible: true,
    fallback: 'If one phone missing, other still delivered; duplicate suppressed via eventKey',
  },
  ...['customer.funding.requested', 'transfer.failed', 'transfer.unknown'].map((eventType) => ({
    eventType,
    recipient: 'CUSTOMER (existing event-specific recipient mapping)',
    channel: "SMS and/or EMAIL, according to this event's independent configuration",
    templateKey: eventType,
    required: false,
    possible: true,
    fallback: 'Verified contact and current recipient preferences are required',
  })),
  ...['deposit.completed', 'deposit.failed', 'withdrawal.completed', 'withdrawal.failed'].map(
    (eventType) => ({
      eventType,
      recipient: 'CUSTOMER (resolved from committed payment and wallet)',
      channel: "SMS and/or EMAIL, according to this event's independent configuration",
      templateKey: eventType,
      required: false,
      possible: true,
      fallback: 'Unverified ownership or unavailable preferences/contacts fail closed',
    }),
  ),
  {
    eventType: 'support.ticket.created',
    recipient: 'CUSTOMER and/or AGENT (payload customerId/agentId)',
    channel: 'SMS',
    templateKey: 'support.ticket.created',
    required: true,
    possible: true,
    fallback: 'If no customer/agent bound, SKIPPED (operational ticket)',
  },
  {
    eventType: 'support.ticket.assigned',
    recipient: 'CUSTOMER/AGENT',
    channel: 'SMS',
    templateKey: 'support.ticket.assigned',
    required: true,
    possible: true,
    fallback: 'Same',
  },
  {
    eventType: 'support.ticket.status_changed',
    recipient: 'CUSTOMER/AGENT',
    channel: 'SMS',
    templateKey: 'status_changed → resolved/closed mapped',
    required: true,
    possible: true,
    fallback: 'Internal status only; mapped template',
  },
  {
    eventType: 'support.ticket.resolved',
    recipient: 'CUSTOMER/AGENT',
    channel: 'SMS',
    templateKey: 'support.ticket.resolved',
    required: true,
    possible: true,
    fallback: 'Via status_changed RESOLVED',
  },
  {
    eventType: 'support.ticket.closed',
    recipient: 'CUSTOMER/AGENT',
    channel: 'SMS',
    templateKey: 'support.ticket.closed',
    required: true,
    possible: true,
    fallback: 'Via status_changed CLOSED',
  },
  {
    eventType: 'support.ticket.message_added',
    recipient: 'CUSTOMER/AGENT bound to the verified public ticket',
    channel: 'SMS',
    templateKey: 'support.ticket.message_added',
    required: true,
    possible: true,
    fallback: 'Internal notes produce no event; unverifiable or unsafe events are quarantined',
  },
  // CASH-TO-CASH
  {
    eventType: 'cash_to_cash.created',
    recipient: 'PHONE (beneficiaryPhone; registration is not required)',
    channel:
      'SMS to canonical Nigerian phone; verified customer SMS preference honored when available',
    templateKey: 'cash_to_cash.created',
    required: false,
    possible: true,
    fallback:
      'Malformed/missing phone is not dispatched; delivery is idempotent by eventKey + phone + channel',
  },
  {
    eventType: 'cash_to_cash.claimed',
    recipient: 'CUSTOMER (claimant) + AGENT (sender)',
    channel: 'SMS and/or EMAIL for an eligible CUSTOMER; agent contact remains unavailable',
    templateKey: 'cash_to_cash.claimed',
    required: false,
    possible: true,
    fallback: 'If no outbox event yet, documented dependency; future claim outbox will map',
  },
  {
    eventType: 'cash_to_cash.expired',
    recipient: 'CUSTOMER + AGENT',
    channel: 'SMS and/or EMAIL for an eligible CUSTOMER; agent contact remains unavailable',
    templateKey: 'cash_to_cash.expired',
    required: false,
    possible: true,
    fallback: 'Same',
  },
  // AGENT
  {
    eventType: 'agent.activated',
    recipient: 'AGENT',
    channel: 'SMS (dependency: Agent phone not authoritative)',
    templateKey: 'agent.activated',
    required: false,
    possible: false,
    fallback: 'SKIPPED with AGENT_PHONE_DEPENDENCY_MISSING until agent contact model exists',
  },
  {
    eventType: 'agent.suspended',
    recipient: 'AGENT',
    channel: 'SMS',
    templateKey: 'agent.suspended',
    required: false,
    possible: false,
    fallback: 'Same',
  },
  {
    eventType: 'agent.terminated',
    recipient: 'AGENT',
    channel: 'SMS',
    templateKey: 'agent.terminated',
    required: false,
    possible: false,
    fallback: 'Same',
  },
  {
    eventType: 'agent.reactivated',
    recipient: 'AGENT',
    channel: 'SMS',
    templateKey: 'agent.reactivated',
    required: false,
    possible: false,
    fallback: 'Same',
  },
  // External bank transfer
  {
    eventType: 'external_bank_transfer.pending',
    recipient: 'CUSTOMER (commitment owner) + AGENT (operating wallet owner)',
    channel: 'SMS and/or EMAIL for an eligible CUSTOMER/AGENT, according to event configuration',
    templateKey: 'external_bank_transfer.pending',
    required: false,
    possible: true,
    fallback: 'If phone missing: SKIPPED; duplicate suppressed via eventKey',
  },
  {
    eventType: 'external_bank_transfer.settled',
    recipient: 'CUSTOMER + AGENT (settlement owner)',
    channel: 'SMS and/or EMAIL for an eligible owner, according to event configuration',
    templateKey: 'external_bank_transfer.settled',
    required: false,
    possible: true,
    fallback: 'Same',
  },
  {
    eventType: 'external_bank_transfer.reversed',
    recipient: 'CUSTOMER + AGENT (reversal owner)',
    channel: 'SMS and/or EMAIL for an eligible owner, according to event configuration',
    templateKey: 'external_bank_transfer.reversed',
    required: false,
    possible: true,
    fallback: 'Same; funds returned via compensating journal',
  },
  // PUSH (dependency)
  {
    eventType: '* (any above)',
    recipient: 'CUSTOMER/AGENT',
    channel: 'PUSH (device-token model missing)',
    templateKey: '*',
    required: false,
    possible: false,
    fallback:
      'SKIPPED PUSH_TOKEN_DEPENDENCY_MISSING until device-token entity exists; notification_push_enabled respected',
  },
  // EMAIL (ARENA3-NOTIFICATION-EMAIL)
  {
    eventType:
      'customer.funding.* / deposit.* / withdrawal.* / transfer.* / cash_to_cash.claimed|expired / support.ticket.*',
    recipient: 'CUSTOMER only (AGENT email is a documented dependency)',
    channel:
      'EMAIL (customer_contact_methods type=EMAIL normalized_value; only generated when NOTIFICATION_EMAIL_PROVIDER is configured)',
    templateKey:
      'same as SMS intent — plain-text body identical (NotificationEmailTemplateLookup seam)',
    required: false,
    possible: true,
    fallback:
      'Email dark (provider none): no EMAIL intent generated. Configured: EMAIL_OPT_OUT (notification_email_enabled=false, security-critical events bypass), CUSTOMER_EMAIL_MISSING, AGENT_EMAIL_DEPENDENCY_MISSING → SKIPPED with reason; provider failure → FAILED with bounded retries via worker',
  },
];
