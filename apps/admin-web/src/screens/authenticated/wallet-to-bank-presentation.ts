/**
 * Wallet to Bank investigation wording (Arena 3 / B11 usability slice).
 *
 * The Finance → History drawer used to lead with the business UUID, print the lifecycle code
 * (`RESERVED`) as the status, and hide the amount inside a definition list next to raw
 * investigation keys (`principalType`, `totalDebitMinor`, …). This module is the single place that
 * turns those machine values into operator language, so the screen cannot drift from the copy the
 * screenshots and the acceptance notes describe.
 *
 * Scope: Wallet to Bank only. Nothing here is used by the other History types, so their rendering,
 * their return links and their permissions are untouched.
 *
 * Deliberate limits:
 * - A state label is a statement about what the ledger recorded, never a claim that money moved.
 *   `RESERVED` says the funds are reserved and the bank transfer is awaiting confirmation; it does
 *   not say the transfer completed.
 * - `SETTLED` is unreachable from a deployed process in this tree (see
 *   `docs/transaction-history/B11-WALLET-TO-BANK-INVESTIGATION.md`). It has copy here only so the
 *   screen degrades to plain language if a settled record ever becomes readable.
 */

export interface WalletToBankStatusCopy {
  /** Short, human label for the recorded lifecycle state. */
  label: string;
  /** One plain-language sentence an operator can act on. */
  explanation: string;
}

const STATUS_COPY: Record<string, WalletToBankStatusCopy> = {
  RESERVED: {
    label: 'Reserved',
    explanation: 'Funds are reserved and the bank transfer is awaiting confirmation.',
  },
  SETTLED: {
    label: 'Settled',
    explanation: 'The ledger records this transfer as settled: the reservation became a posting.',
  },
  RELEASED: {
    label: 'Released',
    explanation: 'The reservation was released, so the funds are available in the wallet again.',
  },
};

/** `PENDING_RECOVERY` → `Pending recovery`, `someNewField` → `Some new field`; never empty. */
export function humaniseCode(value: string): string {
  const words = String(value ?? '')
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Not recorded';
}

/**
 * Plain-language status. Unknown codes degrade to a neutral sentence that names the recorded state
 * without asserting an outcome, so a new lifecycle state cannot produce a misleading claim.
 */
export function walletToBankStatusCopy(status: string): WalletToBankStatusCopy {
  const known = STATUS_COPY[String(status ?? '').toUpperCase()];
  if (known) return known;
  const label = humaniseCode(status);
  return {
    label,
    explanation: `The ledger records this transfer as ${label.toLowerCase()}. Open the journal to see what was posted.`,
  };
}

const DIGITS = /^-?\d+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What the operator actually paid for this transfer, in minor units, or `null` when no amount can be
 * stated truthfully.
 *
 * Precedence:
 * 1. `investigation.totalDebitMinor` — the fee binding's `customer_debit_minor`, i.e. the figure the
 *    customer was debited, including fee and tax when a fee was bound.
 * 2. `amount + fee` — the principal plus the fee the row carries.
 * 3. `amount` — the principal alone (a pending transfer with no fee bound yet).
 *
 * Anything that is not an integer string is refused rather than guessed; the drawer then simply
 * omits "Total debited".
 */
export function totalDebitedMinor(row: {
  amountMinor: string;
  feeMinor?: string | null;
  investigation?: Record<string, string | null> | null;
}): string | null {
  const reported = row.investigation?.totalDebitMinor;
  if (typeof reported === 'string' && DIGITS.test(reported)) return reported;
  if (typeof row.amountMinor !== 'string' || !DIGITS.test(row.amountMinor)) return null;
  const fee = typeof row.feeMinor === 'string' && DIGITS.test(row.feeMinor) ? BigInt(row.feeMinor) : 0n;
  return (BigInt(row.amountMinor) + fee).toString();
}

/**
 * Wallet to Bank rows publish `COALESCE(operation_reference, commitment.id)`. When no provider
 * operation exists yet the reference *is* the commitment UUID, which is not human-readable — but it
 * is still the exact string support and the "Exact reference" search use, so it stays visible.
 */
export function hasHumanReadableReference(reference: string): boolean {
  if (!reference) return false;
  return !UUID.test(reference);
}

const INVESTIGATION_LABELS: Record<string, string> = {
  principalType: 'Principal type',
  partyId: 'Party ID',
  walletId: 'Wallet ID',
  providerReference: 'Provider reference',
  providerState: 'Provider state',
  externalOperationId: 'External operation ID',
  totalDebitMinor: 'Customer debit (minor units)',
};

/**
 * The rows that belong behind "Technical details": raw identifiers, lifecycle codes and provider
 * plumbing. `Not recorded` is used for absent values so a blank can never be read as a zero.
 */
export function walletToBankTechnicalRows(row: {
  id: string;
  status: string;
  reference?: string;
  institutionId?: string;
  amountMinor?: string;
  feeMinor?: string | null;
  vatMinor?: string | null;
  investigation?: Record<string, string | null> | null;
}): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = [
    { label: 'Business transaction ID', value: row.id },
    { label: 'Lifecycle state code', value: row.status },
  ];
  if (row.reference) rows.push({ label: 'Reference as published', value: row.reference });
  if (row.amountMinor != null) rows.push({ label: 'Amount (minor units)', value: row.amountMinor });
  rows.push({ label: 'Fee (minor units)', value: row.feeMinor ?? 'Not recorded' });
  if (row.vatMinor != null) rows.push({ label: 'VAT (minor units)', value: row.vatMinor });
  rows.push({ label: 'Institution', value: row.institutionId || 'Unattributed (platform-wide)' });
  for (const [key, value] of Object.entries(row.investigation ?? {})) {
    if (value == null || value === '') continue;
    rows.push({ label: INVESTIGATION_LABELS[key] ?? humaniseCode(key), value });
  }
  return rows;
}
