import React from 'react';
import { fireEvent, render, waitFor, act } from '@testing-library/react-native';

import { BankTransferScreen } from '../src/screens/authenticated/BankTransferScreen';
import { BankDirectoryApi } from '../src/services/bank-directory';
import { BankWithdrawalApi } from '../src/services/bank-withdrawal';
import { ApiClient, NetworkError } from '../src/services/api-client';

/**
 * ARENA 20 — To Banks entry: automatic verification contract (F01/F05/F06/F07/F09),
 * Recent/Saved filtering as the account number is typed, and the fixture-labeled
 * amount/review/PIN presentation (execution intentionally not wired).
 */

jest.setTimeout(30000);

jest.mock('../src/services/api-client', () => {
  class ApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  }
  class NetworkError extends Error {}
  return {
    ApiClient: { get: jest.fn(), post: jest.fn() },
    ApiError,
    NetworkError,
  };
});
jest.mock('../src/services/bank-directory', () => ({
  BankDirectoryApi: { list: jest.fn(), enquire: jest.fn() },
}));
jest.mock('../src/services/bank-withdrawal', () => ({
  BankWithdrawalApi: { listBankBeneficiaries: jest.fn() },
}));

const banks = [
  { bankCode: 'GTB', bankName: 'Guaranty Trust Bank', shortName: 'GTBank', sortCode: '058' },
  { bankCode: 'ZEN', bankName: 'Zenith Bank', shortName: 'Zenith', sortCode: '057' },
];

function renderBankTransfer() {
  const route = { name: 'BankTransfer', key: 'bt', params: undefined } as any;
  const navigation = { navigate: jest.fn(), addListener: jest.fn(), dispatch: jest.fn() } as any;
  return render(<BankTransferScreen route={route} navigation={navigation} />);
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const savedBeneficiary = {
  id: 'bene-1',
  nickname: 'Chidi',
  displayName: 'Chidi Okeke',
  bankCode: 'GTB',
  destinationName: 'Chidi Okeke',
  receivingNumber: '0123456789',
  isVerified: true,
  isActive: true,
  status: 'ACTIVE',
  beneficiaryType: 'BANK_ACCOUNT',
};

const resolvedEnquiry = {
  outcome: 'RESOLVED' as const,
  accountName: 'Chidi Okeke',
  accountNumber: '0123456789',
  accountNumberMasked: '0123****6789',
  resolverReference: 'fixture',
};

beforeEach(() => {
  jest.clearAllMocks();
  (BankDirectoryApi.list as jest.Mock).mockResolvedValue(banks);
  (BankWithdrawalApi.listBankBeneficiaries as jest.Mock).mockResolvedValue([]);
  (ApiClient.get as jest.Mock).mockResolvedValue({ items: [] });
  (BankDirectoryApi.enquire as jest.Mock).mockResolvedValue(resolvedEnquiry);
});

async function openBankPicker(screen: ReturnType<typeof render>) {
  fireEvent.press(screen.getByTestId('bank-picker-toggle'));
  await waitFor(() => expect(screen.getByTestId('bank-option-GTB')).toBeTruthy());
}

async function selectGtb(screen: ReturnType<typeof render>) {
  await openBankPicker(screen);
  fireEvent.press(screen.getByTestId('bank-option-GTB'));
}

test('incomplete input never triggers an enquiry and progression stays disabled', async () => {
  const screen = renderBankTransfer();
  await waitFor(() => expect(screen.getByTestId('bank-account-number')).toBeTruthy());
  await selectGtb(screen);
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '012345678');
  await act(async () => {
    await Promise.resolve();
  });
  expect(BankDirectoryApi.enquire).not.toHaveBeenCalled();
  expect(screen.getByTestId('continue-to-amount').props.accessibilityState?.disabled).toBe(true);
  expect(screen.queryByTestId('bank-amount-stage')).toBeNull();
});

test('a complete number + bank enquiries automatically and gates progression on the result', async () => {
  const deferred = createDeferred<typeof resolvedEnquiry>();
  (BankDirectoryApi.enquire as jest.Mock).mockReturnValue(deferred.promise);
  const screen = renderBankTransfer();
  await waitFor(() => expect(screen.getByTestId('bank-account-number')).toBeTruthy());
  await selectGtb(screen);
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '0123456789');
  await waitFor(() => expect(screen.getByTestId('lookup-checking')).toBeTruthy());
  // No manual Verify button exists anywhere on this screen.
  expect(screen.queryByText('Verify recipient')).toBeNull();
  expect(screen.queryByTestId('bank-amount-stage')).toBeNull();
  deferred.resolve(resolvedEnquiry);
  await waitFor(() => expect(screen.getByTestId('lookup-verified')).toBeTruthy());
  expect(screen.getByText('Chidi Okeke')).toBeTruthy();
  expect(BankDirectoryApi.enquire).toHaveBeenCalledTimes(1);
  expect(BankDirectoryApi.enquire).toHaveBeenCalledWith({
    bankCode: 'GTB',
    accountNumber: '0123456789',
  });
  // Verified → the amount stage appears (the explicit next step of the journey).
  expect(screen.getByTestId('bank-amount-stage')).toBeTruthy();
});

test('stale responses are discarded when the account number changes mid-flight', async () => {
  const first = createDeferred<typeof resolvedEnquiry>();
  const second = createDeferred<typeof resolvedEnquiry>();
  (BankDirectoryApi.enquire as jest.Mock).mockImplementation((input: { accountNumber: string }) =>
    input.accountNumber === '0000000001' ? first.promise : second.promise,
  );
  const screen = renderBankTransfer();
  await waitFor(() => expect(screen.getByTestId('bank-account-number')).toBeTruthy());
  await selectGtb(screen);
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '0000000001');
  await waitFor(() => expect(BankDirectoryApi.enquire).toHaveBeenCalledTimes(1));
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '0000000002');
  await waitFor(() => expect(BankDirectoryApi.enquire).toHaveBeenCalledTimes(2));
  second.resolve({ ...resolvedEnquiry, accountName: 'Second Holder' });
  await waitFor(() => expect(screen.getByText('Second Holder')).toBeTruthy());
  first.resolve({ ...resolvedEnquiry, accountName: 'First Holder' });
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.queryByText('First Holder')).toBeNull();
  expect(screen.getByText('Second Holder')).toBeTruthy();
});

test('changing the account number clears the verified identity immediately', async () => {
  const screen = renderBankTransfer();
  await waitFor(() => expect(screen.getByTestId('bank-account-number')).toBeTruthy());
  await selectGtb(screen);
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '0123456789');
  await waitFor(() => expect(screen.getByTestId('lookup-verified')).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '0123456700');
  expect(screen.queryByTestId('lookup-verified')).toBeNull();
  expect(screen.queryByTestId('bank-amount-stage')).toBeNull();
});

test('changing the bank issues a fresh enquiry bound to the new pair', async () => {
  const screen = renderBankTransfer();
  await waitFor(() => expect(screen.getByTestId('bank-account-number')).toBeTruthy());
  await selectGtb(screen);
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '0123456789');
  await waitFor(() => expect(screen.getByTestId('lookup-verified')).toBeTruthy());
  fireEvent.press(screen.getByTestId('bank-picker-toggle'));
  await waitFor(() => expect(screen.getByTestId('bank-option-ZEN')).toBeTruthy());
  fireEvent.press(screen.getByTestId('bank-option-ZEN'));
  await waitFor(() => expect(BankDirectoryApi.enquire).toHaveBeenCalledTimes(2));
  expect(BankDirectoryApi.enquire).toHaveBeenLastCalledWith({
    bankCode: 'ZEN',
    accountNumber: '0123456789',
  });
});

test('selecting a Saved recipient populates account + bank and re-verifies automatically', async () => {
  (BankWithdrawalApi.listBankBeneficiaries as jest.Mock).mockResolvedValue([savedBeneficiary]);
  const screen = renderBankTransfer();
  await waitFor(() => expect(screen.getByTestId('saved-bene-1')).toBeTruthy());
  // Ensure the directory has fully loaded before the Saved row runs its bank match.
  await openBankPicker(screen);
  fireEvent.press(screen.getByTestId('bank-picker-toggle'));
  fireEvent.press(screen.getByTestId('saved-bene-1'));
  expect(screen.getByTestId('bank-account-number').props.value).toBe('0123456789');
  await waitFor(() => expect(screen.getByTestId('lookup-verified')).toBeTruthy());
  expect(BankDirectoryApi.enquire).toHaveBeenCalledWith({
    bankCode: 'GTB',
    accountNumber: '0123456789',
  });
});

test('an outage shows could-not-check — never a no-match — and keeps progression closed', async () => {
  (BankDirectoryApi.enquire as jest.Mock).mockRejectedValue(new NetworkError('offline'));
  const screen = renderBankTransfer();
  await waitFor(() => expect(screen.getByTestId('bank-account-number')).toBeTruthy());
  await selectGtb(screen);
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '0123456789');
  await waitFor(() => expect(screen.getByTestId('lookup-unavailable')).toBeTruthy());
  expect(screen.getByText(/does not mean the account doesn’t exist/)).toBeTruthy();
  expect(screen.queryByTestId('lookup-not-found')).toBeNull();
  expect(screen.queryByTestId('lookup-verified')).toBeNull();
  expect(screen.queryByTestId('bank-amount-stage')).toBeNull();
  expect(screen.getByTestId('continue-to-amount').props.accessibilityState?.disabled).toBe(true);
});

test('Recent rows filter as the account number is typed and preselect their bank', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({
    items: [
      {
        type: 'EXTERNAL_BANK_TRANSFER',
        counterparty: {
          displayName: 'Chidi',
          bankCode: 'GTB',
          maskedAccountNumber: '****6789',
        },
      },
    ],
  });
  const screen = renderBankTransfer();
  await waitFor(() => expect(screen.getByTestId('recent-section')).toBeTruthy());
  // Fewer than seven digits: the bank-held suffix positions are not reached yet — row visible.
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '012');
  expect(screen.getByTestId('recent-section')).toBeTruthy();
  // Ten digits whose tail matches the last four — still visible.
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '0123456789');
  expect(screen.getByTestId('recent-section')).toBeTruthy();
  // Ten digits with a different tail — filtered out.
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '0123456000');
  expect(screen.queryByTestId('recent-section')).toBeNull();
  // Tapping the recent row preselects its bank and leaves the full number to type.
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '012');
  fireEvent.press(screen.getByTestId('recent-GTB:6789'));
  expect(screen.getByTestId('recent-hint')).toBeTruthy();
  expect(screen.getByTestId('bank-account-number').props.value).toBe('012');
});

test('amount → review renders the labeled fixture presentation with execution disabled', async () => {
  const screen = renderBankTransfer();
  await waitFor(() => expect(screen.getByTestId('bank-account-number')).toBeTruthy());
  await selectGtb(screen);
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '0123456789');
  await waitFor(() => expect(screen.getByTestId('lookup-verified')).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('bank-amount'), '100');
  fireEvent.press(screen.getByTestId('review-transfer'));
  await waitFor(() => expect(screen.getByTestId('fixture-review')).toBeTruthy());
  expect(screen.getByTestId('fixture-quote-label')).toBeTruthy();
  expect(screen.getByText('Fee (fixture):')).toBeTruthy();
  expect(screen.getByText('₦50.00')).toBeTruthy();
  expect(screen.getByText('₦153.75')).toBeTruthy(); // 100.00 + 50.00 + 3.75
  expect(screen.getByTestId('bank-pin')).toBeTruthy();
  expect(screen.getByTestId('bank-confirm').props.accessibilityState?.disabled).toBe(true);
  // No real execution call is ever made from this presentation.
  expect(ApiClient.post).not.toHaveBeenCalled();
});
