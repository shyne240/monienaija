/**
 * Wallet statement — the wallet's own verified phone number.
 *
 * ## Why this module exists
 *
 * The statement used to identify a wallet by the last four characters of its UUID (`•••• F356`).
 * That is not a wallet number: it is an internal identifier wearing a mask, and a customer who rang
 * support with it would hand over a fragment of the platform's own primary key. What a statement
 * should print is the number the customer verified against this wallet.
 *
 * ## What counts as "the wallet's number"
 *
 *  - It must be a `PHONE` contact belonging to the **owner of that wallet**, reached by joining
 *    `customer_contact_methods` to `customer_wallets` on `customer_id`. A number from any other
 *    customer — a counterparty on a transfer, a director of a business, a next of kin — is not this
 *    wallet's number and must never appear.
 *  - It must carry a `verified_at` stamp. An unverified number is a claim typed by a clerk; printing
 *    it next to an account holder looks like an established fact, so it is excluded.
 *  - It must not have been soft-deleted.
 *  - When several numbers qualify, the primary one wins, then the most recently verified. The choice
 *    is made here, deterministically, rather than left to row order.
 *
 * Nothing else is inferred: a narration is never parsed for a number, and no number is ever
 * reconstructed from the wallet id. When no number qualifies the document says
 * {@link WALLET_NUMBER_UNAVAILABLE} — an explicit statement that the record does not have one.
 */

/** Printed in place of a number when the wallet owner has no verified phone. Verbatim, everywhere. */
export const WALLET_NUMBER_UNAVAILABLE = 'Wallet number unavailable.';

/** Label the preview and the document both use, so the two cannot word it differently. */
export const WALLET_NUMBER_LABEL = 'Wallet number';

/**
 * One candidate row as the database returns it.
 *
 * `verifiedAt` is the `verified_at` stamp; the caller filters to verified rows, and
 * {@link selectVerifiedWalletPhone} re-checks it so a future query change cannot quietly let an
 * unverified number through.
 */
export interface WalletPhoneCandidate {
  readonly value: string | null;
  readonly normalizedValue?: string | null;
  readonly isPrimary?: boolean | null;
  readonly verifiedAt?: string | Date | null;
}

/**
 * A full, printed number, or `null` when the record does not hold one.
 *
 * The stored `value` column is E.164 (`+2348031234567`) for every number the platform accepted, and
 * it is printed exactly as stored: the statement must show the number that was verified, not a
 * re-parse of it that could silently differ from the verified record.
 */
export function selectVerifiedWalletPhone(
  candidates: readonly WalletPhoneCandidate[],
): string | null {
  const verified = candidates.filter((candidate) => {
    const value = typeof candidate.value === 'string' ? candidate.value.trim() : '';
    if (!value) return false;
    if (!candidate.verifiedAt) return false;
    const stamp =
      candidate.verifiedAt instanceof Date ? candidate.verifiedAt : new Date(candidate.verifiedAt);
    if (!Number.isFinite(stamp.getTime())) return false;
    return isPrintablePhone(value);
  });
  if (verified.length === 0) return null;

  const rank = (candidate: WalletPhoneCandidate): number => {
    const stamp =
      candidate.verifiedAt instanceof Date
        ? candidate.verifiedAt
        : new Date(String(candidate.verifiedAt));
    return stamp.getTime();
  };
  const [chosen] = [...verified].sort((left, right) => {
    const primary = Number(Boolean(right.isPrimary)) - Number(Boolean(left.isPrimary));
    if (primary !== 0) return primary;
    return rank(right) - rank(left);
  });
  return chosen?.value ? chosen.value.trim() : null;
}

/**
 * Whether a stored value is a number that may be printed.
 *
 * The statement prints a full number, so a masked (`+234••••4567`), redacted or placeholder value is
 * not printable: it would look like a number while withholding the digits the customer needs.
 * International E.164 (`+` and 8–15 digits) and bare local digits of Nigerian mobile length both
 * qualify; anything containing a mask character does not.
 */
export function isPrintablePhone(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0) return false;
  if (/[•*]/.test(trimmed)) return false;
  if (!/^\+?\d{7,15}$/.test(trimmed)) return false;
  return true;
}

/**
 * The value printed beside the {@link WALLET_NUMBER_LABEL} label.
 *
 * The verified number itself, or {@link WALLET_NUMBER_UNAVAILABLE} when the record has none. Both
 * the preview and the document print this string, so a reader cannot be told two different things.
 */
export function walletNumberLabel(number: string | null): string {
  const printable = typeof number === 'string' && isPrintablePhone(number) ? number.trim() : null;
  return printable ?? WALLET_NUMBER_UNAVAILABLE;
}

/**
 * The label and the value as one line — `Wallet number +2348031234567`.
 *
 * Used where the two are drawn together (the PDF header and the identity block), so the wording and
 * spacing are decided once. The unavailable form is the bare {@link WALLET_NUMBER_UNAVAILABLE}
 * sentence, which already carries its own label: printing `Wallet number wallet number unavailable.`
 * would be exactly the kind of double-speak a document like this must not contain.
 */
export function walletNumberLine(number: string | null): string {
  const printable = typeof number === 'string' && isPrintablePhone(number) ? number.trim() : null;
  return printable ? `${WALLET_NUMBER_LABEL} ${printable}` : WALLET_NUMBER_UNAVAILABLE;
}
