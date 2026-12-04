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
 * ## The source contract, traced through the platform
 *
 * | Step | What the platform actually does | Where |
 * | ---- | ------------------------------- | ----- |
 * | Wallet creation | writes `wallet_accounts(id, customer_id, currency, status, ledger_account_id)` — **no phone column exists**; a customer wallet is gated on financial eligibility first | `wallet/wallet.service.ts` `createWalletInTransaction`, `kyc-verification/customer-financial-eligibility.service.ts` |
 * | The unused alternative | `customer_wallets` has a UUID FK to `customers`, but nothing in the product inserts into it, so it cannot be a source | `migrations/1785753600011-CreateCustomerWalletProvisioning.ts`, no writer in `src/` |
 * | Wallet → owner | `wallet_accounts.customer_id` (text) = `customers.id::text`; the same association `RecipientResolutionService` walks phone → customer → wallet in reverse | `wallet-statement.service.ts#loadVerifiedWalletNumber`, `agent/recipient-resolution.service.ts` |
 * | Owner → number | `customer_contact_methods` where `type='PHONE'`, `verified_at IS NOT NULL`, `deleted_at IS NULL` | this module, `wallet-statement.service.ts` |
 * | Which of several | the verified **primary** one, and nothing else. This is the platform's identification rule, not a preference | `kyc-verification/customer-financial-eligibility.service.ts`, `agent/cash-to-cash-claim-authorization.ts`, `customer-recovery/customer-credential-recovery.service.ts`, `customer-onboarding/customer-activation-readiness.service.ts` |
 * | The delivery rule, deliberately not copied | a customer's SMS destination falls back to a non-primary verified number (`ORDER BY is_primary DESC, verified_at DESC, created_at ASC LIMIT 1`) | `notification/notification-channel-resolver.service.ts` |
 * | Printed field | `value` (E.164, e.g. `+2348031234567`), printed verbatim; `normalized_value` is the canonical 10-digit form used for matching, not for display | `customer/customer.service.ts#normalizeContact` |
 *
 * The primary is the number the platform *identifies* the customer by: financial eligibility requires
 * exactly one verified primary phone, and a wallet cannot be created for a customer without it. So for
 * every wallet that exists, "the verified primary" is necessarily well defined, and the statement
 * prints the number the platform itself would use to identify that wallet — not merely a number that
 * could reach the customer. That is why the delivery rule's fallback to a secondary verified number is
 * deliberately *not* copied: after a contact change the platform nulls `verified_at` on the changed
 * row, and a statement that fell back would then print a number the platform would not identify the
 * customer by. Saying "unavailable" is the honest answer there.
 *
 * Nothing is snapshotted onto the wallet and nothing is cached: the contact rows are re-read in the
 * request that renders the preview or the PDF. A verified contact change therefore appears on the next
 * document, and a change that invalidates verification makes the number unavailable rather than
 * leaving a stale one on the page.
 *
 * Nothing else is inferred either: a narration is never parsed for a number, and no number is ever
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
  /** Row creation instant; the final tiebreak, identical to the platform's delivery ordering. */
  readonly createdAt?: string | Date | null;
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
  /*
   * `isPrimary` is not a tiebreak here, it is the rule: the platform identifies a customer by the one
   * verified primary phone the eligibility gate requires. A verified secondary number can reach the
   * customer by SMS, but it is not the number the platform identifies them by, so it is not printed.
   */
  const verified = candidates.filter((candidate) => {
    if (candidate.isPrimary !== true) return false;
    const value = typeof candidate.value === 'string' ? candidate.value.trim() : '';
    if (!value) return false;
    if (!candidate.verifiedAt) return false;
    const stamp =
      candidate.verifiedAt instanceof Date ? candidate.verifiedAt : new Date(candidate.verifiedAt);
    if (!Number.isFinite(stamp.getTime())) return false;
    return isPrintablePhone(value);
  });
  if (verified.length === 0) return null;

  const instant = (value: string | Date | null | undefined): number => {
    if (!value) return Number.POSITIVE_INFINITY;
    const stamp = value instanceof Date ? value : new Date(String(value));
    return Number.isFinite(stamp.getTime()) ? stamp.getTime() : Number.POSITIVE_INFINITY;
  };
  /*
   * Only primaries reach this point, so the ordering decides between data that should not exist (two
   * primaries for one customer) rather than between ordinary rows. It still matters that it is
   * deterministic: most recent verification wins, then the oldest row — the same secondary keys the
   * platform's own selector uses, so a malformed record cannot make the printed number depend on
   * physical row order.
   */
  const [chosen] = [...verified].sort((left, right) => {
    const primary = Number(Boolean(right.isPrimary)) - Number(Boolean(left.isPrimary));
    if (primary !== 0) return primary;
    const newest = instant(right.verifiedAt) - instant(left.verifiedAt);
    if (newest !== 0) return newest;
    return instant(left.createdAt) - instant(right.createdAt);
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
