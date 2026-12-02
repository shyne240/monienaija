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
 * A fee that is absent, and a fee that is explicitly zero, are different facts.
 *
 * `feeMinor === null` means the row carries no fee — the debit is not established from it. `'0'`
 * means a priced binding recorded that no service fee applied. Collapsing the two is how a missing
 * charge silently becomes "free", so they stay separate all the way to the screen.
 */
export type WalletToBankFee = { state: 'MISSING' } | { state: 'RECORDED'; minor: string };

export interface WalletToBankAmount {
  /** What the headline figure is: a substantiated debit, or only the transfer principal. */
  kind: 'TOTAL_DEBITED' | 'TRANSFER_AMOUNT';
  /** Headline label, exactly as the drawer prints it. */
  label: 'Total debited' | 'Transfer amount';
  /** Headline figure in minor units, or `null` when no integer can be stated truthfully. */
  minor: string | null;
  /** The principal (beneficiary amount) the row publishes, when it is an integer. */
  transferAmountMinor: string | null;
  /** `debit - transferAmount`: the fees and tax the debit includes, when both are integers. */
  chargesMinor: string | null;
  fee: WalletToBankFee;
  /** One plain-language line for the drawer, or `null` when the headline speaks for itself. */
  note: string | null;
}

function integerOrNull(value: unknown): string | null {
  return typeof value === 'string' && DIGITS.test(value) ? value : null;
}

/**
 * What the drawer may claim about money, and what it must not.
 *
 * "Total debited" is used **only** when the records substantiate the debit:
 * `investigation.totalDebitMinor`, which History projects from the fee binding's
 * `customer_debit_minor` — the amount the customer actually paid, tax and service fee included.
 *
 * With no binding there is no authoritative debit, and the principal is **not** a debit: it is the
 * transfer amount. This function therefore never adds a principal to a fee and calls the sum a
 * total; a missing fee is reported as missing rather than treated as zero, and an explicit `'0'`
 * is reported as a recorded zero.
 */
export function walletToBankAmount(row: {
  amountMinor: string;
  feeMinor?: string | null;
  vatMinor?: string | null;
  investigation?: Record<string, string | null> | null;
}): WalletToBankAmount {
  const principal = integerOrNull(row.amountMinor);
  const feeMinor = integerOrNull(row.feeMinor);
  const fee: WalletToBankFee =
    feeMinor === null ? { state: 'MISSING' } : { state: 'RECORDED', minor: feeMinor };
  const debit = integerOrNull(row.investigation?.totalDebitMinor);

  if (debit !== null) {
    const charges =
      principal !== null && BigInt(debit) >= BigInt(principal)
        ? (BigInt(debit) - BigInt(principal)).toString()
        : null;
    return {
      kind: 'TOTAL_DEBITED',
      label: 'Total debited',
      minor: debit,
      transferAmountMinor: principal,
      chargesMinor: charges,
      fee,
      note: null,
    };
  }

  return {
    kind: 'TRANSFER_AMOUNT',
    label: 'Transfer amount',
    minor: principal,
    transferAmountMinor: principal,
    chargesMinor: null,
    fee,
    note:
      fee.state === 'MISSING'
        ? 'No fee, tax or debit is recorded for this transfer, so the amount the customer was debited is not established. This is the transfer amount only.'
        : 'A fee is recorded for this transfer, but no authoritative debit is, so the amount the customer was debited is not established. This is the transfer amount only.',
  };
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
  if (row.amountMinor != null) {
    rows.push({ label: 'Transfer amount (minor units)', value: row.amountMinor });
  }
  // An absent fee and a zero fee read differently on purpose: `0` is a recorded price, `Not
  // recorded` is the absence of one.
  rows.push({ label: 'Service fee (minor units)', value: row.feeMinor ?? 'Not recorded' });
  rows.push({ label: 'Tax (minor units)', value: row.vatMinor ?? 'Not recorded' });
  rows.push({ label: 'Institution', value: row.institutionId || 'Unattributed (platform-wide)' });
  for (const [key, value] of Object.entries(row.investigation ?? {})) {
    if (value == null || value === '') continue;
    rows.push({ label: INVESTIGATION_LABELS[key] ?? humaniseCode(key), value });
  }
  return rows;
}
