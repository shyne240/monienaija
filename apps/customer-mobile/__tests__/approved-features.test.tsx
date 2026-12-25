import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import { MoneyArrivalBanner } from '../src/components/MoneyArrivalBanner';
import { AmountStep, NOTE_MAX_LENGTH } from '../src/components/TransferSteps';
import { TransactionReceiptScreen } from '../src/screens/authenticated/TransactionReceiptScreen';
import { ApiClient } from '../src/services/api-client';
import { checkForMoney, resetMoneyAlerts, useMoneyAlerts } from '../src/services/money-alerts';
import { shareReceiptImage, shareReceiptPdf, saveReceiptPdf } from '../src/services/receipt-image';
import { receiptLines } from '../src/services/receipt-view';
import { SecureStorage } from '../src/services/secure-storage';
import { mapTransactionToRow } from '../src/services/transfer-view';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ...jest.requireActual('../src/services/api-client'),
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));
jest.mock('../src/services/bank-directory', () => ({ useBankName: () => () => 'Bank' }));
jest.mock('../src/services/receipt-image', () => ({
  RECEIPT_PDF_AVAILABLE: true,
  saveReceiptImage: jest.fn().mockResolvedValue(undefined),
  shareReceiptImage: jest.fn().mockResolvedValue(undefined),
  saveReceiptPdf: jest.fn().mockResolvedValue(undefined),
  shareReceiptPdf: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
  useRoute: () => ({ params: { transactionId: 't1' } }),
  useFocusEffect: (effect: () => void) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('react').useEffect(() => effect(), [effect]);
  },
}));

const get = ApiClient.get as jest.Mock;
const received = (id: string, createdAt: string) => ({
  id,
  type: 'money.received',
  title: 'Money received',
  message: 'You received ₦500.00 from Ada Obi.',
  createdAt,
  transactionId: id,
});

describe('money received', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    resetMoneyAlerts();
    await SecureStorage.removeDurable('inbox.seen.c1');
  });
  const old = received('t1', '2026-12-25T08:00:00.000Z');
  const fresh = received('t2', '2026-12-25T09:00:00.000Z');

  test('old activity is not news the first time, and each arrival is announced once', async () => {
    get.mockResolvedValue({ items: [old] });
    await checkForMoney('c1');
    expect(useMoneyAlerts.getState().arrivals).toEqual([]);

    get.mockResolvedValue({ items: [fresh, old] });
    await checkForMoney('c1');
    expect(useMoneyAlerts.getState()).toMatchObject({ arrivals: [fresh], unread: true });

    useMoneyAlerts.getState().dismiss();
    await checkForMoney('c1');
    expect(useMoneyAlerts.getState()).toMatchObject({ arrivals: [], unread: true });
  });

  test('money sent never announces itself', async () => {
    get.mockResolvedValue({ items: [old] });
    await checkForMoney('c1');
    get.mockResolvedValue({ items: [{ ...fresh, type: 'money.sent' }, old] });
    await checkForMoney('c1');
    expect(useMoneyAlerts.getState().arrivals).toEqual([]);
  });

  test('the banner opens the transaction', async () => {
    await SecureStorage.setDurable('inbox.seen.c1', old.createdAt);
    useAuthStore.setState({ isAuthenticated: true, customerId: 'c1' });
    get.mockResolvedValue({ items: [fresh] });
    const view = render(<MoneyArrivalBanner />);
    fireEvent.press(await view.findByText(fresh.message));
    expect(mockNavigate).toHaveBeenCalledWith('TransactionDetail', { transactionId: 't2' });
    view.unmount();
    act(() => useAuthStore.setState({ isAuthenticated: false, customerId: null }));
  });
});

describe('note when sending', () => {
  test('is offered, bounded and cleaned', () => {
    const onNote = jest.fn();
    const view = render(
      <AmountStep
        name="Ada Obi"
        detail="MonieNaija"
        amount="500"
        onAmount={jest.fn()}
        note=""
        onNote={onNote}
        error=""
        busy={false}
        onReview={jest.fn()}
        onChangeRecipient={jest.fn()}
        testIDPrefix="send"
      />,
    );
    const field = view.getByTestId('send-note');
    expect(field.props.maxLength).toBe(NOTE_MAX_LENGTH);
    fireEvent.changeText(field, 'Rent <b>');
    expect(onNote).toHaveBeenCalledWith('Rent b');
  });

  const item = {
    id: 't1',
    type: 'WALLET_TRANSFER',
    status: 'COMPLETED',
    amountMinor: '50000',
    currency: 'NGN',
    direction: 'SENT',
    narration: 'Rent',
    note: 'Rent',
    counterparty: { displayName: 'Ada Obi' },
    createdAt: '2026-12-25T08:00:00.000Z',
  };
  test('keeps the person as the title and shows the note on the receipt', () => {
    expect(mapTransactionToRow(item as never).narration).toBe('Sent to Ada Obi');
    const lines = receiptLines(item as never, { name: 'Me', number: null }, () => 'Bank');
    expect(lines.filter((line) => line.value === 'Rent')).toEqual([
      { label: 'Note', value: 'Rent' },
    ]);
  });
});

describe('receipt as image or PDF', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    get.mockResolvedValue({
      id: 't1',
      type: 'WALLET_TRANSFER',
      status: 'COMPLETED',
      amountMinor: '50000',
      currency: 'NGN',
      reference: 'MN000091',
      createdAt: '2026-12-25T08:00:00.000Z',
    });
  });

  test('sharing asks which, then shares that one', async () => {
    const view = render(<TransactionReceiptScreen />);
    fireEvent.press(await view.findByTestId('share-receipt'));
    await act(async () => fireEvent.press(view.getByTestId('receipt-as-pdf')));
    await waitFor(() =>
      expect(shareReceiptPdf).toHaveBeenCalledWith(expect.anything(), 'MonieNaija-MN000091'),
    );
    expect(shareReceiptImage).not.toHaveBeenCalled();
  });

  test('closing the folder chooser is not an error', async () => {
    (saveReceiptPdf as jest.Mock).mockRejectedValue(new Error('CANCELLED'));
    const view = render(<TransactionReceiptScreen />);
    fireEvent.press(await view.findByTestId('download-receipt'));
    await act(async () => fireEvent.press(view.getByTestId('receipt-as-pdf')));
    await waitFor(() => expect(saveReceiptPdf).toHaveBeenCalled());
    expect(view.queryByText(/could not be downloaded/)).toBeNull();
    expect(view.queryByText('Receipt saved as a PDF.')).toBeNull();
  });
});
