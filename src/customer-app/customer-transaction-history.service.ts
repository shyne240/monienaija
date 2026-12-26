import { plainReference } from '../payment/plain-reference';
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-explicit-any */
import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

const VALID_TYPES = new Set([
  'WALLET_TRANSFER',
  'CASH_IN',
  'CASH_OUT',
  'CASH_TO_CASH',
  'FUNDING',
  'EXTERNAL_BANK_TRANSFER',
  'BANK_TO_WALLET',
]);

export interface UnifiedHistoryQuery {
  customerId: string;
  page?: string | number;
  limit?: string | number;
  type?: string;
  /** Case-insensitive recipient, reference or narration search. */
  q?: string;
  /** Exact major-unit amount (for example 45.00). */
  amount?: string;
  /** Customer-facing status group. */
  status?: string;
  /** Inclusive UTC date, YYYY-MM-DD. */
  from?: string;
  /** Inclusive UTC date, YYYY-MM-DD. */
  to?: string;
  /** Internal exact-id lookup used by the SELF-scoped detail route. */
  id?: string;
}

export interface UnifiedHistoryItem {
  id: string;
  type: string;
  status: string;
  amountMinor: string;
  currency: string;
  direction: string;
  createdAt: Date;
  completedAt: Date | null;
  reference: string | null;
  narration: string | null;
  /** The short note the sender added, when there is one. */
  note: string | null;
  feeMinor: string;
  vatMinor?: string;
  totalDebitMinor?: string | null;
  sourceWalletId: string | null;
  destinationWalletId: string | null;
  counterparty: Record<string, unknown> | null;
  failureCode: string | null;
  failureMessage: string | null;
}

function canonicalizeTo10(input: string): string | null {
  if (!input || typeof input !== 'string') return null;
  const cleaned = input.replace(/[\s()-]/g, '').trim();
  if (!cleaned) return null;
  let digits = cleaned;
  if (digits.startsWith('+234')) digits = digits.slice(4);
  else if (digits.startsWith('234')) digits = digits.slice(3);
  else if (digits.startsWith('0')) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;
  if (!/^[789]\d{9}$/.test(digits)) return null;
  return digits;
}

const STATUS_GROUPS: Record<string, ReadonlySet<string>> = {
  COMPLETED: new Set(['COMPLETED', 'APPROVED', 'CLAIMED', 'ACTIVE', 'SETTLED']),
  PENDING: new Set([
    'PENDING',
    'PROCESSING',
    'PENDING_RECOVERY',
    'UNKNOWN',
    'UNCLAIMED',
    'REQUESTED',
    'RESERVED',
  ]),
  FAILED: new Set(['FAILED', 'REJECTED']),
  CANCELLED: new Set(['CANCELLED']),
  EXPIRED: new Set(['EXPIRED']),
  REVERSED: new Set(['REVERSED']),
};

function normalizeSearch(value: string | undefined): string {
  return String(value ?? '')
    .trim()
    .slice(0, 120);
}

function parseExactAmountMinor(value: string | undefined): bigint | null {
  const cleaned = String(value ?? '')
    .trim()
    .replace(/[₦,\s]/g, '');
  if (!cleaned) return null;
  if (cleaned.length > 32) {
    throw new BadRequestException('amount is too large');
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    throw new BadRequestException('amount must be a non-negative number with at most 2 decimals');
  }
  const [whole = '0', fraction = ''] = cleaned.split('.');
  const minor = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new BadRequestException('amount is too large');
  }
  return minor;
}

function parseDateBoundary(value: string | undefined, endOfDay: boolean): Date | null {
  const cleaned = String(value ?? '').trim();
  if (!cleaned) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) {
    throw new BadRequestException('date filters must use YYYY-MM-DD');
  }
  const start = new Date(`${cleaned}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== cleaned) {
    throw new BadRequestException('date filters must be valid calendar dates');
  }
  return endOfDay ? new Date(start.getTime() + 86_400_000 - 1) : start;
}

function searchableCounterpartyText(counterparty: Record<string, unknown> | null): string {
  if (!counterparty) return '';
  return [
    counterparty.displayName,
    counterparty.receivingNumber,
    counterparty.beneficiaryPhone,
    counterparty.reference,
    counterparty.channel,
    counterparty.destinationInstitution,
    counterparty.maskedAccountNumber,
    counterparty.accountNumberLast4,
    counterparty.operationReference,
    counterparty.platformReference,
    counterparty.businessReference,
    counterparty.providerReference,
  ]
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .join(' ')
    .toLocaleLowerCase();
}

@Injectable()
export class CustomerTransactionHistoryService {
  constructor(private readonly dataSource: DataSource) {}

  async listUnified(
    query: UnifiedHistoryQuery,
  ): Promise<{ items: UnifiedHistoryItem[]; pagination: any }> {
    const customerId = String(query.customerId).trim();
    if (!customerId) throw new BadRequestException('customerId is required');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(customerId)) {
      throw new BadRequestException('customerId must be a UUID');
    }
    const pageRaw = query.page ?? '1';
    const limitRaw = query.limit ?? '20';
    const p = typeof pageRaw === 'string' ? parseInt(String(pageRaw), 10) : Number(pageRaw);
    const l = typeof limitRaw === 'string' ? parseInt(String(limitRaw), 10) : Number(limitRaw);
    const normalizedPage = Number.isSafeInteger(p) && p >= 1 ? p : 1;
    const normalizedLimit = Number.isSafeInteger(l) && l >= 1 && l <= 100 ? l : 20;
    if (query.type !== undefined && query.type !== null && String(query.type).trim() !== '') {
      const t = String(query.type).trim();
      if (!VALID_TYPES.has(t)) {
        throw new BadRequestException(`type must be one of ${Array.from(VALID_TYPES).join(',')}`);
      }
    }
    const typeFilter: string | null = query.type ? String(query.type).trim() : null;
    const shouldInclude = (t: string) => !typeFilter || typeFilter === t;

    // Fetch wallets + ledger account ids for this customer (bounded, indexed)
    const walletRows: Array<{ id: string; ledger_account_id: string }> =
      await this.dataSource.query(
        `SELECT id, ledger_account_id FROM wallet_accounts WHERE customer_id=$1 AND owner_class='CUSTOMER' AND wallet_owner_class(customer_id)='CUSTOMER'`,
        [customerId],
      );
    const walletIds = walletRows.map((r) => r.id);
    const ledgerAccountIds = walletRows.map((r) => r.ledger_account_id).filter(Boolean);

    // Fetch phones and canonicalize to 10-digit for beneficiary matching
    const phoneRows: Array<{ normalized_value: string; value: string }> =
      await this.dataSource.query(
        `SELECT normalized_value, value FROM customer_contact_methods WHERE customer_id=$1 AND type='PHONE' AND deleted_at IS NULL`,
        [customerId],
      );
    const rawPhones = phoneRows
      .map((r) => r.normalized_value ?? r.value)
      .filter((v): v is string => !!v);
    const canonicalPhones = rawPhones
      .map((v) => canonicalizeTo10(v))
      .filter((v): v is string => !!v);
    const phoneSet = new Set<string>(canonicalPhones);

    const search = normalizeSearch(query.q).toLocaleLowerCase();
    const amountMinor = parseExactAmountMinor(query.amount);
    const statusFilter = String(query.status ?? '')
      .trim()
      .toUpperCase();
    const allowedStatuses = statusFilter ? STATUS_GROUPS[statusFilter] : null;
    if (statusFilter && !allowedStatuses) {
      throw new BadRequestException(
        `status must be one of ${Object.keys(STATUS_GROUPS).join(',')}`,
      );
    }
    const fromDate = parseDateBoundary(query.from, false);
    const toDate = parseDateBoundary(query.to, true);
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException('from must be on or before to');
    }
    const exactId =
      String(query.id ?? '')
        .trim()
        .toLowerCase() || null;
    if (
      exactId &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(exactId)
    ) {
      throw new BadRequestException('id must be a UUID');
    }

    // Bounded per-customer fetch: fetch each type's rows for this customer only (not entire table), then global sort + slice.
    // This is correct global pagination (not per-table page1 concat) and is bounded because queries are filtered by customer_id / wallet_ids / phones.
    // For single customer history, row count is O(hundreds) and stays within limit.
    const allRows: Array<any> = [];
    if (shouldInclude('BANK_TO_WALLET')) {
      const rows: Array<any> = await this.dataSource.query(
        `SELECT p.id::text as id,'BANK_TO_WALLET'::text as type,'COMPLETED'::text as status,
                c.amount_minor::text as amount_minor,c.currency::text as currency,
                c.created_at,c.created_at as completed_at,c.business_reference::text as reference,
                'Bank transfer to wallet'::text as narration,
                c.monienaija_fee_minor::text as fee_minor,
                p.provider_transaction_reference::text as provider_reference,
                p.receiving_account_number::text as receiving_account_number,
                null::text as source_wallet_id,c.wallet_id::text as destination_wallet_id,
                null::text as failure_code,null::text as failure_message
           FROM bank_to_wallet_credits c
           JOIN wallet_accounts w ON w.id=c.wallet_id
           JOIN banking_inbound_payments p ON p.id=c.inbound_payment_id
          WHERE w.customer_id=$1 AND w.owner_class='CUSTOMER'
          ORDER BY c.created_at DESC,c.id DESC`,
        [customerId],
      );
      allRows.push(...rows);
    }

    if (shouldInclude('WALLET_TRANSFER') && walletIds.length > 0) {
      const rows: Array<any> = await this.dataSource.query(
        `SELECT t.id::text as id, 'WALLET_TRANSFER'::text as type, t.status::text as status, t.amount_minor::text as amount_minor, t.currency::text as currency, t.fee_minor::text as fee_minor, t.vat_minor::text as vat_minor, q.total_minor::text as total_debit_minor, t.created_at, t.completed_at, COALESCE(t.payment_reference,t.reference)::text as reference, t.narration::text as narration, t.source_wallet_id::text as source_wallet_id, t.destination_wallet_id::text as destination_wallet_id, t.failure_code::text as failure_code, t.failure_message::text as failure_message FROM transfers t LEFT JOIN wallet_transfer_quote_bindings b ON b.transfer_id=t.id LEFT JOIN payment_quotes q ON q.id=b.quote_id WHERE t.source_wallet_id = ANY($1::uuid[]) OR (t.destination_wallet_id = ANY($1::uuid[]) AND t.status='COMPLETED') ORDER BY t.created_at DESC, t.id DESC`,
        [walletIds],
      );
      for (const r of rows) {
        // V1-COMMERCIAL-IMPLEMENTATION-01 — real applied-fee column (stays '0' while journals
        // remain principal-only at the accounting boundary; snapshot carries the computed fee).
        allRows.push(r);
      }
    }
    if (shouldInclude('FUNDING')) {
      const rows: Array<any> = await this.dataSource.query(
        `SELECT id::text as id, 'FUNDING'::text as type, status::text as status, amount_minor::text as amount_minor, currency::text as currency, created_at, approved_at as completed_at, COALESCE(short_reference,reference)::text as reference, description::text as narration, null::text as source_wallet_id, null::text as destination_wallet_id, null::text as failure_code, rejection_reason::text as failure_message, external_reference::text as external_reference, channel::text as channel, '0'::text as fee_minor, rejected_at, approved_at FROM customer_funding_requests WHERE customer_id=$1 ORDER BY created_at DESC, id DESC`,
        [customerId],
      );
      allRows.push(...rows);
    }
    if (shouldInclude('EXTERNAL_BANK_TRANSFER')) {
      const rows: Array<any> = await this.dataSource.query(
        `SELECT fc.id::text as id, 'EXTERNAL_BANK_TRANSFER'::text as type,
                  fc.state::text as status,
                  fa.amount_minor::text as amount_minor, fa.currency::text as currency,
                  fc.created_at, fc.resolved_at as completed_at,
                  COALESCE(wd.payment_reference, bo.operation_reference)::text as reference,
                  bo.provider_transaction_reference::text as provider_reference,
                  eo.target_mapping_reference::text as internal_target_reference,
                  COALESCE(cb.display_name, cb.nickname, bo.operation_reference, eo.target_mapping_reference)::text as narration,
                  fa.wallet_account_id::text as source_wallet_id,
                  null::text as destination_wallet_id,
                  fa.institution::text as destination_institution,
                  eo.id::text as external_operation_id,
                  bo.operation_reference::text as banking_operation_reference,
                  bo.provider_transaction_reference::text as banking_provider_reference,
                  fc.resolution_journal_id::text as resolution_journal_id,
                  fc.reservation_journal_id::text as reservation_journal_id,
                  substring(cb.destination_identifier from '.{0,6}(.{4})$')::text as destination_last4,
                  fcd.bank_code::text as bank_code,
                  wd.narration::text as note,
                  COALESCE(fb.service_fee_minor::text,'0') as fee_minor,
                  COALESCE(fb.tax_minor::text,'0') as vat_minor,
                  COALESCE(fb.customer_debit_minor::text, fa.amount_minor::text) as total_debit_minor,
                  COALESCE(fb.beneficiary_amount_minor::text, fa.amount_minor::text) as principal_minor
           FROM financial_commitments fc
           JOIN financial_authorizations fa ON fa.id = fc.authorization_id
           LEFT JOIN external_operations eo ON eo.id = fc.external_operation_id
           LEFT JOIN withdrawals wd ON wd.id = eo.resource_id
           LEFT JOIN banking_outbound_operations bo ON bo.external_operation_id = eo.id
           LEFT JOIN financial_commitment_destinations fcd ON fcd.commitment_id = fc.id
           LEFT JOIN customer_beneficiaries cb ON cb.id = fcd.beneficiary_id
           LEFT JOIN banking_operation_fee_bindings fb ON fb.external_operation_id = eo.id
           WHERE fa.customer_id = $1::uuid AND fa.principal_type = 'CUSTOMER'
           ORDER BY fc.created_at DESC, fc.id DESC`,
        [customerId],
      );
      for (const r of rows) {
        const rawStatus = String(r.status ?? 'PENDING');
        const mapped =
          rawStatus === 'RESERVED'
            ? 'PENDING'
            : rawStatus === 'SETTLED'
              ? 'COMPLETED'
              : rawStatus === 'RELEASED'
                ? 'REVERSED'
                : rawStatus;
        allRows.push({
          ...r,
          status: mapped,
          _rawStatus: rawStatus,
          reference: plainReference(r.reference ?? null),
        });
      }
    }
    if (shouldInclude('CASH_TO_CASH')) {
      let rows: Array<any>;
      if (canonicalPhones.length > 0) {
        rows = await this.dataSource.query(
          `SELECT t.id::text as id, 'CASH_TO_CASH'::text as type, t.status::text as status,
                  t.principal_minor::text as amount_minor, t.currency::text as currency,
                  t.created_at, t.claimed_at as completed_at, t.reference::text as reference,
                  CASE claim_audit.new_values->>'redemptionMethod'
                    WHEN 'AGENT_CASH' THEN 'Cash-to-Cash cash payout'
                    WHEN 'CUSTOMER_WALLET' THEN 'Cash-to-Cash Customer wallet credit'
                    ELSE null
                  END::text as narration,
                  null::text as source_wallet_id, null::text as destination_wallet_id,
                  t.beneficiary_phone::text as beneficiary_phone, null::text as external_reference,
                  null::text as channel, t.fee_minor::text as fee_minor, t.expires_at, t.claimed_at,
                  t.expired_at, t.claimant_customer_id::text as claimant_customer_id,
                  t.agent_id::text as agent_id,
                  COALESCE(claim_audit.new_values->>'redemptionMethod', 'CUSTOMER_WALLET') as redemption_method,
                  claim_audit.new_values->>'claimantAgentId' as claimant_agent_id,
                  null::text as failure_code
           FROM cash_to_cash_transfers t
           LEFT JOIN LATERAL (
             SELECT e.new_values FROM audit_events e
             WHERE e.entity_type='AGENT_CASH_TO_CASH_CLAIM'
               AND e.action='CASH_TO_CASH_CLAIMED'
               AND e.entity_id=t.claim_journal_id
             ORDER BY e.occurred_at DESC, e.id DESC LIMIT 1
           ) claim_audit ON TRUE
           WHERE t.claimant_customer_id=$1::uuid OR t.beneficiary_phone = ANY($2)
           ORDER BY t.created_at DESC, t.id DESC`,
          [customerId, canonicalPhones],
        );
      } else {
        rows = await this.dataSource.query(
          `SELECT t.id::text as id, 'CASH_TO_CASH'::text as type, t.status::text as status,
                  t.principal_minor::text as amount_minor, t.currency::text as currency,
                  t.created_at, t.claimed_at as completed_at, t.reference::text as reference,
                  CASE claim_audit.new_values->>'redemptionMethod'
                    WHEN 'AGENT_CASH' THEN 'Cash-to-Cash cash payout'
                    WHEN 'CUSTOMER_WALLET' THEN 'Cash-to-Cash Customer wallet credit'
                    ELSE null
                  END::text as narration,
                  null::text as source_wallet_id, null::text as destination_wallet_id,
                  t.beneficiary_phone::text as beneficiary_phone, null::text as external_reference,
                  null::text as channel, t.fee_minor::text as fee_minor, t.expires_at, t.claimed_at,
                  t.expired_at, t.claimant_customer_id::text as claimant_customer_id,
                  t.agent_id::text as agent_id,
                  COALESCE(claim_audit.new_values->>'redemptionMethod', 'CUSTOMER_WALLET') as redemption_method,
                  claim_audit.new_values->>'claimantAgentId' as claimant_agent_id,
                  null::text as failure_code
           FROM cash_to_cash_transfers t
           LEFT JOIN LATERAL (
             SELECT e.new_values FROM audit_events e
             WHERE e.entity_type='AGENT_CASH_TO_CASH_CLAIM'
               AND e.action='CASH_TO_CASH_CLAIMED'
               AND e.entity_id=t.claim_journal_id
             ORDER BY e.occurred_at DESC, e.id DESC LIMIT 1
           ) claim_audit ON TRUE
           WHERE t.claimant_customer_id=$1::uuid
           ORDER BY t.created_at DESC, t.id DESC`,
          [customerId],
        );
      }
      allRows.push(...rows);
    }
    if ((shouldInclude('CASH_IN') || shouldInclude('CASH_OUT')) && ledgerAccountIds.length > 0) {
      const services: string[] = [];
      if (shouldInclude('CASH_IN')) services.push('CASH_IN');
      if (shouldInclude('CASH_OUT')) services.push('CASH_OUT');
      const rows: Array<any> = await this.dataSource.query(
        `SELECT DISTINCT ON (lj.id) lj.id::text as id,
                (lj.metadata->>'canonicalService')::text as type,
                'COMPLETED'::text as status,
                ll.amount_minor::text as amount_minor,
                lj.currency::text as currency,
                lj.created_at as created_at,
                lj.created_at as completed_at,
                COALESCE((SELECT n.number FROM agent_payment_numbers n WHERE n.journal_id = lj.id), lj.reference)::text as reference,
                lj.description::text as narration,
                null::text as source_wallet_id,
                null::text as destination_wallet_id,
                null::text as beneficiary_phone,
                null::text as external_reference,
                null::text as channel,
                '0'::text as fee_minor,
                ll.direction::text as ledger_direction,
                lj.metadata as metadata
         FROM ledger_journals lj
         JOIN ledger_lines ll ON ll.journal_id = lj.id
         WHERE ll.ledger_account_id = ANY($1::uuid[])
           AND lj.metadata->>'canonicalService' = ANY($2)
         ORDER BY lj.id, lj.created_at DESC`,
        [ledgerAccountIds, services],
      );
      for (const r of rows) allRows.push(r);
    }

    // Global deterministic ordering: created_at DESC, id DESC
    allRows.sort((a, b) => {
      const aTime = new Date(a.created_at).getTime();
      const bTime = new Date(b.created_at).getTime();
      if (aTime !== bTime) return bTime - aTime;
      if (a.id < b.id) return 1;
      if (a.id > b.id) return -1;
      return 0;
    });

    // Counterparty batch for WALLET_TRANSFER (avoid N+1) — reuse A25 pattern.
    // Search needs recipient names before pagination, so resolve counterparties for the
    // customer's bounded history set rather than only the first page.
    const walletTransferRows = allRows.filter((r) => r.type === 'WALLET_TRANSFER');
    const walletMap = new Map<string, any>();
    const profileMap = new Map<string, any>();
    const contactMap = new Map<string, any>();
    const agentMap = new Map<string, any>();
    if (walletTransferRows.length > 0 && walletIds.length > 0) {
      const counterpartyWalletIds = [
        ...new Set(
          walletTransferRows
            .map((t) => {
              const isSource = walletIds.includes(t.source_wallet_id);
              const isDest = walletIds.includes(t.destination_wallet_id);
              if (isSource && !isDest) return t.destination_wallet_id;
              if (!isSource && isDest) return t.source_wallet_id;
              if (isSource && isDest) return t.destination_wallet_id;
              return null;
            })
            .filter((v): v is string => !!v),
        ),
      ];
      if (counterpartyWalletIds.length > 0) {
        const cpWallets: Array<any> = await this.dataSource.query(
          `SELECT id::text as id, customer_id::text as customer_id, currency::text as currency, owner_class, wallet_owner_class(customer_id) AS current_class FROM wallet_accounts WHERE id = ANY($1::uuid[])`,
          [counterpartyWalletIds],
        );
        for (const w of cpWallets) walletMap.set(w.id, w);
        const customerIds = [
          ...new Set(
            cpWallets
              .filter((w) => w.owner_class === 'CUSTOMER' && w.current_class === 'CUSTOMER')
              .map((w) => w.customer_id)
              .filter(Boolean),
          ),
        ] as string[];
        const agentIds = cpWallets
          .filter((w) => w.owner_class === 'AGENT' && w.current_class === 'AGENT')
          .map((w) => w.customer_id);
        if (agentIds.length > 0) {
          const agents: Array<any> = await this.dataSource.query(
            `SELECT a.id::text AS id, a.reference, r.receiving_number FROM agents a LEFT JOIN agent_receiving_numbers r ON r.agent_id=a.id AND r.deleted_at IS NULL AND r.status='ACTIVE' WHERE a.id=ANY($1::uuid[]) AND a.deleted_at IS NULL`,
            [agentIds],
          );
          for (const agent of agents) agentMap.set(agent.id, agent);
        }
        if (customerIds.length > 0) {
          const profiles: Array<any> = await this.dataSource.query(
            `SELECT customer_id::text as customer_id, display_name::text as display_name, is_active, deleted_at FROM customer_profiles WHERE customer_id = ANY($1::uuid[])`,
            [customerIds],
          );
          for (const p of profiles) {
            if (p.is_active && p.deleted_at === null) profileMap.set(p.customer_id, p);
          }
          const contacts: Array<any> = await this.dataSource.query(
            `SELECT customer_id::text as customer_id, type::text as type, value::text as value, normalized_value::text as normalized_value, is_primary FROM customer_contact_methods WHERE customer_id = ANY($1::uuid[]) AND type='PHONE' AND deleted_at IS NULL`,
            [customerIds],
          );
          // Prefer primary phone
          for (const c of contacts) {
            if (c.type !== 'PHONE') continue;
            const existing = contactMap.get(c.customer_id);
            if (!existing) contactMap.set(c.customer_id, c);
            else if (!existing.is_primary && c.is_primary) contactMap.set(c.customer_id, c);
          }
        }
      }
    }

    const projectedItems: UnifiedHistoryItem[] = allRows.map((r) => {
      let direction: string = 'UNKNOWN';
      let counterparty: Record<string, unknown> | null = null;
      const sourceWalletId: string | null = r.source_wallet_id ?? null;
      const destinationWalletId: string | null = r.destination_wallet_id ?? null;
      let failureCode: string | null = r.failure_code ?? null;
      let failureMessage: string | null = r.failure_message ?? null;

      if (r.type === 'WALLET_TRANSFER') {
        const isSource = walletIds.includes(r.source_wallet_id);
        const isDest = walletIds.includes(r.destination_wallet_id);
        if (isSource && !isDest) direction = 'SENT';
        else if (!isSource && isDest) direction = 'RECEIVED';
        else if (isSource && isDest) direction = 'INTERNAL';
        else direction = 'UNKNOWN';
        const counterpartyWalletId = (() => {
          if (isSource && !isDest) return r.destination_wallet_id;
          if (!isSource && isDest) return r.source_wallet_id;
          if (isSource && isDest) return r.destination_wallet_id;
          return null;
        })();
        const cpWallet = counterpartyWalletId
          ? (walletMap.get(counterpartyWalletId) ?? null)
          : null;
        const cpType =
          cpWallet?.owner_class === cpWallet?.current_class ? cpWallet?.owner_class : null;
        const cpCustomerId = cpType === 'CUSTOMER' ? cpWallet?.customer_id : null;
        const cpAgent = cpType === 'AGENT' ? agentMap.get(cpWallet?.customer_id) : null;
        const cpProfile = cpCustomerId ? (profileMap.get(cpCustomerId) ?? null) : null;
        const cpContact = cpCustomerId ? (contactMap.get(cpCustomerId) ?? null) : null;
        counterparty = counterpartyWalletId
          ? {
              walletId: counterpartyWalletId,
              ownerType: cpType === 'CUSTOMER' || cpType === 'AGENT' ? cpType : null,
              customerId: cpCustomerId,
              agentId: cpType === 'AGENT' ? (cpAgent?.id ?? null) : null,
              displayName: cpProfile?.display_name ?? cpAgent?.reference ?? null,
              receivingNumber:
                cpContact?.normalized_value ??
                cpContact?.value ??
                cpAgent?.receiving_number ??
                null,
            }
          : null;
        // failureCode already from transfer.failure_code
      } else if (r.type === 'FUNDING') {
        direction = 'CREDIT';
        counterparty = r.external_reference
          ? { type: 'FUNDING_SOURCE', reference: r.external_reference, channel: r.channel ?? null }
          : { type: 'FUNDING_SOURCE', channel: r.channel ?? null };
        if (r.status === 'REJECTED') {
          failureCode = r.failure_code ?? 'FUNDING_REJECTED';
          failureMessage = r.failure_message ?? null;
        } else {
          failureCode = null;
          failureMessage = null;
        }
      } else if (r.type === 'CASH_TO_CASH') {
        if (r.claimant_customer_id === customerId) {
          direction = 'RECEIVED';
          counterparty = {
            type: 'AGENT',
            agentId: r.redemption_method === 'AGENT_CASH' ? r.claimant_agent_id : r.agent_id,
            beneficiaryPhone: r.beneficiary_phone,
            redemptionMethod: r.redemption_method ?? 'CUSTOMER_WALLET',
          };
        } else if (phoneSet.has(r.beneficiary_phone)) {
          if (r.status === 'UNCLAIMED') direction = 'PENDING';
          else if (r.status === 'CLAIMED')
            direction = r.claimant_customer_id === customerId ? 'RECEIVED' : 'UNKNOWN';
          else if (r.status === 'EXPIRED') direction = 'EXPIRED';
          else direction = 'PENDING';
          counterparty = {
            type: 'AGENT',
            agentId: r.agent_id,
            beneficiaryPhone: r.beneficiary_phone,
          };
        } else {
          direction = 'UNKNOWN';
          counterparty = { beneficiaryPhone: r.beneficiary_phone, agentId: r.agent_id };
        }
        if (r.status === 'FAILED' || r.status === 'REJECTED') {
          failureCode = r.failure_code ?? failureCode;
        }
      } else if (r.type === 'EXTERNAL_BANK_TRANSFER') {
        direction = 'DEBIT';
        const last4 = r.destination_last4 ? String(r.destination_last4).slice(-4) : null;
        counterparty = {
          type: 'BANK_ACCOUNT',
          bankCode: r.bank_code ?? null,
          maskedAccountNumber: last4 ? `****${last4}` : null,
          displayName: r.narration ?? null,
          destinationInstitution: r.destination_institution ?? null,
          // Platform banking operation tracking reference (deterministic OP..., immutable) — the receipt/history trackable id
          operationReference: r.banking_operation_reference ?? null,
          platformReference: r.banking_operation_reference ?? null,
          // Provider-issued reference (e.g. Monnify transaction ref), only after provider confirms — never fabricated
          providerReference: r.provider_reference ?? r.banking_provider_reference ?? null,
          // Internal routing reference (a6-target:...) — never presented as provider-issued
          internalReference: r.internal_target_reference ?? null,
          externalOperationId: r.external_operation_id ?? null,
          bankingOperationReference: r.banking_operation_reference ?? null,
          bankingProviderReference: r.banking_provider_reference ?? r.provider_reference ?? null,
          principalMinor: r.principal_minor ?? r.amount_minor ?? '0',
          rawStatus: r._rawStatus ?? r.status,
        };
        if (r._rawStatus === 'RELEASED' || r.status === 'RELEASED' || r.status === 'REVERSED') {
          failureCode = 'REJECTION_COMPENSATED';
          failureMessage = 'Bank transfer rejected — funds returned';
        } else if (r._rawStatus === 'PENDING' || r.status === 'PENDING') {
          failureCode = null;
          failureMessage = null;
        }
      } else if (r.type === 'BANK_TO_WALLET') {
        direction = 'CREDIT';
        const account = String(r.receiving_account_number ?? '');
        counterparty = {
          type: 'BANK_ACCOUNT',
          provider: 'MONNIFY',
          accountNumberLast4: account.length >= 4 ? `****${account.slice(-4)}` : null,
          providerReference: r.provider_reference ?? null,
          businessReference: plainReference(r.reference ?? null),
        };
        failureCode = null;
        failureMessage = null;
      } else if (r.type === 'CASH_IN') {
        direction = 'CREDIT';
        counterparty = { type: 'AGENT' };
        failureCode = null;
        failureMessage = null;
      } else if (r.type === 'CASH_OUT') {
        direction = 'DEBIT';
        counterparty = { type: 'AGENT' };
        failureCode = null;
        failureMessage = null;
      }

      let completedAt: Date | null = r.completed_at ? new Date(r.completed_at) : null;
      if (r.type === 'CASH_TO_CASH') {
        if (r.status === 'EXPIRED' && r.expired_at) completedAt = new Date(r.expired_at);
        else if (r.status === 'CLAIMED' && r.claimed_at) completedAt = new Date(r.claimed_at);
      }
      if (r.type === 'FUNDING' && r.status === 'REJECTED' && r.rejected_at) {
        completedAt = new Date(r.rejected_at);
      } else if (r.type === 'FUNDING' && r.status === 'APPROVED' && r.approved_at) {
        completedAt = new Date(r.approved_at);
      }

      // Safe projection: hide PIN/OTP/hash/journalId/ledgerAccountId/internal workforce, expose feeMinor as 0 where V1 has no fee ledger
      return {
        id: String(r.id),
        type: String(r.type),
        status: String(r.status),
        amountMinor:
          r.type === 'EXTERNAL_BANK_TRANSFER' && r.principal_minor !== undefined
            ? String(r.principal_minor ?? r.amount_minor ?? '0')
            : ((r.amount_minor as string | number | bigint | null | undefined)?.toString() ?? '0'),
        currency: String(r.currency ?? 'NGN'),
        direction,
        createdAt: new Date(r.created_at),
        completedAt,
        reference: plainReference(r.reference ?? null),
        narration: r.narration ?? null,
        note: r.note ?? (r.type === 'WALLET_TRANSFER' ? (r.narration ?? null) : null),
        feeMinor:
          r.type === 'EXTERNAL_BANK_TRANSFER'
            ? ((r.fee_minor as string | number | bigint | null | undefined)?.toString() ?? '0')
            : r.type === 'WALLET_TRANSFER' && (direction === 'RECEIVED' || r.status !== 'COMPLETED')
              ? '0'
              : ((r.fee_minor as string | number | bigint | null | undefined)?.toString() ?? '0'),
        ...(r.type === 'WALLET_TRANSFER' || r.type === 'EXTERNAL_BANK_TRANSFER'
          ? {
              vatMinor:
                r.type === 'EXTERNAL_BANK_TRANSFER'
                  ? String(r.vat_minor ?? '0')
                  : direction === 'RECEIVED' || r.status !== 'COMPLETED'
                    ? '0'
                    : String(r.vat_minor ?? '0'),
              totalDebitMinor:
                r.type === 'EXTERNAL_BANK_TRANSFER'
                  ? (r.total_debit_minor ?? null)
                  : direction === 'RECEIVED'
                    ? null
                    : (r.total_debit_minor ?? null),
            }
          : {}),
        sourceWalletId,
        destinationWalletId,
        counterparty,
        failureCode,
        failureMessage,
      };
    });

    const items = projectedItems.filter((item) => {
      if (exactId && item.id !== exactId) return false;
      if (allowedStatuses && !allowedStatuses.has(item.status.toUpperCase())) return false;
      if (fromDate && item.createdAt.getTime() < fromDate.getTime()) return false;
      if (toDate && item.createdAt.getTime() > toDate.getTime()) return false;
      if (amountMinor !== null && BigInt(item.amountMinor) !== amountMinor) return false;
      if (search) {
        const haystack = [
          item.reference,
          item.narration,
          item.note,
          searchableCounterpartyText(item.counterparty),
        ]
          .filter((value): value is string => typeof value === 'string' && value.length > 0)
          .join(' ')
          .toLocaleLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });

    const total = items.length;
    const totalPages = total === 0 ? 0 : Math.ceil(total / normalizedLimit);
    const offset = (normalizedPage - 1) * normalizedLimit;
    const paginated = items.slice(offset, offset + normalizedLimit);

    return {
      items: paginated,
      pagination: {
        page: normalizedPage,
        limit: normalizedLimit,
        total,
        totalPages,
        hasNextPage: normalizedPage < totalPages,
      },
    };
  }

  /** Exact SELF-scoped lookup for the unified transaction detail/receipt route. */
  async getUnifiedItem(customerId: string, id: string): Promise<UnifiedHistoryItem | null> {
    const result = await this.listUnified({ customerId, id, page: 1, limit: 1 });
    return result.items[0] ?? null;
  }
}
