/**
 * Arena 15 — reward rule operator form values.
 *
 * The stored contract is unchanged: a percentage is stored as integer BASIS POINTS and every amount
 * as an integer MINOR-UNIT string. Operators, however, think in percent and in the selected
 * currency, so this module owns the exact text conversions in both directions and nothing else.
 *
 * Rules:
 *  - Conversion is textual (the helpers in utils/fee-operator-values move the decimal point in
 *    digit strings), never floating point, so a saved rule re-opens with the same stored integer.
 *  - A blank field stays blank (undefined on the wire), never zero.
 *  - Display trims trailing zeros for percentages ("0.50" → "0.5") but keeps two places for money
 *    ("200.00"), because money reads wrong without them.
 */

import {
  bpsToPercentInput,
  integerInput,
  minorToNairaInput,
  nairaToMinor,
  percentToBps,
} from '../../utils/fee-operator-values';
import {
  buildAuthoringPayload,
  buildModifyPayload,
  type AuthoringFieldSpec,
} from './commercial-authoring-contract';

/** Amount fields the operator types in the selected currency. */
export const REWARD_AMOUNT_KEYS = [
  'flatRewardMinor',
  'minimumRewardMinor',
  'maximumRewardMinor',
] as const;

export const REWARD_PERCENT_KEY = 'percentageBps';

/** Two decimal places at most, digits only — the shape every money input here accepts. */
const DECIMAL_PATTERN = '\\d{1,16}(\\.\\d{1,2})?';
const PERCENT_PATTERN = '\\d{1,3}(\\.\\d{1,2})?';

const trimmedPercent = (twoPlaces: string): string =>
  twoPlaces.includes('.') ? twoPlaces.replace(/0+$/, '').replace(/\.$/, '') : twoPlaces;

/** Stored basis points → the text an operator reads ("0.5%", "5%", "12.34%"). */
export function percentText(bps: unknown): string | null {
  if (bps === null || bps === undefined || bps === '') return null;
  try {
    const text = trimmedPercent(bpsToPercentInput(typeof bps === 'number' ? bps : String(bps)));
    return `${text}%`;
  } catch {
    return null;
  }
}

/** Stored minor units → the amount an operator reads in its currency. */
export function amountText(minor: unknown, currency: unknown): string | null {
  if (minor === null || minor === undefined || minor === '') return null;
  const code = typeof currency === 'string' && currency ? currency.toUpperCase() : 'NGN';
  try {
    const amount = minorToNairaInput(typeof minor === 'number' ? minor : String(minor));
    return code === 'NGN' ? `₦${amount}` : `${amount} ${code}`;
  } catch {
    return null;
  }
}

/** Product label used everywhere one product is shown: "Wallet Transfer (WALLET_TRANSFER)". */
export function productText(
  code: unknown,
  name?: string | null,
): { label: string; legacy: boolean } | null {
  if (typeof code !== 'string' || !code.trim()) return null;
  const trimmed = code.trim().toUpperCase();
  if (typeof name === 'string' && name.trim())
    return { label: `${name.trim()} (${trimmed})`, legacy: false };
  return { label: trimmed, legacy: true };
}

/**
 * Stored record → editable draft. Percentages become percent text and amounts become currency
 * amounts; every other field is passed through untouched.
 */
export function rewardDraft(record?: Record<string, unknown> | null): Record<string, unknown> {
  if (!record) return { currency: 'NGN', isActive: true };
  const draft: Record<string, unknown> = { ...record };
  if (record[REWARD_PERCENT_KEY] !== null && record[REWARD_PERCENT_KEY] !== undefined) {
    try {
      draft[REWARD_PERCENT_KEY] = trimmedPercent(
        bpsToPercentInput(record[REWARD_PERCENT_KEY] as number),
      );
    } catch {
      draft[REWARD_PERCENT_KEY] = '';
    }
  }
  for (const key of REWARD_AMOUNT_KEYS) {
    const stored = record[key];
    if (stored === null || stored === undefined) continue;
    try {
      draft[key] = minorToNairaInput(stored as string | number);
    } catch {
      draft[key] = '';
    }
  }
  return draft;
}

/**
 * Editable draft → wire values. Percent text becomes integer basis points, currency amounts become
 * integer minor-unit strings. Anything unparsable throws with an operator-facing message, so a
 * malformed amount is refused locally instead of being sent as a rounded number.
 */
export function rewardWire(values: Record<string, unknown>): Record<string, unknown> {
  const wire: Record<string, unknown> = { ...values };
  const percent = values[REWARD_PERCENT_KEY];
  if (typeof percent === 'string') {
    wire[REWARD_PERCENT_KEY] = percentToBps(percent);
  } else if (typeof percent === 'number') {
    wire[REWARD_PERCENT_KEY] = integerInput(percent) === '' ? undefined : percent;
  }
  for (const key of REWARD_AMOUNT_KEYS) {
    const value = values[key];
    if (typeof value === 'string') wire[key] = nairaToMinor(value);
  }
  return wire;
}

/**
 * Per-field presentation for the authoring drawer. Labels name the unit the operator actually
 * types; the maximum is named for what it caps (one reward), not for the campaign.
 */
export function rewardField(
  spec: AuthoringFieldSpec,
  values: Record<string, unknown>,
): AuthoringFieldSpec {
  const currency =
    typeof values.currency === 'string' && values.currency.trim()
      ? values.currency.trim().toUpperCase()
      : 'NGN';
  switch (spec.key) {
    case 'productCode':
      return {
        ...spec,
        label: 'Product',
        hint: 'Choose an active catalogue product by name. A reward rule can only target a product that can run today.',
      };
    case REWARD_PERCENT_KEY:
      return {
        ...spec,
        type: 'text',
        label: 'Percentage (%)',
        pattern: PERCENT_PATTERN,
        hint: 'Enter a percentage (for example 0.5). Stored exactly as basis points.',
      };
    case 'flatRewardMinor':
      return { ...spec, label: `Flat reward (${currency})`, pattern: DECIMAL_PATTERN };
    case 'minimumRewardMinor':
      return { ...spec, label: `Minimum per reward (${currency})`, pattern: DECIMAL_PATTERN };
    case 'maximumRewardMinor':
      return { ...spec, label: `Maximum per reward (${currency})`, pattern: DECIMAL_PATTERN };
    default:
      return spec;
  }
}

/** Human-readable cap used where the rule is read back (receipt, queue, saved rule). */
export const MAXIMUM_LABEL = 'Maximum per reward';

/**
 * The reviewed reward proposal.
 *
 * Rewards are typed in operator units but the governed payload is the stored contract, so the
 * review step must be built from the SAME reward contract as the unreviewed submit (the fee review
 * builder drops every reward-specific field). Returns the payload the API receives, which is also
 * exactly what the drawer reads back to the preparer.
 */
export function reviewReward(
  draft: Record<string, unknown>,
  record?: Record<string, unknown> | null,
  version?: number | null,
): Record<string, unknown> {
  const wire = rewardWire(draft);
  if (!wire.productCode || !wire.currency || !wire.effectiveFrom)
    throw new Error('Choose a product, currency and effective start.');
  const body = record
    ? buildModifyPayload('rewards', wire, (version ?? record.version) as number)
    : buildAuthoringPayload('rewards', wire);
  const minimum = body.minimumRewardMinor;
  const maximum = body.maximumRewardMinor;
  if (
    typeof minimum === 'string' &&
    typeof maximum === 'string' &&
    BigInt(minimum) > BigInt(maximum)
  )
    throw new Error('Minimum per reward must not exceed the maximum per reward.');
  return body;
}
