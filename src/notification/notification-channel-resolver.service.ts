import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { normalizeNigerianPhone } from '../customer-registration/phone-normalization';
import { isSecurityCriticalNotificationEvent } from './notification-security.constants';

export interface ResolvedDestination {
  channel: 'SMS' | 'PUSH' | 'EMAIL';
  destination: string | null;
  /** Identifies the exact verified customer contact selected for a preview without exposing it. */
  contactMethodId?: string;
  reason?: string;
}

type QuerySource = { query(sql: string, params?: unknown[]): Promise<unknown> };
type RecipientType = 'CUSTOMER' | 'AGENT' | 'PHONE';
type Channel = ResolvedDestination['channel'];

@Injectable()
export class NotificationChannelResolverService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Ordinary messages honor channel preferences and require verified customer contacts.
   * An unavailable/missing preference is not consent. Database errors propagate so the
   * caller can durably retry without sending; they are never interpreted as an opt-in.
   * Security OTPs use a separate direct provider path and do not enter the outbox.
   */
  async resolve(
    recipientType: RecipientType,
    recipientId: string,
    channel: Channel,
    manager?: QuerySource,
    eventType?: string | null,
  ): Promise<ResolvedDestination> {
    const source: QuerySource = manager ?? this.dataSource;
    const query = async <T>(sql: string, params: unknown[]): Promise<T[]> =>
      (await source.query(sql, params)) as T[];
    const missing = (reason: string): ResolvedDestination => ({
      channel,
      destination: null,
      reason,
    });

    if (channel === 'PUSH') {
      if (recipientType === 'CUSTOMER' && !isSecurityCriticalNotificationEvent(eventType)) {
        const rows = await query<{ enabled: boolean | null }>(
          `SELECT notification_push_enabled AS enabled FROM customer_preferences WHERE customer_id=$1 AND deleted_at IS NULL LIMIT 1`,
          [recipientId],
        );
        if (rows[0]?.enabled === false) return missing('PUSH_OPT_OUT');
        if (rows[0]?.enabled !== true) return missing('PUSH_PREFERENCE_UNAVAILABLE');
      }
      return missing('PUSH_TOKEN_DEPENDENCY_MISSING');
    }
    if (recipientType === 'AGENT') {
      if (channel !== 'SMS') return missing('AGENT_EMAIL_DEPENDENCY_MISSING');
      const contacts = await query<{
        canonical_phone: string;
        sms_enabled: boolean | null;
        ambiguous: boolean;
      }>(
        `SELECT p.canonical_phone, pref.sms_enabled,
           EXISTS (SELECT 1 FROM customer_contact_methods m JOIN customers c ON c.id=m.customer_id
             WHERE m.type='PHONE' AND m.deleted_at IS NULL AND c.deleted_at IS NULL
               AND m.normalized_value=ANY(ARRAY[p.canonical_phone,'0'||p.canonical_phone,'234'||p.canonical_phone,'+234'||p.canonical_phone]))
           OR EXISTS (SELECT 1 FROM agent_receiving_numbers n JOIN agents other ON other.id=n.agent_id
             WHERE n.receiving_number=p.canonical_phone AND n.status='ACTIVE' AND n.deleted_at IS NULL
               AND other.deleted_at IS NULL AND n.agent_id<>p.agent_id) AS ambiguous
         FROM agent_verified_phone_contacts p JOIN agents a ON a.id=p.agent_id
         LEFT JOIN agent_notification_preferences pref ON pref.agent_id=p.agent_id
         WHERE p.agent_id=$1 AND p.revoked_at IS NULL AND a.status='ACTIVE' AND a.deleted_at IS NULL`,
        [recipientId],
      );
      const contact = contacts[0];
      if (!contact) return missing('AGENT_PHONE_DEPENDENCY_MISSING');
      if (contacts.length !== 1 || contact.ambiguous) return missing('AGENT_PHONE_AMBIGUOUS');
      if (!isSecurityCriticalNotificationEvent(eventType)) {
        if (contact.sms_enabled === false) return missing('SMS_OPT_OUT');
        if (contact.sms_enabled !== true) return missing('SMS_PREFERENCE_UNAVAILABLE');
      }
      return { channel, destination: normalizeNigerianPhone(contact.canonical_phone).canonical };
    }

    const preference = async (customerId: string): Promise<string | null> => {
      if (isSecurityCriticalNotificationEvent(eventType)) return null;
      const column = channel === 'SMS' ? 'notification_sms_enabled' : 'notification_email_enabled';
      const rows = await query<{ enabled: boolean | null }>(
        `SELECT ${column} AS enabled FROM customer_preferences WHERE customer_id=$1 AND deleted_at IS NULL LIMIT 1`,
        [customerId],
      );
      if (rows[0]?.enabled === false) return `${channel}_OPT_OUT`;
      // A brand-new customer has not chosen anything yet; the one welcome email still goes out.
      if (!rows.length && eventType === 'customer.welcome') return null;
      if (rows[0]?.enabled !== true) return `${channel}_PREFERENCE_UNAVAILABLE`;
      return null;
    };

    if (recipientType === 'CUSTOMER') {
      const preferenceReason = await preference(recipientId);
      if (preferenceReason) return missing(preferenceReason);
      const type = channel === 'SMS' ? 'PHONE' : 'EMAIL';
      const contacts = await query<{ id: string; normalized_value: string | null }>(
        `SELECT id, normalized_value FROM customer_contact_methods
          WHERE customer_id=$1 AND type=$2 AND deleted_at IS NULL AND (verified_at IS NOT NULL OR $3)
          ORDER BY is_primary DESC, verified_at DESC NULLS LAST, created_at ASC LIMIT 1`,
        // The welcome is the one message sent to an address nobody has confirmed yet. It holds no
        // name, amount or account detail.
        [recipientId, type, type === 'EMAIL' && eventType === 'customer.welcome'],
      );
      const destination = contacts[0]?.normalized_value;
      if (!destination) return missing(`CUSTOMER_${type}_VERIFIED_MISSING`);
      if (channel === 'SMS') {
        let phone: string;
        try {
          phone = normalizeNigerianPhone(destination).canonical;
        } catch {
          return missing('CUSTOMER_PHONE_INVALID');
        }
        // The agent proof may predate this customer contact. Neither registration order nor
        // the event's typed customer ID proves who now controls a shared SMS destination.
        const agents = await query<{ id: string }>(
          `SELECT a.id FROM agent_verified_phone_contacts p JOIN agents a ON a.id=p.agent_id
           WHERE p.canonical_phone=$1 AND p.revoked_at IS NULL AND a.deleted_at IS NULL LIMIT 1`,
          [phone],
        );
        if (agents.length) return missing('CUSTOMER_PHONE_AMBIGUOUS');
        return { channel, destination: phone, contactMethodId: contacts[0]!.id };
      }
      return { channel, destination, contactMethodId: contacts[0]!.id };
    }

    // The existing C2C contract explicitly permits an unregistered beneficiary phone. It is
    // not a general exemption for ordinary CUSTOMER messages. If the number belongs to any
    // registered contact, verification and each associated customer's preference are required.
    if (recipientType === 'PHONE' && channel === 'SMS' && eventType === 'cash_to_cash.created') {
      let phone: string;
      try {
        phone = normalizeNigerianPhone(recipientId).canonical;
      } catch {
        return missing('INVALID_PHONE_RECIPIENT');
      }
      const contacts = await query<{ customer_id: string; verified_at: Date | null }>(
        `SELECT customer_id, verified_at FROM customer_contact_methods
          WHERE type='PHONE' AND normalized_value = ANY($1::text[]) AND deleted_at IS NULL`,
        [[phone, `0${phone}`, `234${phone}`, `+234${phone}`]],
      );
      const agentContacts = await query<{
        agent_id: string;
        status: string;
        sms_enabled: boolean | null;
      }>(
        `SELECT a.id AS agent_id,a.status,pref.sms_enabled FROM agent_verified_phone_contacts p
         JOIN agents a ON a.id=p.agent_id LEFT JOIN agent_notification_preferences pref ON pref.agent_id=a.id
         WHERE p.canonical_phone=$1 AND p.revoked_at IS NULL AND a.deleted_at IS NULL`,
        [phone],
      );
      if (agentContacts.length > 1 || (agentContacts.length > 0 && contacts.length > 0))
        return missing('PHONE_RECIPIENT_AMBIGUOUS');
      if (agentContacts[0]) {
        if (agentContacts[0].status !== 'ACTIVE') return missing('AGENT_INACTIVE');
        if (agentContacts[0].sms_enabled === false) return missing('SMS_OPT_OUT');
        if (agentContacts[0].sms_enabled !== true) return missing('SMS_PREFERENCE_UNAVAILABLE');
      }
      if (contacts.some((contact) => !contact.verified_at))
        return missing('PHONE_RECIPIENT_UNVERIFIED');
      for (const customerId of new Set(contacts.map((contact) => contact.customer_id))) {
        const preferenceReason = await preference(customerId);
        if (preferenceReason) return missing(preferenceReason);
      }
      return { channel, destination: phone };
    }

    return missing('UNSUPPORTED_RECIPIENT');
  }

  async resolveChannels(
    recipientType: RecipientType,
    recipientId: string,
    preferredChannels: Channel[] = ['SMS'],
    manager?: QuerySource,
  ): Promise<ResolvedDestination[]> {
    const results: ResolvedDestination[] = [];
    for (const channel of preferredChannels) {
      results.push(await this.resolve(recipientType, recipientId, channel, manager));
    }
    return results;
  }
}
