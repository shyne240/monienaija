import type { DataRecord } from '../../components/StructuredData';

export const PROFILE_CODE = /^[A-Z0-9_]{3,80}$/;
export const RULE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const AMOUNT_DIMENSIONS = [
  'MIN_AMOUNT_PER_TX',
  'MAX_AMOUNT_PER_TX',
  'DAILY_AMOUNT',
  'WEEKLY_AMOUNT',
  'MONTHLY_AMOUNT',
  'YEARLY_AMOUNT',
  'WALLET_BALANCE_MAX',
];
export const COUNT_DIMENSIONS = ['DAILY_COUNT', 'WEEKLY_COUNT', 'MONTHLY_COUNT', 'YEARLY_COUNT'];
const SUBJECTS = ['GLOBAL', 'SEGMENT', 'AGENT_CLASS', 'CUSTOMER', 'AGENT'];
const STATUS = ['ACTIVE', 'DISABLED', 'DEPRECATED'];
const CONFIGURATION = ['CONFIGURED', 'NOT_CONFIGURED', 'DISABLED'];

interface Filter {
  key: string;
  label: string;
  options?: readonly string[];
  pattern?: string;
}
const code = (key: string, label: string): Filter => ({
  key,
  label,
  pattern: '[A-Za-z0-9_]{3,80}',
});
const product = code('productCode', 'Product code');
const profile = code('limitProfileCode', 'Profile code');
const currency = { key: 'currency', label: 'Currency', pattern: '[A-Za-z]{3}' };
const active = { key: 'isActive', label: 'Active flag', options: ['true', 'false'] };
const configurationFilters: Filter[] = [
  { key: 'status', label: 'Account status', options: STATUS },
  { key: 'enabled', label: 'Enabled flag', options: ['true', 'false'] },
  { key: 'configurationStatus', label: 'Is it set up', options: CONFIGURATION },
];

// Only filters accepted by the baseline list controllers. Free-text search and the window
// filter are deliberately page-local; the API does not support either across the registry.
export const FILTERS: Readonly<Record<string, readonly Filter[]>> = {
  '/internal/products': [
    {
      key: 'domain',
      label: 'Domain',
      options: ['CUSTOMER', 'AGENT', 'AGGREGATOR', 'FINANCE', 'SUPPORT', 'PLATFORM'],
    },
    { key: 'productScope', label: 'Service', options: ['V1', 'V2'] },
    ...configurationFilters,
  ],
  '/internal/fee-rules': [product, currency, active],
  '/internal/commission-rules': [
    product,
    currency,
    active,
    { key: 'recipientType', label: 'Recipient type', options: ['AGENT', 'AGGREGATOR', 'PLATFORM'] },
  ],
  '/internal/reward-rules': [
    product,
    currency,
    active,
    { key: 'beneficiaryType', label: 'Beneficiary type', options: ['CUSTOMER', 'AGENT'] },
  ],
  '/internal/limit-profiles': [
    { key: 'kind', label: 'Profile kind', options: ['CUSTOMER', 'AGENT', 'SYSTEM', 'UNIVERSAL'] },
    ...configurationFilters,
  ],
  '/internal/limit-rules': [
    profile,
    code('product', 'Product code'),
    currency,
    active,
    { key: 'dimension', label: 'Dimension', options: [...AMOUNT_DIMENSIONS, ...COUNT_DIMENSIONS] },
  ],
  '/internal/limit-assignments': [
    profile,
    { key: 'subjectType', label: 'Given to', options: SUBJECTS },
    {
      key: 'subjectId',
      label: 'Who it is for',
      pattern: RULE_ID.source.slice(1, -1).replaceAll('a-f', 'a-fA-F'),
    },
    code('segmentCode', 'Segment code'),
    active,
  ],
};

export const WINDOW_STATES = ['In use', 'Scheduled', 'Ended', 'Dates missing'] as const;
/**
 * Combined eligibility meaning. The stored active flag and the date window are separate facts.
 * Flag and dates establish only that a rule is eligible in time. They do not show that it was
 * selected for a transaction: that needs resolver or transaction evidence, which this list does
 * not read.
 */
export function operationalStatus(row: DataRecord, at: number): string {
  if (row.isActive === false) return 'Not applied: flag off';
  if (row.isActive !== true) return 'Not applied: active flag unavailable';
  switch (windowState(row, at)) {
    case 'In use':
      return 'Active and in date window';
    case 'Scheduled':
      return 'Not applied yet: starts later';
    case 'Ended':
      return 'Not applied: window ended';
    default:
      return 'Not applied: window unavailable';
  }
}

export function windowState(row: DataRecord, at: number): (typeof WINDOW_STATES)[number] {
  const from = typeof row.effectiveFrom === 'string' ? Date.parse(row.effectiveFrom) : NaN;
  const to =
    row.effectiveTo === null
      ? Infinity
      : typeof row.effectiveTo === 'string'
        ? Date.parse(row.effectiveTo)
        : NaN;
  if (!Number.isFinite(at) || !Number.isFinite(from) || Number.isNaN(to) || to <= from)
    return 'Dates missing';
  if (at < from) return 'Scheduled';
  return at >= to ? 'Ended' : 'In use';
}

const AUDIT = ['version', 'createdBy', 'updatedBy', 'createdAt', 'updatedAt'];
const WINDOW = ['effectiveFrom', 'effectiveTo', 'isActive'];
const FINANCIAL = ['id', 'productCode', 'currency', 'priority', ...WINDOW, ...AUDIT];
const CALCULATION = ['calculationModel', 'calculationBasis', 'percentageBps', 'tiers'];
const COMMISSION_TARGETS = {
  agentClassId: 'Agent class',
  agentId: 'Agent',
  aggregatorId: 'Aggregator',
};
const REWARD_TARGETS = {
  customerId: 'Customer',
  customerKycLevel: 'Customer KYC level',
  agentClassId: 'Agent class',
  agentId: 'Agent',
  campaignCode: 'Campaign',
};
const DETAIL_FIELDS: Record<string, readonly string[]> = {
  '/internal/products': [
    'code',
    'name',
    'description',
    'domain',
    'currency',
    'productScope',
    'status',
    'enabled',
    'configurationStatus',
    ...AUDIT,
  ],
  '/internal/fee-rules': [
    ...FINANCIAL,
    'customerClassCode',
    'agentClassId',
    'institutionId',
    'flatFeeMinor',
    'percentageBps',
    'minimumFeeMinor',
    'maximumFeeMinor',
    'vatBps',
  ],
  '/internal/commission-rules': [
    ...FINANCIAL,
    ...CALCULATION,
    'recipientType',
    'flatCommissionMinor',
    'minimumCommissionMinor',
    'maximumCommissionMinor',
    ...Object.keys(COMMISSION_TARGETS),
  ],
  '/internal/reward-rules': [
    ...FINANCIAL,
    ...CALCULATION,
    // The catalogue name travels with the stored code so a reopened rule can name its product
    // instead of implying the code was never in the catalogue.
    'productName',
    'beneficiaryType',
    'rewardType',
    'flatRewardMinor',
    'minimumRewardMinor',
    'maximumRewardMinor',
    ...Object.keys(REWARD_TARGETS),
  ],
  '/internal/limit-assignments': [
    'id',
    'limitProfileCode',
    'subjectType',
    'subjectId',
    'segmentCode',
    'precedence',
    ...WINDOW,
    ...AUDIT,
  ],
};

function scalar(value: unknown) {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}

function assignmentIsValid(row: DataRecord) {
  const { id, limitProfileCode, subjectType, subjectId, segmentCode } = row;
  if (
    typeof id !== 'string' ||
    !RULE_ID.test(id) ||
    typeof limitProfileCode !== 'string' ||
    !PROFILE_CODE.test(limitProfileCode) ||
    !SUBJECTS.includes(subjectType as string) ||
    !Number.isSafeInteger(row.precedence) ||
    !Number.isSafeInteger(row.version) ||
    (row.version as number) < 1 ||
    typeof row.isActive !== 'boolean' ||
    windowState(row, 0) === 'Dates missing'
  )
    return false;
  if (subjectType === 'GLOBAL') return subjectId === null && segmentCode === null;
  if (subjectType === 'SEGMENT')
    return subjectId === null && typeof segmentCode === 'string' && PROFILE_CODE.test(segmentCode);
  return segmentCode === null && typeof subjectId === 'string' && RULE_ID.test(subjectId);
}

const MINOR_FIELDS = [
  'flatFeeMinor',
  'minimumFeeMinor',
  'maximumFeeMinor',
  'vatBps',
  'flatCommissionMinor',
  'minimumCommissionMinor',
  'maximumCommissionMinor',
  'flatRewardMinor',
  'minimumRewardMinor',
  'maximumRewardMinor',
];
const validDate = (value: unknown) =>
  typeof value === 'string' && value.trim() !== '' && Number.isFinite(Date.parse(value));
const validMinor = (value: unknown) =>
  (typeof value === 'string' && /^\d+$/.test(value)) ||
  (Number.isSafeInteger(value) && (value as number) >= 0);

/** Present detail fields must carry their recorded type; a malformed value is not dropped
 * silently and then read as absent. Null stays allowed where the record may carry none. */
function detailFieldsValid(row: DataRecord, endpoint: string): boolean {
  for (const key of DETAIL_FIELDS[endpoint]) {
    const value = row[key];
    if (value === undefined || value === null || key === 'tiers') continue;
    if (!scalar(value)) return false;
    if (MINOR_FIELDS.includes(key) || key === 'percentageBps' || key === 'priority') {
      if (!validMinor(value)) return false;
    } else if (key === 'version') {
      if (!Number.isSafeInteger(value) || (value as number) < 1) return false;
    } else if (key === 'isActive' || key === 'enabled') {
      if (typeof value !== 'boolean') return false;
    } else if (key === 'currency') {
      if (typeof value !== 'string' || !/^[A-Za-z]{3}$/.test(value)) return false;
    } else if (key === 'effectiveFrom' || key === 'createdAt' || key === 'updatedAt') {
      if (!validDate(value)) return false;
    } else if (key === 'effectiveTo') {
      if (!validDate(value)) return false;
    }
  }
  if (
    validDate(row.effectiveFrom) &&
    validDate(row.effectiveTo) &&
    Date.parse(row.effectiveTo as string) <= Date.parse(row.effectiveFrom as string)
  )
    return false;
  if (endpoint === '/internal/products') {
    // The editor seeds from this projection and PATCHes by code, so a carried code, name,
    // description or audit actor must be the recorded text, not a coerced scalar.
    const text = (value: unknown) =>
      typeof value === 'string' && value.trim() !== '' && value === value.trim();
    if (
      row.code != null &&
      (typeof row.code !== 'string' || !/^[A-Za-z0-9_]{3,80}$/.test(row.code))
    )
      return false;
    if (row.name != null && !text(row.name)) return false;
    if (row.description != null && typeof row.description !== 'string') return false;
    if (row.createdBy != null && !text(row.createdBy)) return false;
    if (row.updatedBy != null && !text(row.updatedBy)) return false;
    if (
      row.currency != null &&
      (typeof row.currency !== 'string' || !/^[A-Z]{3}$/.test(row.currency))
    )
      return false;
    if (
      validDate(row.createdAt) &&
      validDate(row.updatedAt) &&
      Date.parse(row.updatedAt as string) < Date.parse(row.createdAt as string)
    )
      return false;
    if (row.status != null && !STATUS.includes(row.status as string)) return false;
    if (
      row.configurationStatus != null &&
      !CONFIGURATION.includes(row.configurationStatus as string)
    )
      return false;
    if (
      row.domain != null &&
      !['CUSTOMER', 'AGENT', 'AGGREGATOR', 'FINANCE', 'SUPPORT', 'PLATFORM'].includes(
        row.domain as string,
      )
    )
      return false;
    if (row.productScope != null && !['V1', 'V2'].includes(row.productScope as string))
      return false;
  }
  if (
    endpoint === '/internal/commission-rules' &&
    row.recipientType != null &&
    !['AGENT', 'AGGREGATOR', 'PLATFORM'].includes(row.recipientType as string)
  )
    return false;
  if (
    endpoint === '/internal/reward-rules' &&
    row.beneficiaryType != null &&
    !['CUSTOMER', 'AGENT'].includes(row.beneficiaryType as string)
  )
    return false;
  return true;
}

export function registryRows(rows: DataRecord[], endpoint: string): DataRecord[] | null {
  const fields = DETAIL_FIELDS[endpoint];
  if (!fields) return rows; // Profiles and rules already have dedicated validation/projection.
  if (!Array.isArray(rows)) return null;
  const seen = new Set<string>();
  const result: DataRecord[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
    const id = endpoint === '/internal/products' ? row.code : row.id;
    if (typeof id !== 'string' || !id.trim() || id !== id.trim() || seen.has(id)) return null;
    seen.add(id);
    if (!detailFieldsValid(row, endpoint)) return null;
    if (endpoint === '/internal/limit-assignments' && !assignmentIsValid(row)) return null;
    const projected = Object.fromEntries(
      fields.filter((key) => scalar(row[key])).map((key) => [key, row[key]]),
    );
    // Fees that change with the amount carry their ranges; the server has already checked them.
    if (endpoint === '/internal/fee-rules' && Array.isArray(row.amountBands))
      projected.amountBands = row.amountBands;
    if (fields.includes('tiers') && row.tiers !== undefined && row.tiers !== null) {
      if (!Array.isArray(row.tiers)) return null;
      const tiers: DataRecord[] = [];
      for (const tier of row.tiers as unknown[]) {
        if (!tier || typeof tier !== 'object' || Array.isArray(tier)) return null;
        const record = tier as DataRecord;
        for (const key of ['upToMinor', 'bps', 'flatMinor']) {
          if (record[key] !== undefined && record[key] !== null && !validMinor(record[key]))
            return null;
        }
        if (record.bps == null && record.flatMinor == null) return null;
        tiers.push(
          Object.fromEntries(
            ['upToMinor', 'bps', 'flatMinor']
              .filter((key) => scalar(record[key]))
              .map((key) => [key, record[key]]),
          ),
        );
      }
      projected.tiers = tiers;
    }
    if (
      endpoint === '/internal/commission-rules' &&
      row.names !== undefined &&
      row.names !== null
    ) {
      if (typeof row.names !== 'object' || Array.isArray(row.names)) return null;
      const names = row.names as DataRecord;
      for (const k of ['product', 'agent', 'agentClass', 'aggregator']) {
        if (names[k] !== undefined && names[k] !== null && typeof names[k] !== 'string')
          return null;
      }
      projected.names = Object.fromEntries(
        ['product', 'agent', 'agentClass', 'aggregator'].map((k) => [
          k,
          typeof names[k] === 'string' && (names[k] as string).trim() ? names[k] : null,
        ]),
      );
    }
    result.push(projected);
  }
  return result;
}

export function targetingScope(row: DataRecord, family: 'commission' | 'reward'): string {
  const fields = family === 'commission' ? COMMISSION_TARGETS : REWARD_TARGETS;
  const malformed = Object.keys(fields).some(
    (key) =>
      row[key] !== undefined &&
      row[key] !== null &&
      !(typeof row[key] === 'string' && (row[key] as string).trim()),
  );
  if (malformed) return 'Targeting unavailable';
  const targets = Object.entries(fields).filter(
    ([key]) => typeof row[key] === 'string' && (row[key] as string).trim(),
  );
  if (targets.length)
    return targets.map(([key, label]) => `${label}: ${(row[key] as string).trim()}`).join(' · ');
  return Object.keys(fields).every((key) => row[key] === null)
    ? 'Untargeted within group'
    : 'Targeting unavailable';
}
