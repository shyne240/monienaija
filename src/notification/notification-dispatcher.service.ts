import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';

import { sanitizeDiagnosticIdentifier } from '../common/sensitive-data-redaction';

import {
  NOTIFICATION_EMAIL_PROVIDER_TOKEN,
  NOTIFICATION_EMAIL_TEMPLATE_TOKEN,
  NOTIFICATION_PROVIDER_TOKEN,
} from './notification.constants';
import { NotificationChannelResolverService } from './notification-channel-resolver.service';
import { NEW_PAYMENT_NOTIFICATION_EVENTS } from './notification-defaults-v2';
import { NotificationDeliveryProcessor } from './notification-delivery-processor';
import {
  appendCustomerEmailIntents,
  appendCustomerPushIntents,
  mapEventToIntents,
} from './notification-event-map';
import { CodeNotificationEmailTemplateService } from './notification-email-template.service';
import { NoneEmailProvider } from './email-provider.interface';
import { ConsoleNotificationProvider } from './notification-provider.interface';
import {
  NotificationTemplateService,
  canonicalNotificationEvent,
} from './notification-template.service';
import { NotificationProviderConfigService } from './notification-provider-config.service';
import { isSecurityCriticalNotificationEvent } from './notification-security.constants';
import {
  redactDeliveryRecipientId,
  sanitizeDeliveryErrorCode,
  sanitizeProviderRefForBoundary,
} from './provider-security';
import type {
  NotificationEmailTemplateLookup,
  NotificationIntent,
  NotificationProvider,
  NotificationTemplateKey,
} from './notification.types';
// IMPORTANT: a VALUE import, not `import type`. `emitDecoratorMetadata` needs the runtime
// symbol to record the constructor parameter type; with a type-only import the metadata is
// `Object`, and `@Optional()` then silently injects `undefined` instead of the service.
import { PushDeviceTokenService } from './push-device-token.service';

export interface DispatchCommand {
  eventType: string;
  eventKey?: string | null;
  aggregateType?: string | null;
  aggregateId?: string | null;
  payload: Record<string, unknown>;
  correlationId?: string | null;
  causationId?: string | null;
  occurredAt?: Date | null;
}

export interface DispatchResult {
  generated: number;
  dispatched: number;
  skipped: number;
  failed: number;
  deliveries: Array<{
    id: string;
    recipientType: string;
    recipientId: string;
    channel: string;
    destination: string;
    status: string;
    providerRef: string | null;
  }>;
}

interface OutboxRow {
  id: string;
  event_type: string;
  event_key: string | null;
  schema_version: number;
  aggregate_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  correlation_id: string | null;
  causation_id: string | null;
  occurred_at: Date;
}

const CONSUMER = 'notification.v1';
/**
 * ARENA 22 (expansion) — staff principals are workforce identities (`a2_workforce_sessions
 * .principal_id`, varchar(160)), not customer/agent UUIDs. Bounded and character-class limited so
 * an API-supplied string cannot become a query wildcard or an unbounded row.
 */
const WORKFORCE_PRINCIPAL_PATTERN = /^[A-Za-z0-9._:@+/-]{1,160}$/;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class NotificationDispatcherService {
  private readonly logger = new Logger(NotificationDispatcherService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly channelResolver: NotificationChannelResolverService,
    private readonly templateService: NotificationTemplateService,
    @Inject(NOTIFICATION_PROVIDER_TOKEN)
    @Optional()
    private readonly injectedProvider: NotificationProvider | null,
    @Inject(NOTIFICATION_EMAIL_PROVIDER_TOKEN)
    @Optional()
    private readonly injectedEmailProvider: NotificationProvider | null,
    @Inject(NOTIFICATION_EMAIL_TEMPLATE_TOKEN)
    @Optional()
    private readonly injectedEmailTemplates: NotificationEmailTemplateLookup | null,
    @Optional() private readonly providerConfig?: NotificationProviderConfigService,
    @Optional() private readonly config?: ConfigService,
    /**
     * ARENA 22 — optional so every existing direct construction in unit/integration suites
     * continues to compile unchanged. Absent means no PUSH token lifecycle feedback is recorded
     * (the delivery rows are still fully correct); bound in NotificationModule for the app.
     */
    // Bare class type on purpose: a `X | null` union erases the `design:paramtypes` entry to
    // `Object`, and `@Optional()` would then inject `undefined` instead of the service.
    @Optional() private readonly pushTokenService?: PushDeviceTokenService,
  ) {}

  private get provider(): NotificationProvider {
    return this.injectedProvider ?? new ConsoleNotificationProvider();
  }
  private get emailProvider(): NotificationProvider {
    return this.injectedEmailProvider ?? new NoneEmailProvider();
  }

  /**
   * ARENA 22 — PUSH is bound from the governed provider-configuration service. When the PUSH
   * channel is off there is no adapter, and the pipeline fails closed rather than attempting
   * a delivery; there is no SMS fallback by design.
   */
  private get pushProvider(): NotificationProvider | null {
    if (!this.providerConfig || typeof this.providerConfig.sendPush !== 'function') return null;
    return {
      name: this.pushProviderName,
      send: (request) => this.providerConfig!.sendPush(request),
    };
  }

  /**
   * Readiness probe used both for intent generation and for adapter selection. A configuration
   * double without the PUSH surface (some suites) is treated as "push not configured", which is
   * the safe default — never an error and never an assumed-on channel.
   */
  private get pushProviderName(): string {
    const name = this.providerConfig?.getActivePushProviderNameSync?.();
    return typeof name === 'string' ? name : 'none';
  }

  private get pushEnabled(): boolean {
    const name = this.pushProviderName;
    return name !== 'none';
  }
  private get emailTemplates(): NotificationEmailTemplateLookup {
    return (
      this.injectedEmailTemplates ?? new CodeNotificationEmailTemplateService(this.templateService)
    );
  }

  /** Process one already-materialized row through the same fenced delivery pipeline as events. */
  async processExistingDelivery(id: string): Promise<string | null> {
    await this.providerConfig?.refreshRuntimeCache();
    const processor = new NotificationDeliveryProcessor({
      dataSource: this.dataSource,
      resolver: this.channelResolver,
      templates: this.templateService,
      smsProvider: this.provider,
      emailProvider: this.emailProvider,
      pushProvider: this.pushProvider,
      pushTokens: this.pushTokenService ?? null,
      pushLinkKey: this.config?.get<string>('NOTIFICATION_PUSH_LINK_KEY') ?? null,
      maxAttempts: this.config?.get<number>('SMS_RETRY_MAX_ATTEMPTS') ?? 3,
      baseDelaySeconds: this.config?.get<number>('SMS_RETRY_BASE_DELAY_SECONDS') ?? 60,
    });
    return processor.processOne(id);
  }

  /**
   * Materialize all intents in one transaction. The legacy direct-call convenience still
   * attempts newly inserted rows, but only AFTER that transaction commits. A caller-supplied
   * manager only materializes; it can never make a provider call before its owner commits.
   * Refresh provider configuration before entering a transaction: the configuration service
   * uses its own database connection and must not exhaust the pool while row locks are held.
   * A caller supplying its own manager is responsible for refreshing configuration before
   * opening that transaction; the outbox subscriber performs that refresh itself.
   */
  async dispatch(command: DispatchCommand, manager?: EntityManager): Promise<DispatchResult> {
    if (manager) return this.materialize(command, manager);
    await this.providerConfig?.refreshRuntimeCache();
    const result = await this.dataSource.transaction((tx) => this.materialize(command, tx));
    const processor = new NotificationDeliveryProcessor({
      dataSource: this.dataSource,
      resolver: this.channelResolver,
      templates: this.templateService,
      smsProvider: this.provider,
      emailProvider: this.emailProvider,
      pushProvider: this.pushProvider,
      pushTokens: this.pushTokenService ?? null,
      pushLinkKey: this.config?.get<string>('NOTIFICATION_PUSH_LINK_KEY') ?? null,
      maxAttempts: this.config?.get<number>('SMS_RETRY_MAX_ATTEMPTS') ?? 3,
      baseDelaySeconds: this.config?.get<number>('SMS_RETRY_BASE_DELAY_SECONDS') ?? 60,
    });
    // Only new rows are PENDING in the returned list; duplicates are never re-submitted here.
    for (const delivery of result.deliveries) {
      if (delivery.status !== 'PENDING' || !(delivery as { inserted?: boolean }).inserted) continue;
      await processor.processOne(delivery.id);
      const rows = await this.dataSource.query<
        Array<{ status: string; provider_ref: string | null }>
      >(`SELECT status, provider_ref FROM notification_deliveries WHERE id=$1`, [delivery.id]);
      if (rows[0]) {
        delivery.status = rows[0].status;
        delivery.providerRef = sanitizeProviderRefForBoundary(rows[0].provider_ref);
        if (delivery.status === 'SENT') result.dispatched += 1;
        else if (['FAILED', 'DEAD', 'UNKNOWN'].includes(delivery.status)) result.failed += 1;
        else if (delivery.status === 'SKIPPED') result.skipped += 1;
      }
    }
    for (const delivery of result.deliveries) delete (delivery as { inserted?: boolean }).inserted;
    return result;
  }

  private async materialize(
    command: DispatchCommand,
    manager: EntityManager,
  ): Promise<DispatchResult> {
    const eventType = command.eventType?.trim();
    if (!eventType) throw new Error('eventType is required');
    if (isSecurityCriticalNotificationEvent(eventType))
      throw new Error('Security notifications cannot use the outbox dispatcher');
    const payload = command.payload ?? {};
    const result: DispatchResult = {
      generated: 0,
      dispatched: 0,
      skipped: 0,
      failed: 0,
      deliveries: [],
    };
    // H-04: trust the committed payment/wallet owner, never a supplied customerId,
    // journal id or failure text. Invalid/mismatched facts remain quarantined.
    const payment = NEW_PAYMENT_NOTIFICATION_EVENTS.has(eventType)
      ? await this.paymentRecipient(manager, command, eventType)
      : null;
    if (NEW_PAYMENT_NOTIFICATION_EVENTS.has(eventType) && !payment) return result;
    // A payment outcome or support message has one identity even if a duplicate
    // outbox fact supplies a different key. Neither can cause a second delivery.
    const eventKey = payment
      ? `${eventType}:${payment.paymentId}:v1`
      : eventType === 'support.ticket.message_added' &&
          typeof payload.messageId === 'string' &&
          UUID_PATTERN.test(payload.messageId)
        ? `support.ticket.message_added:${payload.messageId}`
        : command.eventKey?.trim() ||
          (command.occurredAt
            ? `${eventType}:${command.aggregateId ?? 'no-agg'}:${command.occurredAt.toISOString()}`
            : '');
    if (!eventKey || eventKey.length > 180)
      throw new Error('A stable eventKey or occurredAt is required');
    const typedTransfer =
      eventType === 'wallet_transfer.completed' || eventType === 'wallet_transfer.failed'
        ? await this.typedTransferRecipients(manager, command, eventType)
        : null;
    if (
      (eventType === 'wallet_transfer.completed' || eventType === 'wallet_transfer.failed') &&
      !typedTransfer
    )
      return result;
    const safePayload = this.templateService.redactPayload(typedTransfer ?? payload, eventType);
    // Report 26 (N-02): the caller/outbox-supplied correlation id is sanitized
    // ONCE here, before it reaches intent mapping and the delivery-row INSERT;
    // rows persisted by pre-remediation producers are covered by this same
    // normalization when their events are (re)dispatched.
    const correlationId = sanitizeDiagnosticIdentifier(command.correlationId) ?? null;
    const causationId = sanitizeDiagnosticIdentifier(command.causationId) ?? null;

    // A completed internal transfer needs both sides; a producer missing either side is
    // quarantined for the Arena 3 producer handoff rather than partially acknowledged.
    if (
      eventType === 'transfer.completed' &&
      (!payload.sourceCustomerId || !payload.destinationCustomerId)
    )
      return result;
    // An event marker alone is not authority to publish a support message. Verify the
    // committed message, its author and ticket binding, and derive recipients only from
    // the ticket. This also protects the legacy direct-dispatch entry point.
    let mappingPayload = typedTransfer ?? (payment ? { customerId: payment.customerId } : payload);
    if (eventType === 'support.ticket.message_added') {
      const recipients = await this.publicSupportMessageRecipients(manager, command);
      if (!recipients) return result;
      mappingPayload = {
        ...payload,
        customerId: recipients.customer_id,
        agentId: recipients.agent_id,
      };
    }
    let intents = mapEventToIntents(eventType, mappingPayload, {
      correlationId,
      causationId,
    });
    if (
      intents.length === 0 &&
      eventType.startsWith('support.ticket.') &&
      this.templateService.definition(eventType)
    ) {
      const ticketId =
        typeof payload.ticketId === 'string' ? payload.ticketId : command.aggregateId;
      if (ticketId && UUID_PATTERN.test(ticketId)) {
        const rows = await manager.query<
          Array<{ customer_id: string | null; agent_id: string | null }>
        >(`SELECT customer_id, agent_id FROM support_tickets WHERE id=$1 LIMIT 1`, [ticketId]);
        const row = rows[0];
        let templateKey = eventType;
        if (eventType === 'support.ticket.status_changed') {
          const status = payload.status ?? payload.to ?? payload.newStatus;
          if (status === 'RESOLVED') templateKey = 'support.ticket.resolved';
          else if (status === 'CLOSED') templateKey = 'support.ticket.closed';
        }
        const fallback: NotificationIntent[] = [];
        if (row?.customer_id)
          fallback.push({
            recipientType: 'CUSTOMER',
            recipientId: row.customer_id,
            channel: 'SMS',
            templateKey,
          });
        if (row?.agent_id)
          fallback.push({
            recipientType: 'AGENT',
            recipientId: row.agent_id,
            channel: 'SMS',
            templateKey,
          });
        intents = fallback;
      }
    }
    if (this.emailProvider.name !== 'none')
      intents = appendCustomerEmailIntents(eventType, intents);
    // ARENA 22: PUSH intents exist only while a governed PUSH configuration is enabled. The
    // per-event channel row and the customer preference are still checked per intent below.
    intents = appendCustomerPushIntents(eventType, intents, this.pushEnabled);

    for (const intent of intents) {
      // ARENA 22 (expansion) — STAFF principals are workforce identities keyed by a bounded
      // varchar, not a UUID (see `a2_workforce_sessions.principal_id`), so they are validated by
      // that shape instead. CUSTOMER/AGENT remain UUID-checked exactly as before.
      const idValid =
        intent.recipientType === 'PHONE'
          ? true
          : intent.recipientType === 'STAFF'
            ? WORKFORCE_PRINCIPAL_PATTERN.test(intent.recipientId)
            : UUID_PATTERN.test(intent.recipientId);
      if (!idValid) {
        throw new Error('Invalid notification recipient');
      }
      const enabled =
        intent.channel === 'SMS' || intent.channel === 'EMAIL' || intent.channel === 'PUSH'
          ? await this.templateService.isEventEnabled(manager, eventType, intent.channel)
          : true;
      const resolved = enabled
        ? await this.channelResolver.resolve(
            intent.recipientType,
            intent.recipientId,
            intent.channel,
            manager,
            eventType,
          )
        : { destination: null, reason: 'EVENT_DISABLED' };
      const email =
        enabled && intent.channel === 'EMAIL'
          ? await this.emailTemplates.buildEmail(
              intent.templateKey as NotificationTemplateKey,
              safePayload,
              manager,
            )
          : null;
      const message = !enabled
        ? 'Notification disabled.'
        : intent.channel === 'SMS' || intent.channel === 'PUSH'
          ? (
              await this.templateService.renderActive(
                manager,
                intent.templateKey,
                intent.channel === 'PUSH' ? 'PUSH' : 'SMS',
                safePayload,
              )
            ).body
          : email
            ? email.text
            : this.templateService.buildMessage(intent.templateKey, safePayload);
      const destination = resolved.destination ?? `SKIPPED:${resolved.reason ?? 'UNKNOWN'}`;
      const status = resolved.destination ? 'PENDING' : 'SKIPPED';
      const inserted = await manager.query<Array<{ id: string }>>(
        `INSERT INTO notification_deliveries
          (event_type, event_key, aggregate_type, aggregate_id, recipient_type, recipient_id,
           channel, destination, payload, message, rendered_subject, rendered_html, status,
           attempts, last_error, correlation_id, causation_id, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,0,$14,$15,$16,NOW(),NOW())
         ON CONFLICT (event_key, recipient_id, channel) DO NOTHING RETURNING id`,
        [
          eventType,
          eventKey,
          command.aggregateType ?? null,
          command.aggregateId ?? null,
          intent.recipientType,
          intent.recipientId,
          intent.channel,
          destination,
          JSON.stringify({ ...safePayload, _templateKey: intent.templateKey }),
          message,
          email?.subject ?? null,
          email?.html ?? null,
          status,
          resolved.reason ?? null,
          correlationId,
          causationId,
        ],
      );
      let delivery: DispatchResult['deliveries'][number] & { inserted?: boolean };
      if (inserted[0]) {
        result.generated += 1;
        if (status === 'SKIPPED') result.skipped += 1;
        delivery = {
          id: inserted[0].id,
          recipientType: intent.recipientType,
          recipientId: intent.recipientId,
          channel: intent.channel,
          destination,
          status,
          providerRef: null,
          inserted: true,
        };
      } else {
        const existing = await manager.query<
          Array<{ id: string; status: string; provider_ref: string | null; destination: string }>
        >(
          `SELECT id, status, provider_ref, destination FROM notification_deliveries
            WHERE event_key=$1 AND recipient_id=$2 AND channel=$3 LIMIT 1`,
          [eventKey, intent.recipientId, intent.channel],
        );
        if (!existing[0]) throw new Error('Notification idempotency conflict unavailable');
        delivery = {
          id: existing[0].id,
          recipientType: intent.recipientType,
          recipientId: intent.recipientId,
          channel: intent.channel,
          destination: existing[0].destination,
          status: existing[0].status,
          providerRef: sanitizeProviderRefForBoundary(existing[0].provider_ref),
        };
      }
      result.deliveries.push(delivery);
    }
    return result;
  }

  /** Resolve typed recipients and rendering facts from the committed transfer, never caller facts. */
  private async typedTransferRecipients(
    manager: EntityManager,
    command: DispatchCommand,
    eventType: string,
  ): Promise<Record<string, unknown> | null> {
    const id = command.aggregateId;
    if (
      command.aggregateType !== 'TRANSFER' ||
      typeof id !== 'string' ||
      !UUID_PATTERN.test(id) ||
      command.payload.transferId !== id ||
      command.eventKey !== `${eventType}:${id}:v1`
    )
      return null;
    const rows = await manager.query<
      Array<{
        source_id: string;
        destination_id: string;
        source_type: string;
        destination_type: string;
        source_current: string;
        destination_current: string;
        amount_minor: string;
        currency: string;
      }>
    >(
      `SELECT s.customer_id AS source_id,d.customer_id AS destination_id,s.owner_class AS source_type,d.owner_class AS destination_type,
              wallet_owner_class(s.customer_id) AS source_current,wallet_owner_class(d.customer_id) AS destination_current,
              t.amount_minor::text,t.currency
         FROM transfers t JOIN wallet_accounts s ON s.id=t.source_wallet_id JOIN wallet_accounts d ON d.id=t.destination_wallet_id
        WHERE t.id=$1 AND t.status=$2 FOR SHARE OF t,s,d`,
      [id, eventType.endsWith('.completed') ? 'COMPLETED' : 'FAILED'],
    );
    const row = rows[0];
    if (
      rows.length !== 1 ||
      !row ||
      !UUID_PATTERN.test(row.source_id) ||
      !UUID_PATTERN.test(row.destination_id) ||
      !['CUSTOMER', 'AGENT'].includes(row.source_type) ||
      !['CUSTOMER', 'AGENT'].includes(row.destination_type) ||
      row.source_type !== row.source_current ||
      row.destination_type !== row.destination_current
    )
      return null;
    return {
      transferId: id,
      amountMinor: row.amount_minor,
      currency: row.currency,
      sourceParticipant: { type: row.source_type, id: row.source_id },
      destinationParticipant: { type: row.destination_type, id: row.destination_id },
    };
  }

  private async paymentRecipient(
    manager: EntityManager,
    command: DispatchCommand,
    eventType: string,
  ): Promise<{ paymentId: string; customerId: string } | null> {
    const deposit = eventType.startsWith('deposit.');
    const expectedAggregate = deposit ? 'DEPOSIT' : 'WITHDRAWAL';
    const table = deposit ? 'deposits' : 'withdrawals';
    const field = deposit ? 'depositId' : 'withdrawalId';
    const paymentId = command.payload?.[field];
    if (
      typeof paymentId !== 'string' ||
      !UUID_PATTERN.test(paymentId) ||
      command.aggregateType !== expectedAggregate ||
      typeof command.aggregateId !== 'string' ||
      command.aggregateId.toLowerCase() !== paymentId.toLowerCase()
    )
      return null;
    const expectedStatus = eventType.endsWith('.completed') ? 'COMPLETED' : 'FAILED';
    const rows = await manager.query<Array<{ customer_id: string }>>(
      `SELECT c.id::text AS customer_id FROM ${table} p
        JOIN wallet_accounts w ON w.id=p.wallet_id
        JOIN customers c ON c.id::text=lower(w.customer_id) AND c.deleted_at IS NULL
       WHERE p.id=$1 AND p.status=$2 FOR SHARE OF p, w, c`,
      [paymentId, expectedStatus],
    );
    const customerId = rows[0]?.customer_id;
    if (rows.length !== 1 || !customerId || !UUID_PATTERN.test(customerId)) return null;
    // A conflicting explicit identity claim is evidence of a tampered fact.
    if (command.payload.customerId !== undefined && command.payload.customerId !== customerId)
      return null;
    return { paymentId: paymentId.toLowerCase(), customerId };
  }

  private async publicSupportMessageRecipients(
    manager: EntityManager,
    command: DispatchCommand,
  ): Promise<{ customer_id: string | null; agent_id: string | null } | null> {
    const payload = command.payload;
    if (
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload) ||
      payload.isInternal !== false ||
      command.aggregateType !== 'SUPPORT_TICKET' ||
      typeof command.aggregateId !== 'string' ||
      !UUID_PATTERN.test(command.aggregateId) ||
      typeof payload.ticketId !== 'string' ||
      payload.ticketId !== command.aggregateId ||
      typeof payload.messageId !== 'string' ||
      !UUID_PATTERN.test(payload.messageId) ||
      typeof payload.authorType !== 'string' ||
      typeof payload.authorId !== 'string'
    )
      return null;

    // No message body is selected or persisted in a notification. Share locks keep the
    // authoritative visibility and recipient binding stable through materialization.
    const rows = await manager.query<
      Array<{
        customer_id: string | null;
        agent_id: string | null;
        author_type: string;
        author_id: string;
        is_internal: boolean;
      }>
    >(
      `SELECT t.customer_id, t.agent_id, m.author_type, m.author_id, m.is_internal
         FROM support_tickets t JOIN support_ticket_messages m ON m.ticket_id=t.id
        WHERE t.id=$1 AND m.id=$2 FOR SHARE OF t, m`,
      [payload.ticketId, payload.messageId],
    );
    const row = rows[0];
    if (
      rows.length !== 1 ||
      !row ||
      row.is_internal !== false ||
      row.author_type !== payload.authorType ||
      row.author_id !== payload.authorId ||
      (payload.customerId !== undefined && payload.customerId !== row.customer_id) ||
      (payload.agentId !== undefined && payload.agentId !== row.agent_id)
    )
      return null;
    return { customer_id: row.customer_id, agent_id: row.agent_id };
  }

  /** Independent subscriber; no writes to shared outbox status, attempts, or other consumers. */
  async processPendingOutboxEvents(limit = 10): Promise<number> {
    await this.providerConfig?.refreshRuntimeCache();
    let processed = 0;
    for (let i = 0; i < Math.max(0, Math.min(500, limit)); i += 1) {
      let selectedId: string | null = null;
      try {
        const found = await this.dataSource.transaction(async (manager) => {
          const events = await manager.query<OutboxRow[]>(
            `SELECT o.id, o.event_type, o.event_key, o.schema_version, o.aggregate_type, o.aggregate_id,
                    o.payload, o.correlation_id, o.causation_id, o.occurred_at
               FROM outbox_events o LEFT JOIN notification_outbox_receipts r
                 ON r.outbox_event_id=o.id AND r.consumer_name=$1
              WHERE r.outbox_event_id IS NULL OR
                    (r.status='FAILED' AND r.next_attempt_at <= NOW())
              ORDER BY o.created_at, o.id LIMIT 1 FOR UPDATE OF o SKIP LOCKED`,
            [CONSUMER],
          );
          const event = events[0];
          if (!event) return false;
          selectedId = event.id;
          let status: 'MATERIALIZED' | 'SUPPRESSED' | 'UNSUPPORTED' | 'QUARANTINED';
          let reason: string | null = null;
          const canonical = canonicalNotificationEvent(event.event_type);
          if (isSecurityCriticalNotificationEvent(event.event_type)) {
            status = 'QUARANTINED';
            reason = 'SECURITY_DIRECT_ONLY';
          } else if (!this.templateService.definition(canonical)) {
            status = 'QUARANTINED';
            reason = 'EVENT_TYPE_UNSUPPORTED';
          } else if (event.schema_version !== 1) {
            status = 'QUARANTINED';
            reason = 'UNSUPPORTED_SCHEMA_VERSION';
          } else if (
            event.event_type === 'support.ticket.message_added' &&
            event.payload?.isInternal === true
          ) {
            status = 'SUPPRESSED';
            reason = 'INTERNAL_SUPPORT_MESSAGE';
          } else if (
            event.event_type === 'support.ticket.message_added' &&
            event.payload?.isInternal !== false
          ) {
            status = 'QUARANTINED';
            reason = 'SUPPORT_VISIBILITY_UNKNOWN';
          } else if (
            event.event_type === 'support.ticket.message_added' &&
            !(await this.publicSupportMessageRecipients(manager, {
              eventType: event.event_type,
              eventKey: event.event_key,
              aggregateType: event.aggregate_type,
              aggregateId: event.aggregate_id,
              payload: event.payload ?? {},
            }))
          ) {
            status = 'QUARANTINED';
            reason = 'SUPPORT_VISIBILITY_UNKNOWN';
          } else {
            const result = await this.dispatch(
              {
                eventType: event.event_type,
                eventKey: event.event_key,
                aggregateType: event.aggregate_type,
                aggregateId: event.aggregate_id,
                payload: event.payload ?? {},
                correlationId: event.correlation_id,
                causationId: event.causation_id,
                occurredAt: event.occurred_at,
              },
              manager,
            );
            status = result.deliveries.length > 0 ? 'MATERIALIZED' : 'QUARANTINED';
            if (status === 'QUARANTINED') reason = 'NO_NOTIFICATION_INTENTS';
          }
          await manager.query(
            `INSERT INTO notification_outbox_receipts
              (consumer_name, outbox_event_id, status, reason, attempts, next_attempt_at)
             VALUES ($1,$2,$3,$4,1,NULL)
             ON CONFLICT (consumer_name, outbox_event_id) DO UPDATE SET
               status=EXCLUDED.status, reason=EXCLUDED.reason,
               attempts=notification_outbox_receipts.attempts+1, next_attempt_at=NULL, updated_at=NOW()`,
            [CONSUMER, event.id, status, reason],
          );
          return true;
        });
        if (!found) break;
        processed += 1;
      } catch {
        // No bound parameters, exception messages, event payloads or destinations enter logs.
        this.logger.warn({ event: 'notification.materialization_failed' });
        if (!selectedId) break;
        try {
          await this.dataSource.query(
            `INSERT INTO notification_outbox_receipts
              (consumer_name, outbox_event_id, status, reason, attempts, next_attempt_at)
             VALUES ($1,$2,'FAILED','MATERIALIZATION_FAILED',1,NOW()+INTERVAL '60 seconds')
             ON CONFLICT (consumer_name, outbox_event_id) DO UPDATE SET
               attempts=notification_outbox_receipts.attempts+1,
               status=CASE WHEN notification_outbox_receipts.attempts+1 >= 5 THEN 'QUARANTINED' ELSE 'FAILED' END,
               reason=CASE WHEN notification_outbox_receipts.attempts+1 >= 5 THEN 'MATERIALIZATION_EXHAUSTED' ELSE 'MATERIALIZATION_FAILED' END,
               next_attempt_at=CASE WHEN notification_outbox_receipts.attempts+1 >= 5 THEN NULL ELSE NOW()+INTERVAL '60 seconds' END,
               updated_at=NOW()
             WHERE notification_outbox_receipts.status='FAILED'`,
            [CONSUMER, selectedId],
          );
        } catch {
          break;
        }
      }
    }
    return processed;
  }

  async listDeliveriesForEventKey(eventKey: string): Promise<Array<Record<string, unknown>>> {
    const rows = await this.dataSource.query<Array<Record<string, unknown>>>(
      `SELECT id, event_type, event_key, aggregate_type, aggregate_id, recipient_type, recipient_id,
              channel, status, attempts, provider_ref, correlation_id, causation_id, last_error,
              created_at, updated_at, sent_at, failed_at
         FROM notification_deliveries
        WHERE event_key=$1
        ORDER BY created_at ASC`,
      [eventKey],
    );
    return rows.map((row) => {
      const recipientType = typeof row['recipient_type'] === 'string' ? row['recipient_type'] : '';
      const recipientId = typeof row['recipient_id'] === 'string' ? row['recipient_id'] : '';
      const sanitized: Record<string, unknown> = {
        ...row,
        event_type: sanitizeDiagnosticIdentifier(row['event_type']) ?? '[REDACTED]',
        event_key: sanitizeDiagnosticIdentifier(row['event_key']) ?? '[REDACTED]',
        aggregate_type: sanitizeDiagnosticIdentifier(row['aggregate_type']) ?? null,
        aggregate_id: sanitizeDiagnosticIdentifier(row['aggregate_id']) ?? null,
        recipient_id: recipientId
          ? redactDeliveryRecipientId(recipientType, recipientId)
          : row['recipient_id'],
        provider_ref: sanitizeProviderRefForBoundary(row['provider_ref']),
        last_error: sanitizeDeliveryErrorCode(row['last_error']),
        // Report 26 (row 15): read-boundary protection — delivery rows persisted
        // before write-side sanitization are masked when projected to consumers.
        correlation_id: sanitizeDiagnosticIdentifier(row['correlation_id']) ?? null,
        causation_id: sanitizeDiagnosticIdentifier(row['causation_id']) ?? null,
      };
      delete sanitized['message'];
      delete sanitized['rendered_subject'];
      delete sanitized['rendered_html'];
      delete sanitized['destination'];
      delete sanitized['payload'];
      delete sanitized['lease_token'];
      if ('providerRef' in sanitized) {
        sanitized['providerRef'] = sanitizeProviderRefForBoundary(sanitized['providerRef']);
      }
      return sanitized;
    });
  }
}
