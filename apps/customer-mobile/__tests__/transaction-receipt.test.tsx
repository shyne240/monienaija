import { formatDateTime } from '../src/services/presentation';
import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { saveReceiptImage, shareReceiptImage } from '../src/services/receipt-image';

import { TransactionReceiptScreen } from '../src/screens/authenticated/TransactionReceiptScreen';
import { ApiClient, ApiError } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => {
  const actual = jest.requireActual('../src/services/api-client');
  return {
    ...actual,
    ApiClient: { get: jest.fn() },
  };
});

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn().mockResolvedValue(true),
}));

jest.mock('../src/services/receipt-image', () => ({
  saveReceiptImage: jest.fn().mockResolvedValue(undefined),
  shareReceiptImage: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../src/services/bank-directory', () => ({
  useBankName: () => (code: string) => (code === 'LTB001' ? 'Cedar Test Bank' : 'Bank'),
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

const receipt = {
  id: 'receipt-1',
  type: 'WALLET_TRANSFER',
  status: 'COMPLETED',
  amountMinor: '125000',
  currency: 'NGN',
  reference: 'MNJ-RECEIPT-1',
  narration: 'Rent split',
  counterparty: { displayName: 'Chidi Okeke', receivingNumber: '08030000001' },
  createdAt: '2026-11-12T08:00:00.000Z',
};

describe('TransactionReceiptScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (saveReceiptImage as jest.Mock).mockResolvedValue(undefined);
    (shareReceiptImage as jest.Mock).mockResolvedValue(undefined);
    mockParams = { transactionId: 'receipt-1' };
  });

  test('loads and renders the exact transaction receipt', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(receipt);
    const { getByText, getAllByText, getByTestId } = render(<TransactionReceiptScreen />);

    // ARENA 20 board layout stacks the title and shows a clean naira amount.
    await waitFor(() => expect(getByText('Chidi Okeke')).toBeTruthy());
    expect(getByText('Transfer to')).toBeTruthy();
    expect(getAllByText('₦1,250.00').length).toBeGreaterThan(0);
    expect(getByText('MNJ-RECEIPT-1')).toBeTruthy();
    expect(getByText('•••• 0001')).toBeTruthy();
    expect(ApiClient.get).toHaveBeenCalledWith('/customers/me/transactions/receipt-1');

    fireEvent.press(getByTestId('share-receipt'));
    await waitFor(() =>
      expect(shareReceiptImage).toHaveBeenCalledWith(expect.anything(), 'MonieNaija-MNJ-RECEIPT-1'),
    );
  });

  test('never exposes the full recipient number when a display name is absent', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({
      ...receipt,
      narration: null,
      counterparty: { receivingNumber: '08030000001' },
    });
    const { getByText, queryByText, getByLabelText } = render(<TransactionReceiptScreen />);

    await waitFor(() => expect(getByText('Wallet transfer')).toBeTruthy());
    expect(getByText('•••• 0001')).toBeTruthy();
    expect(queryByText('08030000001')).toBeNull();
    await act(async () => {
      fireEvent.press(getByLabelText('Copy receipt'));
    });
    const copiedText = (Clipboard.setStringAsync as jest.Mock).mock.calls[0][0] as string;
    expect(copiedText).toContain('MNJ-RECEIPT-1');
    expect(copiedText).toContain('•••• 0001');
    expect(copiedText).not.toContain('08030000001');
  });

  test('masks a formatted receiving number using only its last four digits', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({
      ...receipt,
      counterparty: { displayName: 'Sample Recipient', receivingNumber: '+234 803-000-0001' },
    });
    const { findByText, queryByText } = render(<TransactionReceiptScreen />);
    expect(await findByText('•••• 0001')).toBeTruthy();
    expect(queryByText('+234 803-000-0001')).toBeNull();
  });

  test('downloads the receipt as a picture and says where it went', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(receipt);
    const { getByTestId, findByText } = render(<TransactionReceiptScreen />);
    await waitFor(() => expect(getByTestId('download-receipt')).toBeTruthy());
    fireEvent.press(getByTestId('download-receipt'));
    expect(await findByText('Receipt saved to your photos.')).toBeTruthy();
    expect(saveReceiptImage).toHaveBeenCalledWith(expect.anything(), 'MonieNaija-MNJ-RECEIPT-1');
  });

  test.each([
    ['PHOTO_PERMISSION', /Allow MonieNaija to save photos/],
    ['Disk is full', /could not be downloaded/],
  ])('explains a failed download (%s) without claiming success', async (reason, copy) => {
    (ApiClient.get as jest.Mock).mockResolvedValue(receipt);
    (saveReceiptImage as jest.Mock).mockRejectedValue(new Error(reason));
    const { getByTestId, findByText, queryByText } = render(<TransactionReceiptScreen />);
    await waitFor(() => expect(getByTestId('download-receipt')).toBeTruthy());
    fireEvent.press(getByTestId('download-receipt'));
    expect(await findByText(copy)).toBeTruthy();
    expect(queryByText('Receipt saved to your photos.')).toBeNull();
  });

  const home = { profile: { displayName: 'Ada Tester' }, receivingIdentity: '8004903056' };
  const answer = (detail: unknown) =>
    (ApiClient.get as jest.Mock).mockImplementation(async (path: string) =>
      path.endsWith('/dashboard') ? home : detail,
    );

  test('states who paid, who received, the fee and the total', async () => {
    answer({
      ...receipt,
      direction: 'SENT',
      feeMinor: '1000',
      vatMinor: '75',
      totalDebitMinor: '126075',
    });
    const { findByText, getByText } = render(<TransactionReceiptScreen />);
    expect(await findByText('Ada Tester\nMonieNaija\n•••• 3056')).toBeTruthy();
    expect(getByText('Chidi Okeke\nMonieNaija\n•••• 0001')).toBeTruthy();
    expect(getByText('Amount sent')).toBeTruthy();
    expect(getByText('₦10.00')).toBeTruthy();
    expect(getByText('₦0.75')).toBeTruthy();
    expect(getByText('₦1,260.75')).toBeTruthy();
    expect(getByText('Rent split')).toBeTruthy();
  });

  test('money received is never described as sent', async () => {
    answer({ ...receipt, direction: 'RECEIVED' });
    const { findByText, getByText, queryByText } = render(<TransactionReceiptScreen />);
    expect(await findByText('Received from')).toBeTruthy();
    expect(getByText('Amount received')).toBeTruthy();
    expect(queryByText('Transfer to')).toBeNull();
    expect(queryByText('Total')).toBeNull();
  });

  test('a bank transfer names the bank', async () => {
    answer({
      ...receipt,
      type: 'EXTERNAL_BANK_TRANSFER',
      direction: 'DEBIT',
      narration: 'TEST RECIPIENT 4321',
      counterparty: {
        displayName: 'TEST RECIPIENT 4321',
        bankCode: 'LTB001',
        maskedAccountNumber: '****4321',
      },
    });
    const { findByText } = render(<TransactionReceiptScreen />);
    expect(await findByText('TEST RECIPIENT 4321\nCedar Test Bank\n•••• 4321')).toBeTruthy();
  });

  test('copies the complete receipt without exposing the full recipient number', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(receipt);
    const { findByLabelText } = render(<TransactionReceiptScreen />);

    await act(async () => {
      fireEvent.press(await findByLabelText('Copy receipt'));
    });
    const copiedText = (Clipboard.setStringAsync as jest.Mock).mock.calls[0][0] as string;
    expect(copiedText).toBe(
      [
        'MonieNaija receipt',
        'Transfer to Chidi Okeke',
        'Amount sent: ₦1,250.00',
        'Status: Completed',
        'Transaction type: Wallet transfer',
        'From: MonieNaija',
        'To: Chidi Okeke, MonieNaija, •••• 0001',
        'Description: Rent split',
        `Date: ${formatDateTime(receipt.createdAt)}`,
        'Reference: MNJ-RECEIPT-1',
      ].join('\n'),
    );
    expect(copiedText).not.toContain('08030000001');
  });

  test('owns an unsupported receipt while retaining the exact row preview', async () => {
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
    (ApiClient.get as jest.Mock).mockRejectedValue(new ApiError('Transaction not found', 404));

    const { getByText, getAllByText, getByTestId, getByLabelText } = render(
      <TransactionReceiptScreen />,
    );

    await waitFor(() => expect(getByText('Receipt unavailable')).toBeTruthy());
    expect(getByText('Wallet funding')).toBeTruthy();
    expect(getAllByText('₦500.00').length).toBeGreaterThan(0);
    fireEvent.press(getByTestId('share-receipt'));
    fireEvent.press(getByTestId('download-receipt'));
    fireEvent.press(getByLabelText('Copy receipt'));
    expect(shareReceiptImage).not.toHaveBeenCalled();
    expect(saveReceiptImage).not.toHaveBeenCalled();
    expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
  });
});
