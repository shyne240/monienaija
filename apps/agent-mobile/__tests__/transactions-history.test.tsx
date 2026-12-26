import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { Share } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { TransactionsScreen } from '../src/screens/authenticated/TransactionsScreen';
import { TransactionReceiptScreen } from '../src/screens/authenticated/TransactionReceiptScreen';
import { useAuthStore } from '../src/store/auth-store';
import type { AgentHistoryItem } from '../src/services/agent-api';

jest.mock('../src/services/agent-api', () => ({
  getAgentTransactions: jest.fn(),
  describeApiError: jest.requireActual('../src/services/agent-api').describeApiError,
}));

const mockApi = jest.requireMock('../src/services/agent-api') as {
  getAgentTransactions: jest.Mock;
};

let mockRoute: any = { key: 'k', name: 'Transactions', params: {} };
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useRoute: () => mockRoute,
}));

const apiError = (message: string, status: number) => {
  const e = new Error(message) as Error & { status: number };
  e.name = 'ApiError';
  e.status = status;
  return e;
};

const cashInRow: AgentHistoryItem = {
  id: 'journal-internal-uuid-1',
  type: 'CASH_IN',
  status: 'COMPLETED',
  amountMinor: '250000',
  currency: 'NGN',
  direction: 'DEBIT',
  createdAt: '2026-06-02T10:15:00.000Z',
  completedAt: '2026-06-02T10:15:01.000Z',
  reference: 'CASH_IN-c2w-abc',
  narration: null,
  feeMinor: '0',
  counterparty: { type: 'CUSTOMER' },
  commission: null,
  failureCode: null,
  failureMessage: null,
};

const c2cRow: AgentHistoryItem = {
  id: 'transfer-internal-uuid-2',
  type: 'CASH_TO_CASH',
  status: 'UNCLAIMED',
  amountMinor: '500000',
  currency: 'NGN',
  direction: 'DEBIT',
  createdAt: '2026-06-03T09:00:00.000Z',
  completedAt: null,
  reference: 'C2C-x1',
  narration: 'Cash→Cash for 08030000099',
  feeMinor: '5000',
  counterparty: { type: 'CUSTOMER', beneficiaryPhone: '08030000099' },
  commission: { commissionMinor: '2500', payable: true, treatment: 'ACCRUE' },
  failureCode: null,
  failureMessage: null,
};

const c2cClaimRow: AgentHistoryItem = {
  id: 'claim-journal-internal-uuid-4',
  type: 'CASH_TO_CASH_CLAIM',
  status: 'COMPLETED',
  amountMinor: '450000',
  currency: 'NGN',
  direction: 'UNKNOWN',
  createdAt: '2026-06-04T11:30:00.000Z',
  completedAt: '2026-06-04T11:30:01.000Z',
  reference: 'CASH_TO_CASH_CLAIM-claim-44',
  narration: 'Cash-to-Cash wallet claim',
  feeMinor: '0',
  counterparty: { type: 'CUSTOMER', beneficiaryPhone: '08030000123' },
  commission: null,
  failureCode: null,
  failureMessage: null,
};

const fundingRow: AgentHistoryItem = {
  id: 'journal-internal-uuid-3',
  type: 'AGENT_FUNDING',
  status: 'COMPLETED',
  amountMinor: '7500000',
  currency: 'NGN',
  direction: 'CREDIT',
  createdAt: '2026-06-01T08:00:00.000Z',
  completedAt: '2026-06-01T08:00:04.000Z',
  reference: 'FUND-77',
  narration: null,
  feeMinor: '0',
  counterparty: { type: 'AGGREGATOR', aggregatorId: 'internal-aggregator-uuid-77' },
  commission: null,
  failureCode: null,
  failureMessage: null,
};

const pageOf = (items: AgentHistoryItem[], hasNextPage = false) => ({
  items,
  pagination: { page: 1, limit: items.length, total: items.length, totalPages: 1, hasNextPage },
});

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  return { client, ...render(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}>
        <QueryClientProvider client={client}>{ui}</QueryClientProvider>
      </SafeAreaProvider>,
    ) };
}

describe('TransactionsScreen (unified Agent history)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({ agentId: 'agent-uuid-1' });
  });

  test('shows the history heading below the branded navigator', async () => {
    mockApi.getAgentTransactions.mockResolvedValue(pageOf([]));
    const { findByTestId, getByText } = wrap(<TransactionsScreen />);
    await findByTestId('history-empty');
    expect(getByText('Transaction History')).toBeTruthy();
  });

  test('B.loading state renders while fetching', () => {
    mockApi.getAgentTransactions.mockReturnValue(new Promise(() => {}));
    const { getByText } = wrap(<TransactionsScreen />);
    expect(getByText('Loading Agent transaction history...')).toBeTruthy();
  });

  test('B.empty state when server returns no rows', async () => {
    mockApi.getAgentTransactions.mockResolvedValue(pageOf([]));
    const { getByTestId, getByText } = wrap(<TransactionsScreen />);
    await waitFor(() => expect(getByTestId('history-empty')).toBeTruthy());
    expect(getByText(/executed Agent transactions will appear here/)).toBeTruthy();
  });

  test('B.populated rows render type/status/amount/time/reference/counterparty safely', async () => {
    mockApi.getAgentTransactions.mockResolvedValue(pageOf([cashInRow, c2cRow, fundingRow]));
    const { getAllByText, getByText, getByTestId, queryByText } = wrap(<TransactionsScreen />);

    await waitFor(() =>
      expect(getByTestId('transaction-row-journal-internal-uuid-1')).toBeTruthy(),
    );
    expect(getAllByText('Cash→Wallet').length).toBeGreaterThan(0); // chip + CASH_IN row label
    expect(getAllByText('Cash→Cash sent').length).toBeGreaterThan(0); // chip + C2C row label
    expect(getByText('Agent Funding')).toBeTruthy(); // unique to the funding row
    // Direction signs from contract field, not string matching:
    expect(getByText('−₦2,500.00')).toBeTruthy();
    expect(getByText('+₦75,000.00')).toBeTruthy();
    // Statuses verbatim from server:
    expect(getAllByText('COMPLETED')).toHaveLength(2);
    expect(getByText('UNCLAIMED')).toBeTruthy();
    // Reference + counterparty safe fields:
    expect(getByText('Ref: CASH_IN-c2w-abc')).toBeTruthy();
    expect(getByText('Customer · beneficiary 080 *** 0099')).toBeTruthy(); // row masks phone
    expect(getByText('Aggregator')).toBeTruthy();
    // Fee/commission rendered where authoritative:
    expect(getByText('Fee ₦50.00')).toBeTruthy();
    expect(getByText('Commission ₦25.00')).toBeTruthy();
    // NEVER internal ids:
    expect(queryByText(/journal-internal|transfer-internal/)).toBeNull();
    expect(queryByText(/internal-aggregator-uuid-77/)).toBeNull();
  });

  test('history filter rail exposes its selected state and retains all service filters', async () => {
    mockApi.getAgentTransactions.mockResolvedValue(pageOf([]));
    const { getByTestId, getByLabelText } = wrap(<TransactionsScreen />);
    await waitFor(() => expect(getByTestId('history-empty')).toBeTruthy());
    expect(getByLabelText('Transaction type filters; scroll to see more')).toBeTruthy();
    expect(getByTestId('filter-all').props.accessibilityState.selected).toBe(true);
    expect(getByTestId('filter-agent_defunding')).toBeTruthy();
    fireEvent.press(getByTestId('filter-cash_in'));
    await waitFor(() =>
      expect(getByTestId('filter-cash_in').props.accessibilityState.selected).toBe(true),
    );
    expect(getByTestId('filter-all').props.accessibilityState.selected).toBe(false);
  });

  test('B.filter chips issue server-side type filters including Cash-to-Cash claims', async () => {
    mockApi.getAgentTransactions.mockResolvedValue(pageOf([cashInRow]));
    const { getByTestId } = wrap(<TransactionsScreen />);
    await waitFor(() => expect(getByTestId('filter-cash_in')).toBeTruthy());
    fireEvent.press(getByTestId('filter-cash_to_cash'));
    await waitFor(() =>
      expect(mockApi.getAgentTransactions).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'CASH_TO_CASH', page: 1 }),
      ),
    );
    await waitFor(() => expect(getByTestId('filter-cash_to_cash_claim')).toBeTruthy());
    fireEvent.press(getByTestId('filter-cash_to_cash_claim'));
    await waitFor(() =>
      expect(mockApi.getAgentTransactions).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'CASH_TO_CASH_CLAIM', page: 1 }),
      ),
    );
  });

  test('B.wallet claim history uses an unsigned amount and safe Customer counterparty', async () => {
    mockApi.getAgentTransactions.mockResolvedValue(pageOf([c2cClaimRow]));
    const { getByTestId, getByText, queryByText } = wrap(<TransactionsScreen />);

    await waitFor(() =>
      expect(getByTestId('transaction-row-claim-journal-internal-uuid-4')).toBeTruthy(),
    );
    expect(getByText('Cash→Cash claim')).toBeTruthy(); // generic filter includes both redemption methods
    expect(getByText('Cash→Cash wallet claim')).toBeTruthy(); // wallet-specific row label
    expect(getByText('₦4,500.00')).toBeTruthy();
    expect(queryByText(/[+−]₦4,500\.00/)).toBeNull();
    expect(getByText('Customer · beneficiary 080 *** 0123')).toBeTruthy(); // row masks phone
    expect(getByText('Ref: CASH_TO_CASH_CLAIM-claim-44')).toBeTruthy();
  });

  test('B.Agent-cash history labels the float credit as cash payout', async () => {
    const agentCashClaimRow = {
      ...c2cClaimRow,
      id: 'claim-agent-float-internal-uuid-5',
      direction: 'CREDIT' as const,
      narration: 'Cash-to-Cash cash payout',
    };
    mockApi.getAgentTransactions.mockResolvedValue(pageOf([agentCashClaimRow]));
    const { getByTestId, getByText } = wrap(<TransactionsScreen />);

    await waitFor(() =>
      expect(getByTestId('transaction-row-claim-agent-float-internal-uuid-5')).toBeTruthy(),
    );
    expect(getByText('Cash→Cash cash payout')).toBeTruthy();
    expect(getByText('+₦4,500.00')).toBeTruthy();
    expect(getByText('Cash→Cash claim')).toBeTruthy();
  });

  test('B.load-more enlarges the page limit while server reports hasNextPage', async () => {
    mockApi.getAgentTransactions.mockResolvedValue({
      items: [cashInRow],
      pagination: { page: 1, limit: 20, total: 25, totalPages: 2, hasNextPage: true },
    });
    const { getByTestId } = wrap(<TransactionsScreen />);
    await waitFor(() => expect(getByTestId('history-load-more')).toBeTruthy());
    mockApi.getAgentTransactions.mockResolvedValue(pageOf([cashInRow]));
    fireEvent.press(getByTestId('history-load-more'));
    await waitFor(() =>
      expect(mockApi.getAgentTransactions).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 40 }),
      ),
    );
  });

  test('A.failure shows sanitized error and retry refetches', async () => {
    mockApi.getAgentTransactions
      .mockRejectedValueOnce(apiError('SQL dump secret 9', 500))
      .mockResolvedValueOnce(pageOf([cashInRow]));
    const { getByText, getByTestId, queryByText } = wrap(<TransactionsScreen />);
    await waitFor(() =>
      expect(getByText('The service is temporarily unavailable. Please retry.')).toBeTruthy(),
    );
    fireEvent.press(getByText(/Try|Retry/));
    await waitFor(() =>
      expect(getByTestId('transaction-row-journal-internal-uuid-1')).toBeTruthy(),
    );
    expect(queryByText(/SQL dump secret 9/)).toBeNull();
  });

  test('A.session-expiry surfaces established message (401 purge stays API-client-side)', async () => {
    mockApi.getAgentTransactions.mockRejectedValue(apiError('Unauthorized', 401));
    const { getByText } = wrap(<TransactionsScreen />);
    await waitFor(() =>
      expect(getByText('Your session has expired. Please log in again.')).toBeTruthy(),
    );
  });

  test('B.tapping a row navigates to the history-derived receipt with small params only', async () => {
    mockApi.getAgentTransactions.mockResolvedValue(pageOf([cashInRow]));
    const { getByTestId } = wrap(<TransactionsScreen />);
    await waitFor(() =>
      expect(getByTestId('transaction-row-journal-internal-uuid-1')).toBeTruthy(),
    );
    fireEvent.press(getByTestId('transaction-row-journal-internal-uuid-1'));
    expect(mockNavigate).toHaveBeenCalledWith('TransactionReceipt', {
      itemId: 'journal-internal-uuid-1',
      filter: undefined,
    });
    const params = mockNavigate.mock.calls[0]?.[1] as any;
    expect(Object.keys(params).sort()).toEqual(['filter', 'itemId']);
  });

  test('B.receipt renders from cached history row; missing row shows honest state', async () => {
    mockApi.getAgentTransactions.mockResolvedValue(pageOf([c2cRow]));
    const { client } = wrap(<TransactionsScreen />);
    await waitFor(() =>
      expect(client.getQueryData(['agent-transactions', 'agent-uuid-1', 'ALL', 20])).toBeTruthy(),
    );

    // Prime cache through screen render, then route to the receipt screen:
    mockRoute = {
      key: 'k',
      name: 'TransactionReceipt',
      params: { itemId: 'transfer-internal-uuid-2' },
    };
    const receiptView = render(
      <QueryClientProvider client={client}>
        <TransactionReceiptScreen />
      </QueryClientProvider>,
    );
    expect(receiptView.getByTestId('history-receipt')).toBeTruthy();
    expect(receiptView.getByTestId('receipt-heading').props.children).toBe(
      'Cash→Cash send Receipt',
    );
    expect(receiptView.getByTestId('receipt-status').props.children).toBe('UNCLAIMED');

    mockRoute = { key: 'k', name: 'TransactionReceipt', params: { itemId: 'not-cached' } };
    const missingView = render(
      <QueryClientProvider client={client}>
        <TransactionReceiptScreen />
      </QueryClientProvider>,
    );
    expect(missingView.getByTestId('history-receipt-missing')).toBeTruthy();

    // Tapping Reload from transaction history fetches from server and recovers the receipt
    mockApi.getAgentTransactions.mockResolvedValueOnce(pageOf([{ ...c2cRow, id: 'not-cached' }]));
    fireEvent.press(missingView.getByTestId('history-receipt-reload'));
    await waitFor(() => expect(missingView.getByTestId('history-receipt')).toBeTruthy());
  });

  test('T13 search filters loaded rows by reference and states its loaded-only scope', async () => {
    mockApi.getAgentTransactions.mockResolvedValue(pageOf([cashInRow, c2cRow]));
    const { getByTestId, getByText, getAllByText, queryByTestId } = wrap(<TransactionsScreen />);
    await waitFor(() => expect(getByTestId('transaction-row-journal-internal-uuid-1')).toBeTruthy());
    // Date-group headings (board 07) are present for populated history.
    expect(getAllByText(/Jun 2026/).length).toBeGreaterThan(0);
    fireEvent.changeText(getByTestId('history-search'), 'C2C-x1');
    await waitFor(() => expect(getByTestId('history-search-scope')).toBeTruthy());
    expect(getByText(/1 of 2 loaded transactions match/)).toBeTruthy();
    expect(queryByTestId('transaction-row-journal-internal-uuid-1')).toBeNull();
    expect(getByTestId('transaction-row-transfer-internal-uuid-2')).toBeTruthy();
    fireEvent.press(getByTestId('history-search-clear'));
    await waitFor(() =>
      expect(getByTestId('transaction-row-journal-internal-uuid-1')).toBeTruthy(),
    );
  });

  test('T11/T13 empty search and empty filter both offer a way back to All', async () => {
    mockApi.getAgentTransactions.mockResolvedValue(pageOf([cashInRow]));
    const view = wrap(<TransactionsScreen />);
    await waitFor(() => expect(view.getByTestId('history-search')).toBeTruthy());
    fireEvent.changeText(view.getByTestId('history-search'), 'no-such-reference');
    await waitFor(() => expect(view.getByTestId('history-empty-clear-search')).toBeTruthy());
    fireEvent.press(view.getByTestId('history-empty-clear-search'));
    await waitFor(() =>
      expect(view.getByTestId('transaction-row-journal-internal-uuid-1')).toBeTruthy(),
    );

    mockApi.getAgentTransactions.mockResolvedValue(pageOf([]));
    fireEvent.press(view.getByTestId('filter-cash_out'));
    await waitFor(() => expect(view.getByTestId('history-empty-clear-filter')).toBeTruthy());
    fireEvent.press(view.getByTestId('history-empty-clear-filter'));
    await waitFor(() =>
      expect(view.getByTestId('filter-all').props.accessibilityState.selected).toBe(true),
    );
  });

  test('T12 receipt masks beneficiary phone on screen and in share text', async () => {
    mockApi.getAgentTransactions.mockResolvedValue(pageOf([c2cRow]));
    const { client } = wrap(<TransactionsScreen />);
    await waitFor(() =>
      expect(client.getQueryData(['agent-transactions', 'agent-uuid-1', 'ALL', 20])).toBeTruthy(),
    );
    mockRoute = {
      key: 'k',
      name: 'TransactionReceipt',
      params: { itemId: 'transfer-internal-uuid-2' },
    };
    const shareSpy = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: Share.sharedAction } as never);
    const receiptView = render(
      <QueryClientProvider client={client}>
        <TransactionReceiptScreen />
      </QueryClientProvider>,
    );
    expect(receiptView.queryByText(/08030000099/)).toBeNull();
    expect(receiptView.getAllByText(/080 \*\*\* 0099/).length).toBeGreaterThan(0);
    fireEvent.press(receiptView.getByTestId('receipt-share'));
    expect(shareSpy).toHaveBeenCalledTimes(1);
    const message = (shareSpy.mock.calls[0]?.[0] as { message: string }).message;
    expect(message).not.toContain('08030000099');
    expect(message).toContain('080 *** 0099');
    expect(message).toContain('C2C-x1');
    shareSpy.mockRestore();
  });

  test('B.load-more paginates cleanly past 100 rows using page=2, limit=100 without triggering backend reset', async () => {
    const makeRows = (prefix: string, count: number): AgentHistoryItem[] =>
      Array.from({ length: count }, (_, idx) => ({ ...cashInRow, id: `${prefix}-${idx}` }));

    mockApi.getAgentTransactions.mockImplementation(
      ({ page, limit }: { page: number; limit: number }) => {
        if (page === 1 && limit < 100) {
          return Promise.resolve({
            items: makeRows(`p1-${limit}`, limit),
            pagination: { page: 1, limit, total: 105, totalPages: 2, hasNextPage: true },
          });
        }
        if (page === 1 && limit === 100) {
          return Promise.resolve({
            items: makeRows('p1-100', 100),
            pagination: { page: 1, limit: 100, total: 105, totalPages: 2, hasNextPage: true },
          });
        }
        return Promise.resolve({
          items: makeRows('p2-100', 5),
          pagination: { page: 2, limit: 100, total: 105, totalPages: 2, hasNextPage: false },
        });
      },
    );

    const { getByTestId, queryByTestId } = wrap(<TransactionsScreen />);
    // Step limit from 20 -> 40 -> 60 -> 80 -> 100
    for (const expectedLimit of [40, 60, 80, 100]) {
      await waitFor(() => expect(getByTestId('history-load-more')).toBeTruthy());
      fireEvent.press(getByTestId('history-load-more'));
      await waitFor(() =>
        expect(mockApi.getAgentTransactions).toHaveBeenCalledWith(
          expect.objectContaining({ page: 1, limit: expectedLimit }),
        ),
      );
    }

    // Next load-more must request page: 2, limit: 100 (NEVER limit: 120)
    await waitFor(() => expect(getByTestId('history-load-more')).toBeTruthy());
    fireEvent.press(getByTestId('history-load-more'));
    await waitFor(() =>
      expect(mockApi.getAgentTransactions).toHaveBeenCalledWith(
        expect.objectContaining({ page: 2, limit: 100 }),
      ),
    );
    expect(mockApi.getAgentTransactions).not.toHaveBeenCalledWith(
      expect.objectContaining({ limit: 120 }),
    );
    await waitFor(() => expect(queryByTestId('history-load-more')).toBeNull());
  });
});
