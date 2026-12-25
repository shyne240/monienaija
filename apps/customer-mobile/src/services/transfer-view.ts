/**
 * Shared adapter from the backend's unified transaction history projection
 * (`GET /customers/me/transactions`) to the `TransactionRow` component's
 * display contract. Kept as a single source of truth so Home and
 * Transactions screens never disagree on label/direction/status rendering.
 *
 * V1-CUSTOMER-07 — the unified endpoint merges five real transaction types
 * drawn from the authoritative double-entry ledger / transfers /
 * funding-requests / cash-to-cash tables:
 *   WALLET_TRANSFER  — Wallet → Wallet
 *   CASH_OUT         — Wallet → Cash Method 1 (agent pays cash out)
 *   CASH_IN          — Cash → Wallet (agent takes cash in)
 *   CASH_TO_CASH     — Cash → Cash (customer is the beneficiary/claimant)
 *   FUNDING          — wallet funding requests
 *
 * This module performs NO financial computation of its own — it is a pure
 * read-model view over values the backend already derived. It never
 * invents a status, direction, or amount; it only chooses how to label and
 * sign what the backend already returned.
 */

import type { BadgeStatus } from '../components/StatusBadge';

export type UnifiedTransactionType =
  'WALLET_TRANSFER' | 'FUNDING' | 'CASH_TO_CASH' | 'CASH_IN' | 'CASH_OUT';

export interface UnifiedCounterparty {
  type?: string;
  walletId?: string | null;
  customerId?: string | null;
  displayName?: string | null;
  receivingNumber?: string | null;
  agentId?: string | null;
  beneficiaryPhone?: string | null;
  reference?: string | null;
  channel?: string | null;
}

export interface TransferListItem {
  id: string;
  transferId?: string;
  type: UnifiedTransactionType | string;
  narration: string | null;
  note?: string | null;
  reference: string | null;
  amountMinor: string | number;
  currency: string;
  direction:
    | 'SENT'
    | 'RECEIVED'
    | 'INTERNAL'
    | 'UNKNOWN'
    | 'CREDIT'
    | 'DEBIT'
    | 'PENDING'
    | 'EXPIRED'
    | string;
  status: string;
  createdAt: string;
  completedAt?: string | null;
  counterparty?: UnifiedCounterparty | null;
  failureCode?: string | null;
  failureMessage?: string | null;
}

export type TransactionSign = 'IN' | 'OUT' | 'NEUTRAL';

export interface TransactionRowView {
  id: string;
  narration: string;
  reference: string;
  amountMinor: number;
  currency: string;
  sign: TransactionSign;
  status: BadgeStatus;
  createdAt: string;
  /**
   * ARENA 20 review finding — a definitive rejection (transfer FAILED/CANCELLED, funding
   * REJECTED) never posted a ledger movement, so the amount is an attempt, not a debit: the
   * row renders it unsigned and states "Nothing debited" explicitly.
   */
  nothingDebited: boolean;
}

/**
 * Human-readable default label when the backend narration is blank.
 * Never surfaces raw ledger codes, journal ids, or internal workforce
 * identity — counterparty names/phone numbers are only used when the
 * backend already decided it was safe to expose them.
 */
function defaultLabel(item: TransferListItem): string {
  const cp = item.counterparty;
  switch (item.type) {
    case 'WALLET_TRANSFER': {
      const name = cp?.displayName || cp?.receivingNumber;
      if (item.direction === 'SENT') return name ? `Sent to ${name}` : 'Wallet Transfer Sent';
      if (item.direction === 'RECEIVED')
        return name ? `Received from ${name}` : 'Wallet Transfer Received';
      if (item.direction === 'INTERNAL') return 'Wallet Transfer (Internal)';
      return 'Wallet Transfer';
    }
    case 'FUNDING': {
      if (item.status === 'REJECTED') return 'Wallet Funding (Rejected)';
      if (item.status === 'PENDING') return 'Wallet Funding (Pending)';
      return 'Wallet Funding';
    }
    case 'CASH_TO_CASH': {
      if (item.direction === 'RECEIVED') return 'Cash Transfer Received (Agent)';
      if (item.direction === 'PENDING') return 'Cash Transfer Awaiting Claim';
      if (item.direction === 'EXPIRED') return 'Cash Transfer Expired (Unclaimed)';
      return 'Cash Transfer';
    }
    case 'CASH_IN':
      return 'Cash Deposit via Agent';
    case 'CASH_OUT':
      return 'Cash Withdrawal via Agent';
    default:
      return 'Transaction';
  }
}

/**
 * Maps the backend's per-type status vocabulary onto the shared
 * `StatusBadge` vocabulary. Never maps a non-terminal or unsuccessful
 * state to SUCCESS.
 */
function resolveBadgeStatus(item: TransferListItem): BadgeStatus {
  switch (item.type) {
    case 'WALLET_TRANSFER':
      switch (item.status) {
        case 'COMPLETED':
          return 'SUCCESS';
        case 'FAILED':
          return 'FAILED';
        case 'CANCELLED':
          return 'CANCELLED';
        default:
          // PENDING / PROCESSING / PENDING_RECOVERY / UNKNOWN
          return 'PENDING';
      }
    case 'FUNDING':
      switch (item.status) {
        case 'APPROVED':
          return 'SUCCESS';
        case 'REJECTED':
          return 'FAILED';
        default:
          return 'PENDING';
      }
    case 'CASH_TO_CASH':
      switch (item.status) {
        case 'CLAIMED':
          return 'SUCCESS';
        case 'EXPIRED':
          return 'EXPIRED';
        default:
          // UNCLAIMED
          return 'PENDING';
      }
    case 'CASH_IN':
    case 'CASH_OUT':
      // Only ever surfaced from already-posted ledger journals, unless the
      // backend explicitly recorded a terminal failure for the row.
      if (item.status === 'FAILED' || item.status === 'REJECTED') return 'FAILED';
      if (item.status === 'CANCELLED') return 'CANCELLED';
      if (item.status === 'EXPIRED') return 'EXPIRED';
      if (item.status === 'REVERSED') return 'REVERSED';
      return 'SUCCESS';
    default:
      // Bank and other unified types share the terminal status vocabulary:
      // a FAILED bank transfer must never badge as "Pending".
      switch (item.status) {
        case 'COMPLETED':
        case 'APPROVED':
        case 'CLAIMED':
          return 'SUCCESS';
        case 'FAILED':
        case 'REJECTED':
          return 'FAILED';
        case 'CANCELLED':
          return 'CANCELLED';
        case 'EXPIRED':
          return 'EXPIRED';
        case 'REVERSED':
          return 'REVERSED';
        default:
          return 'PENDING';
      }
  }
}

/**
 * ARENA 20 review finding — true only for terminal rejections that posted no ledger movement:
 * a wallet transfer that FAILED/CANCELLED and a funding request that was REJECTED. Pending,
 * processing and recovery states are deliberately NOT included: their outcome is genuinely
 * unknown and must keep the existing direction display and recovery behaviour.
 */
export function isDefinitiveRejection(item: TransferListItem): boolean {
  if (item.type === 'WALLET_TRANSFER') {
    return item.status === 'FAILED' || item.status === 'CANCELLED';
  }
  if (item.type === 'FUNDING') {
    return item.status === 'REJECTED';
  }
  return false;
}

/**
 * Customer-facing copy for a recorded failure. Raw backend `failureMessage`/`failureCode`
 * values can carry internal identifiers (ledger account UUIDs, journal references, machine
 * codes) and are NEVER rendered to customers; the known insufficient-funds outcome is mapped
 * to plain wording and everything else falls back to a safe generic sentence. Diagnostic
 * detail stays in authorized diagnostics (server logs, the capture manifest), not the UI.
 */
export function customerFailureCopy(
  failureCode: string | null | undefined,
  failureMessage: string | null | undefined,
  definitiveRejection: boolean,
): string | null {
  if (!failureMessage && !failureCode) return null;
  if (failureCode === 'INSUFFICIENT_FUNDS') {
    return definitiveRejection
      ? 'The available balance was too low for this transfer. Nothing was debited.'
      : 'The available balance was too low for this transfer.';
  }
  return definitiveRejection
    ? 'This transfer did not go through. Nothing was debited. Keep this record for reference.'
    : 'This transfer did not go through. Keep this record for reference.';
}

/**
 * Resolves the correct debit/credit sign for display. A transaction only
 * gets a "+"/incoming or "-"/outgoing sign once money has actually moved
 * for THIS customer; anything still pending, rejected, or expired renders
 * neutral so it can never be mistaken for a completed credit or debit.
 */
function resolveSign(item: TransferListItem): TransactionSign {
  switch (item.type) {
    case 'WALLET_TRANSFER':
      // A definitive rejection moved nothing: render the attempted amount unsigned.
      if (isDefinitiveRejection(item)) return 'NEUTRAL';
      if (item.direction === 'SENT') return 'OUT';
      if (item.direction === 'RECEIVED') return 'IN';
      return 'NEUTRAL';
    case 'FUNDING':
      return item.status === 'APPROVED' ? 'IN' : 'NEUTRAL';
    case 'CASH_TO_CASH':
      return item.direction === 'RECEIVED' ? 'IN' : 'NEUTRAL';
    case 'CASH_IN':
      return 'IN';
    case 'CASH_OUT':
      return 'OUT';
    default:
      // Only sign bank/other rows once the backend recorded completion.
      if (!['COMPLETED', 'APPROVED', 'CLAIMED'].includes(item.status)) return 'NEUTRAL';
      if (item.direction === 'SENT' || item.direction === 'DEBIT') return 'OUT';
      if (item.direction === 'RECEIVED' || item.direction === 'CREDIT') return 'IN';
      return 'NEUTRAL';
  }
}

export function mapTransactionToRow(item: TransferListItem): TransactionRowView {
  return {
    id: item.id ?? item.transferId ?? '',
    // The sender's note is not a title; the title says who the money was with.
    narration: (item.narration !== item.note && item.narration?.trim()) || defaultLabel(item),
    reference: item.reference ?? '',
    amountMinor: Number(item.amountMinor),
    currency: item.currency,
    sign: resolveSign(item),
    status: resolveBadgeStatus(item),
    createdAt: item.createdAt,
    nothingDebited: isDefinitiveRejection(item),
  };
}

export type SupportTicketCategoryForTransaction =
  'TRANSFER' | 'FUNDING' | 'CASH_TO_CASH' | 'CASH_IN' | 'CASH_OUT' | 'OTHER';

export interface TransactionSupportContext {
  category: SupportTicketCategoryForTransaction;
  subject: string;
  description: string;
  relatedTransferId?: string;
  fundingRequestId?: string;
}

/**
 * V1-CUSTOMER-09 Part G — "reference this transaction without typing an
 * internal identifier". The backend's `SupportTicket` already has
 * `relatedTransferId`/`fundingRequestId` columns (no new backend fields are
 * added here); this maps the unified transaction-history row to that
 * existing model for the two types it directly covers (WALLET_TRANSFER →
 * relatedTransferId, FUNDING → fundingRequestId). CASH_TO_CASH, CASH_IN and
 * CASH_OUT don't have a matching structured column (they are not rows in
 * the `transfers` or `customer_funding_requests` tables), so for those the
 * human-readable reference/date/amount is embedded directly into the
 * prefilled, editable description instead of inventing a new backend field
 * for a single UI convenience.
 */
export function buildSupportContextForTransaction(
  item: TransferListItem,
): TransactionSupportContext {
  const row = mapTransactionToRow(item);
  const amountDisplay = (row.amountMinor / 100).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const dateDisplay = new Date(row.createdAt).toLocaleDateString('en-NG');
  const descriptionLines = [
    `I have a question about this transaction:`,
    `- Reference: ${row.reference || 'N/A'}`,
    `- Amount: NGN ${amountDisplay}`,
    `- Date: ${dateDisplay}`,
    '',
    'Details: ',
  ];
  const description = descriptionLines.join('\n');

  switch (item.type) {
    case 'WALLET_TRANSFER':
      return {
        category: 'TRANSFER',
        subject: `Issue with transfer ${row.reference}`.trim(),
        description,
        relatedTransferId: item.id || item.transferId || undefined,
      };
    case 'FUNDING':
      return {
        category: 'FUNDING',
        subject: `Issue with wallet funding ${row.reference}`.trim(),
        description,
        fundingRequestId: item.id || undefined,
      };
    case 'CASH_TO_CASH':
      return {
        category: 'CASH_TO_CASH',
        subject: `Issue with cash-to-cash transfer ${row.reference}`.trim(),
        description,
      };
    case 'CASH_IN':
      return {
        category: 'CASH_IN',
        subject: `Issue with cash deposit ${row.reference}`.trim(),
        description,
      };
    case 'CASH_OUT':
      return {
        category: 'CASH_OUT',
        subject: `Issue with cash withdrawal ${row.reference}`.trim(),
        description,
      };
    default:
      return {
        category: 'OTHER',
        subject: `Issue with transaction ${row.reference}`.trim(),
        description,
      };
  }
}

// Backward-compatible alias (pre V1-CUSTOMER-07 call sites referenced this name).
export const mapTransferToRow = mapTransactionToRow;
