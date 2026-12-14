import React from 'react';
import { render, fireEvent, waitFor, act } from '@testing-library/react-native';
import { QuotedSendMoneyScreen } from '../src/screens/authenticated/QuotedSendMoneyScreen';
import { ApiClient, ApiError } from '../src/services/api-client';
import { SecureStorage } from '../src/services/secure-storage';

jest.setTimeout(30000);

jest.mock('../src/services/api-client', () => {
  const actual = jest.requireActual('../src/services/api-client');
  return { ...actual, ApiClient: { get: jest.fn(), post: jest.fn() } };
});
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: jest.fn() }) }));
let mockOwnerId = 'owner-test';
let mockSessionId = 'session-test';
jest.mock('../src/store/auth-store', () => {
  const getAuthState = () => ({
    customerId: mockOwnerId,
    session: { sessionId: mockSessionId },
  });
  type MockAuthState = ReturnType<typeof getAuthState>;
  const useAuthStore = Object.assign(
    <T,>(select: (state: MockAuthState) => T) => select(getAuthState()),
    { getState: getAuthState },
  );
  return { useAuthStore };
});
const recipient = {
  ownerType: 'AGENT',
  ownerId: 'recipient',
  walletId: 'dest',
  receivingNumber: '8000000001',
  display: 'Ada',
  status: 'ACTIVE',
};
const quote = {
  quoteId: 'quote-1',
  sourceWalletId: 'source',
  destinationWalletId: 'dest',
  recipientType: 'AGENT',
  recipientId: 'recipient',
  amountMinor: '10050',
  feeMinor: '100',
  vatMinor: '8',
  totalDebitMinor: '10158',
  currency: 'NGN',
  expiresAt: '2099-01-01T00:00:00.000Z',
  status: 'ACTIVE',
};
const receipt = {
  id: 'transfer-1',
  status: 'COMPLETED',
  paymentReference: 'MN123',
  completedAt: '2026-01-01T00:00:00Z',
};
const base = '/customers/me';
const key = 'p2p.confirm.owner-test';

afterEach(() => {
  jest.restoreAllMocks();
});

beforeEach(async () => {
  jest.clearAllMocks();
  mockOwnerId = 'owner-test';
  mockSessionId = 'session-test';
  await SecureStorage.removeDurable(key);
  await SecureStorage.removeDurable('p2p.confirm.other-owner');
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    if (path.includes('transfer-recipient')) return recipient;
    if (path.includes('transfer-quotes/'))
      return { ...quote, status: 'USED', sessionMatches: false, receipt };
    throw new Error('unexpected');
  });
  (ApiClient.post as jest.Mock).mockImplementation(async (path: string) =>
    path.endsWith('/confirm') ? receipt : quote,
  );
});

async function prepare(screen: ReturnType<typeof render>) {
  await waitFor(() => expect(screen.getByTestId('recipient-number')).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('recipient-number'), '0800000001');
  // F01 — the lookup is automatic; F02 — the matched holder is explicitly selected.
  await waitFor(() => expect(screen.getByTestId('recipient-name')).toBeTruthy());
  fireEvent.press(screen.getByTestId('select-recipient'));
  fireEvent.changeText(screen.getByTestId('send-amount'), '100.50');
  fireEvent.press(screen.getByText('Review fees'));
  await waitFor(() => expect(screen.getByTestId('quote-summary')).toBeTruthy());
}

test('resolves phone, displays server fees, confirms with PIN and shows receipt', async () => {
  const screen = render(<QuotedSendMoneyScreen />);
  await prepare(screen);
  // ARENA 20 board review card: labels sit left, server values right.
  expect(screen.getByText('Fee:')).toBeTruthy();
  expect(screen.getByText('₦1.00')).toBeTruthy();
  expect(screen.getByText('VAT:')).toBeTruthy();
  expect(screen.getByText('₦0.08')).toBeTruthy();
  expect(screen.getByText('Total debit:')).toBeTruthy();
  expect(screen.getByText('₦101.58')).toBeTruthy();
  expect(ApiClient.post).toHaveBeenCalledWith(
    `${base}/transfer-quotes`,
    expect.objectContaining({ destinationWalletId: 'dest', amountMinor: '10050', currency: 'NGN' }),
    expect.anything(),
  );
  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  fireEvent.press(screen.getByText('Confirm transfer'));
  await waitFor(() => expect(screen.getByTestId('transfer-receipt')).toBeTruthy());
  expect(ApiClient.post).toHaveBeenCalledWith(
    `${base}/transfer-quotes/quote-1/confirm`,
    { pin: '1234' },
    { idempotencyKey: 'confirm:quote-1', preserveSessionOn401: true },
  );
  expect(await SecureStorage.getDurable(key)).toBeNull();
});

// ARENA 20 — N18 (v8 p43): expired pricing is surfaced for review, never silently confirmed.
test('an expired quote switches the review to the refresh state and never confirms silently', async () => {
  const expiredQuote = {
    ...quote,
    quoteId: 'quote-expired',
    expiresAt: '2020-01-01T00:00:00.000Z',
  };
  let quoteCalls = 0;
  (ApiClient.post as jest.Mock).mockImplementation(async (path: string) => {
    if (path.endsWith('/confirm')) return receipt;
    quoteCalls += 1;
    return quoteCalls === 1 ? expiredQuote : quote;
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await prepare(screen);

  // v8 p43 copy, verbatim — PIN entry and Confirm are unreachable while expired.
  expect(screen.getByTestId('quote-expired-refresh')).toBeTruthy();
  expect(screen.getByText("Let's refresh your quote")).toBeTruthy();
  expect(
    screen.getByText(
      'This quote has expired. Review the updated amount and fees before confirming.',
    ),
  ).toBeTruthy();
  expect(screen.queryByTestId('send-pin')).toBeNull();
  expect(screen.queryByText('Confirm transfer')).toBeNull();
  expect(ApiClient.post).not.toHaveBeenCalledWith(
    `${base}/transfer-quotes/${expiredQuote.quoteId}/confirm`,
    expect.anything(),
    expect.anything(),
  );

  // Cancel returns to the recipient stage with nothing persisted.
  fireEvent.press(screen.getByText('Cancel'));
  await waitFor(() => expect(screen.getByTestId('recipient-number')).toBeTruthy());
  expect(await SecureStorage.getDurable(key)).toBeNull();

  // "Get updated quote" re-quotes the same recipient/amount; a fresh quote restores confirmation.
  await prepare(screen);
  await waitFor(() => expect(screen.getByTestId('send-pin')).toBeTruthy());
  expect(screen.queryByTestId('quote-expired-refresh')).toBeNull();
  expect(ApiClient.post).toHaveBeenCalledWith(
    `${base}/transfer-quotes`,
    expect.objectContaining({ destinationWalletId: 'dest', amountMinor: '10050', currency: 'NGN' }),
    expect.anything(),
  );

  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  fireEvent.press(screen.getByText('Confirm transfer'));
  await waitFor(() => expect(screen.getByTestId('transfer-receipt')).toBeTruthy());
  expect(ApiClient.post).toHaveBeenCalledWith(
    `${base}/transfer-quotes/quote-1/confirm`,
    { pin: '1234' },
    { idempotencyKey: 'confirm:quote-1', preserveSessionOn401: true },
  );
});

test('ambiguous response persists quote and key but not PIN, then recovers after remount', async () => {
  (ApiClient.post as jest.Mock).mockImplementation(async (path: string) => {
    if (path.endsWith('/confirm')) throw new Error('lost response');
    return quote;
  });
  const first = render(<QuotedSendMoneyScreen />);
  await prepare(first);
  fireEvent.changeText(first.getByTestId('send-pin'), '1234');
  fireEvent.press(first.getByText('Confirm transfer'));
  await waitFor(() => expect(first.getByTestId('pending-notice')).toBeTruthy());
  const saved = await SecureStorage.getDurable(key);
  expect(saved).toContain('confirm:quote-1');
  expect(saved).not.toContain('1234');
  first.unmount();
  const second = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(second.getByTestId('pending-notice')).toBeTruthy());
  expect(second.queryByTestId('recipient-number')).toBeNull();
  fireEvent.press(second.getByText('Check transfer status'));
  await waitFor(() => expect(second.getByTestId('transfer-receipt')).toBeTruthy());
  expect(await SecureStorage.getDurable(key)).toBeNull();
});

test('unavailable durable storage blocks sending', async () => {
  jest.spyOn(SecureStorage, 'getDurable').mockRejectedValueOnce(new Error('no storage'));
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByText(/Recovery storage is unavailable/)).toBeTruthy());
  expect(screen.queryByText('Verify recipient')).toBeNull();
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('saved customer recipients use existing beneficiary management and are reverified', async () => {
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries')
      return {
        items: [{ id: 'saved', nickname: 'Friend', receivingNumber: '8000000001', isActive: true }],
      };
    if (path.includes('transfer-recipient')) return { ...recipient, ownerType: 'CUSTOMER' };
    throw new Error('unexpected');
  });
  (ApiClient.post as jest.Mock).mockResolvedValue({
    id: 'saved2',
    nickname: 'Ada',
    receivingNumber: '8000000001',
    isActive: true,
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByText('Saved: Friend')).toBeTruthy());
  fireEvent.press(screen.getByText('Saved: Friend'));
  await waitFor(() => expect(screen.getByTestId('recipient-name')).toBeTruthy());
  fireEvent.press(screen.getByTestId('select-recipient'));
  await waitFor(() => expect(screen.getByText('Save recipient')).toBeTruthy());
  fireEvent.press(screen.getByText('Save recipient'));
  await waitFor(() =>
    expect(ApiClient.post).toHaveBeenCalledWith('/customers/me/beneficiaries', {
      beneficiaryIdentifier: '8000000001',
      nickname: 'Ada',
    }),
  );
});

// ARENA 17: an unknown confirmation retries only after authoritative same-key NOT_FOUND status.
test('an unknown confirmation retries only after authoritative same-key NOT_FOUND status', async () => {
  (ApiClient.post as jest.Mock)
    .mockImplementationOnce(async () => quote)
    .mockRejectedValueOnce(new Error('lost'));
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    if (path.includes('transfer-recipient')) return recipient;
    if (path.includes('transfer-quotes/'))
      return {
        ...quote,
        status: 'ACTIVE',
        sessionMatches: true,
        receipt: null,
        confirmationOutcome: { state: 'NOT_FOUND' },
      };
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await prepare(screen);
  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  fireEvent.press(screen.getByText('Confirm transfer'));
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toBeTruthy());
  expect(screen.queryByTestId('send-pin')).toBeNull();
  expect(screen.queryByText('Retry same confirmation')).toBeNull();

  fireEvent.press(screen.getByText('Check transfer status'));
  await waitFor(() => expect(screen.getByText(/no recorded result for this key/)).toBeTruthy());
  (ApiClient.post as jest.Mock).mockResolvedValueOnce(receipt);
  fireEvent.changeText(screen.getByTestId('send-pin'), '4321');
  fireEvent.press(screen.getByText('Retry same confirmation'));
  await waitFor(() => expect(screen.getByTestId('transfer-receipt')).toBeTruthy());
  expect(ApiClient.get).toHaveBeenCalledWith(`${base}/transfer-quotes/quote-1`, {
    idempotencyKey: 'confirm:quote-1',
  });
  expect(ApiClient.post).toHaveBeenLastCalledWith(
    `${base}/transfer-quotes/quote-1/confirm`,
    { pin: '4321' },
    { idempotencyKey: 'confirm:quote-1', preserveSessionOn401: true },
  );
});

test('new session can read status but cannot retry an active old-session quote', async () => {
  (ApiClient.post as jest.Mock)
    .mockImplementationOnce(async () => quote)
    .mockRejectedValueOnce(new Error('lost'));
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path.includes('transfer-quotes/'))
      return {
        ...quote,
        status: 'ACTIVE',
        sessionMatches: false,
        receipt: null,
        confirmationOutcome: { state: 'NOT_FOUND' },
      };
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    if (path.includes('transfer-recipient')) return recipient;
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await prepare(screen);
  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  fireEvent.press(screen.getByText('Confirm transfer'));
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toBeTruthy());
  fireEvent.press(screen.getByText('Check transfer status'));
  await waitFor(() => expect(screen.getByText(/belongs to an earlier session/)).toBeTruthy());
  const calls = (ApiClient.post as jest.Mock).mock.calls.length;
  expect(screen.queryByTestId('send-pin')).toBeNull();
  expect(screen.queryByText('Retry same confirmation')).toBeNull();
  expect(ApiClient.post).toHaveBeenCalledTimes(calls);
  expect(await SecureStorage.getDurable(key)).not.toBeNull();
});

test('restored confirmation requires status before any PIN retry', async () => {
  await SecureStorage.setDurable(
    key,
    JSON.stringify({ ownerId: 'owner-test', quote, recipient, key: 'confirm:quote-1' }),
  );
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toBeTruthy());
  // Locked: no PIN field and no retry button are even rendered before a status check.
  expect(screen.queryByTestId('send-pin')).toBeNull();
  expect(screen.queryByText('Retry same confirmation')).toBeNull();
  expect(screen.getByTestId('confirmation-blocked')).toBeTruthy();
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect(await SecureStorage.getDurable(key)).not.toBeNull();
});

test('storage write failure prevents posting confirmation', async () => {
  const screen = render(<QuotedSendMoneyScreen />);
  await prepare(screen);
  const failure = jest
    .spyOn(SecureStorage, 'setDurable')
    .mockRejectedValueOnce(new Error('write failed'));
  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  fireEvent.press(screen.getByText('Confirm transfer'));
  await waitFor(() => expect(screen.getByTestId('send-error')).toBeTruthy());
  expect(
    (ApiClient.post as jest.Mock).mock.calls.filter(([path]: [string]) =>
      path.endsWith('/confirm'),
    ),
  ).toHaveLength(0);
  failure.mockRestore();
});

test('expired recovery only clears when durable removal succeeds', async () => {
  await SecureStorage.setDurable(
    key,
    JSON.stringify({ ownerId: 'owner-test', quote, recipient, key: 'confirm:quote-1' }),
  );
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path.includes('transfer-quotes/'))
      return { ...quote, status: 'EXPIRED', sessionMatches: false, receipt: null };
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toBeTruthy());
  const failure = jest
    .spyOn(SecureStorage, 'removeDurable')
    .mockRejectedValueOnce(new Error('delete failed'));
  fireEvent.press(screen.getByText('Check transfer status'));
  await waitFor(() => expect(screen.getByText(/Could not clear recovery storage/)).toBeTruthy());
  expect(screen.getByTestId('pending-notice')).toBeTruthy();
  expect(await SecureStorage.getDurable(key)).not.toBeNull();
  failure.mockRestore();
  fireEvent.press(screen.getByText('Check transfer status'));
  await waitFor(() =>
    expect(screen.getByText(/expired without a completed transfer/)).toBeTruthy(),
  );
  expect(await SecureStorage.getDurable(key)).toBeNull();
  expect(screen.queryByTestId('pending-notice')).toBeNull();
});

// ARENA 20 acceptance defect: the identifier-reset effect re-runs on any field edit while a
// reopened recovery screen has no typed number, and an unconditional error clear erased the
// server's verdict before the customer could act on it. The reset may discard only stale
// LOOKUP errors (a lookup that actually ran); status-lifecycle messages must survive.
test('a reopened status message survives partial re-entry and is never wiped by the identifier reset', async () => {
  await SecureStorage.setDurable(
    key,
    JSON.stringify({ ownerId: 'owner-test', quote, recipient, key: 'confirm:quote-1' }),
  );
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path.includes('transfer-quotes/'))
      return { ...quote, status: 'EXPIRED', sessionMatches: false, receipt: null };
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toBeTruthy());
  fireEvent.press(screen.getByText('Check transfer status'));
  await waitFor(() =>
    expect(screen.getByText(/expired without a completed transfer/)).toBeTruthy(),
  );
  expect(await SecureStorage.getDurable(key)).toBeNull();
  // A partial digit changes `identifier`, re-running the reset effect (empty → partial is
  // not a complete number). Without the lookup guard this cleared the status message.
  fireEvent.changeText(screen.getByTestId('recipient-number'), '0');
  expect(screen.getByText(/expired without a completed transfer/)).toBeTruthy();
  // A complete new number starts a fresh lookup, whose pre-fetch clear is the sanctioned
  // way for the customer to move past the old verdict.
  fireEvent.changeText(screen.getByTestId('recipient-number'), '0800000009');
  await waitFor(() =>
    expect(screen.queryByText(/expired without a completed transfer/)).toBeNull(),
  );
});

test('a receipt remains available and blocks another send if recovery deletion fails', async () => {
  const screen = render(<QuotedSendMoneyScreen />);
  await prepare(screen);
  const failure = jest
    .spyOn(SecureStorage, 'removeDurable')
    .mockRejectedValueOnce(new Error('delete failed'));
  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  fireEvent.press(screen.getByText('Confirm transfer'));
  await waitFor(() => expect(screen.getByTestId('transfer-receipt')).toBeTruthy());
  expect(screen.getByText(/recovery storage could not be cleared/)).toBeTruthy();
  expect(screen.queryByText('Make another transfer')).toBeNull();
  expect(await SecureStorage.getDurable(key)).not.toBeNull();
  failure.mockRestore();
  fireEvent.press(screen.getByText('Check transfer status'));
  await waitFor(() => expect(screen.getByText('Make another transfer')).toBeTruthy());
  expect(await SecureStorage.getDurable(key)).toBeNull();
});

test('same-session status permits retry after a restored confirmation', async () => {
  await SecureStorage.setDurable(
    key,
    JSON.stringify({ ownerId: 'owner-test', quote, recipient, key: 'confirm:quote-1' }),
  );
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path.includes('transfer-quotes/'))
      return {
        ...quote,
        status: 'ACTIVE',
        sessionMatches: true,
        receipt: null,
        confirmationOutcome: { state: 'NOT_FOUND' },
      };
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toBeTruthy());
  fireEvent.press(screen.getByText('Check transfer status'));
  await waitFor(() => expect(screen.getByText(/no recorded result for this key/)).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  fireEvent.press(screen.getByText('Retry same confirmation'));
  await waitFor(() => expect(screen.getByTestId('transfer-receipt')).toBeTruthy());
  expect(ApiClient.post).toHaveBeenCalledWith(
    `${base}/transfer-quotes/quote-1/confirm`,
    { pin: '1234' },
    { idempotencyKey: 'confirm:quote-1', preserveSessionOn401: true },
  );
});

test('switching owners discards the previous owner’s recovery display and PIN', async () => {
  await SecureStorage.setDurable(
    key,
    JSON.stringify({ ownerId: 'owner-test', quote, recipient, key: 'confirm:quote-1' }),
  );
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path.includes('transfer-quotes/'))
      return {
        ...quote,
        status: 'ACTIVE',
        sessionMatches: true,
        receipt: null,
        confirmationOutcome: { state: 'NOT_FOUND' },
      };
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toBeTruthy());
  // Unlock via authoritative NOT_FOUND so a PIN is actually in memory, then switch owners.
  fireEvent.press(screen.getByText('Check transfer status'));
  await waitFor(() => expect(screen.getByText(/no recorded result for this key/)).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  mockOwnerId = 'other-owner';
  screen.rerender(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('recipient-number')).toBeTruthy());
  expect(screen.queryByTestId('pending-notice')).toBeNull();
  expect(screen.queryByTestId('recipient-name')).toBeNull();
  expect(screen.queryByTestId('send-pin')).toBeNull();
  expect(await SecureStorage.getDurable(key)).not.toBeNull();
});

test('an unavailable or revoked session cannot clear or retry restored recovery', async () => {
  await SecureStorage.setDurable(
    key,
    JSON.stringify({ ownerId: 'owner-test', quote, recipient, key: 'confirm:quote-1' }),
  );
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path.includes('transfer-quotes/')) throw new Error('session revoked');
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toBeTruthy());
  fireEvent.press(screen.getByText('Check transfer status'));
  await waitFor(() => expect(screen.getByText(/Status is unavailable/)).toBeTruthy());
  // Fail closed: the lock survives an unavailable status read — no PIN, no retry button.
  expect(screen.queryByTestId('send-pin')).toBeNull();
  expect(screen.queryByText('Retry same confirmation')).toBeNull();
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect(await SecureStorage.getDurable(key)).not.toBeNull();
});

test('customer can save an agent and saved identity mismatch blocks quoting', async () => {
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries')
      return {
        items: [
          {
            id: 'saved',
            nickname: 'Friend',
            receivingNumber: recipient.receivingNumber,
            isActive: true,
            recipientType: 'AGENT',
            recipientId: 'original',
          },
        ],
      };
    if (path.includes('transfer-recipient')) return recipient;
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByText('Saved: Friend')).toBeTruthy());
  fireEvent.press(screen.getByText('Saved: Friend'));
  await waitFor(() => expect(screen.getByTestId('send-error')).toBeTruthy());
  expect(screen.queryByText('Review fees')).toBeNull();
  fireEvent.changeText(screen.getByTestId('recipient-number'), recipient.receivingNumber);
  await waitFor(() => expect(screen.getByTestId('recipient-name')).toBeTruthy());
  fireEvent.press(screen.getByTestId('select-recipient'));
  await waitFor(() => expect(screen.getByText('Save recipient')).toBeTruthy());
  (ApiClient.post as jest.Mock).mockResolvedValueOnce({
    id: 'new',
    nickname: 'Ada',
    receivingNumber: recipient.receivingNumber,
    isActive: true,
    recipientType: 'AGENT',
    recipientId: recipient.ownerId,
  });
  fireEvent.press(screen.getByText('Save recipient'));
  await waitFor(() =>
    expect(ApiClient.post).toHaveBeenCalledWith('/customers/me/beneficiaries', {
      beneficiaryIdentifier: recipient.receivingNumber,
      nickname: 'Ada',
    }),
  );
});

test('selected bound beneficiary is included in the authenticated quote request', async () => {
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries')
      return {
        items: [
          {
            id: 'saved',
            nickname: 'Friend',
            receivingNumber: recipient.receivingNumber,
            isActive: true,
            recipientType: recipient.ownerType,
            recipientId: recipient.ownerId,
          },
        ],
      };
    if (path.includes('transfer-recipient')) return recipient;
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByText('Saved: Friend')).toBeTruthy());
  fireEvent.press(screen.getByText('Saved: Friend'));
  await waitFor(() => expect(screen.getByTestId('recipient-name')).toBeTruthy());
  fireEvent.press(screen.getByTestId('select-recipient'));
  fireEvent.changeText(screen.getByTestId('send-amount'), '100.50');
  fireEvent.press(screen.getByText('Review fees'));
  await waitFor(() => expect(screen.getByTestId('quote-summary')).toBeTruthy());
  expect(ApiClient.post).toHaveBeenCalledWith(
    `${base}/transfer-quotes`,
    expect.objectContaining({ beneficiaryId: 'saved', destinationWalletId: 'dest' }),
    expect.anything(),
  );
});

test('confirmed no-match says "No MonieNaija account found" and keeps the number editable', async () => {
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    if (path.includes('transfer-recipient')) {
      const notFound: any = new Error('Recipient 0123456789 not found');
      notFound.status = 404;
      throw notFound;
    }
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('recipient-number')).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('recipient-number'), '0123456789');
  await waitFor(() => expect(screen.getByText('No MonieNaija account found')).toBeTruthy());
  expect(screen.queryByTestId('recipient-name')).toBeNull();
  // The customer can edit the number straight away.
  fireEvent.changeText(screen.getByTestId('recipient-number'), '0123456790');
  expect(screen.getByTestId('recipient-number').props.value).toBe('0123456790');
});

test('anything that is not a 10-digit account number never reaches the resolver', async () => {
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('recipient-number')).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('recipient-number'), '12345');
  await act(async () => {
    await Promise.resolve();
  });
  // Incomplete input: no lookup, no error theatre, no progression — the field just waits.
  expect(screen.queryByTestId('recipient-name')).toBeNull();
  expect(screen.queryByText('Review fees')).toBeNull();
  expect(ApiClient.get).not.toHaveBeenCalledWith(
    expect.stringContaining('transfer-recipient'),
    expect.anything(),
  );
});

test('a verified match shows the approved icon, verified name and masked number only', async () => {
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('recipient-number')).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('recipient-number'), '8000000001');
  await waitFor(() => expect(screen.getByTestId('recipient-name')).toBeTruthy());
  expect(screen.getByText('Ada')).toBeTruthy();
  expect(screen.getByText('8000****0001')).toBeTruthy();
  // Full number and internal owner type never reach the match card.
  expect(screen.queryByText('8000000001')).toBeNull();
  expect(screen.queryByText(/AGENT/)).toBeNull();
});

test('searchable Recent and Saved beneficiaries narrow by name and number', async () => {
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries')
      return {
        items: [{ id: 'saved', nickname: 'Friend', receivingNumber: '8000000001', isActive: true }],
      };
    if (path.startsWith('/customers/me/transactions'))
      return {
        items: [
          {
            type: 'WALLET_TRANSFER',
            direction: 'SENT',
            counterparty: { displayName: 'Chidi Okeke', receivingNumber: '8012345678' },
          },
          { type: 'FUNDING', direction: 'CREDIT', counterparty: null },
        ],
      };
    if (path.includes('transfer-recipient')) return recipient;
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByText('Saved: Friend')).toBeTruthy());
  expect(screen.getByText('Chidi Okeke')).toBeTruthy();
  expect(screen.getByText('8012****5678')).toBeTruthy();

  fireEvent.changeText(screen.getByTestId('beneficiary-search'), 'chidi');
  expect(screen.queryByText('Saved: Friend')).toBeNull();
  expect(screen.getByText('Chidi Okeke')).toBeTruthy();

  fireEvent.changeText(screen.getByTestId('beneficiary-search'), '8000000001');
  expect(screen.getByText('Saved: Friend')).toBeTruthy();
  expect(screen.queryByText('Chidi Okeke')).toBeNull();
});

// ARENA 17: a definitive 422 rejection clears recovery (fresh quote with a distinct key).
test('an explicit insufficient-funds rejection clears recovery and requires a fresh quote before sending again', async () => {
  const screen = render(<QuotedSendMoneyScreen />);
  await prepare(screen);
  (ApiClient.post as jest.Mock).mockRejectedValueOnce(
    new ApiError(
      'Ledger account does not have sufficient balance for this journal',
      422,
      'BUSINESS_RULE_VIOLATION',
      undefined,
      'INSUFFICIENT_FUNDS',
    ),
  );

  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  fireEvent.press(screen.getByText('Confirm transfer'));
  await waitFor(() =>
    expect(screen.getByTestId('send-error').props.children).toMatch(/Insufficient funds/),
  );

  expect(screen.getByTestId('send-error').props.children).toBe(
    'Insufficient funds. Add money to your wallet or lower the amount, then request a new quote.',
  );
  expect(screen.queryByTestId('pending-notice')).toBeNull();
  expect(screen.queryByTestId('quote-summary')).toBeNull();
  expect(screen.getByText('Review fees')).toBeTruthy();
  expect(screen.queryByText('Check transfer status')).toBeNull();
  expect(await SecureStorage.getDurable(key)).toBeNull();

  // A follow-up is possible only after reviewing a new quote; its confirmation key is distinct.
  const nextQuote = { ...quote, quoteId: 'quote-2' };
  (ApiClient.post as jest.Mock).mockResolvedValueOnce(nextQuote);
  fireEvent.press(screen.getByText('Review fees'));
  await waitFor(() => expect(screen.getByTestId('quote-summary')).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('send-pin'), '4321');
  fireEvent.press(screen.getByText('Confirm transfer'));
  await waitFor(() => expect(screen.getByTestId('transfer-receipt')).toBeTruthy());

  const confirmations = (ApiClient.post as jest.Mock).mock.calls.filter(([path]: [string]) =>
    path.endsWith('/confirm'),
  );
  expect(
    confirmations.map(
      ([, , options]: [string, unknown, { idempotencyKey: string }]) => options.idempotencyKey,
    ),
  ).toEqual(['confirm:quote-1', 'confirm:quote-2']);
});

// ARENA 17: ambiguous outcomes retain safe same-key reconciliation — the record survives,
// retry stays locked, and only an authoritative status read of the SAME key can unlock it.
test('any other confirm failure keeps genuine unknown-outcome recovery', async () => {
  (ApiClient.post as jest.Mock)
    .mockImplementationOnce(async () => quote)
    .mockRejectedValueOnce(
      Object.assign(new Error('gateway exploded'), { status: 502, code: 'BAD_GATEWAY' }),
    );
  const screen = render(<QuotedSendMoneyScreen />);
  await prepare(screen);
  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  fireEvent.press(screen.getByText('Confirm transfer'));
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toBeTruthy());
  expect(screen.getByText(/outcome may be unknown/i)).toBeTruthy();
  // Fail closed: no same-key retry button until the server resolves this exact key.
  expect(screen.queryByText('Retry same confirmation')).toBeNull();
  expect(screen.getByText('Check transfer status')).toBeTruthy();
  expect(await SecureStorage.getDurable(key)).not.toBeNull();
});

// ── ARENA 17 reconciliation (adapted from 089f2af4) — required recovery behaviors ──────────────

test('a rejected quote stays non-retryable after cleanup failure, ACTIVE status, and durable restoration', async () => {
  const screen = render(<QuotedSendMoneyScreen />);
  await prepare(screen);

  const removeFailure = jest
    .spyOn(SecureStorage, 'removeDurable')
    .mockRejectedValue(new Error('delete failed'));
  const writeDurable = SecureStorage.setDurable.bind(SecureStorage);
  const rejectedMarkerWrite = jest
    .spyOn(SecureStorage, 'setDurable')
    .mockImplementationOnce(writeDurable)
    .mockRejectedValueOnce(new Error('temporary write failure'));
  (ApiClient.post as jest.Mock).mockRejectedValueOnce(
    new ApiError(
      'Ledger account does not have sufficient balance for this journal',
      422,
      'BUSINESS_RULE_VIOLATION',
      undefined,
      'INSUFFICIENT_FUNDS',
    ),
  );

  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  fireEvent.press(screen.getByText('Confirm transfer'));
  await waitFor(() => expect(screen.getByTestId('rejected-confirmation')).toBeTruthy());
  expect(screen.queryByText('Retry same confirmation')).toBeNull();

  const persistedAfterRejection = JSON.parse((await SecureStorage.getDurable(key)) ?? 'null');
  expect(persistedAfterRejection).toEqual(
    expect.objectContaining({
      key: 'confirm:quote-1',
      definitiveRejection: 'INSUFFICIENT_FUNDS',
    }),
  );
  expect(rejectedMarkerWrite).toHaveBeenCalledTimes(3);

  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    if (path.includes('transfer-quotes/'))
      return {
        ...quote,
        status: 'ACTIVE',
        sessionMatches: true,
        receipt: null,
        confirmationOutcome: {
          state: 'FAILED',
          failureCode: 'INSUFFICIENT_FUNDS',
          failureStatusCode: 422,
        },
      };
    if (path.includes('transfer-recipient')) return recipient;
    throw new Error('unexpected');
  });

  fireEvent.press(screen.getByText('Check transfer status'));
  await waitFor(() =>
    expect(screen.getByTestId('send-error').props.children).toMatch(/cannot be retried/i),
  );
  expect(screen.getByTestId('rejected-confirmation')).toBeTruthy();
  expect(screen.queryByText('Retry same confirmation')).toBeNull();
  expect(
    (ApiClient.post as jest.Mock).mock.calls.filter(([path]: [string]) =>
      path.endsWith('/confirm'),
    ),
  ).toHaveLength(1);
  expect(JSON.parse((await SecureStorage.getDurable(key)) ?? 'null').definitiveRejection).toBe(
    'INSUFFICIENT_FUNDS',
  );

  screen.unmount();
  const reopened = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(reopened.getByTestId('pending-notice')).toBeTruthy());
  expect(reopened.queryByTestId('send-pin')).toBeNull();
  expect(reopened.queryByText('Retry same confirmation')).toBeNull();
  expect(JSON.parse((await SecureStorage.getDurable(key)) ?? 'null').definitiveRejection).toBe(
    'INSUFFICIENT_FUNDS',
  );

  fireEvent.press(reopened.getByText('Check transfer status'));
  await waitFor(() =>
    expect(reopened.getByTestId('send-error').props.children).toMatch(/cannot be retried/i),
  );
  expect(reopened.queryByText('Retry same confirmation')).toBeNull();
  expect(
    (ApiClient.post as jest.Mock).mock.calls.filter(([path]: [string]) =>
      path.endsWith('/confirm'),
    ),
  ).toHaveLength(1);

  removeFailure.mockRestore();
});

test('server status blocks an unmarked rejection after both marker writes and deletion fail across restart', async () => {
  const screen = render(<QuotedSendMoneyScreen />);
  await prepare(screen);

  const writeDurable = SecureStorage.setDurable.bind(SecureStorage);
  const markerWrite = jest
    .spyOn(SecureStorage, 'setDurable')
    .mockImplementationOnce(writeDurable)
    .mockRejectedValue(new Error('write failed'));
  const removeFailure = jest
    .spyOn(SecureStorage, 'removeDurable')
    .mockRejectedValue(new Error('delete failed'));
  (ApiClient.post as jest.Mock).mockRejectedValueOnce(
    new ApiError(
      'Ledger account does not have sufficient balance for this journal',
      422,
      'BUSINESS_RULE_VIOLATION',
      undefined,
      'INSUFFICIENT_FUNDS',
    ),
  );

  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  fireEvent.press(screen.getByText('Confirm transfer'));
  await waitFor(() => expect(screen.getByTestId('rejected-confirmation')).toBeTruthy());
  expect(markerWrite).toHaveBeenCalledTimes(3); // initial record, failed marker, failed retry
  expect(removeFailure).toHaveBeenCalledTimes(1);
  expect(
    JSON.parse((await SecureStorage.getDurable(key)) ?? 'null').definitiveRejection,
  ).toBeUndefined();
  expect(screen.queryByTestId('send-pin')).toBeNull();
  expect(screen.queryByText('Retry same confirmation')).toBeNull();
  const confirmationCount = (ApiClient.post as jest.Mock).mock.calls.filter(([path]: [string]) =>
    path.endsWith('/confirm'),
  ).length;
  expect(confirmationCount).toBe(1);

  screen.unmount();
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    if (path.includes('transfer-quotes/'))
      return {
        ...quote,
        status: 'ACTIVE',
        sessionMatches: true,
        receipt: null,
        confirmationOutcome: {
          state: 'FAILED',
          failureCode: 'INSUFFICIENT_FUNDS',
          failureStatusCode: 422,
        },
      };
    throw new Error('unexpected');
  });

  const reopened = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(reopened.getByTestId('pending-notice')).toBeTruthy());
  expect(reopened.queryByTestId('send-pin')).toBeNull();
  expect(reopened.queryByText('Retry same confirmation')).toBeNull();
  expect(
    JSON.parse((await SecureStorage.getDurable(key)) ?? 'null').definitiveRejection,
  ).toBeUndefined();

  fireEvent.press(reopened.getByText('Check transfer status'));
  await waitFor(() =>
    expect(reopened.getByTestId('send-error').props.children).toMatch(
      /could not be saved or cleared/i,
    ),
  );
  expect(reopened.getByTestId('rejected-confirmation')).toBeTruthy();
  expect(reopened.queryByTestId('send-pin')).toBeNull();
  expect(reopened.queryByText('Retry same confirmation')).toBeNull();
  expect(markerWrite).toHaveBeenCalledTimes(5);
  expect(removeFailure).toHaveBeenCalledTimes(2);
  expect(
    JSON.parse((await SecureStorage.getDurable(key)) ?? 'null').definitiveRejection,
  ).toBeUndefined();
  expect(ApiClient.get).toHaveBeenCalledWith(`${base}/transfer-quotes/quote-1`, {
    idempotencyKey: 'confirm:quote-1',
  });
  expect(
    (ApiClient.post as jest.Mock).mock.calls.filter(([path]: [string]) =>
      path.endsWith('/confirm'),
    ),
  ).toHaveLength(confirmationCount);
});

test('session change after NOT_FOUND invalidates retry authorization before another confirmation POST', async () => {
  (ApiClient.post as jest.Mock)
    .mockImplementationOnce(async () => quote)
    .mockRejectedValueOnce(new Error('lost'));
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    if (path.includes('transfer-recipient')) return recipient;
    if (path.includes('transfer-quotes/'))
      return {
        ...quote,
        status: 'ACTIVE',
        sessionMatches: true,
        receipt: null,
        confirmationOutcome: { state: 'NOT_FOUND' },
      };
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await prepare(screen);
  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  fireEvent.press(screen.getByText('Confirm transfer'));
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toBeTruthy());
  fireEvent.press(screen.getByText('Check transfer status'));
  await waitFor(() => expect(screen.getByText(/no recorded result for this key/)).toBeTruthy());
  expect(screen.getByText('Retry same confirmation')).toBeTruthy();

  // Model the auth store changing before the user acts on the prior session's status result.
  mockSessionId = 'replacement-session';
  fireEvent.changeText(screen.getByTestId('send-pin'), '4321');
  fireEvent.press(screen.getByText('Retry same confirmation'));
  await waitFor(() =>
    expect(screen.getByTestId('send-error').props.children).toMatch(/session changed/i),
  );
  expect(screen.queryByTestId('send-pin')).toBeNull();
  expect(
    (ApiClient.post as jest.Mock).mock.calls.filter(([path]: [string]) =>
      path.endsWith('/confirm'),
    ),
  ).toHaveLength(1);

  // A real auth-store notification also remounts this screen, restoring the pending record locked.
  screen.rerender(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toBeTruthy());
  expect(screen.queryByText('Retry same confirmation')).toBeNull();
  expect(screen.queryByTestId('send-pin')).toBeNull();
  expect(
    (ApiClient.post as jest.Mock).mock.calls.filter(([path]: [string]) =>
      path.endsWith('/confirm'),
    ),
  ).toHaveLength(1);
});

test('ACTIVE status without the original-key outcome does not authorize a restored retry', async () => {
  await SecureStorage.setDurable(
    key,
    JSON.stringify({ ownerId: 'owner-test', quote, recipient, key: 'confirm:quote-1' }),
  );
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path.includes('transfer-quotes/'))
      return { ...quote, status: 'ACTIVE', sessionMatches: true, receipt: null };
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toBeTruthy());
  expect(screen.queryByTestId('send-pin')).toBeNull();
  expect(screen.queryByText('Retry same confirmation')).toBeNull();
  fireEvent.press(screen.getByText('Check transfer status'));
  await waitFor(() =>
    expect(screen.getByTestId('send-error').props.children).toMatch(
      /could not be verified for this key/,
    ),
  );
  expect(screen.queryByTestId('send-pin')).toBeNull();
  expect(screen.queryByText('Retry same confirmation')).toBeNull();
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect(await SecureStorage.getDurable(key)).not.toBeNull();
});

test('IN_PROGRESS status does not authorize another confirmation submission', async () => {
  (ApiClient.post as jest.Mock)
    .mockImplementationOnce(async () => quote)
    .mockRejectedValueOnce(new Error('lost'));
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    if (path.includes('transfer-recipient')) return recipient;
    if (path.includes('transfer-quotes/'))
      return {
        ...quote,
        status: 'ACTIVE',
        sessionMatches: true,
        receipt: null,
        confirmationOutcome: { state: 'IN_PROGRESS' },
      };
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await prepare(screen);
  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  fireEvent.press(screen.getByText('Confirm transfer'));
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toBeTruthy());
  const firstConfirmationCount = (ApiClient.post as jest.Mock).mock.calls.filter(
    ([path]: [string]) => path.endsWith('/confirm'),
  ).length;
  expect(firstConfirmationCount).toBe(1);

  fireEvent.press(screen.getByText('Check transfer status'));
  await waitFor(() =>
    expect(screen.getByTestId('send-error').props.children).toMatch(
      /outcome could not be verified for this key/i,
    ),
  );
  expect(screen.queryByTestId('send-pin')).toBeNull();
  expect(screen.queryByText('Retry same confirmation')).toBeNull();
  expect(
    (ApiClient.post as jest.Mock).mock.calls.filter(([path]: [string]) =>
      path.endsWith('/confirm'),
    ),
  ).toHaveLength(firstConfirmationCount);
});

test('KEY_CONFLICT status does not authorize another confirmation submission', async () => {
  (ApiClient.post as jest.Mock)
    .mockImplementationOnce(async () => quote)
    .mockRejectedValueOnce(new Error('lost'));
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    if (path.includes('transfer-recipient')) return recipient;
    if (path.includes('transfer-quotes/'))
      return {
        ...quote,
        status: 'ACTIVE',
        sessionMatches: true,
        receipt: null,
        confirmationOutcome: { state: 'KEY_CONFLICT' },
      };
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await prepare(screen);
  fireEvent.changeText(screen.getByTestId('send-pin'), '1234');
  fireEvent.press(screen.getByText('Confirm transfer'));
  await waitFor(() => expect(screen.getByTestId('pending-notice')).toBeTruthy());
  const firstConfirmationCount = (ApiClient.post as jest.Mock).mock.calls.filter(
    ([path]: [string]) => path.endsWith('/confirm'),
  ).length;

  fireEvent.press(screen.getByText('Check transfer status'));
  await waitFor(() =>
    expect(screen.getByTestId('send-error').props.children).toMatch(
      /outcome could not be verified for this key/i,
    ),
  );
  expect(screen.queryByTestId('send-pin')).toBeNull();
  expect(screen.queryByText('Retry same confirmation')).toBeNull();
  expect(
    (ApiClient.post as jest.Mock).mock.calls.filter(([path]: [string]) =>
      path.endsWith('/confirm'),
    ),
  ).toHaveLength(firstConfirmationCount);
  expect(await SecureStorage.getDurable(key)).not.toBeNull();
});

// ── ARENA 20 F01–F03/F07 — automatic lookup contract (no manual Verify) ──────────────────────

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('a complete number triggers exactly one automatic lookup; progression needs explicit selection', async () => {
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('recipient-number')).toBeTruthy());
  expect(screen.queryByText('Verify recipient')).toBeNull();
  fireEvent.changeText(screen.getByTestId('recipient-number'), '8000000001');
  await waitFor(() => expect(screen.getByTestId('recipient-name')).toBeTruthy());
  const recipientCalls = (ApiClient.get as jest.Mock).mock.calls.filter(([path]) =>
    String(path).includes('transfer-recipient'),
  );
  expect(recipientCalls).toHaveLength(1);
  // F02 — the matched holder is shown, but amount/review stay closed until selected.
  expect(screen.queryByText('Review fees')).toBeNull();
  fireEvent.press(screen.getByTestId('select-recipient'));
  expect(screen.getByText('Review fees')).toBeTruthy();
});

test('stale lookup responses never overwrite the current identifier', async () => {
  const first = createDeferred<any>();
  const second = createDeferred<any>();
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (String(path).includes('identifier=0000000001')) return first.promise;
    if (String(path).includes('identifier=0000000002')) return second.promise;
    return Promise.reject(new Error('unexpected'));
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('recipient-number')).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('recipient-number'), '0000000001');
  await waitFor(() =>
    expect(
      (ApiClient.get as jest.Mock).mock.calls.some(([p]) => String(p).includes('0000000001')),
    ).toBe(true),
  );
  fireEvent.changeText(screen.getByTestId('recipient-number'), '0000000002');
  await waitFor(() =>
    expect(
      (ApiClient.get as jest.Mock).mock.calls.some(([p]) => String(p).includes('0000000002')),
    ).toBe(true),
  );
  second.resolve({ ...recipient, receivingNumber: '0000000002', display: 'Second Holder' });
  await waitFor(() => expect(screen.getByText('Second Holder')).toBeTruthy());
  // The superseded response arrives last and must be discarded.
  first.resolve({ ...recipient, receivingNumber: '0000000001', display: 'First Holder' });
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.queryByText('First Holder')).toBeNull();
  expect(screen.getByText('Second Holder')).toBeTruthy();
});

test('changing the number clears the verified identity before any new result arrives', async () => {
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('recipient-number')).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('recipient-number'), '8000000001');
  await waitFor(() => expect(screen.getByTestId('recipient-name')).toBeTruthy());
  fireEvent.press(screen.getByTestId('select-recipient'));
  expect(screen.getByText('Review fees')).toBeTruthy();
  // Nine digits: incomplete → identity and progression vanish immediately (no stale carry-over).
  fireEvent.changeText(screen.getByTestId('recipient-number'), '800000000');
  expect(screen.queryByTestId('recipient-name')).toBeNull();
  expect(screen.queryByText('Review fees')).toBeNull();
  expect(screen.queryByTestId('select-recipient')).toBeNull();
});

test('a service outage is reported as could-not-check, never as a no-match', async () => {
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path.includes('transfer-recipient')) throw new Error('resolver unreachable');
    if (path === '/customers/me/wallets')
      return [{ id: 'source', currency: 'NGN', status: 'ACTIVE' }];
    if (path === '/customers/me/beneficiaries') return { items: [] };
    throw new Error('unexpected');
  });
  const screen = render(<QuotedSendMoneyScreen />);
  await waitFor(() => expect(screen.getByTestId('recipient-number')).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('recipient-number'), '8000000001');
  await waitFor(() =>
    expect(
      screen.getByText('Could not verify this recipient. Check the number and try again.'),
    ).toBeTruthy(),
  );
  expect(screen.queryByText('No MonieNaija account found')).toBeNull();
  expect(screen.queryByTestId('recipient-name')).toBeNull();
  expect(screen.queryByText('Review fees')).toBeNull();
});
