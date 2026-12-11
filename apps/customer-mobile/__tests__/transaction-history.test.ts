import {
  buildTransactionHistoryQuery,
  exactAmountSearch,
  isValidHistoryDate,
  transactionHistorySearchFilters,
} from '../src/services/transaction-history';

describe('customer transaction history query contract', () => {
  test('keeps the legacy unfiltered page query stable', () => {
    expect(buildTransactionHistoryQuery(1, {})).toBe('/customers/me/transactions?page=1&limit=15');
  });

  test('sends search, exact amount, status and dates before pagination', () => {
    expect(
      buildTransactionHistoryQuery(2, {
        q: 'Amaka Obi',
        amount: '45.00',
        status: 'COMPLETED',
        from: '2026-01-01',
        to: '2026-01-31',
      }),
    ).toBe(
      '/customers/me/transactions?page=2&limit=15&q=Amaka%20Obi&amount=45.00&status=COMPLETED&from=2026-01-01&to=2026-01-31',
    );
  });

  test('normalizes exact amount searches without turning ranges into amounts', () => {
    expect(exactAmountSearch('₦1,234.5')).toBe('1234.50');
    expect(exactAmountSearch('45')).toBe('45.00');
    expect(exactAmountSearch('45.00')).toBe('45.00');
    expect(exactAmountSearch('45.001')).toBeNull();
    expect(exactAmountSearch('90071992547409.92')).toBeNull();
    expect(exactAmountSearch('45-50')).toBeNull();
    expect(exactAmountSearch('Amaka')).toBeNull();
  });

  test('does not duplicate an exact amount into the text search', () => {
    const filters = transactionHistorySearchFilters('₦1,234.5');
    expect(filters).toEqual({ amount: '1234.50' });
    expect(buildTransactionHistoryQuery(1, filters)).toBe(
      '/customers/me/transactions?page=1&limit=15&amount=1234.50',
    );
    expect(transactionHistorySearchFilters('Amaka Obi')).toEqual({ q: 'Amaka Obi' });
  });

  test('accepts only real UTC calendar dates', () => {
    expect(isValidHistoryDate('2026-02-28')).toBe(true);
    expect(isValidHistoryDate('2026-02-30')).toBe(false);
    expect(isValidHistoryDate('01/02/2026')).toBe(false);
  });
});
