import type { TransactionDetail } from './customer-account';
import { formatDateTime, formatMinor, statusLabel, transactionTypeLabel } from './presentation';

export interface ReceiptLine {
  label: string;
  value: string;
  strong?: boolean;
}

export interface TransactionWording {
  /** Whether money came in, went out, or is not known to have moved either way. */
  direction: 'IN' | 'OUT' | 'UNKNOWN';
  /** Small line above the name, for example "Transfer to". Empty when there is no name. */
  lead: string;
  title: string;
  amountLabel: string;
}

const REFUSED = new Set(['FAILED', 'CANCELLED', 'EXPIRED', 'REJECTED']);
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

export function maskNumber(value: unknown): string | null {
  const digits = text(value)?.replace(/\D/g, '') ?? '';
  return digits ? `•••• ${digits.slice(-4)}` : null;
}

/** One place that decides how a transaction is described, so money in never reads as money out. */
export function describeTransaction(
  type: string | null | undefined,
  direction: string | null | undefined,
  name: string | null | undefined,
  status: string | null | undefined,
): TransactionWording {
  const moved =
    direction === 'RECEIVED' || direction === 'CREDIT' || type === 'FUNDING' || type === 'CASH_IN'
      ? 'IN'
      : direction === 'SENT' ||
          direction === 'DEBIT' ||
          type === 'EXTERNAL_BANK_TRANSFER' ||
          type === 'WALLET_TRANSFER'
        ? 'OUT'
        : 'UNKNOWN';
  const amountLabel = REFUSED.has((status ?? '').toUpperCase())
    ? 'Attempted amount'
    : moved === 'IN'
      ? 'Amount received'
      : moved === 'OUT'
        ? 'Amount sent'
        : 'Amount';
  const isTransfer = type === 'WALLET_TRANSFER' || type === 'EXTERNAL_BANK_TRANSFER';
  if (isTransfer && name)
    return {
      direction: moved,
      lead: moved === 'IN' ? 'Received from' : 'Transfer to',
      title: name,
      amountLabel,
    };
  const title =
    type === 'FUNDING'
      ? 'Wallet funding'
      : type === 'WALLET_TRANSFER'
        ? 'Wallet transfer'
        : transactionTypeLabel(type);
  return { direction: moved, lead: '', title, amountLabel };
}

/** Lets a long unbroken reference wrap inside the card. For display only, never for copying. */
export const breakable = (value: string) => value.replace(/[^\s-]{12}(?=[^\s])/g, '$&\u200b');

const party = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join('\n');

/**
 * Every fact the receipt states, in order. Rows with nothing recorded are left out rather than
 * filled with a guess, and account numbers are always masked.
 */
export function receiptLines(
  detail: TransactionDetail,
  owner: { name: string | null; number: string | null },
  bankName: (code: string | null | undefined) => string,
): ReceiptLine[] {
  const other = (detail.counterparty ?? {}) as Record<string, unknown>;
  const name = text(other.displayName);
  const wording = describeTransaction(detail.type, detail.direction, name, detail.status);
  const refused = wording.amountLabel === 'Attempted amount';
  const me = party(owner.name, 'MonieNaija', maskNumber(owner.number));
  const bankCode = text(other.bankCode);
  const them =
    detail.type === 'EXTERNAL_BANK_TRANSFER'
      ? party(
          name,
          bankCode ? bankName(bankCode) : null,
          maskNumber(other.maskedAccountNumber ?? other.accountNumberLast4),
        )
      : detail.type === 'WALLET_TRANSFER'
        ? party(name, 'MonieNaija', maskNumber(other.receivingNumber ?? other.beneficiaryPhone))
        : detail.type === 'BANK_TO_WALLET'
          ? party(name, 'Bank transfer', maskNumber(other.accountNumberLast4))
          : null;
  const lines: ReceiptLine[] = [
    { label: wording.amountLabel, value: formatMinor(detail.amountMinor), strong: true },
  ];
  if (wording.direction === 'OUT' && !refused) {
    const fee = Number(detail.feeMinor ?? 0) || 0;
    const vat = Number(detail.vatMinor ?? 0) || 0;
    if (text(detail.feeMinor)) lines.push({ label: 'Fee', value: formatMinor(fee) });
    if (vat > 0) lines.push({ label: 'VAT', value: formatMinor(vat) });
    if (text(detail.totalDebitMinor) || text(detail.feeMinor))
      lines.push({
        label: 'Total',
        value: formatMinor(
          text(detail.totalDebitMinor) ?? (Number(detail.amountMinor) || 0) + fee + vat,
        ),
        strong: true,
      });
  }
  lines.push({ label: 'Status', value: statusLabel(detail.status) });
  if (transactionTypeLabel(detail.type) !== wording.title)
    lines.push({ label: 'Transaction type', value: transactionTypeLabel(detail.type) });
  const from = wording.direction === 'IN' ? them : me;
  const to = wording.direction === 'IN' ? me : them;
  if (wording.direction !== 'UNKNOWN') {
    if (from) lines.push({ label: 'From', value: from });
    if (to) lines.push({ label: 'To', value: to });
  }
  const note = text(detail.note);
  if (note) lines.push({ label: 'Note', value: note });
  const narration = text(detail.narration);
  if (narration && narration !== note && narration !== name && narration !== wording.title)
    lines.push({ label: 'Description', value: narration });
  lines.push({ label: 'Date', value: formatDateTime(detail.createdAt) });
  if (
    detail.completedAt &&
    !refused &&
    formatDateTime(detail.completedAt) !== formatDateTime(detail.createdAt)
  )
    lines.push({ label: 'Completed', value: formatDateTime(detail.completedAt) });
  const bankReference = text(other.providerReference);
  // Ours is always on the receipt; the bank's is added only when it is a different number.
  if (bankReference && !(detail.reference && bankReference.includes(detail.reference)))
    lines.push({ label: 'Bank reference', value: bankReference });
  return lines;
}
