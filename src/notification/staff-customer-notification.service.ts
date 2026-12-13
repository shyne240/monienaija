import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';

import { sanitizeDiagnosticIdentifier } from '../common/sensitive-data-redaction';
import { maskPhoneNumber } from '../customer/customer-privacy';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { AuditService } from '../operations/audit.service';
import { NotificationChannelResolverService } from './notification-channel-resolver.service';
import { NotificationDispatcherService } from './notification-dispatcher.service';
import { NOTIFICATION_STAFF_MESSAGE_DEFAULT } from './notification-defaults-v3';
import { NotificationProviderConfigService } from './notification-provider-config.service';
import { NotificationTemplateService } from './notification-template.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAFF_MESSAGE_EVENT = NOTIFICATION_STAFF_MESSAGE_DEFAULT.eventType;
const PREVIEW_TTL_MS = 5 * 60 * 1000;
const REDACTED_AFTER_DELIVERY = '[REDACTED_AFTER_DELIVERY]';

type DeliveryOutcome =
  | 'PENDING'
  | 'SIMULATED'
  | 'PROVIDER_ACCEPTED'
  | 'FAILED'
  | 'SKIPPED'
  | 'UNKNOWN'
  | 'DEAD';

interface SmsProviderState {
  available: boolean;
  providerName: 'console' | 'robase' | 'none';
  providerConfigVersion: number;
  simulated: boolean;
  mode: 'SIMULATED' | 'PROVIDER' | 'UNAVAILABLE';
  reason: string | null;
}

interface PreviewRow {
  id: string;
  customer_id: string;
  contact_method_id: string;
  sender_principal_id: string;
  channel: 'SMS';
  destination: string;
  destination_masked: string;
  provider_name: 'console' | 'robase';
  provider_config_version: number;
  simulated_delivery: boolean;
  message: string;
  expires_at: Date;
  delivery_id: string | null;
  privacy_redacted_at: Date | null;
}

interface DeliveryResultRow {
  delivery_id: string;
  customer_id: string;
  sender_principal_id: string;
  channel: string;
  status: string;
  simulated_delivery: boolean;
  created_at: Date;
  sent_at: Date | null;
  failed_at: Date | null;
  initial_outcome: DeliveryOutcome | null;
  handset_receipt: boolean;
}

export interface CustomerNotificationHistoryItem {
  deliveryId: string;
  sender: string;
  sentAt: Date;
  channel: 'SMS';
  status: string;
  outcome: DeliveryOutcome;
  initialOutcome: DeliveryOutcome | null;
  simulated: boolean;
  handsetReceipt: 'DELIVERED' | 'NOT_CONFIRMED';
  message: string;
}

@Injectable()
export class StaffCustomerNotificationService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly resolver: NotificationChannelResolverService,
    private readonly templates: NotificationTemplateService,
    private readonly providerConfig: NotificationProviderConfigService,
    private readonly dispatcher: NotificationDispatcherService,
    private readonly auditService: AuditService,
  ) {}

  async workspace(customerId: string, principal: AuthorizationPrincipal, page = 1, limit = 10) {
    const id = this.uuid(customerId, 'customerId');
    this.assertPage(page, limit);
    await this.assertCustomerExists(id);

    const [resolved, eventEnabled, provider, history] = await Promise.all([
      this.resolveSms(id),
      this.isStaffMessageEnabled(),
      this.readSmsProviderState(),
      this.listHistory(id, page, limit),
    ]);
    const hasSendPermission =
      principal.scopes.includes('notification.customer_send') && !principal.readOnlyPrincipal;
    const smsReason = this.smsUnavailableReason(resolved, eventEnabled, provider);

    return {
      customerId: id,
      canSend: hasSendPermission,
      sms: {
        available: smsReason === null,
        reason: smsReason,
        destinationMasked: resolved.destination ? maskPhoneNumber(resolved.destination) : null,
        deliveryMode: provider.mode,
        simulated: provider.simulated,
      },
      push: {
        available: false,
        reason:
          'Unavailable: customer device registration and a push provider are not implemented.',
      },
      inApp: {
        available: false,
        reason:
          'Unavailable: Customer Mobile has no inbox screen or staff-authored in-app delivery path.',
      },
      history,
    };
  }

  async createPreview(
    customerId: string,
    principal: AuthorizationPrincipal,
    messageValue: unknown,
  ) {
    const id = this.uuid(customerId, 'customerId');
    const message = this.validateMessage(messageValue);
    const provider = await this.readSmsProviderState();
    if (!provider.available) {
      throw new ServiceUnavailableException(provider.reason ?? 'SMS delivery is unavailable.');
    }

    const previewId = randomUUID();
    const expiresAt = new Date(Date.now() + PREVIEW_TTL_MS);
    const preview = await this.dataSource.transaction(async (manager) => {
      await this.assertCustomerExists(id, manager);
      // Expired, unused previews are disposable; consumed previews remain as durable attribution.
      await manager.query(
        `DELETE FROM customer_notification_send_previews
          WHERE customer_id=$1 AND delivery_id IS NULL AND expires_at <= NOW()`,
        [id],
      );
      const eventEnabled = await this.isStaffMessageEnabled(manager);
      if (!eventEnabled) {
        throw new ConflictException('Customer SMS messages are disabled by notification policy.');
      }
      const resolved = await this.resolver.resolve(
        'CUSTOMER',
        id,
        'SMS',
        manager,
        STAFF_MESSAGE_EVENT,
      );
      if (!resolved.destination || !resolved.contactMethodId) {
        throw new ConflictException(this.reasonForResolver(resolved.reason));
      }

      const rows: Array<{ id: string }> = await manager.query(
        `INSERT INTO customer_notification_send_previews
          (id, customer_id, contact_method_id, sender_principal_id, channel, destination,
           destination_masked, provider_name, provider_config_version, simulated_delivery,
           message, expires_at)
         VALUES ($1,$2,$3,$4,'SMS',$5,$6,$7,$8,$9,$10,$11)
         RETURNING id`,
        [
          previewId,
          id,
          resolved.contactMethodId,
          principal.principalId,
          resolved.destination,
          maskPhoneNumber(resolved.destination),
          provider.providerName,
          provider.providerConfigVersion,
          provider.simulated,
          message,
          expiresAt,
        ],
      );
      if (rows.length !== 1) throw new ServiceUnavailableException('Preview could not be created.');
      await this.auditService.record(manager, {
        entityType: 'CUSTOMER_NOTIFICATION_PREVIEW',
        entityId: previewId,
        action: 'CUSTOMER_NOTIFICATION_PREVIEWED',
        actor: principal.principalId,
        newValues: {
          customerId: id,
          channel: 'SMS',
          destination: maskPhoneNumber(resolved.destination),
          deliveryMode: provider.mode,
          expiresAt: expiresAt.toISOString(),
        },
      });
      return {
        previewId,
        customerId: id,
        channel: 'SMS' as const,
        destinationMasked: maskPhoneNumber(resolved.destination),
        message,
        deliveryMode: provider.mode,
        simulated: provider.simulated,
        expiresAt: expiresAt.toISOString(),
      };
    });
    return preview;
  }

  async confirmPreview(customerId: string, previewId: string, principal: AuthorizationPrincipal) {
    const id = this.uuid(customerId, 'customerId');
    const previewKey = this.uuid(previewId, 'previewId');
    const preflight = await this.loadPreview(id, previewKey);
    if (preflight.sender_principal_id !== principal.principalId) {
      throw new NotFoundException('Notification preview not found.');
    }
    if (preflight.delivery_id) {
      await this.recordOutcomeIfMissing(preflight.delivery_id);
      return this.deliveryResult(preflight.delivery_id, true);
    }
    if (preflight.privacy_redacted_at) {
      throw new ConflictException(
        'This preview was redacted during privacy erasure and cannot be sent.',
      );
    }

    const provider = await this.readSmsProviderState();
    if (!provider.available) {
      throw new ServiceUnavailableException(provider.reason ?? 'SMS delivery is unavailable.');
    }

    const confirmed = await this.dataSource.transaction(async (manager) => {
      const rows: PreviewRow[] = await manager.query(
        `SELECT id, customer_id, contact_method_id, sender_principal_id, channel, destination,
                destination_masked, provider_name, provider_config_version, simulated_delivery,
                message, expires_at, delivery_id, privacy_redacted_at
           FROM customer_notification_send_previews
          WHERE id=$1 AND customer_id=$2
          FOR UPDATE`,
        [previewKey, id],
      );
      const row = rows[0];
      if (!row || row.sender_principal_id !== principal.principalId) {
        throw new NotFoundException('Notification preview not found.');
      }
      if (row.delivery_id) return { deliveryId: row.delivery_id, alreadyConfirmed: true };
      if (row.privacy_redacted_at) {
        throw new ConflictException(
          'This preview was redacted during privacy erasure and cannot be sent.',
        );
      }
      if (new Date(row.expires_at).getTime() <= Date.now()) {
        throw new ConflictException('This preview has expired. Create a new preview to continue.');
      }
      if (
        row.provider_name !== provider.providerName ||
        row.provider_config_version !== provider.providerConfigVersion ||
        row.simulated_delivery !== provider.simulated
      ) {
        throw new ConflictException('SMS provider configuration changed. Review a new preview.');
      }

      await this.assertCustomerExists(id, manager);
      const eventEnabled = await this.isStaffMessageEnabled(manager);
      if (!eventEnabled) {
        throw new ConflictException('Customer SMS messages are disabled by notification policy.');
      }
      const resolved = await this.resolver.resolve(
        'CUSTOMER',
        id,
        'SMS',
        manager,
        STAFF_MESSAGE_EVENT,
      );
      if (
        !resolved.destination ||
        !resolved.contactMethodId ||
        resolved.contactMethodId !== row.contact_method_id ||
        resolved.destination !== row.destination
      ) {
        throw new ConflictException(
          'The verified phone or SMS preference changed. Create a new preview before sending.',
        );
      }

      const deliveryRows: Array<{ id: string }> = await manager.query(
        `INSERT INTO notification_deliveries
          (event_type, event_key, aggregate_type, aggregate_id, recipient_type, recipient_id,
           channel, destination, payload, message, status, attempts, provider_config_version,
           simulated_delivery, correlation_id, causation_id, created_at, updated_at)
         VALUES ($1,$2,'CUSTOMER',$3::uuid,'CUSTOMER',($3::uuid)::text,'SMS',$4,'{}'::jsonb,$5,'PENDING',0,$6,$7,$8,$9,NOW(),NOW())
         ON CONFLICT (event_key, recipient_id, channel) DO NOTHING
         RETURNING id`,
        [
          STAFF_MESSAGE_EVENT,
          `staff-customer-notification:${row.id}`,
          id,
          resolved.destination,
          row.message,
          row.provider_config_version,
          row.simulated_delivery,
          row.id,
          row.id,
        ],
      );
      let deliveryId = deliveryRows[0]?.id;
      if (!deliveryId) {
        const existing: Array<{ id: string }> = await manager.query(
          `SELECT id FROM notification_deliveries
            WHERE event_key=$1 AND recipient_id=$2 AND channel='SMS' LIMIT 1`,
          [`staff-customer-notification:${row.id}`, id],
        );
        deliveryId = existing[0]?.id;
      }
      if (!deliveryId) throw new ServiceUnavailableException('Delivery could not be recorded.');

      await manager.query(
        `INSERT INTO customer_notification_send_attributions
          (delivery_id, preview_id, customer_id, sender_principal_id)
         VALUES ($1,$2,$3,$4)`,
        [deliveryId, row.id, id, principal.principalId],
      );
      await manager.query(
        `UPDATE customer_notification_send_previews
            SET delivery_id=$1, consumed_at=NOW(), message=$2, destination=$2
          WHERE id=$3 AND delivery_id IS NULL`,
        [deliveryId, REDACTED_AFTER_DELIVERY, row.id],
      );
      return { deliveryId, alreadyConfirmed: false };
    });

    if (!confirmed.alreadyConfirmed) {
      // Use the same durable lease/attempt pipeline as event notifications. The stored provider
      // configuration version fences a concurrent configuration change before the adapter call.
      await this.dispatcher.processExistingDelivery(confirmed.deliveryId);
    }
    await this.recordOutcomeIfMissing(confirmed.deliveryId);
    return this.deliveryResult(confirmed.deliveryId, confirmed.alreadyConfirmed);
  }

  private async deliveryResult(deliveryId: string, alreadyConfirmed: boolean) {
    const rows = await this.loadDeliveryResult(deliveryId);
    const row = rows[0];
    if (!row) throw new NotFoundException('Notification delivery not found.');
    const simulated = row.simulated_delivery === true;
    return {
      deliveryId: row.delivery_id,
      customerId: row.customer_id,
      channel: row.channel,
      status: row.status,
      outcome: this.outcome(row.status, simulated),
      simulated,
      handsetReceipt: !simulated && row.handset_receipt ? 'DELIVERED' : 'NOT_CONFIRMED',
      createdAt: row.created_at,
      sentAt: row.sent_at,
      failedAt: row.failed_at,
      alreadyConfirmed,
    };
  }

  private async listHistory(customerId: string, page: number, limit: number) {
    // A worker may finish a durable delivery after the confirming HTTP request has returned.
    // Capture that terminal outcome lazily on the next history read; never freeze PENDING as
    // the immutable first outcome while a provider attempt is still in flight.
    const terminalWithoutOutcome: Array<{ delivery_id: string }> = await this.dataSource.query(
      `SELECT a.delivery_id
         FROM customer_notification_send_attributions a
         JOIN notification_deliveries d ON d.id=a.delivery_id
        WHERE a.customer_id=$1 AND a.outcome IS NULL AND d.status <> 'PENDING'
        ORDER BY a.created_at ASC
        LIMIT 100`,
      [customerId],
    );
    for (const row of terminalWithoutOutcome) {
      await this.recordOutcomeIfMissing(row.delivery_id);
    }

    const countRows: Array<{ count: string }> = await this.dataSource.query(
      `SELECT count(*)::text AS count
         FROM customer_notification_send_attributions
        WHERE customer_id=$1`,
      [customerId],
    );
    const total = Number(countRows[0]?.count ?? '0');
    const offset = (page - 1) * limit;
    const rows: Array<{
      delivery_id: string;
      sender_principal_id: string;
      channel: string;
      status: string;
      simulated_delivery: boolean;
      message: string | null;
      confirmed_at: Date;
      initial_outcome: DeliveryOutcome | null;
      handset_receipt: boolean;
      sent_at: Date | null;
      failed_at: Date | null;
    }> = await this.dataSource.query(
      `SELECT d.id AS delivery_id, a.sender_principal_id, d.channel, d.status,
              d.simulated_delivery, d.message, a.created_at AS confirmed_at,
              a.outcome AS initial_outcome, d.sent_at, d.failed_at,
              EXISTS (
                SELECT 1 FROM notification_delivery_receipts r
                 WHERE r.delivery_id=d.id AND r.kind='DELIVERED'
                   AND r.verification IN ('SIGNED','SHARED_SECRET')
              ) AS handset_receipt
         FROM customer_notification_send_attributions a
         JOIN notification_deliveries d ON d.id=a.delivery_id
        WHERE a.customer_id=$1
        ORDER BY a.created_at DESC, d.id DESC
        LIMIT $2 OFFSET $3`,
      [customerId, limit, offset],
    );
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
    return {
      data: rows.map(
        (row): CustomerNotificationHistoryItem => ({
          deliveryId: row.delivery_id,
          sender: sanitizeDiagnosticIdentifier(row.sender_principal_id) ?? 'Workforce account',
          sentAt: row.confirmed_at,
          channel: 'SMS',
          status: row.status,
          outcome: this.outcome(row.status, row.simulated_delivery),
          initialOutcome: row.initial_outcome,
          simulated: row.simulated_delivery,
          handsetReceipt:
            !row.simulated_delivery && row.handset_receipt ? 'DELIVERED' : 'NOT_CONFIRMED',
          message: row.message ?? '',
        }),
      ),
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
    };
  }

  private async loadDeliveryResult(deliveryId: string): Promise<DeliveryResultRow[]> {
    return this.dataSource.query(
      `SELECT d.id AS delivery_id, a.customer_id, a.sender_principal_id, d.channel, d.status,
              d.simulated_delivery, d.created_at, d.sent_at, d.failed_at, a.outcome AS initial_outcome,
              EXISTS (
                SELECT 1 FROM notification_delivery_receipts r
                 WHERE r.delivery_id=d.id AND r.kind='DELIVERED'
                   AND r.verification IN ('SIGNED','SHARED_SECRET')
              ) AS handset_receipt
         FROM customer_notification_send_attributions a
         JOIN notification_deliveries d ON d.id=a.delivery_id
        WHERE d.id=$1`,
      [deliveryId],
    );
  }

  private async recordOutcomeIfMissing(deliveryId: string): Promise<void> {
    const rows = await this.loadDeliveryResult(deliveryId);
    const row = rows[0];
    if (!row || row.initial_outcome || row.status === 'PENDING') return;
    const outcome = this.outcome(row.status, row.simulated_delivery);
    await this.dataSource.transaction(async (manager) => {
      const updated: Array<{ delivery_id: string }> = await manager.query(
        `UPDATE customer_notification_send_attributions
            SET outcome=$1, outcome_at=NOW()
          WHERE delivery_id=$2 AND outcome IS NULL
          RETURNING delivery_id`,
        [outcome, deliveryId],
      );
      if (updated.length === 0) return;
      await this.auditService.record(manager, {
        entityType: 'CUSTOMER_NOTIFICATION_DELIVERY',
        entityId: deliveryId,
        action: 'CUSTOMER_NOTIFICATION_DELIVERY_OUTCOME',
        actor: row.sender_principal_id,
        newValues: {
          customerId: row.customer_id,
          channel: 'SMS',
          outcome,
          simulated: row.simulated_delivery,
          handsetReceipt:
            !row.simulated_delivery && row.handset_receipt ? 'DELIVERED' : 'NOT_CONFIRMED',
        },
      });
    });
  }

  private async resolveSms(customerId: string) {
    try {
      return await this.resolver.resolve(
        'CUSTOMER',
        customerId,
        'SMS',
        this.dataSource,
        STAFF_MESSAGE_EVENT,
      );
    } catch {
      return {
        channel: 'SMS' as const,
        destination: null,
        reason: 'CHANNEL_RESOLUTION_UNAVAILABLE',
      };
    }
  }

  private async isStaffMessageEnabled(manager?: EntityManager): Promise<boolean> {
    try {
      return await this.templates.isEventEnabled(
        manager ?? this.dataSource,
        STAFF_MESSAGE_EVENT,
        'SMS',
      );
    } catch {
      return false;
    }
  }

  private async readSmsProviderState(): Promise<SmsProviderState> {
    try {
      const overview = await this.providerConfig.getOverview();
      const sms = overview.sms;
      const providerName =
        sms.provider === 'console' || sms.provider === 'robase' ? sms.provider : 'none';
      const ready = Boolean(
        providerName !== 'none' &&
          sms.enabled &&
          (providerName === 'console' || sms.gates.configured) &&
          !sms.misconfigurationCode,
      );
      return {
        available: ready,
        providerName,
        providerConfigVersion: sms.version,
        simulated: ready && providerName === 'console',
        mode: !ready ? 'UNAVAILABLE' : providerName === 'console' ? 'SIMULATED' : 'PROVIDER',
        reason: ready
          ? null
          : this.providerUnavailableReason(sms.enabled, sms.misconfigurationCode),
      };
    } catch {
      return {
        available: false,
        providerName: 'none',
        providerConfigVersion: 0,
        simulated: false,
        mode: 'UNAVAILABLE',
        reason: 'Notification provider configuration is unavailable. No message was sent.',
      };
    }
  }

  private smsUnavailableReason(
    resolved: { destination: string | null; reason?: string },
    eventEnabled: boolean,
    provider: SmsProviderState,
  ): string | null {
    if (!resolved.destination) return this.reasonForResolver(resolved.reason);
    if (!eventEnabled) return 'SMS customer messages are disabled by notification policy.';
    if (!provider.available) return provider.reason ?? 'SMS delivery is unavailable.';
    return null;
  }

  private reasonForResolver(reason?: string): string {
    const messages: Record<string, string> = {
      SMS_OPT_OUT: 'SMS notifications are turned off in the customer’s preferences.',
      SMS_PREFERENCE_UNAVAILABLE:
        'The customer’s SMS preference is not available; sending is blocked.',
      CUSTOMER_PHONE_VERIFIED_MISSING: 'No verified phone number is available for SMS.',
      CUSTOMER_PHONE_INVALID: 'The verified phone number is not valid for SMS.',
      CUSTOMER_PHONE_AMBIGUOUS:
        'The verified phone number is shared with another account; sending is blocked.',
      CHANNEL_RESOLUTION_UNAVAILABLE: 'Customer contact and consent could not be verified.',
    };
    return messages[reason ?? ''] ?? 'A verified, consented SMS destination is unavailable.';
  }

  private providerUnavailableReason(enabled: boolean, misconfigurationCode: string | null): string {
    if (misconfigurationCode === 'CONSOLE_FORBIDDEN_IN_PRODUCTION') {
      return 'The simulated console provider is not allowed in production.';
    }
    if (enabled === false) return 'The SMS provider is disabled.';
    return 'The SMS provider is not fully configured and ready.';
  }

  private async assertCustomerExists(customerId: string, manager?: EntityManager): Promise<void> {
    const query = manager ?? this.dataSource;
    const rows: Array<{ id: string }> = await query.query(
      `SELECT id FROM customers WHERE id=$1 AND deleted_at IS NULL LIMIT 1`,
      [customerId],
    );
    if (!rows[0]) throw new NotFoundException('Customer not found.');
  }

  private async loadPreview(customerId: string, previewId: string): Promise<PreviewRow> {
    const rows: PreviewRow[] = await this.dataSource.query(
      `SELECT id, customer_id, contact_method_id, sender_principal_id, channel, destination,
              destination_masked, provider_name, provider_config_version, simulated_delivery,
              message, expires_at, delivery_id, privacy_redacted_at
         FROM customer_notification_send_previews
        WHERE id=$1 AND customer_id=$2`,
      [previewId, customerId],
    );
    if (!rows[0]) throw new NotFoundException('Notification preview not found.');
    return rows[0];
  }

  private outcome(status: string, simulated: boolean): DeliveryOutcome {
    if (status === 'SENT') return simulated ? 'SIMULATED' : 'PROVIDER_ACCEPTED';
    if (
      status === 'PENDING' ||
      status === 'FAILED' ||
      status === 'SKIPPED' ||
      status === 'UNKNOWN' ||
      status === 'DEAD'
    ) {
      return status;
    }
    return 'UNKNOWN';
  }

  private validateMessage(value: unknown): string {
    if (typeof value !== 'string' || !value.trim() || value.length > 1000) {
      throw new BadRequestException('Message must contain 1 to 1000 characters.');
    }
    if (/[{}]/.test(value) || /\d{6,}/.test(value)) {
      throw new BadRequestException(
        'Message contains unsupported template syntax or a long number.',
      );
    }
    if (/https?:\/\/|www\.|\b[^\s@]+@[^\s@]+\.[^\s@]+/i.test(value)) {
      throw new BadRequestException(
        'Links and email addresses cannot be sent in customer messages.',
      );
    }
    try {
      this.templates.assertSafe(value);
    } catch {
      throw new BadRequestException('Message contains content that cannot be sent.');
    }
    return value;
  }

  private assertPage(page: number, limit: number): void {
    if (!Number.isSafeInteger(page) || page < 1) {
      throw new BadRequestException('page must be a positive integer.');
    }
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
      throw new BadRequestException('limit must be between 1 and 50.');
    }
  }

  private uuid(value: string, field: string): string {
    if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
      throw new BadRequestException(`${field} must be a UUID.`);
    }
    return value;
  }
}
