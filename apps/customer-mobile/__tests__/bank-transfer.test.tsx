import React from 'react';
import { fireEvent, render, waitFor, act } from '@testing-library/react-native';

import { BankTransferScreen } from '../src/screens/authenticated/BankTransferScreen';
import { BankDirectoryApi } from '../src/services/bank-directory';
import { BankWithdrawalApi } from '../src/services/bank-withdrawal';
import { BankTransferPricingApi } from '../src/services/bank-transfer-pricing';
import { ApiClient, ApiError, NetworkError } from '../src/services/api-client';
import {
  clearPendingBankWithdrawalIntent,
  isStaleIntent,
  loadPendingBankWithdrawalIntent,
  matchesPendingIntent,
} from '../src/services/pending-bank-withdrawal';

/**
 * ARENA 20 — To Banks entry: automatic verification contract (F01/F05/F06/F07/F09),
 * Recent/Saved filtering as the account number is typed, and — since bank execution was
 * authorized — the server-quoted amount/review/PIN → withdrawal-commitment execution →
 * result/track journey with durable idempotency recovery.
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
    ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
    ApiError,
    NetworkError,
  };
});
jest.mock('../src/services/bank-directory', () => ({
  BankDirectoryApi: { list: jest.fn(), enquire: jest.fn() },
}));
jest.mock('../src/services/bank-withdrawal', () => ({
  BankWithdrawalApi: { listBankBeneficiaries: jest.fn(), initiate: jest.fn() },
}));
jest.mock('../src/services/bank-transfer-pricing', () => ({
  BankTransferPricingApi: { preview: jest.fn() },
}));
jest.mock('../src/services/pending-bank-withdrawal', () => ({
  loadPendingBankWithdrawalIntent: jest.fn().mockResolvedValue(null),
  savePendingBankWithdrawalIntent: jest.fn().mockResolvedValue(undefined),
  clearPendingBankWithdrawalIntent: jest.fn().mockResolvedValue(undefined),
  isStaleIntent: jest.fn().mockReturnValue(false),
  matchesPendingIntent: jest.fn().mockReturnValue(true),
}));

jest.mock('../src/store/auth-store', () => ({
  useAuthStore: (select: (state: any) => unknown) =>
    select({ customerId: 'customer-recovery', session: { sessionId: 'session-test' } }),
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
  bankCode: 'GTB',
  outcome: 'RESOLVED' as const,
  accountName: 'Chidi Okeke',
  accountNumber: '0123456789',
  accountNumberMasked: '0123****6789',
  resolverReference: 'fixture',
};

const wallet = { id: 'wallet-1', currency: 'NGN', status: 'ACTIVE', balanceMinor: '1000000' };

const liveQuote = {
  principalMinor: '10000',
  currency: 'NGN',
  feeMinor: '500',
  vatMinor: '375',
  totalDebitMinor: '10875',
  pricingSource: 'APPROVED_RULE' as const,
  feeRuleId: 'rule-1',
  productCode: 'WALLET_TO_BANK',
  beneficiaryId: 'new-1',
  bankCode: 'GTB',
};

const reservedResult = {
  commitmentId: 'commit-1',
  withdrawalId: 'wd-1',
  externalOperationId: 'ext-1',
  state: 'RESERVED' as const,
  replayed: false,
  operationReference: 'OP-123',
};

beforeEach(() => {
  jest.clearAllMocks();
  (loadPendingBankWithdrawalIntent as jest.Mock).mockResolvedValue(null);
  (clearPendingBankWithdrawalIntent as jest.Mock).mockResolvedValue(undefined);
  (isStaleIntent as jest.Mock).mockReturnValue(false);
  (matchesPendingIntent as jest.Mock).mockReturnValue(true);
  (BankDirectoryApi.list as jest.Mock).mockResolvedValue(banks);
  (BankWithdrawalApi.listBankBeneficiaries as jest.Mock).mockResolvedValue([]);
  (BankDirectoryApi.enquire as jest.Mock).mockResolvedValue(resolvedEnquiry);
  (BankTransferPricingApi.preview as jest.Mock).mockResolvedValue(liveQuote);
  (BankWithdrawalApi.initiate as jest.Mock).mockResolvedValue(reservedResult);
  (ApiClient.post as jest.Mock).mockImplementation((url: string) => {
    if (url.includes('bank-accounts')) return Promise.resolve({ id: 'new-1' });
    return Promise.resolve(undefined);
  });
  (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
    if (url.includes('/wallets')) return Promise.resolve([wallet]);
    if (url.includes('withdrawal-commitments/by-idempotency'))
      return Promise.resolve({ state: 'SETTLED' });
    return Promise.resolve({ items: [] });
  });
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
  // Verified identity must be deliberately confirmed before opening the amount step.
  expect(screen.queryByTestId('bank-amount-stage')).toBeNull();
  fireEvent.press(screen.getByTestId('continue-to-amount'));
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
  second.resolve({ ...resolvedEnquiry, accountName: 'Second Holder', accountNumber: '0000000002' });
  await waitFor(() => expect(screen.getByText('Second Holder')).toBeTruthy());
  first.resolve({ ...resolvedEnquiry, accountName: 'First Holder', accountNumber: '0000000001' });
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

async function reachReview(screen: ReturnType<typeof renderBankTransfer>, amountValue = '100') {
  await waitFor(() => expect(screen.getByTestId('bank-account-number')).toBeTruthy());
  await selectGtb(screen);
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '0123456789');
  await waitFor(() => expect(screen.getByTestId('lookup-verified')).toBeTruthy());
  fireEvent.press(screen.getByTestId('continue-to-amount'));
  fireEvent.changeText(screen.getByTestId('bank-amount'), amountValue);
  fireEvent.press(screen.getByTestId('review-transfer'));
  await waitFor(() => expect(screen.getByTestId('transfer-review')).toBeTruthy());
}

test('review creates the recipient binding and renders the server-quoted total', async () => {
  const screen = renderBankTransfer();
  await reachReview(screen);
  // The binding goes through the RESOLVED-gated self-service endpoint with the Save option on.
  expect(ApiClient.post).toHaveBeenCalledWith('/customers/me/banking/beneficiaries/bank-accounts', {
    bankCode: 'GTB',
    accountNumber: '0123456789',
    saveRecipient: true,
  });
  expect(BankTransferPricingApi.preview).toHaveBeenCalledWith({
    beneficiaryId: 'new-1',
    amountMinor: '10000',
    walletId: 'wallet-1',
  });
  expect(screen.getByTestId('quote-source')).toBeTruthy();
  expect(screen.getByText('₦100.00')).toBeTruthy();
  expect(screen.getByTestId('quote-fee').props.children).toBe('₦5.00');
  expect(screen.getByTestId('quote-vat').props.children).toBe('₦3.75');
  expect(screen.getByTestId('quote-total').props.children).toBe('₦108.75');
  expect(screen.getByTestId('save-recipient-toggle')).toBeTruthy();
  expect(screen.getByTestId('bank-confirm').props.accessibilityState?.disabled).toBe(false);
  // Nothing has been submitted yet — execution happens only on Confirm.
  expect(BankWithdrawalApi.initiate).not.toHaveBeenCalled();
});

test('a saved recipient for the typed destination is reused — never recreated or re-saved', async () => {
  (BankWithdrawalApi.listBankBeneficiaries as jest.Mock).mockResolvedValue([savedBeneficiary]);
  (BankTransferPricingApi.preview as jest.Mock).mockResolvedValue({
    ...liveQuote,
    beneficiaryId: 'bene-1',
  });
  const screen = renderBankTransfer();
  await reachReview(screen);
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect(BankTransferPricingApi.preview).toHaveBeenCalledWith(
    expect.objectContaining({ beneficiaryId: 'bene-1' }),
  );
  expect(screen.getByTestId('save-note')).toBeTruthy();
  expect(screen.queryByTestId('save-recipient-toggle')).toBeNull();
});

test('Confirm submits the withdrawal commitment and hands off to track/status recovery', async () => {
  const route = { name: 'BankTransfer', key: 'bt2', params: undefined } as any;
  const navigation = { navigate: jest.fn(), addListener: jest.fn(), dispatch: jest.fn() } as any;
  const screen = render(<BankTransferScreen route={route} navigation={navigation} />);
  await reachReview(screen);
  fireEvent.changeText(screen.getByTestId('bank-pin'), '1234');
  fireEvent.press(screen.getByTestId('bank-confirm'));
  await waitFor(() => expect(screen.getByTestId('bank-transfer-result')).toBeTruthy());
  expect(BankWithdrawalApi.initiate).toHaveBeenCalledTimes(1);
  const [input, key] = (BankWithdrawalApi.initiate as jest.Mock).mock.calls[0]!;
  expect(input).toEqual({
    walletAccountId: 'wallet-1',
    beneficiaryId: 'new-1',
    amountMinor: '10000',
    pin: '1234',
  });
  expect(typeof key).toBe('string');
  expect(key).toMatch(/^bank-transfer-/);
  expect(screen.getByTestId('bank-transfer-result-title').props.children).toBe(
    'Transfer authorised',
  );
  fireEvent.press(screen.getByTestId('track-transfer'));
  expect(navigation.navigate).toHaveBeenCalledWith('TransferStatus', {
    operationReference: 'OP-123',
  });
});

test('a 503 refusal is honest — no no-commitment claim, recovery identity kept', async () => {
  (BankWithdrawalApi.initiate as jest.Mock).mockRejectedValue(
    new ApiError('Bank transfers are not available right now', 503),
  );
  const screen = renderBankTransfer();
  await reachReview(screen);
  fireEvent.changeText(screen.getByTestId('bank-pin'), '1234');
  fireEvent.press(screen.getByTestId('bank-confirm'));
  await waitFor(() =>
    expect(screen.getByTestId('bank-error').props.children).toContain(
      'Do not submit again until you check your history or transfer status for this attempt',
    ),
  );
  expect(screen.queryByTestId('bank-transfer-result')).toBeNull();
  expect(clearPendingBankWithdrawalIntent).not.toHaveBeenCalled();
});

test('an unconfirmed outcome keeps the recovery identity and forbids resubmission', async () => {
  (BankWithdrawalApi.initiate as jest.Mock).mockRejectedValue(new Error('socket hang up'));
  const screen = renderBankTransfer();
  await reachReview(screen);
  fireEvent.changeText(screen.getByTestId('bank-pin'), '1234');
  fireEvent.press(screen.getByTestId('bank-confirm'));
  await waitFor(() =>
    expect(screen.getByTestId('bank-error').props.children).toContain('Do not submit it again'),
  );
  expect(clearPendingBankWithdrawalIntent).not.toHaveBeenCalled();
  expect(screen.queryByTestId('bank-transfer-result')).toBeNull();
});

test('a provider-level 404 at binding creation blocks the review — no quote, no execution', async () => {
  (ApiClient.post as jest.Mock).mockImplementation((url: string) =>
    url.includes('bank-accounts')
      ? Promise.reject(new ApiError('Account not found at the destination bank', 404))
      : Promise.resolve(undefined),
  );
  const screen = renderBankTransfer();
  await waitFor(() => expect(screen.getByTestId('bank-account-number')).toBeTruthy());
  await selectGtb(screen);
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '0123456789');
  await waitFor(() => expect(screen.getByTestId('lookup-verified')).toBeTruthy());
  fireEvent.press(screen.getByTestId('continue-to-amount'));
  fireEvent.changeText(screen.getByTestId('bank-amount'), '100');
  fireEvent.press(screen.getByTestId('review-transfer'));
  await waitFor(() =>
    expect(screen.getByTestId('bank-error').props.children).toContain(
      'Account not found at the destination bank',
    ),
  );
  expect(screen.queryByTestId('transfer-review')).toBeNull();
  expect(BankTransferPricingApi.preview).not.toHaveBeenCalled();
  expect(BankWithdrawalApi.initiate).not.toHaveBeenCalled();
});

test('a failed quote keeps the customer on the amount stage with an honest error', async () => {
  (BankTransferPricingApi.preview as jest.Mock).mockRejectedValue(new ApiError('boom', 500));
  const screen = renderBankTransfer();
  await waitFor(() => expect(screen.getByTestId('bank-account-number')).toBeTruthy());
  await selectGtb(screen);
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '0123456789');
  await waitFor(() => expect(screen.getByTestId('lookup-verified')).toBeTruthy());
  fireEvent.press(screen.getByTestId('continue-to-amount'));
  fireEvent.changeText(screen.getByTestId('bank-amount'), '100');
  fireEvent.press(screen.getByTestId('review-transfer'));
  await waitFor(() =>
    expect(screen.getByTestId('bank-error').props.children).toContain(
      'A transfer quote could not be prepared',
    ),
  );
  expect(screen.getByTestId('bank-amount-stage')).toBeTruthy();
  expect(screen.queryByTestId('transfer-review')).toBeNull();
});

test('the Save option only touches the new binding preference (v2 Part B)', async () => {
  const screen = renderBankTransfer();
  await reachReview(screen);
  fireEvent.press(screen.getByTestId('save-recipient-toggle'));
  await waitFor(() =>
    expect(ApiClient.patch).toHaveBeenCalledWith('/customers/me/banking/beneficiaries/new-1', {
      saved: false,
    }),
  );
  expect(screen.getByText('Save recipient: off')).toBeTruthy();
  fireEvent.press(screen.getByTestId('save-recipient-toggle'));
  await waitFor(() =>
    expect(ApiClient.patch).toHaveBeenLastCalledWith('/customers/me/banking/beneficiaries/new-1', {
      saved: true,
    }),
  );
});

test('a stale unresolved intent is surfaced and cannot be dismissed while RESERVED', async () => {
  (loadPendingBankWithdrawalIntent as jest.Mock).mockResolvedValue({
    customerId: 'customer-recovery',
    walletAccountId: 'wallet-1',
    beneficiaryId: 'bene-1',
    amountMinor: '5000',
    currency: 'NGN',
    idempotencyKey: 'bank-transfer-earlier-key',
    createdAt: '2026-12-01T00:00:00.000Z',
  });
  (isStaleIntent as jest.Mock).mockReturnValue(true);
  (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
    if (url.includes('/wallets')) return Promise.resolve([wallet]);
    if (url.includes('withdrawal-commitments/by-idempotency'))
      return Promise.resolve({ state: 'RESERVED' });
    return Promise.resolve({ items: [] });
  });
  const screen = renderBankTransfer();
  await waitFor(() => expect(screen.getByTestId('stale-recovery-banner')).toBeTruthy());
  fireEvent.press(screen.getByTestId('stale-clear'));
  await waitFor(() =>
    expect(screen.getByTestId('bank-error').props.children).toContain(
      'still pending confirmation on the server',
    ),
  );
  expect(clearPendingBankWithdrawalIntent).not.toHaveBeenCalled();
});

test('a different logical transfer never overwrites an unresolved earlier attempt', async () => {
  (loadPendingBankWithdrawalIntent as jest.Mock).mockResolvedValue({
    customerId: 'customer-recovery',
    walletAccountId: 'wallet-1',
    beneficiaryId: 'bene-1',
    amountMinor: '5000',
    currency: 'NGN',
    idempotencyKey: 'bank-transfer-earlier-key',
    createdAt: '2026-12-01T00:00:00.000Z',
  });
  (isStaleIntent as jest.Mock).mockReturnValue(true);
  (matchesPendingIntent as jest.Mock).mockReturnValue(false);
  (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
    if (url.includes('/wallets')) return Promise.resolve([wallet]);
    if (url.includes('withdrawal-commitments/by-idempotency'))
      return Promise.resolve({ state: 'RESERVED' });
    return Promise.resolve({ items: [] });
  });
  const screen = renderBankTransfer();
  await reachReview(screen);
  fireEvent.changeText(screen.getByTestId('bank-pin'), '1234');
  fireEvent.press(screen.getByTestId('bank-confirm'));
  await waitFor(() =>
    expect(screen.getByTestId('bank-error').props.children).toContain(
      'previous transfer is still pending confirmation',
    ),
  );
  expect(BankWithdrawalApi.initiate).not.toHaveBeenCalled();
});

test('formatted pasted amount is priced as exactly the entered minor units', async () => {
  (BankTransferPricingApi.preview as jest.Mock).mockResolvedValue({
    ...liveQuote,
    principalMinor: '1234567',
    totalDebitMinor: '1235442',
  });
  const screen = renderBankTransfer();
  await reachReview(screen, '₦12,345.67');
  expect(BankTransferPricingApi.preview).toHaveBeenCalledWith(
    expect.objectContaining({ amountMinor: '1234567' }),
  );
  expect(BankWithdrawalApi.initiate).not.toHaveBeenCalled();
});

test('formatted value remains exact through mocked quote and commitment submission', async () => {
  (BankTransferPricingApi.preview as jest.Mock).mockResolvedValue({
    ...liveQuote,
    principalMinor: '543210',
    totalDebitMinor: '544085',
  });
  const screen = renderBankTransfer();
  await reachReview(screen, '₦5,432.10');
  expect(BankTransferPricingApi.preview).toHaveBeenCalledWith(
    expect.objectContaining({ amountMinor: '543210' }),
  );
  fireEvent.changeText(screen.getByTestId('bank-pin'), '1234');
  fireEvent.press(screen.getByTestId('bank-confirm'));
  await waitFor(() => expect(BankWithdrawalApi.initiate).toHaveBeenCalledTimes(1));
  expect(BankWithdrawalApi.initiate).toHaveBeenCalledWith(
    expect.objectContaining({ amountMinor: '543210' }),
    expect.any(String),
  );
});

test('malformed pasted amount is not silently reinterpreted or sent for pricing', async () => {
  const screen = renderBankTransfer();
  await waitFor(() => expect(screen.getByTestId('bank-account-number')).toBeTruthy());
  await selectGtb(screen);
  fireEvent.changeText(screen.getByTestId('bank-account-number'), '0123456789');
  await waitFor(() => expect(screen.getByTestId('lookup-verified')).toBeTruthy());
  fireEvent.press(screen.getByTestId('continue-to-amount'));
  fireEvent.changeText(screen.getByTestId('bank-amount'), '₦1,2');
  fireEvent.press(screen.getByTestId('review-transfer'));
  expect(screen.getByTestId('bank-error')).toBeTruthy();
  expect(BankTransferPricingApi.preview).not.toHaveBeenCalled();
  expect(ApiClient.post).not.toHaveBeenCalled();
});
