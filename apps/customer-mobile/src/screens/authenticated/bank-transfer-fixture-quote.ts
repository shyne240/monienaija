/**
 * ARENA 20 — ISOLATED FIXTURE for the To Banks amount/review/PIN presentation.
 *
 * These values exist only so the approved presentation stages can be built and reviewed before
 * any bank execution is wired. They are NOT a live quote, NOT fee policy, and NOT provider data:
 * the review card renders `FIXTURE_QUOTE_LABEL` verbatim, and the confirm action stays disabled
 * until the recipient-identity and saving decisions are approved. Nothing here is ever sent to
 * the backend.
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
