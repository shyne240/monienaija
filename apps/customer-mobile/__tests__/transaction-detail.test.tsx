import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';

import { TransactionDetailScreen } from '../src/screens/authenticated/TransactionDetailScreen';
import { ApiClient, ApiError } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => {
  const actual = jest.requireActual('../src/services/api-client');
  return {
    ...actual,
    ApiClient: { get: jest.fn(), post: jest.fn() },
  };
});

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn().mockResolvedValue(true),
}));

const mockNavigate = jest.fn();
let mockParams: Record<string, unknown> = {};
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
  useRoute: () => ({ params: mockParams }),
  // Lane B: screens reload on focus; run the effect once like a first focus.
  useFocusEffect: (effect: () => void) => {
    const ReactLocal = require('react');
    ReactLocal.useEffect(() => effect(), [effect]);
  },
}));

const detail = (overrides: Record<string, unknown> = {}) => ({
  id: 'transfer-1',
  transferId: 'transfer-1',
  type: 'WALLET_TRANSFER',
  direction: 'SENT',
  amountMinor: '125000',
  currency: 'NGN',
  feeMinor: '0',
  status: 'COMPLETED',
  reference: 'MN-REF-0001',
  narration: 'Rent split',
  counterparty: { displayName: 'Chidi Okeke', receivingNumber: '08030000001' },
  createdAt: '2026-11-12T08:00:00.000Z',
  completedAt: '2026-11-12T08:00:04.000Z',
  failureCode: null,
  failureMessage: null,
  ...overrides,
});

describe('TransactionDetailScreen — receipt backed by /customers/me/transactions/:id', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { transactionId: 'transfer-1' };
  });

  test('renders a completed transfer receipt with amount, reference and counterparty', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(detail());
    const { getByText, getAllByText } = render(<TransactionDetailScreen />);

    // ARENA 20: the board shows a clean naira amount (hero + Breakdown), never "NGN ₦…".
    await waitFor(() => expect(getAllByText('₦1,250.00').length).toBeGreaterThan(0));

    expect(getByText('Rent split')).toBeTruthy();
    expect(getByText('Chidi Okeke')).toBeTruthy();
    expect(getAllByText('MN-REF-0001').length).toBeGreaterThan(0);
    expect(getByText('Settled transaction')).toBeTruthy();
    expect(ApiClient.get).toHaveBeenCalledWith('/customers/me/transactions/transfer-1');
  });

  test('uses the exact loaded record rather than stale preview values', async () => {
    mockParams = {
      transactionId: 'transfer-1',
      preview: {
        narration: 'Sent to Old Name',
        amountMinor: 1,
        status: 'PENDING',
        reference: 'OLD-REF',
      },
    };
    (ApiClient.get as jest.Mock).mockResolvedValue(
      detail({ narration: null, feeMinor: '250', totalDebitMinor: '125250' }),
    );
    const { getByText, getAllByText, queryByText } = render(<TransactionDetailScreen />);
    await waitFor(() => expect(getByText('Chidi Okeke')).toBeTruthy());
    expect(getAllByText('₦1,250.00').length).toBeGreaterThan(0);
    expect(getByText('₦2.50')).toBeTruthy();
    expect(getByText('₦1,252.50')).toBeTruthy();
    expect(getByText('Successful')).toBeTruthy();
    expect(getByText('MN-REF-0001')).toBeTruthy();
    expect(queryByText('Sent to Old Name')).toBeNull();
    expect(queryByText('OLD-REF')).toBeNull();
    expect(queryByText('Status: Pending')).toBeNull();
  });

  test('presents a pending transfer as unresolved, never as settled', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(
      detail({ status: 'PENDING', completedAt: null }),
    );
    const { getByText, queryByText } = render(<TransactionDetailScreen />);

    await waitFor(() => expect(getByText('Status: Pending')).toBeTruthy());

    expect(getByText(/still in progress/)).toBeTruthy();
    expect(queryByText('Settled transaction')).toBeNull();
    expect(queryByText(/Completed at/)).toBeNull();
  });

  test('presents a reconciliation-pending transfer without claiming either outcome', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(
      detail({ status: 'PENDING_RECOVERY', completedAt: null }),
    );
    const { getByText, queryByText } = render(<TransactionDetailScreen />);

    await waitFor(() => expect(getByText('Status: Pending')).toBeTruthy());
    expect(getByText(/neither completed nor failed/)).toBeTruthy();
    expect(queryByText(/amount was not moved/)).toBeNull();
  });

  test('maps a recorded failure to plain customer copy, never the raw backend text', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(
      detail({
        status: 'FAILED',
        completedAt: null,
        failureCode: 'INSUFFICIENT_FUNDS',
        failureMessage: 'The source wallet did not have enough funds.',
      }),
    );
    const { getByText, queryByText } = render(<TransactionDetailScreen />);

    await waitFor(() => expect(getByText('Why it did not go through')).toBeTruthy());
    expect(
      getByText('The available balance was too low for this transfer. Nothing was debited.'),
    ).toBeTruthy();
    // Raw backend failure text and machine codes stay in authorized diagnostics only.
    expect(queryByText('The source wallet did not have enough funds.')).toBeNull();
    expect(queryByText('INSUFFICIENT_FUNDS')).toBeNull();
  });

  test('ARENA 20: raw backend identifiers (ledger UUIDs, machine codes) never reach customer-facing failure text', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(
      detail({
        status: 'FAILED',
        completedAt: null,
        failureCode: 'INSUFFICIENT_FUNDS',
        failureMessage:
          'Ledger account 2757a4b9-2054-47e4-b5b5-137a4d12fc25 does not have sufficient balance for this journal',
      }),
    );
    const { getByText, queryAllByText } = render(<TransactionDetailScreen />);

    await waitFor(() => expect(getByText('Why it did not go through')).toBeTruthy());
    expect(
      getByText('The available balance was too low for this transfer. Nothing was debited.'),
    ).toBeTruthy();
    // No part of the raw message, the ledger UUID, or the machine code is rendered anywhere.
    expect(queryAllByText(/Ledger account/)).toHaveLength(0);
    expect(
      queryAllByText(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i),
    ).toHaveLength(0);
    expect(queryAllByText(/INSUFFICIENT_FUNDS/)).toHaveLength(0);
  });

  test('ARENA 20: a definitive rejection shows an attempted amount and "Nothing debited"', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(
      detail({
        status: 'FAILED',
        completedAt: null,
        failureCode: 'INSUFFICIENT_FUNDS',
        failureMessage: 'The source wallet did not have enough funds.',
      }),
    );
    const { getByText, getAllByText, queryByText } = render(<TransactionDetailScreen />);

    await waitFor(() => expect(getByText('Attempted amount')).toBeTruthy());
    // The attempted amount stays visible (hero + breakdown), but nothing implies a debit.
    expect(getAllByText('₦1,250.00').length).toBeGreaterThan(0);
    expect(getByText('Nothing debited')).toBeTruthy();
    expect(getAllByText('₦0.00').length).toBeGreaterThan(0);
    // Both the status explanation and the mapped failure copy state that nothing was debited.
    expect(getAllByText(/Nothing was debited/).length).toBeGreaterThan(0);
    expect(queryByText('Amount sent')).toBeNull();
    expect(queryByText('Settled transaction')).toBeNull();
  });

  test('falls back to the list preview and owns the gap when no detail record exists', async () => {
    mockParams = {
      transactionId: 'funding-1',
      preview: {
        type: 'FUNDING',
        narration: 'Wallet funding',
        reference: 'FUND-1',
        amountMinor: 50000,
        currency: 'NGN',
        status: 'PENDING',
        createdAt: '2026-11-12T09:00:00.000Z',
      },
    };
    (ApiClient.get as jest.Mock).mockRejectedValue(new ApiError('Transfer not found', 404));

    const { getByText, getAllByText, getByLabelText, getByTestId } = render(
      <TransactionDetailScreen />,
    );

    await waitFor(() => expect(getByText('Receipt unavailable')).toBeTruthy());
    expect(getAllByText('Wallet funding').length).toBeGreaterThan(0);
    expect(getAllByText('FUND-1').length).toBeGreaterThan(0);
    expect(getByText(/transaction history still shows the recorded status/)).toBeTruthy();
    fireEvent.press(getByLabelText('Copy reference'));
    fireEvent.press(getByTestId('open-transaction-receipt'));
    expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  test('opens the receipt for the same exact transaction id', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(detail());
    const { getByTestId } = render(<TransactionDetailScreen />);

    await waitFor(() => expect(getByTestId('open-transaction-receipt')).toBeTruthy());
    fireEvent.press(getByTestId('open-transaction-receipt'));

    expect(mockNavigate).toHaveBeenCalledWith('TransactionReceipt', {
      transactionId: 'transfer-1',
      preview: expect.objectContaining({
        reference: 'MN-REF-0001',
        status: 'COMPLETED',
        amountMinor: '125000',
      }),
    });
  });

  test('prefills a support ticket from the receipt without fabricating an identifier', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(detail());
    const { getByText } = render(<TransactionDetailScreen />);

    await waitFor(() => expect(getByText('Get help')).toBeTruthy());
    fireEvent.press(getByText('Get help'));

    expect(mockNavigate).toHaveBeenCalledWith(
      'CreateSupportTicket',
      expect.objectContaining({
        category: 'TRANSFER',
        subject: 'Issue with transaction MN-REF-0001',
        description: expect.stringContaining('MN-REF-0001'),
      }),
    );
  });
});
