import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QuotedSendMoneyScreen } from '../src/screens/authenticated/QuotedSendMoneyScreen';
import { BankTransferScreen } from '../src/screens/authenticated/BankTransferScreen';
import { SavedBeneficiariesScreen } from '../src/screens/authenticated/SavedBeneficiariesScreen';
import { TransferStatusScreen } from '../src/screens/authenticated/TransferStatusScreen';
import { TransferChooserScreen } from '../src/screens/authenticated/TransferChooserScreen';
import { ApiClient, ApiError } from '../src/services/api-client';
import { SecureStorage } from '../src/services/secure-storage';

/**
 * Lane C closeout tests — ALL synthetic/mocked. No real backend, provider,
 * PIN submission or financial write is performed. Where a screen would POST
 * (quote preview, beneficiary binding), the mock intercepts it and tests
 * assert the confirm/withdrawal-commitment endpoints are NEVER called.
 */

jest.setTimeout(20000);

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
  ApiError: class extends Error {
    status: number;
    code?: string;
    responseError?: string;
    constructor(message: string, status: number, code?: string) {
      super(message);
      this.status = status;
      this.code = code;
      this.responseError = code;
    }
  },
  NetworkError: class extends Error {},
}));

jest.mock('../src/services/secure-storage', () => ({
  SecureStorage: {
    getDurable: jest.fn(async () => null),
    setDurable: jest.fn(async () => undefined),
    removeDurable: jest.fn(async () => undefined),
  },
}));

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
    goBack: mockGoBack,
    setOptions: jest.fn(),
    addListener: jest.fn(() => () => undefined),
  }),
}));

jest.mock('../src/store/auth-store', () => {
  const state = {
    customerId: 'synthetic-customer-1',
    session: { sessionId: 'synthetic-session-1' },
  };
  const useAuthStore = (selector: (s: typeof state) => unknown) => selector(state);
  useAuthStore.getState = () => state;
  return { useAuthStore };
});

jest.mock('../src/utils/anchored-menu', () => ({
  measureWindow: (_node: unknown, done: (r: object) => void) =>
    done({ x: 300, y: 100, width: 44, height: 44 }),
  anchoredMenuPosition: () => ({ left: 160, top: 148 }),
}));

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => undefined) }));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const StatusScreenAny = TransferStatusScreen as React.FC<any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const BankScreenAny = BankTransferScreen as React.FC<any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ChooserAny = TransferChooserScreen as React.FC<any>;
const getMock = ApiClient.get as jest.Mock;
const postMock = ApiClient.post as jest.Mock;
const patchMock = ApiClient.patch as jest.Mock;
const storageGet = SecureStorage.getDurable as jest.Mock;
const storageRemove = SecureStorage.removeDurable as jest.Mock;

const future = () => new Date(Date.now() + 10 * 60_000).toISOString();
const recipient = {
  ownerType: 'CUSTOMER',
  ownerId: 'synthetic-recipient-1',
  walletId: 'synthetic-dest-wallet',
  receivingNumber: '0123456789',
  display: 'Synthetic Recipient',
  status: 'ACTIVE',
};
const quote = (over: Record<string, unknown> = {}) => ({
  quoteId: 'synthetic-quote-1',
  sourceWalletId: 'synthetic-wallet-1',
  destinationWalletId: 'synthetic-dest-wallet',
  recipientType: 'CUSTOMER',
  recipientId: 'synthetic-recipient-1',
  amountMinor: '100000',
  feeMinor: '1000',
  vatMinor: '75',
  totalDebitMinor: '101075',
  currency: 'NGN',
  expiresAt: future(),
  status: 'ACTIVE',
  ...over,
});

function quotedGets(recipientImpl: () => Promise<unknown>) {
  getMock.mockImplementation(async (endpoint: string) => {
    if (endpoint.includes('/wallets'))
      return [{ id: 'synthetic-wallet-1', currency: 'NGN', status: 'ACTIVE' }];
    if (endpoint.includes('/beneficiaries')) return { items: [] };
    if (endpoint.includes('/transactions')) return { items: [] };
    if (endpoint.includes('/transfer-recipient')) return recipientImpl();
    throw new Error(`unexpected GET ${endpoint}`);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  getMock.mockReset();
  postMock.mockReset();
  patchMock.mockReset();
  storageGet.mockReset();
  storageRemove.mockReset();
  storageGet.mockResolvedValue(null);
  storageRemove.mockResolvedValue(undefined);
  postMock.mockRejectedValue(new Error('mocked: no submit in tests'));
});

describe('F01/F02/F03/F07 MonieNaija lookup', () => {
  test('F03 definitive 404 is a no-match; spaced input is normalised; no POST', async () => {
    quotedGets(async () => {
      throw new ApiError('not found', 404);
    });
    const { findByTestId, findByText } = render(<QuotedSendMoneyScreen />);
    fireEvent.changeText(await findByTestId('recipient-number'), '0123 456 789');
    expect(await findByText('Not a MonieNaija account')).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();
  });

  test('F07 lookup failure is unavailable, never a no-match', async () => {
    quotedGets(async () => {
      throw new ApiError('boom', 500);
    });
    const { findByTestId, findByText, queryByText } = render(<QuotedSendMoneyScreen />);
    fireEvent.changeText(await findByTestId('recipient-number'), '0123456789');
    expect(await findByText(/We couldn’t check this account/)).toBeTruthy();
    expect(queryByText('Not a MonieNaija account')).toBeNull();
    expect(postMock).not.toHaveBeenCalled();
  });

  test('recipient number mismatch from resolver is rejected (binding)', async () => {
    quotedGets(async () => ({ ...recipient, receivingNumber: '9876543210' }));
    const { findByTestId, findByText, queryByTestId } = render(<QuotedSendMoneyScreen />);
    fireEvent.changeText(await findByTestId('recipient-number'), '0123456789');
    expect(await findByText(/We couldn’t check this account/)).toBeTruthy();
    expect(queryByTestId('select-recipient')).toBeNull();
  });
});

describe('O10 review / O14 PIN step / N18 expiry (mocked quote only)', () => {
  async function toAmount() {
    quotedGets(async () => recipient);
    const utils = render(<QuotedSendMoneyScreen />);
    fireEvent.changeText(await utils.findByTestId('recipient-number'), '0123456789');
    fireEvent.press(await utils.findByTestId('select-recipient'));
    return utils;
  }

  test('bound quote renders authoritative fee/total and PIN field; confirm never posted', async () => {
    const { findByTestId, findByText } = await toAmount();
    postMock.mockImplementation(async (endpoint: string) => {
      if (endpoint.includes('/transfer-quotes')) return quote();
      throw new Error(`unexpected POST ${endpoint}`);
    });
    fireEvent.changeText(await findByTestId('send-amount'), '1,000');
    fireEvent.press(await findByText('Review fees'));
    expect(await findByTestId('quote-summary')).toBeTruthy();
    expect(await findByText('₦1,010.75')).toBeTruthy();
    expect(await findByTestId('send-pin')).toBeTruthy();
    // Only the mocked quote preview was posted; no confirm/PIN submission.
    expect(postMock.mock.calls.every(([e]) => !String(e).includes('/confirm'))).toBe(true);
  });

  test('quote with inconsistent total arithmetic is refused, no PIN field', async () => {
    const { findByTestId, findByText, queryByTestId } = await toAmount();
    postMock.mockResolvedValue(quote({ totalDebitMinor: '999999' }));
    fireEvent.changeText(await findByTestId('send-amount'), '1000');
    fireEvent.press(await findByText('Review fees'));
    expect(await findByText(/Could not prepare a transfer quote/)).toBeTruthy();
    expect(queryByTestId('send-pin')).toBeNull();
  });

  test('N18 expired quote offers refresh/cancel and removes PIN entry', async () => {
    const { findByTestId, findByText, queryByTestId } = await toAmount();
    postMock.mockResolvedValue(quote({ expiresAt: new Date(Date.now() - 1000).toISOString() }));
    fireEvent.changeText(await findByTestId('send-amount'), '1000');
    fireEvent.press(await findByText('Review fees'));
    expect(await findByTestId('quote-expired-refresh')).toBeTruthy();
    expect(queryByTestId('send-pin')).toBeNull();
  });
});

describe('N19/N20/N21/N22 recovery (synthetic pending record)', () => {
  const pending = {
    ownerId: 'synthetic-customer-1',
    quote: quote(),
    recipient,
    key: 'confirm:synthetic-quote-1',
  };
  function mountPending(statusImpl: () => Promise<unknown>) {
    storageGet.mockResolvedValue(JSON.stringify(pending));
    getMock.mockImplementation(async (endpoint: string) => {
      if (endpoint.includes('/transfer-quotes/')) return statusImpl();
      if (endpoint.includes('/wallets'))
        return [{ id: 'synthetic-wallet-1', currency: 'NGN', status: 'ACTIVE' }];
      return { items: [] };
    });
    return render(<QuotedSendMoneyScreen />);
  }

  test('N19 uncertain: locked, duplicate-send warning, no PIN', async () => {
    const { findByTestId, queryByTestId } = mountPending(async () => {
      throw new Error('unused');
    });
    expect(await findByTestId('pending-notice')).toBeTruthy();
    expect(await findByTestId('confirmation-blocked')).toBeTruthy();
    expect(queryByTestId('send-pin')).toBeNull();
    expect(postMock).not.toHaveBeenCalled();
  });

  test('N20 safe recovery: same-key NOT_FOUND + unchanged session opens review then PIN step; Back clears PIN; no confirm POST', async () => {
    const { findByText, findByTestId } = mountPending(async () => ({
      ...quote(),
      sessionMatches: true,
      receipt: null,
      confirmationOutcome: { state: 'NOT_FOUND' },
    }));
    fireEvent.press(await findByText('Check status'));
    fireEvent.press(await findByText('Enter transaction PIN'));
    const pin = await findByTestId('send-pin');
    // Mocked unit only: typing here never leaves the test; confirm is not pressed.
    fireEvent.changeText(pin, '1234');
    fireEvent.press(await findByText('Back to review'));
    fireEvent.press(await findByText('Enter transaction PIN'));
    expect((await findByTestId('send-pin')).props.value).toBe('');
    expect(postMock).not.toHaveBeenCalled();
  });

  test('N21 session changed: retry stays locked with session copy', async () => {
    const { findByText, queryByTestId } = mountPending(async () => ({
      ...quote(),
      sessionMatches: false,
      receipt: null,
      confirmationOutcome: { state: 'NOT_FOUND' },
    }));
    fireEvent.press(await findByText('Check status'));
    expect(await findByText(/sign-in session has changed/)).toBeTruthy();
    expect(queryByTestId('send-pin')).toBeNull();
  });

  test('N22 definitive 422 insufficient-funds outcome is terminal no-debit', async () => {
    const { findByText, findByTestId } = mountPending(async () => ({
      ...quote(),
      sessionMatches: true,
      receipt: null,
      confirmationOutcome: {
        state: 'FAILED',
        failureCode: 'INSUFFICIENT_FUNDS',
        failureStatusCode: 422,
      },
    }));
    fireEvent.press(await findByText('Check status'));
    expect(await findByTestId('rejected-confirmation')).toBeTruthy();
    expect(await findByText('Nothing was debited from your wallet.')).toBeTruthy();
    expect(postMock).not.toHaveBeenCalled();
  });
});

describe('O24 saved beneficiaries', () => {
  test('load failure is not presented as an empty list', async () => {
    getMock.mockRejectedValue(new Error('offline'));
    const { findByText, queryByText } = render(<SavedBeneficiariesScreen />);
    expect(await findByText(/not an empty list/)).toBeTruthy();
    expect(queryByText(/You have no saved beneficiaries yet/)).toBeNull();
  });

  test('bank row shows bank identity; remove requires confirmation (mocked PATCH)', async () => {
    getMock.mockResolvedValue({
      items: [
        {
          id: 'synthetic-ben-1',
          nickname: 'Synthetic Bank Recipient',
          displayName: 'Synthetic Bank Recipient',
          receivingNumber: '0123456789',
          beneficiaryType: 'BANK_ACCOUNT',
          bankCode: '058',
          saved: true,
          status: 'ACTIVE',
          isVerified: true,
          isActive: true,
        },
      ],
    });
    patchMock.mockResolvedValue({});
    const { findByTestId, findByText } = render(<SavedBeneficiariesScreen />);
    expect(await findByText(/Bank 058/)).toBeTruthy();
    fireEvent.press(await findByTestId('manage-synthetic-ben-1'));
    fireEvent.press(await findByTestId('remove-synthetic-ben-1'));
    expect(patchMock).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(await findByTestId('confirm-remove'));
    });
    await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(1));
  }, 15000);
});

describe('O11 track PROCESSING / O22 generic REJECTED', () => {
  const statusProps = {
    route: { params: { operationReference: 'SYNTHETIC-REF-1' } },
    navigation: { navigate: mockNavigate, setOptions: jest.fn() },
  };
  const base = {
    operationReference: 'SYNTHETIC-REF-1',
    amountMinor: '100000',
    currency: 'NGN',
    bankCode: '058',
    accountNumberLast4: '6789',
    createdAt: '2026-01-12T09:41:00.000Z',
    submittedAt: null,
    resolvedAt: null,
  };

  test('PROCESSING renders timeline; failed refresh keeps last known status', async () => {
    getMock
      .mockResolvedValueOnce({ ...base, state: 'PROCESSING' })
      .mockRejectedValueOnce(new Error('offline'));
    const { findByText, findAllByText, getByLabelText } = render(
      <StatusScreenAny {...statusProps} />,
    );
    expect((await findAllByText('Processing')).length).toBeGreaterThan(0);
    await act(async () => {
      fireEvent.press(getByLabelText('Check again'));
    });
    expect(await findByText(/could not check this transfer/i)).toBeTruthy();
    expect((await findAllByText('Processing')).length).toBeGreaterThan(0);
  });

  test('O22 generic REJECTED never claims confirmed no debit', async () => {
    getMock.mockResolvedValue({ ...base, state: 'REJECTED' });
    const { findByText, queryByText } = render(<StatusScreenAny {...statusProps} />);
    expect(await findByText('Transfer failed')).toBeTruthy();
    expect(queryByText(/nothing (was )?debited|no debit|not debited/i)).toBeNull();
  });
});

describe('F05/F09/F06 bank entry, picker, confirm + O21 amount (mocked)', () => {
  function bankMocks(pricingOver: Record<string, unknown> = {}) {
    getMock.mockImplementation(async (endpoint: string) => {
      if (endpoint.includes('/banking/banks'))
        return {
          items: [
            {
              bankCode: '058',
              bankName: 'Synthetic Bank',
              shortName: 'SYN',
              nipSupported: true,
              status: 'ACTIVE',
            },
          ],
        };
      if (endpoint.includes('/beneficiaries')) return { items: [] };
      if (endpoint.includes('/wallets'))
        return [
          { id: 'synthetic-wallet-1', currency: 'NGN', status: 'ACTIVE', balanceMinor: '500000' },
        ];
      if (endpoint.includes('/transactions')) return { items: [] };
      if (endpoint.includes('bank-transfer-preview'))
        return {
          principalMinor: '100000',
          currency: 'NGN',
          feeMinor: '1000',
          vatMinor: '75',
          totalDebitMinor: '101075',
          pricingSource: 'APPROVED_RULE',
          beneficiaryId: 'synthetic-ben-1',
          bankCode: '058',
          ...pricingOver,
        };
      throw new Error(`unexpected GET ${endpoint}`);
    });
    postMock.mockImplementation(async (endpoint: string) => {
      if (endpoint.includes('account-enquiry'))
        return {
          bankCode: '058',
          accountNumber: '0123456789',
          outcome: 'RESOLVED',
          accountName: 'Synthetic Bank Recipient',
          establishesAccountOwnership: false,
          correlationId: 'synthetic-corr-1',
        };
      if (endpoint.includes('beneficiaries/bank-accounts')) return { id: 'synthetic-ben-1' };
      throw new Error(`unexpected POST ${endpoint}`);
    });
  }
  const bankProps = {
    navigation: {
      navigate: mockNavigate,
      goBack: mockGoBack,
      setOptions: jest.fn(),
      addListener: jest.fn(() => () => undefined),
    },
    route: { params: undefined },
  };

  async function toReview(pricingOver: Record<string, unknown> = {}) {
    bankMocks(pricingOver);
    const utils = render(<BankScreenAny {...bankProps} />);
    fireEvent.changeText(await utils.findByTestId('bank-account-number'), '0123456789');
    fireEvent.press(await utils.findByTestId('bank-picker-toggle'));
    fireEvent.press(await utils.findByTestId('bank-option-058'));
    expect(await utils.findByTestId('lookup-verified')).toBeTruthy();
    fireEvent.press(await utils.findByTestId('continue-to-amount'));
    fireEvent.changeText(await utils.findByTestId('bank-amount'), '1000');
    fireEvent.press(await utils.findByTestId('review-transfer'));
    return utils;
  }

  test('review binds recipient, bank and server total; PIN shown; commitment never posted', async () => {
    const { findByTestId, findByText, findAllByText } = await toReview();
    expect(await findByTestId('transfer-review')).toBeTruthy();
    expect(await findByTestId('review-recipient')).toBeTruthy();
    expect((await findAllByText(/Synthetic Bank ·/)).length).toBeGreaterThan(0);
    expect(await findByText('₦1,010.75')).toBeTruthy();
    expect(await findByTestId('bank-pin')).toBeTruthy();
    expect(postMock.mock.calls.every(([e]) => !String(e).includes('withdrawal-commitments'))).toBe(
      true,
    );
  });

  test('pricing for a different beneficiary is refused; no PIN field', async () => {
    const { findByText, queryByTestId } = await toReview({ beneficiaryId: 'other-ben' });
    expect(await findByText(/quote returned does not match/)).toBeTruthy();
    expect(queryByTestId('bank-pin')).toBeNull();
  });
});

describe('TransferChooser (audit-only route)', () => {
  test('exposes separate MonieNaija and Banks routes', async () => {
    const props = { navigation: { navigate: mockNavigate }, route: { params: undefined } };
    const { findByTestId } = render(<ChooserAny {...props} />);
    fireEvent.press(await findByTestId('route-to-monienaija'));
    expect(mockNavigate).toHaveBeenCalledWith('SendMoney');
    fireEvent.press(await findByTestId('route-to-banks'));
    expect(mockNavigate).toHaveBeenCalledWith('BankTransfer');
  });
});
