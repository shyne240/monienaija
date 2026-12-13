/**
 * Operator-facing display of money, percentages and instants.
 *
 * The approved package requires three things of every amount on screen:
 *
 *   1. **Naira, not minor units.** `formatFinancialAmount` already converts kobo to ₦. This module
 *      adds the guard that keeps a *missing* amount from reaching it.
 *   2. **Exact amounts and effective times before confirmation.** See `formatExactAmount` and
 *      `formatInstant` below; both refuse to round.
 *   3. **Unconfigured is not zero.** This is the important one. `0` is what most code paths in
 *      this repository would render for a null amount, and an operator reading "₦0.00" concludes
 *      the funding is free rather than that nobody has configured a fee. `formatAmountOrUnavailable`
 *      returns a distinct sentinel for "no value" instead, and `<Amount>` renders a visible
 *      "Not configured" rather than a dash, because a dash is still read as a number.
 *
 * Nothing here invents a value, a rate or a rounding rule. Where a value is absent, the caller
 * gets the absence back.
 */

import { formatFinancialAmount } from './financial-display';

/** Naira has 100 minor units. Only used to convert for display, never to do arithmetic. */
const NGN_MINOR_PER_MAJOR = 100n;

export interface DisplayAmount {
  /** The rendered string, or null when there is nothing to render. */
  text: string | null;
  /** Machine-readable state so callers can branch without string matching. */
  state: 'value' | 'unconfigured' | 'invalid';
}

/**
 * Classify and render an amount held as an integer string in the currency's minor unit.
 *
 * `undefined`, `null` and `''` are *unconfigured* — a value that does not exist yet.
 * A non-integer string is *invalid* — a value that exists but cannot be trusted. These are kept
 * distinct because an invalid value is a data-integrity signal, whereas an unconfigured one is
 * simply an unfinished setup.
 */
export function describeAmount(
  minorUnits: string | number | null | undefined,
  currency: string | null | undefined,
): DisplayAmount {
  if (minorUnits === null || minorUnits === undefined || minorUnits === '') {
    return { text: null, state: 'unconfigured' };
  }
  const raw = typeof minorUnits === 'number' ? String(minorUnits) : minorUnits.trim();
  if (!/^-?\d+$/.test(raw)) return { text: null, state: 'invalid' };
  if (!currency) return { text: null, state: 'unconfigured' };
  return { text: formatFinancialAmount(raw, currency), state: 'value' };
}

/**
 * Exact amount with an explicit currency code, for confirmation steps and receipts.
 *
 * The design requires the exact amount be shown before an operator commits to a write. This
 * returns the same string `formatFinancialAmount` produces — no rounding, no compaction, no
 * "≈" — so a checker approving ₦50,000.00 sees those digits and not ₦50k.
 */
export function formatExactAmount(
  minorUnits: string | number,
  currency: string,
): string {
  const raw = typeof minorUnits === 'number' ? String(minorUnits) : minorUnits.trim();
  if (!/^-?\d+$/.test(raw)) {
    // Returning the raw text is deliberate: an unparseable amount must be visible, not hidden.
    return `${currency} ${raw}`;
  }
  return formatFinancialAmount(raw, currency);
}

/**
 * An authoritative instant rendered with an explicitly labelled zone.
 *
 * The package requires "naira, percentages and explicitly labelled timezones". A bare
 * `14:32` invites the reader to assume their own zone, and in a funding or reversal approval the
 * difference between Lagos and UTC is material. So the zone label is always appended.
 *
 * `Africa/Lagos` is the platform's operating zone and the default; `UTC` is offered because the
 * commercial-schedule editors already work in it. No other zone is guessed.
 */
export function formatInstant(
  iso: string | null | undefined,
  zone: 'Africa/Lagos' | 'UTC' = 'Africa/Lagos',
): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(ms);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const label = zone === 'UTC' ? 'UTC' : 'Africa/Lagos';
  return `${get('day')} ${get('month')} ${get('year')}, ${get('hour')}:${get('minute')}:${get('second')} ${label}`;
}

/**
 * Convert an operator-entered naira string to minor units.
 *
 * Deliberately strict: it rejects anything that is not a plain, non-negative decimal with at most
 * two fractional digits. `parseFloat` would silently accept `1,000`, `1e3` and `1.005`; each of
 * those would reach a financial payload as a different number than the operator typed.
 */
export function nairaInputToMinor(input: string): { minorUnits: string } | { error: string } {
  const text = input.trim().replace(/,/g, '');
  if (text === '') return { error: 'Enter an amount.' };
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    return { error: 'Enter a naira amount with at most two decimal places, for example 50000.00.' };
  }
  const [whole, fraction = ''] = text.split('.');
  const minor = BigInt(whole) * NGN_MINOR_PER_MAJOR + BigInt(fraction.padEnd(2, '0'));
  return { minorUnits: minor.toString() };
}

/**
 * A percentage from basis points.
 *
 * The commercial registries store basis points; the package requires the operator sees a
 * percentage. `250` bp is `2.50%` and is rendered with both decimals so a 2.5% and a 2.50% rule
 * cannot be confused by trailing-zero stripping.
 */
export function formatBasisPoints(basisPoints: string | number | null | undefined): string | null {
  if (basisPoints === null || basisPoints === undefined || basisPoints === '') return null;
  const raw = typeof basisPoints === 'number' ? String(basisPoints) : basisPoints.trim();
  if (!/^-?\d+$/.test(raw)) return null;
  const value = BigInt(raw);
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const whole = absolute / 100n;
  const fraction = String(absolute % 100n).padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}%`;
}
