export type HistoryStatusFilter =
  '' | 'COMPLETED' | 'PENDING' | 'FAILED' | 'CANCELLED' | 'EXPIRED' | 'REVERSED';

export interface TransactionHistoryFilters {
  q?: string;
  amount?: string;
  status?: HistoryStatusFilter;
  from?: string;
  to?: string;
}

export interface TransactionHistoryPage {
  items?: import('./transfer-view').TransferListItem[];
  pagination?: {
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
    hasNextPage?: boolean;
  };
}

const HISTORY_PAGE_SIZE = 15;

/** Normalizes a money-like search term without ever treating it as a range. */
export function exactAmountSearch(value: string): string | null {
  const cleaned = value.trim().replace(/[₦,\s]/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole = '0', fraction = ''] = cleaned.split('.');
  const normalized = `${whole}.${fraction.padEnd(2, '0')}`;
  const minor = Number(`${whole}${fraction.padEnd(2, '0')}`);
  return Number.isSafeInteger(minor) ? normalized : null;
}

export function isValidHistoryDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Search and filters are always sent with page=1 by the screen. Keeping them in the
 * query string (rather than filtering the returned page in the client) is what makes
 * a match beyond page one discoverable.
 */
export function buildTransactionHistoryQuery(
  page: number,
  filters: TransactionHistoryFilters,
): string {
  const params = [`page=${page}`, `limit=${HISTORY_PAGE_SIZE}`];
  const q = filters.q?.trim();
  const amount = filters.amount?.trim();
  if (q) params.push(`q=${encodeURIComponent(q)}`);
  if (amount) params.push(`amount=${encodeURIComponent(amount)}`);
  if (filters.status) params.push(`status=${encodeURIComponent(filters.status)}`);
  if (filters.from) params.push(`from=${encodeURIComponent(filters.from)}`);
  if (filters.to) params.push(`to=${encodeURIComponent(filters.to)}`);
  return `/customers/me/transactions?${params.join('&')}`;
}

/** Amount-only input must not also become a text filter, or valid matches disappear. */
export function transactionHistorySearchFilters(search: string): {
  q?: string;
  amount?: string;
} {
  const amount = exactAmountSearch(search);
  return amount ? { amount } : { q: search.trim() || undefined };
}
