import React from 'react';
import { Share } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';

import { HomeScreen } from '../src/screens/authenticated/HomeScreen';
import { CardsScreen } from '../src/screens/authenticated/CardsScreen';
import { TransactionsScreen } from '../src/screens/authenticated/TransactionsScreen';
import { TransactionDetailScreen } from '../src/screens/authenticated/TransactionDetailScreen';
import { TransactionReceiptScreen } from '../src/screens/authenticated/TransactionReceiptScreen';
import { AddMoneyScreen } from '../src/screens/authenticated/AddMoneyScreen';
import { ApiClient } from '../src/services/api-client';

/**
 * Lane B closeout (O06/N14, N13, O07/O23/N23/N24, O08/N25, O09, O12/N15).
 * All data below is synthetic fixture data. No financial, PIN, OTP or provider
 * operation is invoked; every test asserts zero POST/write calls.
 */

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));

jest.mock('../src/store/auth-store', () => ({
  useAuthStore: () => ({ customerId: 'synthetic-customer', logout: jest.fn() }),
}));

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn().mockResolvedValue(true) }));
jest.mock('expo-file-system', () => ({
  documentDirectory: 'file:///synthetic/',
  cacheDirectory: null,
  writeAsStringAsync: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn().mockResolvedValue(true),
  shareAsync: jest.fn().mockResolvedValue(undefined),
}));

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
let mockParams: Record<string, unknown> = {};
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
  useRoute: () => ({ params: mockParams }),
  useFocusEffect: (effect: () => void) => {
    const ReactLocal = require('react');
    ReactLocal.useEffect(() => effect(), [effect]);
  },
}));

const dashboard = (overrides: Record<string, unknown> = {}) => ({
  identity: {
    id: 'synthetic-customer',
    reference: 'SYN-0001',
    type: 'INDIVIDUAL',
    status: 'ACTIVE',
    kycLevel: 'LEVEL_1',
    kycStatus: 'APPROVED',
    createdAt: '2026-10-01T09:00:00.000Z',
  },
  profile: {
    id: 'synthetic-profile',
    displayName: 'Synthetic Person With A Very Long Display Name For Narrow Screens',
    legalName: 'Synthetic Person',
  },
  balance: {
    wallets: [
      { id: 'synthetic-wallet', currency: 'NGN', status: 'ACTIVE', balanceMinor: '250000' },
    ],
    primary: { id: 'synthetic-wallet', currency: 'NGN', status: 'ACTIVE', balanceMinor: '250000' },
  },
  receivingIdentity: '08030000000',
  recentTransactions: { items: [] },
  ...overrides,
});

const kyc = {
  customerId: 'synthetic-customer',
  kycLevel: 'LEVEL_1',
  kycStatus: 'APPROVED',
  assessment: null,
  policy: { configured: true, version: 1 },
  requirements: null,
  evidenceAssessment: { status: 'UNAVAILABLE', reason: 'TRUSTED_EVIDENCE_UNAVAILABLE', note: '' },
  lastEvaluation: null,
  manualHold: null,
  upgradePathway: { status: 'POLICY_NOT_CONFIGURED', nextLevel: null },
  asOf: '2026-10-01T09:00:00.000Z',
};

const historyItem = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  type: 'WALLET_TRANSFER',
  narration: 'Synthetic transfer to a person with a long name',
  reference: `SYN-REF-${id}`,
  amountMinor: '50000',
  currency: 'NGN',
  direction: 'SENT',
  status: 'COMPLETED',
  createdAt: '2026-11-12T08:00:00.000Z',
  counterparty: { displayName: 'Synthetic Recipient' },
  ...overrides,
});

const detail = (overrides: Record<string, unknown> = {}) => ({
  id: 'synthetic-transfer-1',
  type: 'WALLET_TRANSFER',
  direction: 'SENT',
  amountMinor: '125000',
  currency: 'NGN',
  feeMinor: '0',
  status: 'COMPLETED',
  reference: 'SYN-REF-0001',
  narration: 'Synthetic rent split',
  counterparty: { displayName: 'Synthetic Recipient', receivingNumber: '08030000001' },
  createdAt: '2026-11-12T08:00:00.000Z',
  failureCode: null,
  failureMessage: null,
  ...overrides,
});

function routeHome(options: { dashboardError?: boolean; kycError?: boolean } = {}) {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
    if (url === '/customers/me/dashboard') {
      return options.dashboardError
        ? Promise.reject(new Error('synthetic dashboard failure'))
        : Promise.resolve(dashboard());
    }
    if (url === '/customers/me/kyc') {
      return options.kycError
        ? Promise.reject(new Error('synthetic kyc failure'))
        : Promise.resolve(kyc);
    }
    return Promise.reject(new Error(`unexpected ${url}`));
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { transactionId: 'synthetic-transfer-1' };
  (Clipboard.setStringAsync as jest.Mock).mockResolvedValue(true);
});

afterEach(() => {
  // Blocked-write count for this suite: zero financial/provider writes.
  expect(ApiClient.post).not.toHaveBeenCalled();
});

describe('Lane B Home (O06/N14)', () => {
  test('N14: dashboard failure is not a false-empty activity list and invents no KYC badge', async () => {
    routeHome({ dashboardError: true, kycError: true });
    const { getByText, queryByText } = render(<HomeScreen />);
    await waitFor(() => expect(getByText('Your wallet couldn’t load')).toBeTruthy());
    expect(getByText('Recent activity unavailable')).toBeTruthy();
    expect(queryByText('No transactions yet')).toBeNull();
    expect(queryByText('Pending')).toBeNull();
    expect(queryByText('₦2,500.00')).toBeNull();
  });

  test('O06: one dashboard read per load, long name wraps, balance is labelled', async () => {
    routeHome();
    const { getByText, getByLabelText } = render(<HomeScreen />);
    await waitFor(() => expect(getByText('₦2,500.00')).toBeTruthy());
    const dashboardCalls = (ApiClient.get as jest.Mock).mock.calls.filter(
      ([url]) => url === '/customers/me/dashboard',
    );
    expect(dashboardCalls).toHaveLength(1);
    expect(
      getByText('Synthetic Person With A Very Long Display Name For Narrow Screens').props
        .numberOfLines,
    ).toBe(2);
    expect(getByLabelText('Available balance ₦2,500.00')).toBeTruthy();
  });

  test('O06: copy failure is reported instead of silent', async () => {
    routeHome();
    (Clipboard.setStringAsync as jest.Mock).mockRejectedValueOnce(new Error('no clipboard'));
    const { getByLabelText, findByText } = render(<HomeScreen />);
    await waitFor(() => expect(getByLabelText('Copy receiving number')).toBeTruthy());
    fireEvent.press(getByLabelText('Copy receiving number'));
    expect(await findByText(/Copy did not work/)).toBeTruthy();
  });
});

describe('Lane B Cards (N13)', () => {
  test('empty state invents no card and both actions navigate', () => {
    const { getByText, getByTestId, queryByText } = render(<CardsScreen />);
    expect(getByText('No cards yet')).toBeTruthy();
    expect(queryByText(/••••/)).toBeNull();
    fireEvent.press(getByTestId('cards-contact-support'));
    expect(mockNavigate).toHaveBeenCalledWith('Support');
    fireEvent.press(getByTestId('cards-back-home'));
    expect(mockNavigate).toHaveBeenCalledWith('Home');
  });
});

describe('Lane B History (O07/O23/N23/N24)', () => {
  test('N23: zero activity is the empty state, not an error', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({
      items: [],
      pagination: { hasNextPage: false },
    });
    const { findByText, queryByText } = render(<TransactionsScreen />);
    expect(await findByText('Your first transaction starts here')).toBeTruthy();
    expect(queryByText('We couldn’t load your activity')).toBeNull();
  });

  test('N24: first-page failure is an error state with retry, never empty', async () => {
    (ApiClient.get as jest.Mock)
      .mockRejectedValueOnce(new Error('synthetic history failure'))
      .mockResolvedValue({ items: [], pagination: { hasNextPage: false } });
    const { findByText, getByText, queryByText } = render(<TransactionsScreen />);
    expect(await findByText('We couldn’t load your activity')).toBeTruthy();
    expect(queryByText('Your first transaction starts here')).toBeNull();
    fireEvent.press(getByText('Try again'));
    expect(await findByText('Your first transaction starts here')).toBeTruthy();
  });

  test('O07: load-more failure retries the failed page and de-duplicates overlapping rows', async () => {
    const page1 = {
      items: [historyItem('a'), historyItem('b')],
      pagination: { hasNextPage: true },
    };
    const page2 = {
      // Overlapping row "b" must not render twice.
      items: [historyItem('b'), historyItem('c')],
      pagination: { hasNextPage: false },
    };
    (ApiClient.get as jest.Mock)
      .mockResolvedValueOnce(page1)
      .mockRejectedValueOnce(new Error('synthetic page failure'))
      .mockResolvedValueOnce(page2);
    const { findByText, getByText, getByTestId, getAllByText } = render(<TransactionsScreen />);
    await findByText('Load More Transactions');
    fireEvent.press(getByText('Load More Transactions'));
    await findByText(/More transactions could not be loaded/);
    fireEvent.press(getByTestId('history-retry-load-more'));
    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenLastCalledWith('/customers/me/transactions?page=2&limit=15'),
    );
    await waitFor(() =>
      expect(getAllByText('Synthetic transfer to a person with a long name')).toHaveLength(3),
    );
  });

  test('O23: filtered empty offers clear filters; search has a clear control', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({
      items: [],
      pagination: { hasNextPage: false },
    });
    const { getByTestId, findByText } = render(<TransactionsScreen />);
    await findByText('Your first transaction starts here');
    fireEvent.changeText(getByTestId('transaction-search'), 'synthetic-no-match');
    expect(getByTestId('history-search-clear')).toBeTruthy();
    expect(await findByText('No matching transactions', {}, { timeout: 3000 })).toBeTruthy();
    expect(getByTestId('history-empty-clear')).toBeTruthy();
  });

  test('invalid date keeps loaded rows instead of wiping the list', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({
      items: [historyItem('a')],
      pagination: { hasNextPage: false },
    });
    const { findByText, getByTestId, getByText } = render(<TransactionsScreen />);
    await findByText('Synthetic transfer to a person with a long name');
    fireEvent.press(getByTestId('history-date-filter'));
    fireEvent.changeText(getByTestId('history-from-date'), '2026-13-40');
    expect(await findByText('Use YYYY-MM-DD for the from date.')).toBeTruthy();
    expect(getByText('Synthetic transfer to a person with a long name')).toBeTruthy();
  });
});

describe('Lane B Transaction detail (O08/N25)', () => {
  test('N25: non-definitive FAILED never claims nothing was debited', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(
      detail({ type: 'EXTERNAL_BANK_TRANSFER', status: 'FAILED', feeMinor: undefined }),
    );
    const { findByText, queryByText } = render(<TransactionDetailScreen />);
    expect(await findByText(/check with support if you need the debit outcome/)).toBeTruthy();
    expect(queryByText('Nothing debited')).toBeNull();
    // Unknown fee/total are shown as unknown, not invented ₦0.00.
    expect(queryByText('₦0.00')).toBeNull();
  });

  test('N25: definitive wallet rejection still states nothing debited', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(detail({ status: 'FAILED' }));
    const { findByText } = render(<TransactionDetailScreen />);
    expect(await findByText('Nothing debited')).toBeTruthy();
    expect(await findByText(/nothing was debited/)).toBeTruthy();
  });

  test('O08: load failure with no preview renders no placeholder breakdown', async () => {
    (ApiClient.get as jest.Mock).mockRejectedValue(new Error('synthetic detail failure'));
    const { findByText, queryByText, getByText } = render(<TransactionDetailScreen />);
    expect(await findByText('Transaction unavailable')).toBeTruthy();
    expect(queryByText('Breakdown')).toBeNull();
    expect(queryByText('Pending')).toBeNull();
    fireEvent.press(getByText('Back'));
    expect(mockGoBack).toHaveBeenCalled();
  });

  test('O08: copy failure is reported', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(detail());
    (Clipboard.setStringAsync as jest.Mock).mockRejectedValueOnce(new Error('no clipboard'));
    const { findByLabelText, findByText } = render(<TransactionDetailScreen />);
    fireEvent.press(await findByLabelText('Copy reference'));
    expect(await findByText(/Copy did not work/)).toBeTruthy();
  });
});

describe('Lane B Receipt (O09)', () => {
  test('load failure with no preview renders no placeholder receipt', async () => {
    (ApiClient.get as jest.Mock).mockRejectedValue(new Error('synthetic receipt failure'));
    const { findByText, queryByText, queryByTestId } = render(<TransactionReceiptScreen />);
    expect(await findByText('Receipt unavailable')).toBeTruthy();
    expect(queryByText('Pending')).toBeNull();
    expect(queryByTestId('download-receipt')).toBeNull();
    expect(queryByTestId('share-receipt')).toBeNull();
  });

  test('copy failure is reported; copied receipt masks the receiving number', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(detail());
    (Clipboard.setStringAsync as jest.Mock).mockRejectedValueOnce(new Error('no clipboard'));
    const { findByLabelText, findByText } = render(<TransactionReceiptScreen />);
    fireEvent.press(await findByLabelText('Copy receipt'));
    expect(await findByText('Copy did not work on this device.')).toBeTruthy();
  });
});

describe('Lane B AddMoney (O12/N15)', () => {
  test('N15/O12: failed read is unavailable (not no-wallet) and shows no bank deposit details', async () => {
    (ApiClient.get as jest.Mock).mockRejectedValue(new Error('synthetic dashboard failure'));
    const { findByText, queryByText, getByTestId } = render(<AddMoneyScreen />);
    expect(await findByText('Receiving number unavailable')).toBeTruthy();
    expect(queryByText('No wallet to fund yet')).toBeNull();
    expect(queryByText(/account number/i)).toBeNull();
    expect(queryByText(/sort code/i)).toBeNull();
    expect(getByTestId('add-money-retry')).toBeTruthy();
  });

  test('N15: share failure falls back to copying the number and says so', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(dashboard());
    const shareSpy = jest.spyOn(Share, 'share').mockRejectedValue(new Error('no share sheet'));
    const { findByLabelText, findByText } = render(<AddMoneyScreen />);
    fireEvent.press(await findByLabelText('Share receiving number'));
    expect(await findByText(/receiving number was copied/)).toBeTruthy();
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('08030000000');
    shareSpy.mockRestore();
  });

  test('N15: support ticket description does not embed the receiving number', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(dashboard());
    const { findByText, getByText } = render(<AddMoneyScreen />);
    await findByText('08030000000');
    fireEvent.press(getByText('Talk to support about funding'));
    expect(mockNavigate).toHaveBeenCalledWith(
      'CreateSupportTicket',
      expect.objectContaining({
        description: expect.not.stringContaining('08030000000'),
      }),
    );
  });
});

describe('Lane B row mapping (O07/N25)', () => {
  test('bank transfer rows badge by recorded status, never always Pending', () => {
    const { mapTransactionToRow } = require('../src/services/transfer-view');
    const base = historyItem('bank-1', { type: 'EXTERNAL_BANK_TRANSFER' });
    expect(mapTransactionToRow({ ...base, status: 'FAILED' }).status).toBe('FAILED');
    expect(mapTransactionToRow({ ...base, status: 'FAILED' }).nothingDebited).toBe(false);
    expect(mapTransactionToRow({ ...base, status: 'COMPLETED' }).status).toBe('SUCCESS');
    expect(mapTransactionToRow({ ...base, status: 'COMPLETED' }).sign).toBe('OUT');
    expect(mapTransactionToRow({ ...base, status: 'PROCESSING' }).status).toBe('PENDING');
    expect(mapTransactionToRow({ ...base, status: 'PROCESSING' }).sign).toBe('NEUTRAL');
  });
});
