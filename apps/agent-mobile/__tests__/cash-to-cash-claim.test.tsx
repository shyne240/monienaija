import React from 'react';
import { Share } from 'react-native';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { CashToCashClaimRecipientScreen } from '../src/screens/authenticated/cash-to-cash/CashToCashClaimRecipientScreen';
import { CashToCashClaimConfirmScreen } from '../src/screens/authenticated/cash-to-cash/CashToCashClaimConfirmScreen';
import { CashToCashClaimSuccessScreen } from '../src/screens/authenticated/cash-to-cash/CashToCashClaimSuccessScreen';
import { SecureStorage } from '../src/services/secure-storage';
import * as pendingOperation from '../src/services/pending-operation';
import { useAuthStore } from '../src/store/auth-store';
import type * as AgentApi from '../src/services/agent-api';
import {
  describeCashToCashClaimError,
  type ResolvedCustomerRecipientView,
  type AgentCashToCashClaimResult,
  type AgentMfaChallenge,
} from '../src/services/agent-api';

jest.mock('../src/services/agent-api', () => ({
  resolveCustomerRecipient: jest.fn(),
  requestAgentMfaChallenge: jest.fn(),
  agentCashToCashClaim: jest.fn(),
  agentCashToCashClaimByNumber: jest.fn(),
  getAgentCashToCashClaim: jest.fn(),
  recoverAgentCashToCashClaimByNumber: jest.fn(),
  // A086 advisory preflight. Present so the screen's effect resolves; these tests assert the claim
  // flow itself, so the verdict is left unremarkable.
  preflightIdentityEligibility: jest.fn(),
  describeApiError: jest.requireActual('../src/services/agent-api').describeApiError,
  describeIdentityEligibility: jest.requireActual<typeof AgentApi>(
    '../src/services/agent-api',
  ).describeIdentityEligibility,
  describeCashToCashClaimError: jest.requireActual('../src/services/agent-api')
    .describeCashToCashClaimError,
}));

const mockApi = jest.requireMock('../src/services/agent-api') as {
  resolveCustomerRecipient: jest.Mock;
  requestAgentMfaChallenge: jest.Mock;
  agentCashToCashClaim: jest.Mock;
  agentCashToCashClaimByNumber: jest.Mock;
  getAgentCashToCashClaim: jest.Mock;
  recoverAgentCashToCashClaimByNumber: jest.Mock;
  preflightIdentityEligibility: jest.Mock;
};

const mockNavigate = jest.fn();
const mockReset = jest.fn();
const mockGoBack = jest.fn();
const mockNavigation = { navigate: mockNavigate, reset: mockReset, goBack: mockGoBack };
let mockRoute: any = { key: 'k', name: 'route', params: {} };

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => mockRoute,
}));

const apiError = (message: string, status: number) => {
  const e = new Error(message) as Error & { status: number };
  e.name = 'ApiError';
  e.status = status;
  return e;
};

async function waitForClaimForm(getByTestId: (id: string) => unknown) {
  await waitFor(() => expect(getByTestId('c2c-claim-mfa-card')).toBeTruthy());
}

const customerRecipient: ResolvedCustomerRecipientView = {
  ownerType: 'CUSTOMER',
  customerId: 'cust-uuid-claim-12345',
  receivingNumber: '8012345678',
  display: 'Emeka Obi',
  status: 'ACTIVE',
};

const mfaChallenge: AgentMfaChallenge = {
  challengeId: 'mfa-challenge-claim-uuid-888',
  customerId: 'cust-uuid-claim-12345',
  purpose: 'CASH_TO_CASH_CLAIM',
  deliveryChannel: 'SMS',
  destinationMasked: '*******5678',
  expiresAt: new Date(Date.now() + 300_000).toISOString(),
  ttlSeconds: 300,
  issuedAt: new Date().toISOString(),
  delivered: true,
};

const claimResult: AgentCashToCashClaimResult = {
  status: 'COMPLETED',
  transferId: 'c2c-transfer-uuid-999',
  journalId: 'internal-claim-journal-uuid-9',
  beneficiaryPhone: '8012345678',
  principalMinor: '450000',
  currency: 'NGN',
  amountMinor: '450000',
  claimantCustomerId: 'cust-uuid-claim-12345',
  redemptionMethod: 'CUSTOMER_WALLET',
  idempotencyKey: 'c2c-claim-key-1',
  requestHash: 'internal-request-hash-claim',
  replayed: false,
  reference: 'CASH_TO_CASH_CLAIM-c2c-claim-key-1',
  claimedAt: '2026-10-02T14:30:00.000Z',
};

const cashClaimResult: AgentCashToCashClaimResult = {
  ...claimResult,
  redemptionMethod: 'AGENT_CASH',
};

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  return { client, ...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>) };
}

describe('Cash→Cash Claim — Step 1: Beneficiary Identification, Sender Phone & 6-Digit Transfer Number', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({ agentId: 'recipient-test-agent' });
    // Advisory preflight: resolved to ELIGIBLE by default so it never interferes. Its own suite
    // (a086-identity-eligibility-preflight) covers the verdicts and the fail-open behaviour.
    mockApi.preflightIdentityEligibility.mockResolvedValue({
      receivingNumber: '8012345678',
      display: 'Emeka Obi',
      redemptionMethod: 'AGENT_CASH',
      eligibility: {
        verdict: 'ELIGIBLE',
        reason: 'CURRENT_APPROVED_ASSESSMENT',
        checkedAt: new Date().toISOString(),
        advisory: true,
      },
    });
  });

  test('valid beneficiary phone, sender phone, and 6-digit transfer number resolves and renders identity', async () => {
    mockApi.resolveCustomerRecipient.mockResolvedValue(customerRecipient);
    const { getByTestId, getByText, queryByText } = wrap(<CashToCashClaimRecipientScreen />);

    await waitFor(() => expect(getByTestId('c2c-claim-phone-input')).toBeTruthy());
    fireEvent.changeText(getByTestId('c2c-claim-phone-input'), '08012345678');
    fireEvent.changeText(getByTestId('c2c-claim-sender-phone-input'), '08031234567');
    fireEvent.changeText(getByTestId('c2c-claim-transfer-number-input'), '000042');
    fireEvent.press(getByTestId('c2c-claim-verify-button'));

    await waitFor(() => expect(getByTestId('c2c-claim-customer-card')).toBeTruthy());
    expect(getByText('Find cash transfer')).toBeTruthy();
    expect(getByText(/never pay\s+out before a confirmed authorization/)).toBeTruthy();
    expect(getByText('Beneficiary verified')).toBeTruthy();
    expect(getByText('Emeka Obi')).toBeTruthy();
    // Masked on display (board 06); exact number stays in navigation params only.
    expect(getByText('801***5678')).toBeTruthy();
    expect(queryByText('8012345678')).toBeNull();
    expect(getByText('Account status: ACTIVE')).toBeTruthy();
    // Internal customerId is never displayed:
    expect(queryByText('cust-uuid-claim-12345')).toBeNull();
  });

  test('invalid phone format blocked client-side before API call', async () => {
    const { getByTestId, getByText } = wrap(<CashToCashClaimRecipientScreen />);

    await waitFor(() => expect(getByTestId('c2c-claim-phone-input')).toBeTruthy());
    fireEvent.changeText(getByTestId('c2c-claim-phone-input'), '123');
    fireEvent.changeText(getByTestId('c2c-claim-sender-phone-input'), '08031234567');
    fireEvent.changeText(getByTestId('c2c-claim-transfer-number-input'), '000042');
    fireEvent.press(getByTestId('c2c-claim-verify-button'));

    expect(getByText(/Enter a valid Nigerian phone number/)).toBeTruthy();
    expect(mockApi.resolveCustomerRecipient).not.toHaveBeenCalled();
  });

  test('invalid transfer number format (<6 digits, >6 digits, non-digit, or UUID) blocked client-side without zero-padding', async () => {
    const { getByTestId, getByText } = wrap(<CashToCashClaimRecipientScreen />);

    await waitFor(() => expect(getByTestId('c2c-claim-phone-input')).toBeTruthy());
    fireEvent.changeText(getByTestId('c2c-claim-phone-input'), '08012345678');
    fireEvent.changeText(getByTestId('c2c-claim-sender-phone-input'), '08031234567');
    fireEvent.changeText(getByTestId('c2c-claim-transfer-number-input'), '42');
    fireEvent.press(getByTestId('c2c-claim-verify-button'));

    expect(getByText(/exact 6-digit transfer number/)).toBeTruthy();
    expect(mockApi.resolveCustomerRecipient).not.toHaveBeenCalled();

    fireEvent.changeText(
      getByTestId('c2c-claim-transfer-number-input'),
      '12345678-1234-1234-1234-1234567890ab',
    );
    fireEvent.press(getByTestId('c2c-claim-verify-button'));
    expect(getByText(/not an internal UUID/)).toBeTruthy();
    expect(mockApi.resolveCustomerRecipient).not.toHaveBeenCalled();
  });

  test('not found beneficiary customer (404) shows sanitized user-friendly error', async () => {
    mockApi.resolveCustomerRecipient.mockRejectedValue(apiError('Customer not found', 404));
    const { getByTestId, getByText, queryByTestId } = wrap(<CashToCashClaimRecipientScreen />);

    await waitFor(() => expect(getByTestId('c2c-claim-phone-input')).toBeTruthy());
    fireEvent.changeText(getByTestId('c2c-claim-phone-input'), '08099999999');
    fireEvent.changeText(getByTestId('c2c-claim-sender-phone-input'), '08031234567');
    fireEvent.changeText(getByTestId('c2c-claim-transfer-number-input'), '000042');
    fireEvent.press(getByTestId('c2c-claim-verify-button'));

    await waitFor(() =>
      expect(
        getByText(
          'Beneficiary customer not found. An active customer account is required to claim.',
        ),
      ).toBeTruthy(),
    );
    expect(queryByTestId('c2c-claim-customer-card')).toBeNull();
  });

  test('ineligible recipient (AGENT) is blocked fail-closed', async () => {
    mockApi.resolveCustomerRecipient.mockResolvedValue({
      ...customerRecipient,
      ownerType: 'AGENT',
      display: 'Other Agent',
    });
    const { getByTestId, getByText, queryByTestId } = wrap(<CashToCashClaimRecipientScreen />);

    await waitFor(() => expect(getByTestId('c2c-claim-phone-input')).toBeTruthy());
    fireEvent.changeText(getByTestId('c2c-claim-phone-input'), '08012345678');
    fireEvent.changeText(getByTestId('c2c-claim-sender-phone-input'), '08031234567');
    fireEvent.changeText(getByTestId('c2c-claim-transfer-number-input'), '000042');
    fireEvent.press(getByTestId('c2c-claim-verify-button'));

    await waitFor(() => expect(getByTestId('c2c-claim-customer-ineligible')).toBeTruthy());
    expect(getByText(/Only Customer accounts can claim Cash→Cash transfers/)).toBeTruthy();
    expect(queryByTestId('c2c-claim-continue')).toBeNull();
  });

  test('continue navigates to confirm screen with senderPhone + leading-zero 6-digit transferNumber and NO transferId', async () => {
    mockApi.resolveCustomerRecipient.mockResolvedValue(customerRecipient);
    const { getByTestId } = wrap(<CashToCashClaimRecipientScreen />);

    await waitFor(() => expect(getByTestId('c2c-claim-phone-input')).toBeTruthy());
    fireEvent.changeText(getByTestId('c2c-claim-phone-input'), '08012345678');
    fireEvent.changeText(getByTestId('c2c-claim-sender-phone-input'), '+234 803 123 4567');
    fireEvent.changeText(getByTestId('c2c-claim-transfer-number-input'), '000042');
    fireEvent.press(getByTestId('c2c-claim-verify-button'));

    await waitFor(() => expect(getByTestId('c2c-claim-continue')).toBeTruthy());
    fireEvent.press(getByTestId('c2c-claim-continue'));

    expect(mockNavigate).toHaveBeenCalledWith('CashToCashClaimConfirm', {
      customer: customerRecipient,
      senderPhone: '8031234567',
      transferNumber: '000042',
      beneficiaryPhone: '8012345678',
    });
    expect(mockNavigate.mock.calls[0]?.[1]).not.toHaveProperty('transferId');
  });
});

describe('Cash→Cash Claim — Step 2: Confirmation & Multi-party Verification', () => {
  const params = {
    customer: customerRecipient,
    transferId: 'c2c-transfer-uuid-999',
    beneficiaryPhone: '8012345678',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({ agentId: 'agent-uuid-claim-1' });
    mockApi.preflightIdentityEligibility.mockResolvedValue({
      receivingNumber: '8012345678',
      display: 'Emeka Obi',
      redemptionMethod: 'AGENT_CASH',
      eligibility: {
        verdict: 'ELIGIBLE',
        reason: 'CURRENT_APPROVED_ASSESSMENT',
        checkedAt: new Date().toISOString(),
        advisory: true,
      },
    });
    mockApi.getAgentCashToCashClaim.mockRejectedValue(
      apiError('Cash-to-Cash claim not found for this Agent', 404),
    );
    mockRoute = { key: 'k', name: 'CashToCashClaimConfirm', params };
  });

  test('summary displays masked beneficiary, direction, and withholds the legacy internal id', () => {
    const { getByText, getByTestId, queryByText } = wrap(<CashToCashClaimConfirmScreen />);
    expect(getByTestId('c2c-claim-summary-card')).toBeTruthy();
    expect(getByText('Review cash claim')).toBeTruthy();
    expect(getByText('Cash to cash')).toBeTruthy();
    expect(getByText('Emeka Obi')).toBeTruthy();
    expect(getByText('801***5678')).toBeTruthy();
    expect(queryByText('8012345678')).toBeNull();
    // Legacy internal UUID is never displayed.
    expect(queryByText('c2c-transfer-uuid-999')).toBeNull();
    expect(getByText('Reference on file')).toBeTruthy();
    // No amount is invented before authorization; wallet mode states no hand-over.
    expect(getByTestId('c2c-claim-handover-warning')).toBeTruthy();
    expect(getByText(/no cash is handed over/)).toBeTruthy();
    fireEvent.press(getByTestId('c2c-claim-confirm-back'));
    expect(mockGoBack).toHaveBeenCalledTimes(1);
  });

  test('payout-method radios: radiogroup, roving tabIndex and arrow/Space keyboard selection', async () => {
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);
    await waitForClaimForm(getByTestId);
    expect(getByTestId('c2c-claim-method-group').props.accessibilityRole).toBe('radiogroup');
    const wallet = getByTestId('c2c-claim-method-wallet');
    const cash = getByTestId('c2c-claim-method-cash');
    expect(wallet.props.accessibilityRole).toBe('radio');
    expect(wallet.props.accessibilityState.checked).toBe(true);
    expect(cash.props.accessibilityState.checked).toBe(false);
    // ArrowDown moves selection to Agent cash payout and flips the hand-over warning.
    fireEvent(wallet, 'keyDown', { key: 'ArrowDown', preventDefault: jest.fn() });
    expect(getByTestId('c2c-claim-method-cash').props.accessibilityState.checked).toBe(true);
    expect(getByTestId('c2c-claim-handover-warning')).toBeTruthy();
    // ArrowUp wraps back to Customer wallet; Space re-selects the focused option.
    fireEvent(getByTestId('c2c-claim-method-cash'), 'keyDown', {
      key: 'ArrowUp',
      preventDefault: jest.fn(),
    });
    expect(getByTestId('c2c-claim-method-wallet').props.accessibilityState.checked).toBe(true);
    fireEvent(getByTestId('c2c-claim-method-wallet'), 'keyDown', {
      key: ' ',
      preventDefault: jest.fn(),
    });
    expect(getByTestId('c2c-claim-method-wallet').props.accessibilityState.checked).toBe(true);
  });

  test('recovers an already committed claim instead of exposing a second claim form', async () => {
    const replayedResult = { ...claimResult, status: 'REPLAYED' as const, replayed: true };
    mockApi.getAgentCashToCashClaim.mockResolvedValue(replayedResult);
    const { queryByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitFor(() =>
      expect(mockReset).toHaveBeenCalledWith({
        index: 0,
        routes: [
          {
            name: 'CashToCashClaimSuccess',
            params: {
              result: replayedResult,
              customerDisplay: 'Emeka Obi',
              customerReceivingNumber: '8012345678',
            },
          },
        ],
      }),
    );
    expect(mockApi.agentCashToCashClaim).not.toHaveBeenCalled();
    expect(queryByTestId('c2c-claim-mfa-card')).toBeNull();
  });

  test('keeps claim submission blocked when recovery status is unknown, then retries safely', async () => {
    mockApi.getAgentCashToCashClaim.mockRejectedValueOnce(apiError('Recovery unavailable', 503));
    const { getByTestId, queryByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitFor(() => expect(getByTestId('c2c-claim-recovery-retry')).toBeTruthy());
    expect(queryByTestId('c2c-claim-mfa-card')).toBeNull();
    expect(queryByTestId('c2c-claim-submit')).toBeNull();
    expect(mockApi.agentCashToCashClaim).not.toHaveBeenCalled();

    fireEvent.press(getByTestId('c2c-claim-recovery-retry'));
    await waitFor(() => expect(getByTestId('c2c-claim-mfa-card')).toBeTruthy());
    expect(mockApi.getAgentCashToCashClaim).toHaveBeenCalledTimes(2);
  });

  test('blocks submission if MFA challenge has not been requested', async () => {
    const { getByTestId, getByText } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    expect(getByText('Send beneficiary verification code first')).toBeTruthy();
    expect(mockApi.agentCashToCashClaim).not.toHaveBeenCalled();
  });

  test('blocks submission if transfer code or OTP are missing', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    const { getByTestId, getByText } = wrap(<CashToCashClaimConfirmScreen />);

    // Request MFA challenge
    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    // Submit with empty transfer code
    fireEvent.press(getByTestId('c2c-claim-submit'));
    expect(getByText('Enter the secret transfer code')).toBeTruthy();
    expect(mockApi.agentCashToCashClaim).not.toHaveBeenCalled();

    // Fill transfer code, leave OTP empty
    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.press(getByTestId('c2c-claim-submit'));
    expect(getByText('Enter the customer one-time verification code')).toBeTruthy();
    expect(mockApi.agentCashToCashClaim).not.toHaveBeenCalled();
  });

  test('correct request construction with all credentials and single idempotency key', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockResolvedValue(claimResult);
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    // Request MFA
    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() =>
      expect(mockApi.agentCashToCashClaim).toHaveBeenCalledWith(
        expect.objectContaining({
          transferId: 'c2c-transfer-uuid-999',
          beneficiaryPhone: '8012345678',
          transferCode: '87654321',
          customerId: 'cust-uuid-claim-12345',
          mfaChallengeId: 'mfa-challenge-claim-uuid-888',
          otp: '123456',
          idempotencyKey: expect.stringMatching(/^c2c-claim-/),
        }),
      ),
    );
  });

  test('Agent cash mode requires a transaction PIN and sends the method without retaining the PIN', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockResolvedValue(cashClaimResult);
    const { getByTestId, getByText } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('c2c-claim-method-cash'));
    expect(getByTestId('c2c-claim-method-cash').props.accessibilityState.checked).toBe(true);
    expect(getByTestId('c2c-claim-method-note').props.children).toMatch(
      /current approved Customer KYC assessment/,
    );
    const methodIntro = getByTestId('c2c-redemption-method-intro').props.children as string;
    expect(methodIntro).toMatch(/current approved Customer KYC assessment/);
    expect(methodIntro).not.toMatch(/authorized|supervisor|workforce/i);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));
    expect(getByText('Enter your Agent transaction PIN for cash payout')).toBeTruthy();
    expect(mockApi.agentCashToCashClaim).not.toHaveBeenCalled();

    fireEvent.changeText(getByTestId('c2c-claim-agent-pin-input'), '1234');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() =>
      expect(mockApi.agentCashToCashClaim).toHaveBeenCalledWith(
        expect.objectContaining({
          redemptionMethod: 'AGENT_CASH',
          agentPin: '1234',
          transferCode: '87654321',
          otp: '123456',
        }),
      ),
    );
    await waitFor(() => expect(mockReset).toHaveBeenCalled());
    expect(getByTestId('c2c-claim-agent-pin-input').props.value).toBe('');
    const navigationPayload = JSON.stringify(mockReset.mock.calls[0]?.[0]);
    expect(navigationPayload).not.toContain('"agentPin"');
    expect(navigationPayload).not.toContain('"agentPin":"1234"');
  });

  test('duplicate-submission protection: button disabled while in-flight', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    let resolveIt: (v: any) => void = () => {};
    mockApi.agentCashToCashClaim.mockImplementation(
      () =>
        new Promise((res) => {
          resolveIt = res;
        }),
    );
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() => expect(mockApi.agentCashToCashClaim).toHaveBeenCalledTimes(1));
    fireEvent.press(getByTestId('c2c-claim-submit')); // Disabled in flight
    expect(mockApi.agentCashToCashClaim).toHaveBeenCalledTimes(1);

    await act(async () => resolveIt(claimResult));
    await waitFor(() => expect(mockReset).toHaveBeenCalled());
  });

  test('server error translations: invalid transfer code (401)', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockRejectedValue(apiError('Transfer code invalid', 401));
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '00000000');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-claim-confirm-error').props.children).toBe(
        'Transfer code is invalid. Check the code and try again.',
      ),
    );
    // Credentials wiped from state on error:
    expect(getByTestId('c2c-claim-code-input').props.value).toBe('');
    expect(getByTestId('c2c-claim-otp-input').props.value).toBe('');
  });

  test('server error translations: transfer code locked (403)', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockRejectedValue(
      apiError('Transfer code is locked due to too many failed attempts', 403),
    );
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '00000000');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-claim-confirm-error').props.children).toBe(
        'Transfer code is locked due to too many failed attempts.',
      ),
    );
  });

  test('server error translations: KYC identity not verified (403)', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockRejectedValue(
      apiError('Claimant identity not verified (KYC not APPROVED)', 403),
    );
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-claim-confirm-error').props.children).toBe(
        'Beneficiary identity is not verified. Customer KYC approval is required for wallet redemption.',
      ),
    );
  });

  test('server error translations: transfer expired (409)', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockRejectedValue(
      apiError('Transfer has expired and cannot be claimed', 409),
    );
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-claim-confirm-error').props.children).toBe(
        'This Cash→Cash transfer has expired and cannot be claimed.',
      ),
    );
  });

  test('server error translations: already redeemed (409) forbids a second cash handover', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockRejectedValue(apiError('Transfer already claimed', 409));
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-claim-confirm-error').props.children).toBe(
        'This Cash→Cash transfer has already been redeemed, so it cannot be paid again. ' +
          'Do not hand over any cash for it. Open the transaction receipt to see the authorized redemption.',
      ),
    );
  });

  test('server error translations: OTP invalid (400)', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockRejectedValue(apiError('OTP invalid: MISMATCH', 400));
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '000000');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-claim-confirm-error').props.children).toBe(
        'Customer verification code (OTP) is invalid. Check the code and try again.',
      ),
    );
  });

  test('server error translations: OTP expired (400)', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockRejectedValue(apiError('OTP expired', 400));
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-claim-confirm-error').props.children).toBe(
        'Customer verification code has expired. Request a new code.',
      ),
    );
  });

  test('server error translations: beneficiary phone mismatch (400)', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockRejectedValue(
      apiError('Beneficiary phone does not match transfer', 400),
    );
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-claim-confirm-error').props.children).toBe(
        'Beneficiary phone number does not match this transfer.',
      ),
    );
  });

  test('server error translations: 500 internal error is sanitized', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockRejectedValue(
      apiError('PostgreSQL constraint violation at tx_88', 500),
    );
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-claim-confirm-error').props.children).toBe(
        'The service is temporarily unavailable. Please retry.',
      ),
    );
  });

  test('server error translations: network failure', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    const netErr = new Error('fetch failed');
    (netErr as any).name = 'NetworkError';
    mockApi.agentCashToCashClaim.mockRejectedValue(netErr);
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-claim-confirm-error').props.children).toBe(
        'No network connection. Check your connection and retry.',
      ),
    );
  });

  test('success invalidates financial position, transactions, and history queries', async () => {
    useAuthStore.setState({ agentId: 'agent-uuid-claim-1' });
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockResolvedValue(claimResult);
    const { client, getByTestId } = wrap(<CashToCashClaimConfirmScreen />);
    const spy = jest.spyOn(client, 'invalidateQueries');

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() => expect(mockReset).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith({
      queryKey: ['agent-financial-position', 'agent-uuid-claim-1'],
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['agent-transactions', 'agent-uuid-claim-1'] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['agent-history', 'agent-uuid-claim-1'] });
  });

  test('CRITICAL SECURITY: transfer code and OTP are never persisted or logged', async () => {
    const setSpy = jest.spyOn(SecureStorage, 'set');
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockResolvedValue(claimResult);
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '99887766');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '654321');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() => expect(mockReset).toHaveBeenCalled());

    for (const spy of [logSpy, warnSpy, errSpy]) {
      for (const call of spy.mock.calls) {
        expect(String(call.join(' '))).not.toContain('99887766');
        expect(String(call.join(' '))).not.toContain('654321');
      }
    }
    for (const call of setSpy.mock.calls) {
      expect(String(call.join(' '))).not.toContain('99887766');
      expect(String(call.join(' '))).not.toContain('654321');
    }

    logSpy.mockRestore();
    warnSpy.mockRestore();
    errSpy.mockRestore();
  });

  test('Agent-cash PIN invalid (401) and PIN locked (401) translate to specific PIN messages without session purge', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockRejectedValueOnce(
      apiError('Agent PIN invalid: PIN_INVALID', 401),
    );
    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('c2c-claim-method-cash'));
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    // Client-side PIN format validation blocks malformed PIN before API call
    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.changeText(getByTestId('c2c-claim-agent-pin-input'), '12');
    fireEvent.press(getByTestId('c2c-claim-submit'));
    // Entry stays permissive (a legacy-length PIN must still be able to authorize), so the
    // message asks for the PIN rather than rejecting the shape client-side.
    expect(getByTestId('c2c-claim-confirm-error').props.children).toBe(
      'Enter your Agent transaction PIN',
    );
    expect(mockApi.agentCashToCashClaim).not.toHaveBeenCalled();

    // Server 401 PIN_INVALID
    fireEvent.changeText(getByTestId('c2c-claim-agent-pin-input'), '9999');
    fireEvent.press(getByTestId('c2c-claim-submit'));
    await waitFor(() =>
      expect(getByTestId('c2c-claim-confirm-error').props.children).toBe(
        'Incorrect transaction PIN. Try again.',
      ),
    );
    expect(getByTestId('c2c-claim-agent-pin-input').props.value).toBe('');

    // Server 401 PIN_LOCKED
    mockApi.agentCashToCashClaim.mockRejectedValueOnce(apiError('Agent PIN is locked', 401));
    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.changeText(getByTestId('c2c-claim-agent-pin-input'), '9999');
    fireEvent.press(getByTestId('c2c-claim-submit'));
    await waitFor(() =>
      expect(getByTestId('c2c-claim-confirm-error').props.children).toBe(
        'Your transaction PIN is locked. Contact support.',
      ),
    );
  });

  test('Agent-cash 403 capability and KYC assessment denials map to cash-payout-specific guidance', async () => {
    expect(
      describeCashToCashClaimError(
        apiError('Cash payout requires a current approved Customer KYC assessment', 403),
      ),
    ).toContain('Cash payout requires a current approved Customer KYC assessment');
    expect(
      describeCashToCashClaimError(apiError('Agent does not have CASH_TO_CASH capability', 403)),
    ).toBe('This Agent is not currently authorized for Cash-to-Cash cash redemption.');
  });

  test('post-submit lost response: recovers committed claim receipt automatically when POST fails ambiguously', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    const netErr = new Error('socket hang up');
    (netErr as any).name = 'NetworkError';
    mockApi.agentCashToCashClaim.mockRejectedValueOnce(netErr);
    const recoveredCashResult = { ...cashClaimResult, status: 'REPLAYED' as const, replayed: true };
    mockApi.getAgentCashToCashClaim
      .mockRejectedValueOnce(apiError('Not found', 404))
      .mockResolvedValueOnce(recoveredCashResult);

    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);
    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('c2c-claim-method-cash'));
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.changeText(getByTestId('c2c-claim-agent-pin-input'), '1234');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() =>
      expect(mockReset).toHaveBeenCalledWith({
        index: 0,
        routes: [
          {
            name: 'CashToCashClaimSuccess',
            params: {
              result: recoveredCashResult,
              customerDisplay: 'Emeka Obi',
              customerReceivingNumber: '8012345678',
            },
          },
        ],
      }),
    );
  });

  test('post-submit total network blackout blocks blind re-submission until Check claim status resolves', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    const netErr = new Error('offline');
    (netErr as any).name = 'NetworkError';
    mockApi.agentCashToCashClaim.mockRejectedValueOnce(netErr);
    const recoveredWalletResult = { ...claimResult, status: 'REPLAYED' as const, replayed: true };
    mockApi.getAgentCashToCashClaim
      .mockRejectedValueOnce(apiError('Not found', 404)) // initial mount
      .mockRejectedValueOnce(netErr) // post-submit auto-recovery while still offline
      .mockResolvedValueOnce(recoveredWalletResult); // manual Check claim status once back online

    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);
    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());

    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() => expect(getByTestId('c2c-claim-post-submit-recovery-card')).toBeTruthy());
    // Re-submission is disabled while recovery state is unknown
    fireEvent.press(getByTestId('c2c-claim-submit'));
    expect(mockApi.agentCashToCashClaim).toHaveBeenCalledTimes(1);

    // Operator checks status once connectivity resumes -> receipt recovered
    fireEvent.press(getByTestId('c2c-claim-post-submit-recovery-button'));
    await waitFor(() =>
      expect(mockReset).toHaveBeenCalledWith(
        expect.objectContaining({
          routes: [expect.objectContaining({ name: 'CashToCashClaimSuccess' })],
        }),
      ),
    );
  });

  // ── A086: identity evidence notice ────────────────────────────────────────────────────────────
  test('A086: presents the identity-evidence rule and never claims the customer is verified', async () => {
    const { getByTestId, getByText, queryByText, queryAllByText } = wrap(
      <CashToCashClaimRecipientScreen />,
    );
    const flat = (v: unknown): string =>
      typeof v === 'string'
        ? v
        : Array.isArray(v)
          ? v.map(flat).join(' ')
          : v && typeof v === 'object' && 'props' in (v as Record<string, unknown>)
            ? flat(((v as { props: { children?: unknown } }).props ?? {}).children)
            : '';

    await waitFor(() => expect(getByTestId('c2c-claim-verify-button')).toBeTruthy());

    // The frame's own notice is reproduced verbatim in substance.
    expect(getByText('Identity evidence required')).toBeTruthy();
    expect(getByText(/A document upload alone does not establish verified identity/i)).toBeTruthy();

    // The Agent App has no Agent-readable KYC read, so the screen must say so rather than implying
    // it checked. This is the honest limitation, not a placeholder for a future claim.
    expect(getByTestId('customer-identity-evidence-limit')).toBeTruthy();

    // Critically: no invented approval state anywhere on this step.
    // Every "verified" on this step must be a NEGATION. A positive assertion would be inventing
    // an approval this app cannot read, which is exactly what A086 forbids.
    const verifiedClaims = queryAllByText(/verif/i)
      .map((n) => flat(n.props.children))
      .filter((t) => /\bverified\b/i.test(t));
    expect(verifiedClaims.length).toBeGreaterThan(0);
    for (const claim of verifiedClaims) {
      expect(claim).toMatch(/does not establish verified|will not claim the customer is verified/i);
    }
    expect(queryByText(/KYC APPROVED/)).toBeNull();
    expect(queryByText(/^Approved$/)).toBeNull();
  });

  test('A086: the identity notice adds no verification mechanism of its own', async () => {
    const { getByTestId, queryByTestId } = wrap(<CashToCashClaimRecipientScreen />);
    await waitFor(() => expect(getByTestId('c2c-claim-verify-button')).toBeTruthy());

    // Exactly one verification action exists on this step: the approved beneficiary lookup.
    expect(getByTestId('c2c-claim-verify-button')).toBeTruthy();
    expect(queryByTestId('c2c-claim-identity-upload')).toBeNull();
    expect(queryByTestId('c2c-claim-identity-approve')).toBeNull();
    expect(queryByTestId('c2c-claim-identity-retry')).toBeNull();
  });

  // ── A088: session expiry blocks authorization and preserves the key ──────────────────────────
  test('A088: an expired session is not treated as a definitive rejection of the claim', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockRejectedValue(apiError('Invalid or expired session', 401));
    const clearClaimSpy = jest.spyOn(pendingOperation, 'clearPendingCashToCashLocatorClaim');
    const { getByTestId, queryByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());
    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    // The defect this guards: the "definitive < 500" branch used to retire the persisted pending
    // record on a 401. That record holds the ORIGINAL idempotency key, so clearing it let a
    // signed-in Agent submit a fresh key for work that may already have committed.
    await waitFor(() => expect(mockApi.agentCashToCashClaim).toHaveBeenCalled());
    expect(clearClaimSpy).not.toHaveBeenCalled();

    // No uncertain-outcome recovery panel: an expired session proves nothing was authorized, so
    // offering ambiguous-outcome recovery would misdescribe what happened.
    expect(queryByTestId('c2c-claim-post-submit-recovery-button')).toBeNull();
  });

  test('A088: the expiry message lands on Sign In, because the client purges the session first', async () => {
    // This is the behavioural truth the earlier draft of this test got wrong. A bearer-expired 401
    // purges the session inside ApiClient BEFORE the confirmation screen's onError runs, so the
    // Agent never sees a banner there — they land on Sign In. Asserting an in-screen banner was
    // asserting a path that cannot execute.
    // The store only records the explanation when a session was actually active, which is the real
    // situation: the Agent was signed in and mid-claim when the session lapsed.
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      agentId: 'f7f95e3e-345b-4f5e-8a76-30b563ebcb87',
      session: {
        accessToken: 't',
        tokenType: 'Bearer',
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        agentId: 'f7f95e3e-345b-4f5e-8a76-30b563ebcb87',
        sessionId: 's',
      },
      error: null,
    });
    const { purgeAgentSessionFromStorage } = jest.requireActual('../src/services/api-client') as {
      purgeAgentSessionFromStorage: (notify?: boolean) => Promise<void>;
    };
    await purgeAgentSessionFromStorage(true);
    // The store's purge handler is what routes the Agent to Sign In with an explanation.
    await waitFor(() => expect(useAuthStore.getState().isAuthenticated).toBe(false));
    expect(useAuthStore.getState().error).toMatch(/session has expired/i);
  });

  test('A088: a PIN-style 401 that is not session expiry leaves the claim usable', async () => {
    mockApi.requestAgentMfaChallenge.mockResolvedValue(mfaChallenge);
    mockApi.agentCashToCashClaim.mockRejectedValue(apiError('Incorrect transaction PIN', 401));
    const { getByTestId, queryByTestId } = wrap(<CashToCashClaimConfirmScreen />);

    await waitForClaimForm(getByTestId);
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());
    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() => expect(getByTestId('c2c-claim-confirm-error')).toBeTruthy());
    // A wrong PIN is a credential rejection, not a dead session: do not demand a re-login.
    expect(queryByTestId('c2c-claim-session-expired')).toBeNull();
  });
});

describe('Cash→Cash Claim — Step 3: Customer-Wallet Credit Receipt', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRoute = {
      key: 'k',
      name: 'CashToCashClaimSuccess',
      params: {
        result: claimResult,
        customerDisplay: 'Emeka Obi',
        customerReceivingNumber: '8012345678',
      },
    };
  });

  test('prominently displays the Customer-wallet credit and prohibits physical cash payout', () => {
    const { getByTestId, getByText } = wrap(<CashToCashClaimSuccessScreen />);

    expect(getByTestId('c2c-claim-wallet-credit-card')).toBeTruthy();
    expect(getByTestId('c2c-claim-wallet-credit-amount').props.children).toBe('₦4,500.00 NGN');
    expect(getByText('Customer wallet credited')).toBeTruthy();
    expect(getByText(/This transaction did not pay physical cash/)).toBeTruthy();
    expect(
      getByText(/No physical cash handout is included in this wallet redemption/),
    ).toBeTruthy();
  });

  test('renders shared receipt with zero internal database UUIDs or secrets', () => {
    const { getByTestId, getByText, queryByText } = wrap(<CashToCashClaimSuccessScreen />);

    const receipt = getByTestId('c2c-claim-receipt');
    expect(receipt).toBeTruthy();
    expect(getByText('Cash→Cash Claim Receipt')).toBeTruthy();
    expect(getByText('COMPLETED')).toBeTruthy();
    expect(getByText('CASH_TO_CASH_CLAIM-c2c-claim-key-1')).toBeTruthy();
    expect(within(receipt).getByText('₦4,500.00 NGN')).toBeTruthy();
    expect(getByText('Emeka Obi')).toBeTruthy();
    expect(getByText('801 *** 5678')).toBeTruthy(); // beneficiary masked in shared receipt
    expect(queryByText('8012345678')).toBeNull();

    // Internal UUIDs never rendered:
    expect(queryByText(/internal-claim-journal-uuid-9/)).toBeNull();
    expect(queryByText(/cust-uuid-claim-12345/)).toBeNull();
    expect(queryByText(/internal-request-hash-claim/)).toBeNull();
    expect(queryByText(/87654321/)).toBeNull();
  });

  test('Agent-cash receipt identifies float credit and separates the physical handover', () => {
    mockRoute = {
      key: 'k',
      name: 'CashToCashClaimSuccess',
      params: {
        result: cashClaimResult,
        customerDisplay: 'Emeka Obi',
        customerReceivingNumber: '8012345678',
      },
    };

    const { getByTestId, getByText, queryByText } = wrap(<CashToCashClaimSuccessScreen />);
    expect(getByTestId('c2c-claim-agent-float-card')).toBeTruthy();
    expect(getByTestId('c2c-claim-agent-float-amount').props.children).toBe('₦4,500.00 NGN');
    expect(getByText('Agent float credited')).toBeTruthy();
    expect(getByText('Cash→Cash Cash Payout Receipt')).toBeTruthy();
    expect(
      within(getByTestId('c2c-claim-receipt')).getByText('Amount credited to Agent float'),
    ).toBeTruthy();
    expect(
      within(getByTestId('c2c-claim-receipt')).getByText(/Physical cash handover is separate/),
    ).toBeTruthy();
    expect(queryByText('1234')).toBeNull();
  });

  test('replayed result renders honest REPLAYED state and guidance', () => {
    const replayedResult = { ...claimResult, status: 'REPLAYED' as const, replayed: true };
    mockRoute = {
      key: 'k',
      name: 'CashToCashClaimSuccess',
      params: {
        result: replayedResult,
        customerDisplay: 'Emeka Obi',
        customerReceivingNumber: '8012345678',
      },
    };

    const { getByText } = wrap(<CashToCashClaimSuccessScreen />);
    expect(getByText('Wallet claim already recorded')).toBeTruthy();
    expect(getByText('REPLAYED')).toBeTruthy();
    expect(getByText(/recovered or repeated receipt/)).toBeTruthy();
  });

  test('receipt text-share is suppressed (shared payload carries the full beneficiary phone)', () => {
    const { getByTestId, queryByTestId } = wrap(<CashToCashClaimSuccessScreen />);
    expect(getByTestId('c2c-claim-receipt')).toBeTruthy();
    expect(queryByTestId('receipt-share')).toBeNull();
  });

  test('prior-claim recovery notice (pendingLocatorClaim) warns against paying out again', () => {
    mockRoute = {
      key: 'k-recovery',
      name: 'CashToCashClaimSuccess',
      params: {
        result: cashClaimResult,
        customerDisplay: 'Emeka Obi',
        customerReceivingNumber: '8012345678',
        pendingLocatorClaim: true,
      },
    };
    const { getByTestId, getByText, queryByText } = wrap(<CashToCashClaimSuccessScreen />);
    expect(getByTestId('c2c-claim-recovery-notice')).toBeTruthy();
    expect(getByText(/not a new\s+claim\. Do not pay out again/)).toBeTruthy();
    // Recovered cash claim must not instruct a fresh hand-over.
    expect(queryByText(/Cash to hand over to the beneficiary is the amount above/)).toBeNull();
    expect(getByText(/confirm whether it already happened/)).toBeTruthy();
  });

  test('fresh Agent-cash success states hand-over only after confirmed authorization', () => {
    mockRoute = {
      key: 'k-cash-fresh',
      name: 'CashToCashClaimSuccess',
      params: {
        result: cashClaimResult,
        customerDisplay: 'Emeka Obi',
        customerReceivingNumber: '8012345678',
      },
    };
    const { getByText, queryByTestId } = wrap(<CashToCashClaimSuccessScreen />);
    expect(queryByTestId('c2c-claim-recovery-notice')).toBeNull();
    expect(getByText(/Authorization is confirmed\. Cash to hand over/)).toBeTruthy();
  });

  test('navigation buttons reset cleanly to History, New Claim, and Home', () => {
    const { getByTestId } = wrap(<CashToCashClaimSuccessScreen />);

    fireEvent.press(getByTestId('c2c-claim-success-history'));
    expect(mockReset).toHaveBeenCalledWith({
      index: 1,
      routes: [{ name: 'Home' }, { name: 'Transactions' }],
    });

    fireEvent.press(getByTestId('c2c-claim-success-new'));
    expect(mockReset).toHaveBeenCalledWith({
      index: 0,
      routes: [{ name: 'CashToCashClaim' }],
    });

    fireEvent.press(getByTestId('c2c-claim-success-done'));
    expect(mockReset).toHaveBeenCalledWith({
      index: 0,
      routes: [{ name: 'Home' }],
    });
  });

});
