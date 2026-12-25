import { formatDateTime } from '../src/services/presentation';
import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';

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

jest.mock('expo-file-system', () => ({
  documentDirectory: 'file:///documents/',
  cacheDirectory: 'file:///cache/',
  writeAsStringAsync: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('expo-sharing', () => ({
  isAvailableAsync: jest.fn().mockResolvedValue(true),
  shareAsync: jest.fn().mockResolvedValue(undefined),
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

const shareSpy = jest.spyOn(Share, 'share');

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
    shareSpy.mockResolvedValue({ action: 'sharedAction' });
    (FileSystem.writeAsStringAsync as jest.Mock).mockResolvedValue(undefined);
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(true);
    (Sharing.shareAsync as jest.Mock).mockResolvedValue(undefined);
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
      expect(shareSpy).toHaveBeenCalledWith(
        expect.objectContaining({ message: expect.stringContaining('MNJ-RECEIPT-1') }),
      ),
    );
  });

  test('never exposes the full recipient number when a display name is absent', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({
      ...receipt,
      narration: null,
      counterparty: { receivingNumber: '08030000001' },
    });
    const { getByText, queryByText, getByTestId, getByLabelText } = render(
      <TransactionReceiptScreen />,
    );

    await waitFor(() => expect(getByText('Wallet transfer')).toBeTruthy());
    expect(getByText('•••• 0001')).toBeTruthy();
    expect(queryByText('08030000001')).toBeNull();
    fireEvent.press(getByTestId('share-receipt'));
    await waitFor(() => expect(shareSpy).toHaveBeenCalled());
    const message = shareSpy.mock.calls[0][0].message as string;
    expect(message).toContain('•••• 0001');
    expect(message).not.toContain('08030000001');

    await act(async () => {
      fireEvent.press(getByLabelText('Copy receipt'));
    });
    const copiedText = (Clipboard.setStringAsync as jest.Mock).mock.calls[0][0] as string;
    expect(copiedText).toBe(message);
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

  test('downloads the exact receipt as a local file and opens the save/share sheet', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(receipt);
    const { getByTestId } = render(<TransactionReceiptScreen />);

    await waitFor(() => expect(getByTestId('download-receipt')).toBeTruthy());
    fireEvent.press(getByTestId('download-receipt'));

    await waitFor(() =>
      expect(FileSystem.writeAsStringAsync).toHaveBeenCalledWith(
        'file:///documents/MonieNaija-MNJ-RECEIPT-1.txt',
        expect.stringContaining('MNJ-RECEIPT-1'),
      ),
    );
    expect(Sharing.shareAsync).toHaveBeenCalledWith(
      'file:///documents/MonieNaija-MNJ-RECEIPT-1.txt',
      expect.objectContaining({ mimeType: 'text/plain', dialogTitle: 'Save receipt' }),
    );
  });

  test('reports a local write failure without opening the save/share sheet', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(receipt);
    (FileSystem.writeAsStringAsync as jest.Mock).mockRejectedValue(new Error('Disk is full'));
    const { getByTestId, findByText } = render(<TransactionReceiptScreen />);

    await waitFor(() => expect(getByTestId('download-receipt')).toBeTruthy());
    fireEvent.press(getByTestId('download-receipt'));

    expect(await findByText('The receipt could not be downloaded on this device.')).toBeTruthy();
    expect(Sharing.isAvailableAsync).not.toHaveBeenCalled();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  test('reports unavailable file sharing after writing the local receipt', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(receipt);
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(false);
    const { getByTestId, findByText } = render(<TransactionReceiptScreen />);

    await waitFor(() => expect(getByTestId('download-receipt')).toBeTruthy());
    fireEvent.press(getByTestId('download-receipt'));

    expect(await findByText('The receipt could not be downloaded on this device.')).toBeTruthy();
    expect(FileSystem.writeAsStringAsync).toHaveBeenCalled();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
  });

  test('reports a cancelled or failed save/share sheet without claiming success', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(receipt);
    (Sharing.shareAsync as jest.Mock).mockRejectedValue(new Error('Share sheet cancelled'));
    const { getByTestId, findByText, queryByText } = render(<TransactionReceiptScreen />);

    await waitFor(() => expect(getByTestId('download-receipt')).toBeTruthy());
    fireEvent.press(getByTestId('download-receipt'));

    expect(await findByText('The receipt could not be downloaded on this device.')).toBeTruthy();
    expect(queryByText('Receipt downloaded')).toBeNull();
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
        '•••• 0001',
        'Amount: ₦1,250.00',
        `Date: ${formatDateTime(receipt.createdAt)}`,
        'Status: Completed',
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
    expect(shareSpy).not.toHaveBeenCalled();
    expect(FileSystem.writeAsStringAsync).not.toHaveBeenCalled();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
  });
});
