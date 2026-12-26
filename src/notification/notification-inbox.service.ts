import { plainReference } from '../payment/plain-reference';
import { Injectable, BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { MESSAGE_IS_FOR_CUSTOMER } from '../customer-messages/customer-messages.service';
import { fillWording, MONEY_WORDINGS } from '../customer-messages/money-message-wording';

export interface NotificationInboxItem {
  id: string;
  type: string;
  category: string;
  title: string;
  message: string;
  createdAt: Date;
  reference: string | null;
  channel: string; // application-facing semantics, not provider detail
  status: string; // user-facing availability, not raw delivery mechanics
  /** Set when the message is about one transaction, so the app can open it. */
  transactionId?: string;
}

interface InboxRow {
  id: string;
  event_type: string;
  payload: Record<string, unknown> | string;
  message: string | null;
  created_at: Date;
  aggregate_id: string | null;
}

/**
 * Events whose inbox message is written from the money record itself (see MONEY_MOVEMENTS). Their
 * text-message copies are left out so one movement is never listed twice.
 */
const MONEY_EVENTS = [
  'transfer.completed',
  'wallet_transfer.completed',
  'customer.funding.approved',
  'external_bank_transfer.pending',
  'external_bank_transfer.completed',
  'external_bank_transfer.reversed',
];

/**
 * Every finished movement of this customer's money, read from the records the balance is built on.
 * The customer is told about it whether or not a text message was sent. $1 is the customer.
 */
const MONEY_MOVEMENTS = `
  SELECT t.id, CASE WHEN s.customer_id=$1::text THEN 'money.sent' ELSE 'money.received' END AS event_type,
         jsonb_build_object('amountMinor',t.amount_minor::text,'reference',t.payment_reference,
           'note',t.narration,'name',p.display_name) AS payload,
         NULL::text AS message, COALESCE(t.completed_at,t.created_at) AS created_at, t.id AS aggregate_id
    FROM transfers t
    JOIN wallet_accounts s ON s.id=t.source_wallet_id
    JOIN wallet_accounts d ON d.id=t.destination_wallet_id
    LEFT JOIN customer_profiles p
      ON p.customer_id::text=CASE WHEN s.customer_id=$1::text THEN d.customer_id ELSE s.customer_id END
     AND p.is_active
   WHERE t.status='COMPLETED' AND s.customer_id<>d.customer_id
     AND (s.customer_id=$1::text OR d.customer_id=$1::text)
  UNION ALL
  SELECT f.id,'money.funded',
         jsonb_build_object('amountMinor',f.amount_minor::text,'reference',COALESCE(f.short_reference,f.reference)),
         NULL, COALESCE(f.approved_at,f.created_at), f.id
    FROM customer_funding_requests f WHERE f.customer_id=$1::uuid AND f.status='APPROVED'
  UNION ALL
  SELECT i.id,'money.bank_in',
         jsonb_build_object('amountMinor',c.amount_minor::text,'reference',c.business_reference),
         NULL, c.created_at, i.id
    FROM bank_to_wallet_credits c
    JOIN wallet_accounts w ON w.id=c.wallet_id
    JOIN banking_inbound_payments i ON i.id=c.inbound_payment_id
   WHERE w.customer_id=$1::text AND w.owner_class='CUSTOMER'
  UNION ALL
  SELECT fc.id, CASE fc.state WHEN 'SETTLED' THEN 'money.bank_sent' ELSE 'money.bank_returned' END,
         jsonb_build_object('amountMinor',COALESCE(fb.beneficiary_amount_minor,fa.amount_minor)::text,
           'reference',wd.payment_reference,'note',wd.narration,
           'name',COALESCE(cb.display_name,cb.nickname)),
         NULL, COALESCE(fc.resolved_at,fc.created_at), fc.id
    FROM financial_commitments fc
    JOIN financial_authorizations fa ON fa.id=fc.authorization_id
    LEFT JOIN external_operations eo ON eo.id=fc.external_operation_id
    LEFT JOIN withdrawals wd ON wd.id=eo.resource_id
    LEFT JOIN banking_operation_fee_bindings fb ON fb.external_operation_id=eo.id
    LEFT JOIN financial_commitment_destinations fcd ON fcd.commitment_id=fc.id
    LEFT JOIN customer_beneficiaries cb ON cb.id=fcd.beneficiary_id
   WHERE fa.customer_id=$1::uuid AND fa.principal_type='CUSTOMER' AND fc.state IN ('SETTLED','RELEASED')
  UNION ALL
  SELECT r.id,'money.schedule_failed',
         jsonb_build_object('amountMinor',st.amount_minor::text,'name',st.recipient_name,
           'reason',r.reason,'stopped',st.status='STOPPED'),
         NULL, r.created_at, NULL::uuid
    FROM scheduled_transfer_runs r
    JOIN scheduled_transfers st ON st.id=r.schedule_id
   WHERE st.customer_id=$1::uuid AND r.outcome='FAILED'`;

const INBOX = `WITH money AS (${MONEY_MOVEMENTS}
), inbox AS (
  SELECT n.id, n.event_type::text, n.payload, n.message::text, n.created_at, n.aggregate_id
    FROM notification_deliveries n
   WHERE n.recipient_type='CUSTOMER' AND n.recipient_id=$1::text AND n.status != 'SKIPPED'
     AND NOT (n.event_type = ANY($2::text[])
              AND EXISTS (SELECT 1 FROM money m WHERE m.aggregate_id=n.aggregate_id))
  UNION ALL SELECT * FROM money
  UNION ALL
  SELECT m.id,'customer.message',jsonb_build_object('title',m.title),m.body::text,m.published_at,
         NULL::uuid
    FROM customer_messages m JOIN customers c ON c.id=$1::uuid
   WHERE m.kind='MESSAGE' AND m.status='APPROVED' AND m.published_at <= now()
     AND (m.ends_at IS NULL OR m.ends_at > now())
     -- Someone who joins later does not find old announcements waiting.
     AND m.published_at >= c.created_at
     AND ${MESSAGE_IS_FOR_CUSTOMER}
)`;

const naira = (minor: unknown): string =>
  `₦${(Number(minor) / 100).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

/** Plain sentence for one movement of money, in staff's own words where they have changed them. */
function moneyMessage(body: string, payload: Record<string, unknown>): string {
  const words = (value: unknown) =>
    typeof value === 'string' && value.trim() ? value.trim() : null;
  return fillWording(body, {
    amount: naira(payload.amountMinor),
    name: words(payload.name),
    note: words(payload.note),
    reason: words(payload.reason) ?? 'it could not be completed',
    stopped: payload.stopped === true ? 'It has now been stopped.' : null,
  });
}

export interface NotificationInboxResult {
  items: NotificationInboxItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
  };
}

function toCategory(eventType: string): string {
  if (eventType.startsWith('money.')) return 'TRANSACTION';
  if (eventType.startsWith('customer.funding') || eventType.startsWith('deposit.'))
    return 'FUNDING';
  if (eventType.startsWith('withdrawal.')) return 'WITHDRAWAL';
  if (eventType.startsWith('transfer.')) return 'TRANSFER';
  if (eventType.startsWith('cash_to_cash') || eventType.startsWith('cash-to-cash'))
    return 'CASH_TO_CASH';
  if (eventType.startsWith('support.ticket')) return 'SUPPORT';
  if (eventType.startsWith('agent.')) return 'AGENT';
  return 'GENERAL';
}

function toTitle(eventType: string): string {
  const map: Record<string, string> = {
    'customer.welcome': 'Welcome to MonieNaija',
    'customer.funding.approved': 'Funding Approved',
    'customer.funding.rejected': 'Funding Rejected',
    'customer.funding.requested': 'Funding Request Received',
    'transfer.completed': 'Transfer Completed',
    'transfer.failed': 'Transfer Failed',
    'transfer.unknown': 'Transfer Update',
    'deposit.completed': 'Deposit Completed',
    'deposit.failed': 'Deposit Update',
    'withdrawal.completed': 'Withdrawal Completed',
    'withdrawal.failed': 'Withdrawal Update',
    'support.ticket.created': 'Support Ticket Created',
    'support.ticket.assigned': 'Support Ticket Assigned',
    'support.ticket.status_changed': 'Support Ticket Updated',
    'support.ticket.resolved': 'Support Ticket Resolved',
    'support.ticket.closed': 'Support Ticket Closed',
    'support.ticket.message_added': 'Support Ticket Update',
    'cash_to_cash.claimed': 'Cash-to-Cash Claimed',
    'cash_to_cash.expired': 'Cash-to-Cash Expired',
    'cash_to_cash.created': 'Cash-to-Cash Created',
  };
  return map[eventType] ?? eventType;
}

@Injectable()
export class NotificationInboxService {
  constructor(private readonly dataSource: DataSource) {}

  async listForCustomer(
    customerId: string,
    page = 1,
    limit = 20,
  ): Promise<NotificationInboxResult> {
    this.assertUuid(customerId, 'customerId');
    const normalizedPage = this.normalizePage(page);
    const normalizedLimit = this.normalizeLimit(limit);
    const offset = (normalizedPage - 1) * normalizedLimit;

    // Count total for pagination — only CUSTOMER own notifications, exclude SKIPPED (not user-facing)
    const countRows: Array<{ count: string }> = await this.dataSource.query(
      `${INBOX} SELECT count(*)::text AS count FROM inbox`,
      [customerId, MONEY_EVENTS],
    );
    const total = Number(countRows[0]?.count ?? '0');
    const totalPages = total === 0 ? 0 : Math.ceil(total / normalizedLimit);

    // Fetch items — deterministic newest first
    const rows: InboxRow[] = await this.dataSource.query(
      `${INBOX} SELECT id, event_type, payload, message, created_at, aggregate_id
         FROM inbox ORDER BY created_at DESC, id DESC LIMIT $3 OFFSET $4`,
      [customerId, MONEY_EVENTS, normalizedLimit, offset],
    );

    const own = rows.some((row) => row.event_type.startsWith('money.'))
      ? await this.dataSource.query<Array<{ event_key: string; title: string; body: string }>>(
          `SELECT event_key, title, body FROM customer_message_wordings`,
        )
      : [];

    const items: NotificationInboxItem[] = rows.map((r) => {
      const eventType: string = r.event_type;
      let payload: Record<string, unknown>;
      if (typeof r.payload === 'string') {
        try {
          payload = JSON.parse(r.payload) as Record<string, unknown>;
        } catch {
          payload = {};
        }
      } else {
        payload = r.payload ?? {};
      }
      // Safe reference — prefer public reference, fallback to aggregate short id, never ledger/journal
      const reference =
        plainReference(payload.reference as string | undefined) ??
        (payload.fundingRequestId as string | undefined)?.slice(0, 8) ??
        (payload.transferId as string | undefined)?.slice(0, 8) ??
        (payload.ticketId as string | undefined)?.slice(0, 8) ??
        (r.aggregate_id ? r.aggregate_id.slice(0, 8) : null);
      // User-facing status — hide raw delivery mechanics, map to availability
      // PENDING/SENT/FAILED all mean notification is available in app inbox
      const status = 'AVAILABLE';
      const wording = own.find((row) => row.event_key === eventType) ?? MONEY_WORDINGS[eventType];
      return {
        id: r.id,
        type: eventType,
        category: toCategory(eventType),
        title:
          wording?.title ??
          (eventType === 'customer.message' && typeof payload.title === 'string'
            ? payload.title
            : toTitle(eventType)),
        message: wording ? moneyMessage(wording.body, payload) : (r.message ?? ''),
        createdAt: r.created_at,
        reference: reference ?? null,
        channel: 'IN_APP',
        status,
        ...(eventType.startsWith('money.') && r.aggregate_id
          ? { transactionId: r.aggregate_id }
          : {}),
      };
    });

    return {
      items,
      pagination: {
        page: normalizedPage,
        limit: normalizedLimit,
        total,
        totalPages,
        hasNextPage: normalizedPage < totalPages,
      },
    };
  }

  private assertUuid(value: string, fieldName: string): string {
    const v = value?.trim();
    if (!v || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) {
      throw new BadRequestException(`${fieldName} must be a UUID`);
    }
    return v;
  }

  private normalizePage(page: number): number {
    if (!Number.isSafeInteger(page) || page < 1)
      throw new BadRequestException('page must be a positive integer');
    return page;
  }

  private normalizeLimit(limit: number): number {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new BadRequestException('limit must be between 1 and 100');
    return limit;
  }
}
