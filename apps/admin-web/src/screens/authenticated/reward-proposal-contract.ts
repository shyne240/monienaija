/**
 * Arena 15 — reward proposal read model.
 *
 * Mirrors `GET /internal/reward-proposals` (scope=own|queue) exactly. The backend owns the
 * authorization predicates; this module only refuses to render a response it cannot prove is the
 * documented shape, so a surprising payload shows an error instead of a plausible-looking
 * "everything is fine".
 */

export type RewardProposalLifecycle =
  | 'AWAITING_APPROVAL'
  | 'APPROVED_NOT_APPLIED'
  | 'APPLIED'
  | 'REJECTED'
  | 'EXPIRED';

export interface RewardProposalTerms {
  productCode: string | null;
  /** Catalogue name resolved by the API; null when the stored code is not in the catalogue. */
  productName: string | null;
  currency: string | null;
  beneficiaryType: string | null;
  rewardType: string | null;
  calculationModel: string | null;
  calculationBasis: string | null;
  flatRewardMinor: string | null;
  percentageBps: number | null;
  minimumRewardMinor: string | null;
  maximumRewardMinor: string | null;
  customerKycLevel: string | null;
  campaignCode: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  priority: number | null;
  isActive: boolean | null;
}

export interface RewardProposal {
  approvalId: string;
  actionType: string;
  lifecycle: RewardProposalLifecycle;
  status: string;
  change: 'CREATE' | 'MODIFY';
  reason: string;
  requestedAt: string;
  expiresAt: string;
  approvedAt: string | null;
  consumedAt: string | null;
  terms: RewardProposalTerms;
  savedRule: { id: string; version: number } | null;
  canApply: boolean;
  execution: { path: string; payload: Record<string, unknown> } | null;
}

export interface RewardProposalList {
  scope: 'own' | 'queue';
  generatedAt: string;
  items: RewardProposal[];
}

export interface ProposalStatusCopy {
  label: string;
  detail: string;
  tone: 'neutral' | 'warning' | 'success' | 'danger';
}

const LIFECYCLES: readonly RewardProposalLifecycle[] = [
  'AWAITING_APPROVAL',
  'APPROVED_NOT_APPLIED',
  'APPLIED',
  'REJECTED',
  'EXPIRED',
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const int = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
const bool = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);
const optionalText = (value: unknown) => value === null || typeof value === 'string';
const instant = (value: unknown): string | null => {
  const raw = text(value);
  return raw && Number.isFinite(Date.parse(raw)) ? raw : null;
};

/**
 * Plain-language status. Every sentence says what exists NOW and what applying does — or does not
 * do. The reward rule is configuration: nothing here earns, credits, settles or pays a reward.
 */
export function proposalStatusCopy(proposal: RewardProposal): ProposalStatusCopy {
  switch (proposal.lifecycle) {
    case 'AWAITING_APPROVAL':
      return {
        label: 'Awaiting independent approval',
        detail:
          'No reward rule exists yet. A Finance Controller who did not write this proposal must approve it.',
        tone: 'warning',
      };
    case 'APPROVED_NOT_APPLIED':
      return {
        label: 'Approved — awaiting application',
        detail:
          'Approved by a Finance Controller, but nothing is saved. Applying saves the rule; approval alone changes no configuration.',
        tone: 'warning',
      };
    case 'APPLIED':
      return {
        label: 'Applied — rule saved',
        detail:
          'The reward rule exists at the version shown. Applying configures the rule; it does not earn, credit or pay any reward.',
        tone: 'success',
      };
    case 'REJECTED':
      return {
        label: 'Rejected',
        detail:
          'A Finance Controller rejected this proposal. No rule was saved; a new proposal is required to change the terms.',
        tone: 'danger',
      };
    case 'EXPIRED':
      return {
        label: 'Expired before application',
        detail:
          'The approval window closed. Nothing was saved and this proposal can no longer be applied; submit a new one.',
        tone: 'neutral',
      };
  }
}

/** Currency-aware money rendering for a minor-unit string; never guesses a symbol it cannot back. */
export function formatMinor(minor: string | null, currency: string | null): string | null {
  if (minor === null || !/^\d+$/.test(minor)) return null;
  const value = Number(minor) / 100;
  if (!Number.isFinite(value)) return null;
  const code = currency && /^[A-Z]{3}$/.test(currency) ? currency : null;
  if (!code) return `${value.toFixed(2)} (${minor} minor)`;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: code,
      currencyDisplay: 'narrowSymbol',
    }).format(value);
  } catch {
    return `${code} ${value.toFixed(2)} (${minor} minor)`;
  }
}

const percent = (bps: number | null) =>
  bps === null ? null : `${(bps / 100).toFixed(2).replace(/\.?0+$/, '')}%`;

/** "Wallet Transfer (WALLET_TRANSFER)" — the same product label every view uses. */
export function productLabel(terms: RewardProposalTerms): string {
  if (!terms.productCode) return 'product not recorded';
  return terms.productName
    ? `${terms.productName} (${terms.productCode})`
    : `${terms.productCode} (not in the product catalogue)`;
}

/** The per-reward cap in the rule's currency, or null when the rule sets none. */
export function describeMaximum(terms: RewardProposalTerms): string | null {
  return formatMinor(terms.maximumRewardMinor, terms.currency);
}

/** One sentence describing what the configured rule would set, in the units staff read. */
export function describeTerms(terms: RewardProposalTerms): string {
  const reward = terms.rewardType ?? 'Reward';
  const beneficiary = terms.beneficiaryType ?? 'beneficiary';
  const basis = (terms.calculationBasis ?? 'principal').toLowerCase();
  const cap = formatMinor(terms.maximumRewardMinor, terms.currency);
  const floor = formatMinor(terms.minimumRewardMinor, terms.currency);
  const flat = formatMinor(terms.flatRewardMinor, terms.currency);
  const rate = percent(terms.percentageBps);
  const model = terms.calculationModel;

  let amount: string;
  switch (model) {
    case 'FIXED':
      amount = flat ? `${flat} flat` : 'a flat amount';
      break;
    case 'PERCENTAGE':
      amount = rate ? `${rate} of ${basis}` : `a percentage of ${basis}`;
      break;
    case 'PERCENTAGE_MAX':
      amount = [
        rate ? `${rate} of ${basis}` : `a percentage of ${basis}`,
        cap && `capped at ${cap}`,
      ]
        .filter(Boolean)
        .join(', ');
      break;
    case 'PERCENTAGE_MIN':
      amount = [
        rate ? `${rate} of ${basis}` : `a percentage of ${basis}`,
        floor && `at least ${floor}`,
      ]
        .filter(Boolean)
        .join(', ');
      break;
    case 'PERCENTAGE_MIN_MAX':
      amount = [
        rate ? `${rate} of ${basis}` : `a percentage of ${basis}`,
        floor && `at least ${floor}`,
        cap && `capped at ${cap}`,
      ]
        .filter(Boolean)
        .join(', ');
      break;
    case 'FLAT_PLUS_PERCENTAGE':
      amount = [flat && `${flat} flat`, rate && `plus ${rate} of ${basis}`]
        .filter(Boolean)
        .join(' ');
      break;
    case 'TIERED':
      amount = `a tiered amount of ${basis}`;
      break;
    default:
      amount = 'an amount the rule defines';
  }

  const subject = terms.productCode ? ` on ${terms.productCode}` : '';
  const currency = terms.currency ? ` in ${terms.currency}` : '';
  const kyc = terms.customerKycLevel ? ` for customers at KYC ${terms.customerKycLevel}` : '';
  const campaign = terms.campaignCode ? ` (campaign ${terms.campaignCode})` : '';
  return `${reward} to the ${beneficiary.toLowerCase()}: ${amount}${subject}${currency}${kyc}${campaign}.`;
}

/** Window sentence in words, so staff do not have to parse two ISO instants. */
export function describeWindow(terms: RewardProposalTerms): string {
  const from = terms.effectiveFrom ? new Date(terms.effectiveFrom) : null;
  const to = terms.effectiveTo ? new Date(terms.effectiveTo) : null;
  const fmt = (date: Date) => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  if (from && to) return `Effective ${fmt(from)} until ${fmt(to)}.`;
  if (from) return `Effective from ${fmt(from)}, with no end date.`;
  return 'No effective window was recorded on this proposal.';
}

function parseTerms(value: unknown): RewardProposalTerms | null {
  if (!isRecord(value)) return null;
  const fields = [
    'productCode',
    'currency',
    'beneficiaryType',
    'rewardType',
    'calculationModel',
    'calculationBasis',
    'flatRewardMinor',
    'minimumRewardMinor',
    'maximumRewardMinor',
    'customerKycLevel',
    'campaignCode',
    'effectiveFrom',
    'effectiveTo',
  ] as const;
  if (!fields.every((key) => optionalText(value[key]))) return null;
  // Older API responses have no productName; absence is fine, a wrong type is not.
  if (
    value.productName !== undefined &&
    value.productName !== null &&
    typeof value.productName !== 'string'
  )
    return null;
  if (value.percentageBps !== null && int(value.percentageBps) === null) return null;
  if (value.priority !== null && int(value.priority) === null) return null;
  if (value.isActive !== null && bool(value.isActive) === null) return null;
  return {
    productCode: text(value.productCode),
    productName: text(value.productName),
    currency: text(value.currency),
    beneficiaryType: text(value.beneficiaryType),
    rewardType: text(value.rewardType),
    calculationModel: text(value.calculationModel),
    calculationBasis: text(value.calculationBasis),
    flatRewardMinor: text(value.flatRewardMinor),
    percentageBps: int(value.percentageBps),
    minimumRewardMinor: text(value.minimumRewardMinor),
    maximumRewardMinor: text(value.maximumRewardMinor),
    customerKycLevel: text(value.customerKycLevel),
    campaignCode: text(value.campaignCode),
    effectiveFrom: text(value.effectiveFrom),
    effectiveTo: text(value.effectiveTo),
    priority: int(value.priority),
    isActive: bool(value.isActive),
  };
}

function parseProposal(value: unknown): RewardProposal | null {
  if (!isRecord(value)) return null;
  if (typeof value.approvalId !== 'string' || !UUID.test(value.approvalId)) return null;
  if (typeof value.actionType !== 'string') return null;
  if (!LIFECYCLES.includes(value.lifecycle as RewardProposalLifecycle)) return null;
  if (typeof value.status !== 'string') return null;
  if (value.change !== 'CREATE' && value.change !== 'MODIFY') return null;
  if (typeof value.reason !== 'string') return null;
  if (typeof value.canApply !== 'boolean') return null;
  const requestedAt = instant(value.requestedAt);
  const expiresAt = instant(value.expiresAt);
  const approvedAt = value.approvedAt === null ? null : instant(value.approvedAt);
  const consumedAt = value.consumedAt === null ? null : instant(value.consumedAt);
  if (!requestedAt || !expiresAt) return null;
  if (value.approvedAt !== null && !approvedAt) return null;
  if (value.consumedAt !== null && !consumedAt) return null;
  const terms = parseTerms(value.terms);
  if (!terms) return null;

  let savedRule: RewardProposal['savedRule'] = null;
  if (value.savedRule !== null) {
    if (!isRecord(value.savedRule)) return null;
    const id = value.savedRule.id;
    const version = int(value.savedRule.version);
    if (typeof id !== 'string' || !UUID.test(id) || version === null || version < 1) return null;
    savedRule = { id, version };
  }

  let execution: RewardProposal['execution'] = null;
  if (value.execution !== null) {
    if (!isRecord(value.execution)) return null;
    if (typeof value.execution.path !== 'string' || !isRecord(value.execution.payload)) return null;
    if (
      !/^\/internal\/reward-rules\/changes\/[0-9a-f-]{36}\/execute-(create|modify)$/i.test(
        value.execution.path,
      )
    )
      return null;
    execution = value.execution.path
      ? { path: value.execution.path, payload: value.execution.payload }
      : null;
  }
  if (value.canApply && !execution) return null;
  if (!value.canApply && execution) return null;

  return {
    approvalId: value.approvalId,
    actionType: value.actionType,
    lifecycle: value.lifecycle as RewardProposalLifecycle,
    status: value.status,
    change: value.change,
    reason: value.reason,
    requestedAt,
    expiresAt,
    approvedAt,
    consumedAt,
    terms,
    savedRule,
    canApply: value.canApply,
    execution,
  };
}

export function parseProposalList(value: unknown): RewardProposalList | null {
  if (!isRecord(value)) return null;
  if (value.scope !== 'own' && value.scope !== 'queue') return null;
  if (!instant(value.generatedAt)) return null;
  if (!Array.isArray(value.items)) return null;
  const items: RewardProposal[] = [];
  for (const item of value.items) {
    const parsed = parseProposal(item);
    if (!parsed) return null;
    items.push(parsed);
  }
  return { scope: value.scope, generatedAt: value.generatedAt as string, items };
}

/** Suggested grouping so a queue reads as "work to do" then "history". */
export function isOpenProposal(proposal: RewardProposal): boolean {
  return (
    proposal.lifecycle === 'AWAITING_APPROVAL' || proposal.lifecycle === 'APPROVED_NOT_APPLIED'
  );
}
