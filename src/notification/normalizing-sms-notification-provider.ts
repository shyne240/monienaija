import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Environment } from '../config/environment';
import { normalizeNigerianPhone } from '../customer-registration/phone-normalization';
import { ConfigurableSmsNotificationProvider } from './notification-provider-config.service';
import type {
  NotificationProvider,
  NotificationSendRequest,
  NotificationSendResult,
} from './notification.types';

/**
 * Parses an optional comma-separated recipient allowlist (`NOTIFICATION_SMS_ALLOWED_RECIPIENTS`)
 * into canonical E.164 Nigerian mobile numbers (`+234...`). Invalid entries throw so a malformed
 * allowlist fails closed instead of silently dropping or bypassing recipient restrictions.
 */
export function parseAllowedSmsRecipients(raw?: string | null): ReadonlySet<string> | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const entries = trimmed
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) return null;
  const set = new Set<string>();
  for (const entry of entries) {
    set.add(normalizeNigerianPhone(entry).e164);
  }
  return set;
}

/**
 * One boundary for ordinary deliveries, managed test sends and direct security OTPs. The
 * underlying adapter and provider-governance implementation remain owned by Arena 2.
 */
@Injectable()
export class NormalizingSmsNotificationProvider implements NotificationProvider {
  constructor(
    private readonly delegate: ConfigurableSmsNotificationProvider,
    @Optional() private readonly config?: ConfigService<Environment, true>,
  ) {}

  get name(): string {
    return this.delegate.name;
  }

  private allowedRecipients(): ReadonlySet<string> | null {
    const raw =
      this.config?.get('NOTIFICATION_SMS_ALLOWED_RECIPIENTS', { infer: true }) ??
      process.env.NOTIFICATION_SMS_ALLOWED_RECIPIENTS;
    return parseAllowedSmsRecipients(raw);
  }

  async send(request: NotificationSendRequest): Promise<NotificationSendResult> {
    if (request.channel !== 'SMS') return this.delegate.send(request);
    let destination: string;
    try {
      destination = normalizeNigerianPhone(request.destination).e164;
    } catch {
      return { success: false, error: 'SMS_INVALID_DESTINATION', failureDisposition: 'PERMANENT' };
    }
    let allowlist: ReadonlySet<string> | null;
    try {
      allowlist = this.allowedRecipients();
    } catch {
      return {
        success: false,
        error: 'SMS_RECIPIENT_ALLOWLIST_INVALID',
        failureDisposition: 'PERMANENT',
      };
    }
    if (allowlist && !allowlist.has(destination)) {
      return {
        success: false,
        error: 'SMS_RECIPIENT_NOT_ALLOWLISTED',
        failureDisposition: 'PERMANENT',
      };
    }
    return this.delegate.send({ ...request, destination });
  }
}
