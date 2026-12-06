import {
  integerInput,
  nairaToMinor,
  minorToNairaInput,
  percentToBps,
  bpsToPercentInput,
} from '../../utils/fee-operator-values';
import {
  buildAuthoringPayload,
  buildModifyPayload,
  type AuthoringFieldSpec,
  IMMUTABLE_ON_MODIFY,
} from './commercial-authoring-contract';

type Terms = Record<string, unknown>;
export type CommissionNames = Partial<
  Record<'product' | 'agent' | 'agentClass' | 'aggregator', string | null>
>;
export const commissionRef = (kind: 'rule' | 'proposal', id: string) =>
  `#commission/${kind}/${encodeURIComponent(id)}`;
export const isCommissionAction = (action: string) =>
  action === 'COMMISSION_RULE_CREATE' || action === 'COMMISSION_RULE_MODIFY';
/**
 * Reward proposals execute through the same approved-not-applied card as fees and commissions,
 * so the card needs the same predicate for them. Without it a reward approval fell through to the
 * generic branch and the execute control became unreachable.
 */
export const isRewardAction = (action: string) =>
  action === 'REWARD_RULE_CREATE' || action === 'REWARD_RULE_MODIFY';
const labels: Record<string, string> = {
  AGENT: 'Agent',
  AGGREGATOR: 'Aggregator',
  PLATFORM: 'Platform',
  FIXED: 'Fixed amount',
  PERCENTAGE: 'Percentage',
  PERCENTAGE_MIN: 'Percentage with minimum',
  PERCENTAGE_MAX: 'Percentage with maximum',
  PERCENTAGE_MIN_MAX: 'Percentage with minimum and maximum',
  FLAT_PLUS_PERCENTAGE: 'Fixed amount plus percentage',
  TIERED: 'Tiered',
  PRINCIPAL: 'Transaction amount (before fees)',
  FEE: 'Transaction fee only',
  NET: 'Transaction amount minus fee',
};
export const commissionLabel = (value: unknown) =>
  Object.hasOwn(labels, String(value)) ? labels[String(value)] : String(value ?? 'Not supplied');
const modelFields: Record<string, string[]> = {
  FIXED: ['flatCommissionMinor'],
  PERCENTAGE: ['percentageBps'],
  PERCENTAGE_MIN: ['percentageBps', 'minimumCommissionMinor'],
  PERCENTAGE_MAX: ['percentageBps', 'maximumCommissionMinor'],
  PERCENTAGE_MIN_MAX: ['percentageBps', 'minimumCommissionMinor', 'maximumCommissionMinor'],
  FLAT_PLUS_PERCENTAGE: ['flatCommissionMinor', 'percentageBps'],
  TIERED: [],
};
const money: Record<string, string> = {
  flatCommissionMinor: 'Fixed amount',
  minimumCommissionMinor: 'Minimum commission',
  maximumCommissionMinor: 'Maximum commission',
};
export const amountKeys = Object.keys(money);
export const scaledFields = [...amountKeys, 'percentageBps'];
export const targetKeys = ['agentId', 'agentClassId', 'aggregatorId'] as const;
export const targetText = (terms: Terms, names = (terms.names ?? {}) as CommissionNames) => {
  const key = targetKeys.find((k) => terms[k]);
  return key
    ? names[key === 'agentId' ? 'agent' : key === 'agentClassId' ? 'agentClass' : 'aggregator'] ||
        'Specific target · name unavailable'
    : 'No specific target';
};
const integer = (v: unknown) =>
  integerInput(typeof v === 'number' ? v : v == null ? '' : String(v));
export function commissionDraft(row?: Terms | null): Terms {
  if (!row) return { isActive: true, currency: 'NGN' };
  const draft = { ...row };
  for (const k of amountKeys)
    draft[k] = row.currency === 'NGN' ? minorToNairaInput(integer(row[k])) : integer(row[k]);
  draft.percentageBps = bpsToPercentInput(integer(row.percentageBps));
  draft.priority = integer(row.priority);
  return draft;
}
export function commissionField(f: AuthoringFieldSpec, values: Terms): AuthoringFieldSpec | null {
  if (scaledFields.includes(f.key)) {
    if (!modelFields[String(values.calculationModel)]?.includes(f.key)) return null;
    const rate = f.key === 'percentageBps';
    return {
      ...f,
      label: rate
        ? 'Commission rate (%)'
        : `${money[f.key]} (${values.currency === 'NGN' ? '₦' : 'minor units'})`,
      type: 'text',
      required: true,
      pattern: undefined,
      hint:
        rate || values.currency === 'NGN'
          ? 'Up to two decimal places. Enter 0 for an explicit zero.'
          : 'Whole minor units.',
    };
  }
  if (f.key === 'calculationBasis')
    return {
      ...f,
      hint:
        values.calculationBasis === 'PRINCIPAL'
          ? 'Use the full transaction amount before fees.'
          : values.calculationBasis === 'FEE'
            ? 'Use the transaction fee, not the transfer amount. Fee evidence is required.'
            : values.calculationBasis === 'NET'
              ? 'Subtract the evidenced fee from the transaction amount. The result cannot be negative.'
              : 'Choose the amount the calculation uses.',
    };
  if (f.key === 'priority')
    return {
      ...f,
      hint: 'Higher priority wins within a recipient type. An equal highest priority is ambiguous.',
    };
  return f;
}
export function reviewCommission(draft: Terms, record?: Terms | null): Terms {
  const terms = { ...draft },
    initial = commissionDraft(record),
    model = String(draft.calculationModel);
  if (!Object.hasOwn(modelFields, model) || (!record && model === 'TIERED'))
    throw Error('Choose a supported calculation model.');
  if (
    !draft.productCode ||
    !draft.currency ||
    !draft.recipientType ||
    !draft.calculationBasis ||
    !draft.effectiveFrom
  )
    throw Error('Choose a product, currency, recipient, basis and effective start.');
  if (targetKeys.filter((k) => draft[k]).length > 1) throw Error('Choose at most one target.');
  for (const k of scaledFields) {
    if (!modelFields[model]!.includes(k)) {
      delete terms[k];
      continue;
    }
    if (String(terms[k] ?? '').trim() === '')
      throw Error(`${money[k] ?? 'Commission rate'} is required for this model.`);
  }
  if (record) {
    if (!Number.isSafeInteger(record.version) || Number(record.version) < 1)
      throw Error('Reload the saved rule version before editing.');
    for (const k of Object.keys(terms)) {
      if (k === 'reason') continue;
      if (terms[k] === initial[k] || IMMUTABLE_ON_MODIFY.commissions.includes(k)) delete terms[k];
      else if (String(terms[k] ?? '').trim() === '')
        throw Error(`Clearing ${k} is not supported. Restore the value to leave it unchanged.`);
    }
  }
  for (const k of amountKeys)
    if (k in terms)
      terms[k] = draft.currency === 'NGN' ? nairaToMinor(String(terms[k])) : integer(terms[k]);
  if ('percentageBps' in terms) terms.percentageBps = percentToBps(String(terms.percentageBps));
  if ('priority' in terms) terms.priority = integer(terms.priority);
  const body = record
    ? buildModifyPayload('commissions', terms, Number(record.version))
    : buildAuthoringPayload('commissions', terms);
  if (record && Object.keys(body).every((k) => k === 'reason' || k === 'version'))
    throw Error('Change at least one commission term before submitting.');
  const full = { ...record, ...body };
  if (
    full.minimumCommissionMinor != null &&
    full.maximumCommissionMinor != null &&
    BigInt(String(full.minimumCommissionMinor)) > BigInt(String(full.maximumCommissionMinor))
  )
    throw Error('Minimum commission must not exceed maximum commission.');
  if (
    full.effectiveTo &&
    Date.parse(String(full.effectiveTo)) <= Date.parse(String(full.effectiveFrom))
  )
    throw Error('Effective until must be after effective from.');
  return body;
}
