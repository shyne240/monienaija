import {
  buildAuthoringPayload,
  buildModifyPayload,
  IMMUTABLE_ON_MODIFY,
  type AuthoringFieldSpec,
} from './commercial-authoring-contract';
import {
  integerInput,
  minorToNairaInput,
  nairaToMinor,
  bpsToPercentInput,
  percentToBps,
} from '../../utils/fee-operator-values';

import { instantToFeeWallTime } from '../../utils/fee-operator-time';

export type FeeValues = Record<string, unknown>;
const amountLabels: Record<string, string> = {
  flatFeeMinor: 'Flat fee',
  minimumFeeMinor: 'Minimum fee',
  maximumFeeMinor: 'Maximum fee',
};
const rateLabels: Record<string, string> = { percentageBps: 'Fee rate', vatBps: 'VAT' };
const isNGN = (row: FeeValues) => row.currency === 'NGN';
const asInteger = (value: unknown) => {
  if (value == null || typeof value === 'number' || typeof value === 'string')
    return integerInput(value);
  throw new Error('Expected a stored whole number.');
};
export function feeDraft(row?: FeeValues | null): FeeValues {
  if (!row) return { isActive: true, currency: 'NGN' };
  const values = { ...row };
  for (const key of Object.keys(amountLabels))
    values[key] = isNGN(row) ? minorToNairaInput(asInteger(row[key])) : asInteger(row[key]);
  for (const key of Object.keys(rateLabels)) values[key] = bpsToPercentInput(asInteger(row[key]));
  values.priority = asInteger(row.priority);
  return values;
}
export function feeField(field: AuthoringFieldSpec, values: FeeValues): AuthoringFieldSpec {
  if (amountLabels[field.key])
    return {
      ...field,
      label: `${amountLabels[field.key]} (${isNGN(values) ? '₦' : 'minor units'})`,
      type: 'text',
      pattern: undefined,
      hint: isNGN(values)
        ? 'Naira, up to two decimal places. Blank is not zero.'
        : 'Whole minor units in the selected currency.',
    };
  if (rateLabels[field.key])
    return {
      ...field,
      label: `${rateLabels[field.key]} (%)`,
      type: 'text',
      hint: 'Percent, up to two decimal places. Enter 0 for an explicit zero.',
    };
  if (field.key === 'priority')
    return {
      ...field,
      hint: 'Whole number. Higher priority is considered first, then target specificity.',
    };
  return field;
}

/** Build once on review. PATCH only edited mutable terms: omission means unchanged, never clear. */
export function reviewFee(draft: FeeValues, record?: FeeValues | null): FeeValues {
  const initial = feeDraft(record);
  const terms: FeeValues = { ...draft };
  if (record) {
    for (const key of Object.keys(terms)) {
      if (key === 'reason') continue;
      if (terms[key] === initial[key] || IMMUTABLE_ON_MODIFY.fees.includes(key)) delete terms[key];
      else if (
        (terms[key] == null || String(terms[key]).trim() === '') &&
        initial[key] != null &&
        initial[key] !== ''
      ) {
        throw new Error(
          `Clearing a saved ${amountLabels[key] ?? rateLabels[key] ?? key} is not supported by this form. Restore its value to leave it unchanged.`,
        );
      }
    }
  } else if (!draft.productCode || !draft.currency || !draft.effectiveFrom)
    throw new Error('Choose a product, currency and effective start.');
  for (const key of Object.keys(amountLabels)) {
    if (key in terms)
      terms[key] = isNGN(draft)
        ? nairaToMinor(String(terms[key] ?? ''))
        : asInteger(terms[key]) || undefined;
  }
  for (const key of Object.keys(rateLabels))
    if (key in terms) terms[key] = percentToBps(String(terms[key] ?? ''));
  if ('priority' in terms) terms.priority = asInteger(terms.priority);
  // The builder accepts ISO instants. Never pass it a browser-local date string.
  for (const key of ['effectiveFrom', 'effectiveTo'])
    if (terms[key]) instantToFeeWallTime(String(terms[key]), 'UTC');
  if (
    record &&
    (typeof record.version !== 'number' ||
      !Number.isSafeInteger(record.version) ||
      record.version < 1)
  )
    throw new Error('Reload the saved version before proposing a change.');
  const body = record
    ? buildModifyPayload('fees', terms, record.version as number)
    : buildAuthoringPayload('fees', terms);
  if (record && Object.keys(body).every((k) => k === 'version' || k === 'reason'))
    throw new Error('Change at least one fee term before submitting a proposal.');
  const effective = { ...record, ...body };
  if (effective.flatFeeMinor == null && effective.percentageBps == null)
    throw new Error('Enter a flat fee or fee rate. Enter 0 if the fee is explicitly zero.');
  if (
    effective.minimumFeeMinor != null &&
    effective.maximumFeeMinor != null &&
    BigInt(String(effective.minimumFeeMinor)) > BigInt(String(effective.maximumFeeMinor))
  )
    throw new Error('Minimum fee must not exceed maximum fee.');
  if (
    typeof effective.effectiveTo === 'string' &&
    Date.parse(effective.effectiveTo) <= Date.parse(String(effective.effectiveFrom))
  )
    throw new Error('Effective until must be after effective from.');
  return body;
}
