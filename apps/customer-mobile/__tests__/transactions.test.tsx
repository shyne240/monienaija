import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { TransactionsScreen } from '../src/screens/authenticated/TransactionsScreen';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
  },
}));

const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
  }),
}));

/**
 * V1-CUSTOMER-07 — rewritten against the REAL, authenticated,
 * ownership-scoped, UNIFIED `GET /customers/me/transactions` endpoint,
 * which merges Wallet→Wallet, Wallet→Cash, Cash→Wallet, Cash→Cash, and
 * funding activity. The previous version of this test asserted the
 * Wallet→Wallet-only `GET /customers/me/transfers` endpoint.
 */
describe('Transactions Screen History Tests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('should load and render paginated transactions from /customers/me/transactions', async () => {
    const mockTxResponse = {
      items: [
        {
          id: 'tx-uuid-1',
          type: 'WALLET_TRANSFER',
          narration: 'Grocery funding',
          reference: 'ref-grocery-001',
          amountMinor: '4500',
          currency: 'NGN',
          direction: 'SENT',
          status: 'COMPLETED',
          createdAt: new Date().toISOString(),
        },
      ],
    };

    (ApiClient.get as jest.Mock).mockResolvedValueOnce(mockTxResponse);

    const { getByText } = render(<TransactionsScreen />);

    await waitFor(() => {
      expect(ApiClient.get).toHaveBeenCalledWith('/customers/me/transactions?page=1&limit=15');
      expect(getByText('Grocery funding')).toBeTruthy();
      expect(getByText('-₦45.00')).toBeTruthy();
    });
  });

  test('ARENA 20: a definitive rejection shows the attempted amount unsigned with "Nothing debited"', async () => {
    const mockTxResponse = {
      items: [
        {
          id: 'tx-failed-1',
          type: 'WALLET_TRANSFER',
          narration: 'Sent to Chidi Okeke',
          reference: 'ref-failed-1',
          amountMinor: '50000',
          currency: 'NGN',
          direction: 'SENT',
          status: 'FAILED',
          failureCode: 'INSUFFICIENT_FUNDS',
          createdAt: new Date().toISOString(),
          counterparty: { displayName: 'Chidi Okeke' },
        },
        {
          id: 'tx-ok-1',
          type: 'WALLET_TRANSFER',
          narration: 'Sent to Chidi Okeke',
          reference: 'ref-ok-1',
          amountMinor: '50000',
          currency: 'NGN',
          direction: 'SENT',
          status: 'COMPLETED',
          createdAt: new Date().toISOString(),
          counterparty: { displayName: 'Chidi Okeke' },
        },
      ],
    };
    (ApiClient.get as jest.Mock).mockResolvedValueOnce(mockTxResponse);

    const { getByText, getAllByText, getByTestId } = render(<TransactionsScreen />);

    await waitFor(() => expect(getByTestId('transaction-nothing-debited')).toBeTruthy());
    // The rejected row states the attempt without a debit sign; the settled row keeps its minus.
    expect(getByText('₦500.00')).toBeTruthy();
    expect(getAllByText('-₦500.00')).toHaveLength(1);
    expect(getByText('Failed')).toBeTruthy();
    expect(getByText('Successful')).toBeTruthy();
  });

  test('renders every V1 flow type with correct direction, label, and status', async () => {
    const mockTxResponse = {
      items: [
        {
          id: 'w2w-in',
          type: 'WALLET_TRANSFER',
          narration: null,
          reference: 'ref-w2w-in',
          amountMinor: '100000',
          currency: 'NGN',
          direction: 'RECEIVED',
          status: 'COMPLETED',
          createdAt: new Date().toISOString(),
          counterparty: { displayName: 'John Customer' },
        },
        {
          id: 'cash-out',
          type: 'CASH_OUT',
          narration: null,
          reference: 'ref-cash-out',
          amountMinor: '200000',
          currency: 'NGN',
          direction: 'DEBIT',
          status: 'COMPLETED',
          createdAt: new Date().toISOString(),
        },
        {
          id: 'cash-in',
          type: 'CASH_IN',
          narration: null,
          reference: 'ref-cash-in',
          amountMinor: '300000',
          currency: 'NGN',
          direction: 'CREDIT',
          status: 'COMPLETED',
          createdAt: new Date().toISOString(),
        },
        {
          id: 'c2c-pending',
          type: 'CASH_TO_CASH',
          narration: null,
          reference: 'ref-c2c-pending',
          amountMinor: '50000',
          currency: 'NGN',
          direction: 'PENDING',
          status: 'UNCLAIMED',
          createdAt: new Date().toISOString(),
        },
        {
          id: 'c2c-expired',
          type: 'CASH_TO_CASH',
          narration: null,
          reference: 'ref-c2c-expired',
          amountMinor: '60000',
          currency: 'NGN',
          direction: 'EXPIRED',
          status: 'EXPIRED',
          createdAt: new Date().toISOString(),
        },
      ],
    };

    (ApiClient.get as jest.Mock).mockResolvedValueOnce(mockTxResponse);

    const { getByText } = render(<TransactionsScreen />);

    await waitFor(() => {
      expect(getByText('Received from John Customer')).toBeTruthy();
      expect(getByText('+₦1,000.00')).toBeTruthy();

      expect(getByText('Cash Withdrawal via Agent')).toBeTruthy();
      expect(getByText('-₦2,000.00')).toBeTruthy();

      expect(getByText('Cash Deposit via Agent')).toBeTruthy();
      expect(getByText('+₦3,000.00')).toBeTruthy();

      expect(getByText('Cash Transfer Awaiting Claim')).toBeTruthy();
      expect(getByText('Cash Transfer Expired (Unclaimed)')).toBeTruthy();
      // Neutral (not-yet-settled / terminal-unsuccessful) amounts render without a sign.
      expect(getByText('₦500.00')).toBeTruthy();
      expect(getByText('₦600.00')).toBeTruthy();
    });
  });

  test('renders the distinct zero-activity state with the approved design copy', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValueOnce({ items: [] });

    const { getByText, queryByText, getByTestId } = render(<TransactionsScreen />);

    await waitFor(() => {
      expect(getByText('Your first transaction starts here')).toBeTruthy();
    });
    expect(
      getByText('Your wallet activity will appear here when you send or receive money.'),
    ).toBeTruthy();
    expect(getByTestId('history-empty-illustration', { includeHiddenElements: true })).toBeTruthy();
    // The zero-activity state must never borrow the no-search-results copy.
    expect(queryByText('No matching transactions')).toBeNull();
  });

  test('shows an unavailable state on a failed first read and retries safely', async () => {
    (ApiClient.get as jest.Mock).mockRejectedValueOnce(new Error('network down'));

    const { getByText, queryByText, queryByTestId } = render(<TransactionsScreen />);

    await waitFor(() => {
      expect(getByText('We couldn’t load your activity')).toBeTruthy();
    });
    expect(queryByText('Your first transaction starts here')).toBeNull();
    expect(queryByText('No matching transactions')).toBeNull();
    expect(queryByTestId('history-empty-illustration', { includeHiddenElements: true })).toBeNull();
    expect(getByText('Your records may still be available')).toBeTruthy();
    (ApiClient.get as jest.Mock).mockResolvedValueOnce({ items: [] });
    fireEvent.press(getByText('Try again'));
    await waitFor(() => expect(getByText('Your first transaction starts here')).toBeTruthy());
  });

  /**
   * V1-CUSTOMER-09 Part G — tapping "Get help" on a wallet-transfer row
   * navigates to CreateSupportTicket with the existing `relatedTransferId`
   * field (no new backend field invented), fully prefilled and editable.
   */
  test('"Get help" on a WALLET_TRANSFER row prefills category/subject/description and relatedTransferId', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValueOnce({
      items: [
        {
          id: 'transfer-uuid-1',
          type: 'WALLET_TRANSFER',
          narration: 'Rent',
          reference: 'REF-ABC-123',
          amountMinor: '150000',
          currency: 'NGN',
          direction: 'SENT',
          status: 'COMPLETED',
          createdAt: new Date('2026-01-15T10:00:00Z').toISOString(),
        },
      ],
    });

    const { findByTestId } = render(<TransactionsScreen />);
    const helpButton = await findByTestId('transaction-row-get-help');
    fireEvent.press(helpButton);

    expect(mockNavigate).toHaveBeenCalledWith(
      'CreateSupportTicket',
      expect.objectContaining({
        category: 'TRANSFER',
        relatedTransferId: 'transfer-uuid-1',
        subject: expect.stringContaining('REF-ABC-123'),
        description: expect.stringContaining('REF-ABC-123'),
      }),
    );
    // No fundingRequestId should leak onto an unrelated WALLET_TRANSFER context.
    expect(
      (mockNavigate.mock.calls[0][1] as Record<string, unknown>).fundingRequestId,
    ).toBeUndefined();
  });

  test('"Get help" on a FUNDING row prefills fundingRequestId instead of relatedTransferId', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValueOnce({
      items: [
        {
          id: 'funding-uuid-1',
          type: 'FUNDING',
          narration: 'Wallet top-up',
          reference: 'FUND-REF-9',
          amountMinor: '500000',
          currency: 'NGN',
          direction: 'RECEIVED',
          status: 'COMPLETED',
          createdAt: new Date('2026-01-10T10:00:00Z').toISOString(),
        },
      ],
    });

    const { findByTestId } = render(<TransactionsScreen />);
    fireEvent.press(await findByTestId('transaction-row-get-help'));

    expect(mockNavigate).toHaveBeenCalledWith(
      'CreateSupportTicket',
      expect.objectContaining({ category: 'FUNDING', fundingRequestId: 'funding-uuid-1' }),
    );
    expect(
      (mockNavigate.mock.calls[0][1] as Record<string, unknown>).relatedTransferId,
    ).toBeUndefined();
  });

  test('"Get help" on a CASH_TO_CASH row embeds the reference in the description with no new id field', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValueOnce({
      items: [
        {
          id: 'c2c-uuid-1',
          type: 'CASH_TO_CASH',
          narration: null,
          reference: 'C2C-REF-7',
          amountMinor: '200000',
          currency: 'NGN',
          direction: 'SENT',
          status: 'UNCLAIMED',
          createdAt: new Date('2026-01-05T10:00:00Z').toISOString(),
        },
      ],
    });

    const { findByTestId } = render(<TransactionsScreen />);
    fireEvent.press(await findByTestId('transaction-row-get-help'));

    const [, params] = mockNavigate.mock.calls[0];
    expect(params).toEqual(
      expect.objectContaining({
        category: 'CASH_TO_CASH',
        description: expect.stringContaining('C2C-REF-7'),
      }),
    );
    expect(params.relatedTransferId).toBeUndefined();
    expect(params.fundingRequestId).toBeUndefined();
  });

  test('opens the exact transaction and passes its row preview to the receipt route', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValueOnce({
      items: [
        {
          id: 'exact-transfer-42',
          type: 'WALLET_TRANSFER',
          narration: 'Rent split',
          reference: 'EXACT-42',
          amountMinor: '125000',
          currency: 'NGN',
          direction: 'SENT',
          status: 'COMPLETED',
          createdAt: '2026-01-15T10:00:00.000Z',
        },
      ],
    });

    const { findByLabelText } = render(<TransactionsScreen />);
    fireEvent.press(await findByLabelText(/Rent split/));

    expect(mockNavigate).toHaveBeenCalledWith('TransactionDetail', {
      transactionId: 'exact-transfer-42',
      preview: expect.objectContaining({
        reference: 'EXACT-42',
        status: 'COMPLETED',
        amountMinor: 125000,
      }),
    });
  });

  test('debounces search and sends recipient/reference text plus an exact amount', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValueOnce({ items: [] }).mockResolvedValueOnce({
      items: [
        {
          id: 'amount-match',
          type: 'WALLET_TRANSFER',
          narration: 'Sent to Amaka Obi',
          reference: 'AMAKA-45',
          amountMinor: '4500',
          currency: 'NGN',
          direction: 'SENT',
          status: 'COMPLETED',
          createdAt: '2026-01-15T10:00:00.000Z',
        },
      ],
    });

    const { getByTestId, findByText } = render(<TransactionsScreen />);
    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenCalledWith('/customers/me/transactions?page=1&limit=15'),
    );

    fireEvent.changeText(getByTestId('transaction-search'), '45.00');

    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenCalledWith(
        '/customers/me/transactions?page=1&limit=15&amount=45.00',
      ),
    );
    expect(await findByText('Sent to Amaka Obi')).toBeTruthy();
  });

  test('loads the next server page and resets to page one when filters change', async () => {
    const first = {
      id: 'page-one',
      type: 'WALLET_TRANSFER',
      narration: 'Page one transfer',
      reference: 'PAGE-1',
      amountMinor: '1000',
      currency: 'NGN',
      direction: 'SENT',
      status: 'COMPLETED',
      createdAt: '2026-01-15T10:00:00.000Z',
    };
    const second = {
      ...first,
      id: 'page-two',
      narration: 'Page two transfer',
      reference: 'PAGE-2',
    };
    (ApiClient.get as jest.Mock)
      .mockResolvedValueOnce({
        items: [first],
        pagination: { page: 1, limit: 15, hasNextPage: true },
      })
      .mockResolvedValueOnce({
        items: [second],
        pagination: { page: 2, limit: 15, hasNextPage: false },
      })
      .mockResolvedValueOnce({
        items: [first],
        pagination: { page: 1, limit: 15, hasNextPage: false },
      });

    const { findByText, getByText, getByTestId } = render(<TransactionsScreen />);
    expect(await findByText('Page one transfer')).toBeTruthy();
    fireEvent.press(getByText('Load More Transactions'));

    expect(await findByText('Page two transfer')).toBeTruthy();
    expect(ApiClient.get).toHaveBeenCalledWith('/customers/me/transactions?page=2&limit=15');

    fireEvent.changeText(getByTestId('transaction-search'), 'Page one');
    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenCalledWith(
        '/customers/me/transactions?page=1&limit=15&q=Page%20one',
      ),
    );
    expect(await findByText('Page one transfer')).toBeTruthy();
  });

  test('applies date and status filters in the server query', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({ items: [] });
    const { getByTestId } = render(<TransactionsScreen />);
    await waitFor(() => expect(ApiClient.get).toHaveBeenCalled());

    fireEvent.press(getByTestId('history-date-filter'));
    fireEvent.changeText(getByTestId('history-from-date'), '2026-01-01');
    fireEvent.changeText(getByTestId('history-to-date'), '2026-01-31');
    fireEvent.press(getByTestId('history-status-filter'));
    fireEvent.press(getByTestId('history-status-completed'));

    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenCalledWith(
        '/customers/me/transactions?page=1&limit=15&status=COMPLETED&from=2026-01-01&to=2026-01-31',
      ),
    );
  });

  test('offers a clear recovery action for an empty filtered result', async () => {
    const item = {
      id: 'recoverable-1',
      type: 'WALLET_TRANSFER',
      narration: 'Recoverable transfer',
      reference: 'RECOVER-1',
      amountMinor: '1000',
      currency: 'NGN',
      direction: 'SENT',
      status: 'COMPLETED',
      createdAt: '2026-01-15T10:00:00.000Z',
    };
    (ApiClient.get as jest.Mock)
      .mockResolvedValueOnce({ items: [item] })
      .mockResolvedValueOnce({ items: [] })
      .mockResolvedValueOnce({ items: [item] });

    const { getByTestId, findByText, queryByText } = render(<TransactionsScreen />);
    expect(await findByText('Recoverable transfer')).toBeTruthy();

    fireEvent.changeText(getByTestId('transaction-search'), 'no-such-record');
    expect(await findByText('No matching transactions')).toBeTruthy();
    fireEvent.press(getByTestId('history-empty-clear'));

    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenCalledWith('/customers/me/transactions?page=1&limit=15'),
    );
    expect(await findByText('Recoverable transfer')).toBeTruthy();
    expect(queryByText('No matching transactions')).toBeNull();
  });
});
