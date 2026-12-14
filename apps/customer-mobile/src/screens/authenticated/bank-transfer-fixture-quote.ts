/**
 * ARENA 20 — ISOLATED FIXTURE for the To Banks amount/review/PIN presentation.
 *
 * SUPERSEDED (2026-12-14 owner authorization of bank execution): the To Banks review stage now
 * renders the server-authoritative `bank-transfer-preview` quote and Confirm submits through
 * the withdrawal-commitment endpoint. The constants below are retained only as the historical
 * record of the pre-approval presentation and are no longer rendered or sent anywhere.
 *
 * These values were never a live quote, never fee policy, and never provider data: the review
 * card rendered `FIXTURE_QUOTE_LABEL` verbatim, and the confirm action stayed disabled until
 * the recipient-identity and saving decisions were approved (they now are — implementation
 * scope only; production activation and live money remain unauthorized).
 */

export const FIXTURE_QUOTE_LABEL =
  'Fixture preview (isolated) — not a live bank quote; no bank quote is connected yet.';

/** Fixture fee/tax figures for the presentation only (minor units, NGN). */
export const FIXTURE_FEE_MINOR = '5000'; // ₦50.00
export const FIXTURE_VAT_MINOR = '375'; // ₦3.75

export const FIXTURE_CONFIRM_NOTE =
  'Bank execution stays disabled until the recipient-identity and saving decisions are approved.';

export function fixtureTotalMinor(amountMinor: string): string {
  const amount = BigInt(amountMinor || '0');
  return (amount + BigInt(FIXTURE_FEE_MINOR) + BigInt(FIXTURE_VAT_MINOR)).toString();
}
