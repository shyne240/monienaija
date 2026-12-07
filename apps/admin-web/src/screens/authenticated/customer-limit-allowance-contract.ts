export interface StaffCustomerLimitWindow {
  dimension: string;
  period: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  kind: 'AMOUNT' | 'COUNT';
  limitMinor: string | null;
  limitCount: number | null;
  usedMinor: string | null;
  usedCount: number | null;
  reservedMinor: string | null;
  reservedCount: number | null;
  remainingMinor: string | null;
  remainingCount: number | null;
  windowResetsAt: string;
}

export interface StaffCustomerLimitProduct {
  product: string;
  direction: 'INCOMING' | 'OUTGOING';
  currency: string;
  configured: boolean;
  perTransactionMinMinor: string | null;
  perTransactionMaxMinor: string | null;
  walletBalanceMaxMinor: string | null;
  unlimitedDimensions: string[];
  windows: StaffCustomerLimitWindow[];
}

export interface StaffCustomerAllowance {
  customerId: string;
  currency: string;
  asOf: string;
  products: StaffCustomerLimitProduct[];
  profileResolution: {
    assignmentProfileResolved: boolean;
    tierPolicyStatus:
      | 'TIER_POLICY_DISABLED'
      | 'TIER_POLICY_ENFORCED'
      | 'TIER_POLICY_UNRESOLVED'
      | 'CUSTOMER_NOT_ELIGIBLE'
      | 'NO_INSTITUTIONAL_WALLET'
      | 'TIER_POLICY_UNAVAILABLE';
  };
  sharedDailyOutbound: {
    status: 'NOT_ENFORCED' | 'ENFORCED' | 'CONFIGURATION_REQUIRED';
    currency: string;
    limitMinor: string | null;
    usedMinor: string | null;
    reservedMinor: string | null;
    remainingMinor: string | null;
    windowResetsAt: string | null;
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MINOR = /^\d+$/;
const DIMENSIONS = new Set([
  'DAILY_AMOUNT',
  'WEEKLY_AMOUNT',
  'MONTHLY_AMOUNT',
  'YEARLY_AMOUNT',
  'DAILY_COUNT',
  'WEEKLY_COUNT',
  'MONTHLY_COUNT',
  'YEARLY_COUNT',
]);
const UNLIMITED_DIMENSIONS = new Set(['MAX_AMOUNT_PER_TX', 'WALLET_BALANCE_MAX', ...DIMENSIONS]);
const PERIODS = new Set(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']);
const TIER_STATUSES = new Set([
  'TIER_POLICY_DISABLED',
  'TIER_POLICY_ENFORCED',
  'TIER_POLICY_UNRESOLVED',
  'CUSTOMER_NOT_ELIGIBLE',
  'NO_INSTITUTIONAL_WALLET',
  'TIER_POLICY_UNAVAILABLE',
]);
const SHARED_STATUSES = new Set(['NOT_ENFORCED', 'ENFORCED', 'CONFIGURATION_REQUIRED']);

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value));
const date = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));
const optionalMinor = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && MINOR.test(value));
const optionalCount = (value: unknown): value is number | null =>
  value === null || (Number.isSafeInteger(value) && (value as number) >= 0);

function parseWindow(value: unknown): StaffCustomerLimitWindow | null {
  if (!record(value)) return null;
  if (
    typeof value.dimension !== 'string' ||
    !DIMENSIONS.has(value.dimension) ||
    typeof value.period !== 'string' ||
    !PERIODS.has(value.period) ||
    (value.kind !== 'AMOUNT' && value.kind !== 'COUNT') ||
    !optionalMinor(value.limitMinor) ||
    !optionalCount(value.limitCount) ||
    !optionalMinor(value.usedMinor) ||
    !optionalCount(value.usedCount) ||
    !optionalMinor(value.reservedMinor) ||
    !optionalCount(value.reservedCount) ||
    !optionalMinor(value.remainingMinor) ||
    !optionalCount(value.remainingCount) ||
    !date(value.windowResetsAt)
  )
    return null;
  const [dimensionPeriod, dimensionKind] = value.dimension.split('_');
  if (value.period !== dimensionPeriod || value.kind !== dimensionKind) return null;
  if (
    (value.kind === 'AMOUNT' &&
      (value.limitMinor === null ||
        value.usedMinor === null ||
        value.reservedMinor === null ||
        value.remainingMinor === null ||
        value.limitCount !== null ||
        value.usedCount !== null ||
        value.reservedCount !== null ||
        value.remainingCount !== null)) ||
    (value.kind === 'COUNT' &&
      (value.limitCount === null ||
        value.usedCount === null ||
        value.reservedCount === null ||
        value.remainingCount === null ||
        value.limitMinor !== null ||
        value.usedMinor !== null ||
        value.reservedMinor !== null ||
        value.remainingMinor !== null))
  )
    return null;
  return value as unknown as StaffCustomerLimitWindow;
}

function parseProduct(value: unknown, expectedCurrency: string): StaffCustomerLimitProduct | null {
  if (!record(value)) return null;
  if (
    typeof value.product !== 'string' ||
    !/^[A-Z0-9_.-]{2,80}$/.test(value.product) ||
    (value.direction !== 'INCOMING' && value.direction !== 'OUTGOING') ||
    value.currency !== expectedCurrency ||
    typeof value.configured !== 'boolean' ||
    !optionalMinor(value.perTransactionMinMinor) ||
    !optionalMinor(value.perTransactionMaxMinor) ||
    !optionalMinor(value.walletBalanceMaxMinor) ||
    !Array.isArray(value.unlimitedDimensions) ||
    !value.unlimitedDimensions.every(
      (dimension) => typeof dimension === 'string' && UNLIMITED_DIMENSIONS.has(dimension),
    ) ||
    new Set(value.unlimitedDimensions).size !== value.unlimitedDimensions.length ||
    !Array.isArray(value.windows)
  )
    return null;
  const unlimitedDimensions = value.unlimitedDimensions as string[];
  if (
    !value.configured &&
    (value.perTransactionMinMinor !== null ||
      value.perTransactionMaxMinor !== null ||
      value.walletBalanceMaxMinor !== null ||
      unlimitedDimensions.length > 0 ||
      value.windows.length > 0)
  )
    return null;

  const windows = value.windows.map(parseWindow);
  const windowDimensions = windows
    .filter((window): window is StaffCustomerLimitWindow => window !== null)
    .map((window) => window.dimension);
  if (
    windows.some((window) => window === null) ||
    new Set(windowDimensions).size !== windows.length ||
    windowDimensions.some((dimension) => unlimitedDimensions.includes(dimension))
  )
    return null;
  return { ...value, windows: windows as StaffCustomerLimitWindow[] } as StaffCustomerLimitProduct;
}

/** Strictly validates a staff response before the UI renders customer-specific figures. */
export function parseStaffCustomerAllowance(
  value: unknown,
  expectedCustomerId: string,
  expectedCurrency = 'NGN',
): StaffCustomerAllowance | null {
  if (!record(value) || !UUID.test(expectedCustomerId)) return null;
  if (
    typeof value.customerId !== 'string' ||
    value.customerId.toLowerCase() !== expectedCustomerId.toLowerCase() ||
    value.currency !== expectedCurrency ||
    !date(value.asOf) ||
    !Array.isArray(value.products) ||
    !record(value.profileResolution) ||
    typeof value.profileResolution.assignmentProfileResolved !== 'boolean' ||
    typeof value.profileResolution.tierPolicyStatus !== 'string' ||
    !TIER_STATUSES.has(value.profileResolution.tierPolicyStatus) ||
    !record(value.sharedDailyOutbound) ||
    typeof value.sharedDailyOutbound.status !== 'string' ||
    !SHARED_STATUSES.has(value.sharedDailyOutbound.status) ||
    value.sharedDailyOutbound.currency !== expectedCurrency ||
    !optionalMinor(value.sharedDailyOutbound.limitMinor) ||
    !optionalMinor(value.sharedDailyOutbound.usedMinor) ||
    !optionalMinor(value.sharedDailyOutbound.reservedMinor) ||
    !optionalMinor(value.sharedDailyOutbound.remainingMinor) ||
    !(
      value.sharedDailyOutbound.windowResetsAt === null ||
      date(value.sharedDailyOutbound.windowResetsAt)
    )
  )
    return null;

  const products = value.products.map((product) => parseProduct(product, expectedCurrency));
  const productKeys = products
    .filter((product): product is StaffCustomerLimitProduct => product !== null)
    .map((product) => `${product.product}:${product.direction}`);
  if (
    products.some((product) => product === null) ||
    productKeys.length !== products.length ||
    new Set(productKeys).size !== productKeys.length ||
    products.some(
      (product) =>
        product &&
        !product.configured &&
        (product.windows.length > 0 || product.unlimitedDimensions.length > 0),
    )
  )
    return null;

  if (value.sharedDailyOutbound.status === 'ENFORCED') {
    if (
      value.sharedDailyOutbound.limitMinor === null ||
      value.sharedDailyOutbound.usedMinor === null ||
      value.sharedDailyOutbound.reservedMinor === null ||
      value.sharedDailyOutbound.remainingMinor === null ||
      value.sharedDailyOutbound.windowResetsAt === null
    )
      return null;
  } else if (
    value.sharedDailyOutbound.limitMinor !== null ||
    value.sharedDailyOutbound.usedMinor !== null ||
    value.sharedDailyOutbound.reservedMinor !== null ||
    value.sharedDailyOutbound.remainingMinor !== null ||
    value.sharedDailyOutbound.windowResetsAt !== null
  ) {
    return null;
  }

  return value as unknown as StaffCustomerAllowance;
}
