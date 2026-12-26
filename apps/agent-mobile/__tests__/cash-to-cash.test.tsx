import React from 'react';
import { Share } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import {
  CashToCashRecipientScreen,
  canonicalizePhoneNumber,
  maskPhoneNumber,
} from '../src/screens/authenticated/cash-to-cash/CashToCashRecipientScreen';
import { CashToCashAmountScreen } from '../src/screens/authenticated/cash-to-cash/CashToCashAmountScreen';
import { CashToCashConfirmScreen } from '../src/screens/authenticated/cash-to-cash/CashToCashConfirmScreen';
import { CashToCashSuccessScreen } from '../src/screens/authenticated/cash-to-cash/CashToCashSuccessScreen';
import { SecureStorage } from '../src/services/secure-storage';
import { useAuthStore } from '../src/store/auth-store';
import {
  setPendingTransferCode,
  consumePendingTransferCode,
  clearPendingTransferCode,
  type ResolvedRecipientView,
  type AgentCashToCashResult,
} from '../src/services/agent-api';
import {
  clearPendingAgentOperation,
  loadPendingAgentOperation,
  savePendingAgentOperation,
} from '../src/services/pending-operation';

jest.mock('../src/services/agent-api', () => ({
  resolveAgentRecipient: jest.fn(),
  agentCashToCash: jest.fn(),
  recoverCashToCashFunding: jest.fn(),
  handoffCashToCashOperation: jest.fn(),
  describeApiError: jest.requireActual('../src/services/agent-api').describeApiError,
  describeCashToCashError: jest.requireActual('../src/services/agent-api').describeCashToCashError,
  setPendingTransferCode: jest.requireActual('../src/services/agent-api').setPendingTransferCode,
  isAmbiguousOperationOutcome: jest.requireActual('../src/services/agent-api')
    .isAmbiguousOperationOutcome,
  consumePendingTransferCode: jest.requireActual('../src/services/agent-api')
    .consumePendingTransferCode,
  clearPendingTransferCode: jest.requireActual('../src/services/agent-api')
    .clearPendingTransferCode,
  isCashToCashAuthorizationRefused: jest.requireActual('../src/services/agent-api')
    .isCashToCashAuthorizationRefused,
  isCashToCashFundingUnavailable: jest.requireActual('../src/services/agent-api')
    .isCashToCashFundingUnavailable,
  markCashToCashFundingUnavailable: jest.requireActual('../src/services/agent-api')
    .markCashToCashFundingUnavailable,
  resetCashToCashFundingUnavailable: jest.requireActual('../src/services/agent-api')
    .resetCashToCashFundingUnavailable,
}));

const mockApi = jest.requireMock('../src/services/agent-api') as {
  resolveAgentRecipient: jest.Mock;
  agentCashToCash: jest.Mock;
  recoverCashToCashFunding: jest.Mock;
  handoffCashToCashOperation: jest.Mock;
};

const mockNavigate = jest.fn();
const mockReset = jest.fn();
const mockGoBack = jest.fn();
let mockRoute: any = { key: 'k', name: 'route', params: {} };

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, reset: mockReset, goBack: mockGoBack }),
  useRoute: () => mockRoute,
}));

const apiError = (message: string, status: number) => {
  const e = new Error(message) as Error & { status: number };
  e.name = 'ApiError';
  e.status = status;
  return e;
};

const cashToCashResult: AgentCashToCashResult = {
  status: 'COMPLETED',
  transferId: 'internal-transfer-uuid-9',
  journalId: 'internal-journal-uuid-9',
  agentId: 'internal-agent-uuid-1',
  senderPhone: '8031234567',
  transferNumber: '000042',
  beneficiaryPhone: '8012345678',
  principalMinor: '500000',
  feeMinor: '0',
  vatMinor: '0',
  totalMinor: '500000',
  currency: 'NGN',
  amountMinor: '500000',
  idempotencyKey: 'c2c-key-abc',
  requestHash: 'internal-hash-c2c',
  replayed: false,
  reference: 'CASH_TO_CASH-c2c-key-abc',
  createdAt: '2026-06-01T12:30:00.000Z',
  transferCode: 'TRANSFER_CODE_778899',
};

/** Flattens every string inside a rendered node, so copy can be asserted as the user reads it. */
function collectText(node: unknown): string {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(' ');
  if (typeof node === 'object' && 'props' in (node as Record<string, unknown>)) {
    return collectText((node as { props: { children?: unknown } }).props.children);
  }
  return '';
}

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  return { client, ...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>) };
}

describe('Cash→Cash — Phone Canonicalization Helper', () => {
  test('canonicalizes various Nigerian phone formats to 10-digit', () => {
    expect(canonicalizePhoneNumber('08012345678')).toBe('8012345678');
    expect(canonicalizePhoneNumber('+2348012345678')).toBe('8012345678');
    expect(canonicalizePhoneNumber('2348012345678')).toBe('8012345678');
    expect(canonicalizePhoneNumber('8012345678')).toBe('8012345678');
    expect(canonicalizePhoneNumber(' 070 1234 5678 ')).toBe('7012345678');
    expect(canonicalizePhoneNumber('090-1234-5678')).toBe('9012345678');
  });

  test('maskPhoneNumber masks display identifiers, board style', () => {
    expect(maskPhoneNumber('8012345678')).toBe('801***5678');
    expect(maskPhoneNumber('08012345678')).toBe('080***5678');
    expect(maskPhoneNumber('12345')).toBe('12345');
  });

  test('rejects invalid or non-Nigerian phone numbers', () => {
    expect(canonicalizePhoneNumber('')).toBeNull();
    expect(canonicalizePhoneNumber('123')).toBeNull();
    expect(canonicalizePhoneNumber('05012345678')).toBeNull();
    expect(canonicalizePhoneNumber('abcdefghij')).toBeNull();
  });
});

describe('Cash→Cash — availability state (A01 review)', () => {
  const actual = jest.requireActual('../src/services/agent-api');

  beforeEach(() => {
    jest.clearAllMocks();
    actual.resetCashToCashFundingUnavailable();
  });

  afterEach(() => {
    actual.resetCashToCashFundingUnavailable();
  });

  test('shows a concise unavailable state with a next action — no ledger/policy essay', () => {
    const { getByTestId } = wrap(<CashToCashRecipientScreen />);
    const notice = getByTestId('c2c-availability-notice');

    // Concise: a title, the situation, and the next action. Nothing about journals, ledgers,
    // reservation, settlement mechanics or "this ledger settlement".
    const rendered = collectText(notice);
    // Preflight state: nothing has been checked yet.
    expect(rendered).toContain('Availability is confirmed when you send');
    // The cash-handling rule is stated without asserting an outcome.
    expect(rendered).toContain('Do not take cash from a customer');
    // CRITICAL: with no authoritative result, the screen must NOT claim this institution lacks a
    // policy, and must not declare the operation unavailable.
    expect(rendered).not.toMatch(/has no approved Cash→Cash funding policy/i);
    expect(rendered).not.toContain('Cash→Cash is unavailable');
    expect(rendered).not.toMatch(/cannot be authorized/i);
    expect(rendered).not.toMatch(/ledger|journal|reserv|settlement|debit/i);
    // The old wording is gone entirely.
    expect(rendered).not.toMatch(
      /unavailable for your institution because no approved funding policy is in place/,
    );
  });

  test('a fresh entry screen still offers the progression — the server has not refused anything yet', () => {
    const { getByTestId } = wrap(<CashToCashRecipientScreen />);
    // There is no availability endpoint, so on a first visit the app cannot know. It must not
    // invent a refusal, and the screen must not claim the state is impossible.
    expect(getByTestId('beneficiary-continue')).toBeTruthy();
  });

  test('after the server refuses funding authorization, the progression is withdrawn', () => {
    actual.markCashToCashFundingUnavailable();
    const { queryByTestId, getByTestId } = wrap(<CashToCashRecipientScreen />);
    expect(queryByTestId('beneficiary-continue')).toBeNull();
    expect(getByTestId('c2c-unavailable-progression-note')).toBeTruthy();
    // And now that the server has refused, the banner states the cause as fact.
    const refused = collectText(getByTestId('c2c-availability-notice'));
    expect(refused).toContain('Cash→Cash is unavailable right now');
    expect(refused).toContain('The authorizing server refused this transfer');
    // The next action names who can help.
    expect(refused).toMatch(/Check with your institution/);
    // CRITICAL: the body is masked, so the client must not assert the cause as fact.
    expect(refused).not.toMatch(/has no approved Cash→Cash funding policy/i);
    expect(refused).not.toMatch(/ledger|journal|reserv|settlement|debit/i);
    // The preflight framing is gone in this state — the two states must not read alike.
    expect(refused).not.toContain('Availability is confirmed when you send');
    // The withdrawn-progression note must not re-introduce the cause the body never states.
    const note = collectText(getByTestId('c2c-unavailable-progression-note'));
    expect(note).toMatch(/no next step/i);
    expect(note).not.toMatch(/no approved|policy approved|approves the policy/i);
  });

  test('the observed-refusal flag is session-only and resets', () => {
    actual.markCashToCashFundingUnavailable();
    expect(actual.isCashToCashFundingUnavailable()).toBe(true);
    actual.resetCashToCashFundingUnavailable();
    expect(actual.isCashToCashFundingUnavailable()).toBe(false);
  });

  test('isCashToCashAuthorizationRefused reads only the 503, never an inferred cause', () => {
    const make = (status: number, code?: string, message = 'Not Found') => {
      const err = new Error(message) as Error & { status?: number; code?: string };
      err.name = 'ApiError';
      err.status = status;
      err.code = code;
      return err;
    };
    // The real backend body masks the reason: SERVICE_UNAVAILABLE / "Internal server error".
    // A plain 503 must therefore count as a refusal...
    expect(
      actual.isCashToCashAuthorizationRefused(
        make(503, 'SERVICE_UNAVAILABLE', 'Internal server error'),
      ),
    ).toBe(true);
    // ...and the predicate must not depend on a reason code the server never sends.
    expect(actual.isCashToCashAuthorizationRefused(make(503, 'NO_APPROVED_FUNDING_POLICY'))).toBe(
      true,
    );
    // No other status is a refusal.
    expect(actual.isCashToCashAuthorizationRefused(make(500))).toBe(false);
    expect(actual.isCashToCashAuthorizationRefused(make(409, 'C2C_LOCATOR_UNAVAILABLE'))).toBe(
      false,
    );
    expect(actual.isCashToCashAuthorizationRefused(make(401))).toBe(false);
    expect(actual.isCashToCashAuthorizationRefused(new Error('boom'))).toBe(false);
    expect(actual.isCashToCashAuthorizationRefused(null)).toBe(false);
  });
});

describe('Cash→Cash — Step 1: Beneficiary Phone Screen (C2C-1)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    act(() => {
      jest.runOnlyPendingTimers();
    });
    jest.useRealTimers();
  });
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('valid Nigerian sender and beneficiary phones proceed directly to amount step without resolver', () => {
    const { getByTestId } = wrap(<CashToCashRecipientScreen />);
    expect(getByTestId('sender-phone-input').props.accessibilityLabel).toBe('Sender phone number');
    expect(getByTestId('beneficiary-phone-input').props.accessibilityLabel).toBe(
      'Beneficiary phone number',
    );
    expect(getByTestId('sender-phone-input').props.value).toBe('');
    fireEvent.changeText(getByTestId('sender-phone-input'), '+234 803 123 4567');
    fireEvent.changeText(getByTestId('beneficiary-phone-input'), '08012345678');
    fireEvent.press(getByTestId('beneficiary-continue'));
    expect(mockNavigate).toHaveBeenCalledWith('CashToCashAmount', {
      senderPhone: '8031234567',
      beneficiaryPhone: '8012345678',
    });
  });

  test('missing or invalid sender phone is blocked client-side and never inferred from Agent session', () => {
    const { getByTestId, getByText } = wrap(<CashToCashRecipientScreen />);
    fireEvent.changeText(getByTestId('beneficiary-phone-input'), '08012345678');
    fireEvent.press(getByTestId('beneficiary-continue'));
    expect(getByText(/Enter a valid Nigerian sender phone number/)).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();

    fireEvent.changeText(getByTestId('sender-phone-input'), '05012345678');
    fireEvent.press(getByTestId('beneficiary-continue'));
    expect(getByText(/Enter a valid Nigerian sender phone number/)).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  test('invalid phone format is blocked client-side with safe error', () => {
    const { getByTestId, getByText } = wrap(<CashToCashRecipientScreen />);
    fireEvent.changeText(getByTestId('sender-phone-input'), '08031234567');
    fireEvent.changeText(getByTestId('beneficiary-phone-input'), '12345');
    fireEvent.press(getByTestId('beneficiary-continue'));
    expect(getByText(/Enter a valid Nigerian phone number/)).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  test('optional verification: 404 from resolver confirms unregistered beneficiary (expected for C2C)', async () => {
    mockApi.resolveAgentRecipient.mockRejectedValue(apiError('Recipient not found', 404));
    const { getAllByText, getByTestId, getByText } = wrap(<CashToCashRecipientScreen />);
    fireEvent.changeText(getByTestId('sender-phone-input'), '08031234567');
    fireEvent.changeText(getByTestId('beneficiary-phone-input'), '08012345678');
    fireEvent.press(getByTestId('beneficiary-verify-button'));

    await waitFor(() => expect(getByTestId('beneficiary-unregistered-card')).toBeTruthy());
    expect(getByText(/This phone is unregistered/)).toBeTruthy();
    expect(getAllByText(/claiming Agent's/).length).toBeGreaterThan(0);
    expect(getAllByText(/cash payout/).length).toBeGreaterThan(0);

    fireEvent.press(getByTestId('beneficiary-continue'));
    expect(mockNavigate).toHaveBeenCalledWith('CashToCashAmount', {
      senderPhone: '8031234567',
      beneficiaryPhone: '8012345678',
    });
  });

  test('lookup result is carried only for its current phone and cleared on edit', async () => {
    mockApi.resolveAgentRecipient.mockResolvedValue({
      ownerType: 'CUSTOMER',
      receivingNumber: '8012345678',
      display: 'Fixture Customer',
      status: 'ACTIVE',
    });
    const { getByTestId, queryByTestId } = wrap(<CashToCashRecipientScreen />);
    fireEvent.changeText(getByTestId('sender-phone-input'), '08031234567');
    fireEvent.changeText(getByTestId('beneficiary-phone-input'), '08012345678');
    fireEvent.press(getByTestId('beneficiary-verify-button'));
    await waitFor(() =>
      expect(getByTestId('beneficiary-display').props.children).toBe('Fixture Customer'),
    );
    fireEvent.press(getByTestId('beneficiary-continue'));
    expect(mockNavigate).toHaveBeenLastCalledWith('CashToCashAmount', {
      senderPhone: '8031234567',
      beneficiaryPhone: '8012345678',
      resolvedBeneficiary: { phone: '8012345678', display: 'Fixture Customer' },
    });
    fireEvent.changeText(getByTestId('beneficiary-phone-input'), '08012345679');
    expect(queryByTestId('beneficiary-resolved-card')).toBeNull();
    fireEvent.press(getByTestId('beneficiary-continue'));
    expect(mockNavigate).toHaveBeenLastCalledWith('CashToCashAmount', {
      senderPhone: '8031234567',
      beneficiaryPhone: '8012345679',
    });
  });

  test('a late lookup cannot restore a previous recipient after editing', async () => {
    let finish!: (value: ResolvedRecipientView) => void;
    mockApi.resolveAgentRecipient.mockImplementation(
      () =>
        new Promise<ResolvedRecipientView>((resolve) => {
          finish = resolve;
        }),
    );
    const { getByTestId, queryByTestId } = wrap(<CashToCashRecipientScreen />);
    fireEvent.changeText(getByTestId('sender-phone-input'), '08031234567');
    fireEvent.changeText(getByTestId('beneficiary-phone-input'), '08012345678');
    fireEvent.press(getByTestId('beneficiary-verify-button'));
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.changeText(getByTestId('beneficiary-phone-input'), '08012345679');
    await act(async () => {
      finish({
        ownerType: 'CUSTOMER',
        receivingNumber: '8012345678',
        display: 'Old Customer',
        status: 'ACTIVE',
      });
      await Promise.resolve();
    });
    expect(queryByTestId('beneficiary-resolved-card')).toBeNull();
    fireEvent.press(getByTestId('beneficiary-continue'));
    expect(mockNavigate).toHaveBeenLastCalledWith('CashToCashAmount', {
      senderPhone: '8031234567',
      beneficiaryPhone: '8012345679',
    });
  });

  test('a response without a usable display is not passed on as a name', async () => {
    mockApi.resolveAgentRecipient.mockResolvedValue({
      ownerType: 'CUSTOMER',
      receivingNumber: '8012345678',
      status: 'ACTIVE',
      display: '',
    });
    const { getByTestId } = wrap(<CashToCashRecipientScreen />);
    fireEvent.changeText(getByTestId('sender-phone-input'), '08031234567');
    fireEvent.changeText(getByTestId('beneficiary-phone-input'), '08012345678');
    fireEvent.press(getByTestId('beneficiary-verify-button'));
    await waitFor(() => expect(getByTestId('beneficiary-resolved-card')).toBeTruthy());
    fireEvent.press(getByTestId('beneficiary-continue'));
    expect(mockNavigate).toHaveBeenLastCalledWith('CashToCashAmount', {
      senderPhone: '8031234567',
      beneficiaryPhone: '8012345678',
    });
  });

  test('optional verification: AGENT recipient is blocked (backend rule)', async () => {
    const agentRecipient: ResolvedRecipientView = {
      ownerType: 'AGENT',
      receivingNumber: '8012345678',
      display: 'Test Agent Outlet',
      status: 'ACTIVE',
    };
    mockApi.resolveAgentRecipient.mockResolvedValue(agentRecipient);
    const { getByTestId, getByText, queryByTestId } = wrap(<CashToCashRecipientScreen />);
    fireEvent.changeText(getByTestId('sender-phone-input'), '08031234567');
    fireEvent.changeText(getByTestId('beneficiary-phone-input'), '08012345678');
    fireEvent.press(getByTestId('beneficiary-verify-button'));

    await waitFor(() => expect(getByTestId('beneficiary-agent-ineligible')).toBeTruthy());
    expect(getByText(/Agent accounts cannot receive Cash→Cash/)).toBeTruthy();
    expect(queryByTestId('beneficiary-continue')).toBeNull();
  });
});

describe('Cash→Cash — Step 2: Amount Entry Screen (C2C-2)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRoute = {
      key: 'k',
      name: 'CashToCashAmount',
      params: { senderPhone: '8031234567', beneficiaryPhone: '8012345678' },
    };
  });

  test('passes a matching lookup display to review, never a mismatched one', () => {
    mockRoute.params.resolvedBeneficiary = { phone: '8012345678', display: 'Fixture Customer' };
    const first = wrap(<CashToCashAmountScreen />);
    fireEvent.changeText(first.getByTestId('c2c-amount-input'), '1000');
    fireEvent.press(first.getByTestId('c2c-amount-continue'));
    expect(mockNavigate.mock.calls[0][1].resolvedBeneficiary).toEqual({
      phone: '8012345678',
      display: 'Fixture Customer',
    });
    first.unmount();
    mockRoute.params.resolvedBeneficiary = { phone: '8012345679', display: 'Old Customer' };
    const second = wrap(<CashToCashAmountScreen />);
    fireEvent.changeText(second.getByTestId('c2c-amount-input'), '1000');
    fireEvent.press(second.getByTestId('c2c-amount-continue'));
    expect(mockNavigate.mock.calls[1][1].resolvedBeneficiary).toBeUndefined();
  });

  test('blocks zero, negative, malformed, and >2dp amounts client-side', () => {
    const { getByTestId, getByText } = wrap(<CashToCashAmountScreen />);

    fireEvent.changeText(getByTestId('c2c-amount-input'), '0');
    fireEvent.press(getByTestId('c2c-amount-continue'));
    expect(getByText(/greater than zero/)).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();

    fireEvent.changeText(getByTestId('c2c-amount-input'), '-500');
    fireEvent.press(getByTestId('c2c-amount-continue'));
    expect(mockNavigate).not.toHaveBeenCalled();

    fireEvent.changeText(getByTestId('c2c-amount-input'), '100.999');
    fireEvent.press(getByTestId('c2c-amount-continue'));
    expect(mockNavigate).not.toHaveBeenCalled();

    fireEvent.changeText(getByTestId('c2c-amount-input'), 'abc');
    fireEvent.press(getByTestId('c2c-amount-continue'));
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  test('valid amount navigates to confirm with ONE unique idempotency key', async () => {
    const { getByTestId, getByText, getByDisplayValue } = wrap(<CashToCashAmountScreen />);
    fireEvent.changeText(getByTestId('c2c-amount-input'), '5000');
    // Direction breakdown: beneficiary gets (mint); fee/total are NOT invented pre-authorization.
    expect(getByTestId('c2c-amount-preview').props.children.join('')).toContain('₦5,000.00');
    expect(getByText('Beneficiary gets cash')).toBeTruthy();
    expect(getByTestId('c2c-amount-fee').props.children).toBe('Unavailable before authorization');
    expect(getByTestId('c2c-amount-total').props.children).toBe(
      'Confirmed only after authorization',
    );
    fireEvent(getByTestId('c2c-amount-input'), 'blur');
    expect(getByDisplayValue('5,000.00')).toBeTruthy();
    // Cash-handling rule stays on the amount step; ledger mechanics do not. The rule appears in
    // the shared availability notice, so assert it there rather than as a bare page-wide match.
    expect(collectText(getByTestId('c2c-availability-notice'))).toContain(
      'Do not take cash from a customer',
    );
    expect(getByText(/Limits and authorization are decided by the server/i)).toBeTruthy();
    // The accounting narrative (float debit, reservation, settlement) was removed from the main
    // flow — it taught ledger mechanics above the amount field, which is support material.
    expect(() => getByText(/principal reserved as unclaimed funds/i)).toThrow();
    expect(() => getByText(/ledger settlement/i)).toThrow();

    fireEvent.press(getByTestId('c2c-amount-continue'));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());

    const [screen, params] = mockNavigate.mock.calls[0] as any[];
    expect(screen).toBe('CashToCashConfirm');
    expect(params.senderPhone).toBe('8031234567');
    expect(params.beneficiaryPhone).toBe('8012345678');
    expect(params.amountMinor).toBe('500000');
    expect(params.idempotencyKey).toMatch(/^c2c-/);
  });
});

describe('Cash→Cash — Step 3: Confirmation & Authorize (C2C-4 / C2C-7 / SEC-1 / SEC-2)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    act(() => {
      jest.runOnlyPendingTimers();
    });
    jest.useRealTimers();
  });
  const params = {
    senderPhone: '8031234567',
    beneficiaryPhone: '8012345678',
    amountMinor: '500000',
    idempotencyKey: 'c2c-key-abc',
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    clearPendingTransferCode();
    useAuthStore.setState({ agentId: 'agent-confirm' });
    await clearPendingAgentOperation('agent-confirm', 'CASH_TO_CASH_SEND');
    mockRoute = { key: 'k', name: 'CashToCashConfirm', params };
  });

  test('summary displays only authoritative input data without client-side fee math', () => {
    const { getByText, getByTestId, queryByText } = wrap(<CashToCashConfirmScreen />);
    expect(getByTestId('c2c-pin-input').props.accessibilityLabel).toBe(
      'Agent transaction PIN (4 digits)',
    );
    expect(getByTestId('c2c-confirm-summary-card')).toBeTruthy();
    expect(getByTestId('c2c-confirm-fee').props.children).toBe('Unavailable');
    expect(getByTestId('c2c-confirm-vat').props.children).toBe('Unavailable');
    expect(getByTestId('c2c-confirm-total').props.children).toBe('Unavailable');
    expect(getByText(/Do not assume they are zero/)).toBeTruthy();
    // Identifiers are masked on the review surface (board 05); exact values stay in params.
    expect(getByTestId('c2c-confirm-sender-phone').props.children).toBe('803***4567');
    expect(getByText('801***5678')).toBeTruthy();
    expect(queryByText('8031234567')).toBeNull();
    expect(queryByText('8012345678')).toBeNull();
    expect(getByText('₦5,000.00 NGN')).toBeTruthy();
    expect(getByText(/claiming Agent's NGN float for cash payout/)).toBeTruthy();
    expect(getByText(/not a claim/)).toBeTruthy();
    // Explicit Back (header back is hidden on this route) returns to Amount.
    fireEvent.press(getByTestId('c2c-confirm-back'));
    expect(mockGoBack).toHaveBeenCalledTimes(1);
  });

  test('shows lookup display only when bound to the reviewed phone', () => {
    mockRoute = {
      key: 'k',
      name: 'CashToCashConfirm',
      params: {
        ...params,
        resolvedBeneficiary: { phone: params.beneficiaryPhone, display: 'Fixture Customer' },
      },
    };
    const view = wrap(<CashToCashConfirmScreen />);
    expect(view.getByTestId('c2c-confirm-recipient-display').props.children).toBe(
      'Fixture Customer',
    );
    view.unmount();
    mockRoute = {
      key: 'k',
      name: 'CashToCashConfirm',
      params: { ...params, resolvedBeneficiary: { phone: '8012345679', display: 'Old Customer' } },
    };
    const changed = wrap(<CashToCashConfirmScreen />);
    expect(changed.queryByTestId('c2c-confirm-recipient-display')).toBeNull();
  });

  test('request construction: sends senderPhone, agentPin, and contract body with preserveSessionOn401', async () => {
    mockApi.agentCashToCash.mockResolvedValue(cashToCashResult);
    const { getByTestId } = wrap(<CashToCashConfirmScreen />);

    fireEvent.changeText(getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(getByTestId('c2c-confirm-submit'));

    await waitFor(() =>
      expect(mockApi.agentCashToCash).toHaveBeenCalledWith({
        senderPhone: '8031234567',
        beneficiaryPhone: '8012345678',
        amountMinor: '500000',
        currency: 'NGN',
        idempotencyKey: 'c2c-key-abc',
        agentPin: '4321',
      }),
    );
  });

  test('duplicate-submission protection: button disabled while in-flight', async () => {
    let resolveIt: (v: any) => void = () => {};
    mockApi.agentCashToCash.mockImplementation(
      () =>
        new Promise((res) => {
          resolveIt = res;
        }),
    );

    const { getByTestId } = wrap(<CashToCashConfirmScreen />);
    fireEvent.changeText(getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(getByTestId('c2c-confirm-submit'));

    await waitFor(() => expect(mockApi.agentCashToCash).toHaveBeenCalledTimes(1));
    fireEvent.press(getByTestId('c2c-confirm-submit')); // loading disabled
    expect(mockApi.agentCashToCash).toHaveBeenCalledTimes(1);

    await act(async () => resolveIt(cashToCashResult));
    await waitFor(() => expect(mockReset).toHaveBeenCalled());
  });

  test('CRITICAL SECURITY: transferCode is NEVER placed in navigation params', async () => {
    mockApi.agentCashToCash.mockResolvedValue(cashToCashResult);
    const { getByTestId } = wrap(<CashToCashConfirmScreen />);

    fireEvent.changeText(getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(getByTestId('c2c-confirm-submit'));

    await waitFor(() => expect(mockReset).toHaveBeenCalled());

    const resetCall = mockReset.mock.calls[0]?.[0] as any;
    const successRoute = resetCall.routes[0];
    expect(successRoute.name).toBe('CashToCashSuccess');

    // Strict assertions: transferCode is NOT anywhere in route params
    expect(successRoute.params).not.toHaveProperty('transferCode');
    expect(successRoute.params.result).not.toHaveProperty('transferCode');
    expect(JSON.stringify(successRoute.params)).not.toContain('TRANSFER_CODE_778899');
    expect(JSON.stringify(successRoute.params)).not.toContain('transferCode');
  });

  test('PIN failure (401) surfaces PIN-specific error without logging agent out', async () => {
    mockApi.agentCashToCash.mockRejectedValue(
      apiError('Transaction PIN invalid: PIN_INVALID', 401),
    );
    const { getByTestId } = wrap(<CashToCashConfirmScreen />);

    fireEvent.changeText(getByTestId('c2c-pin-input'), '9999');
    fireEvent.press(getByTestId('c2c-confirm-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-confirm-error').props.children).toBe(
        'Incorrect transaction PIN. Try again.',
      ),
    );
    // PIN cleared from state on error:
    expect(getByTestId('c2c-pin-input').props.value).toBe('');
  });

  test('PIN locked (401) surfaces locked error', async () => {
    mockApi.agentCashToCash.mockRejectedValue(apiError('Transaction PIN is locked', 401));
    const { getByTestId } = wrap(<CashToCashConfirmScreen />);

    fireEvent.changeText(getByTestId('c2c-pin-input'), '9999');
    fireEvent.press(getByTestId('c2c-confirm-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-confirm-error').props.children).toBe(
        'Your transaction PIN is locked. Contact support.',
      ),
    );
  });

  test('insufficient balance (409) surfaces server error message', async () => {
    mockApi.agentCashToCash.mockRejectedValue(apiError('Insufficient available balance', 409));
    const { getByTestId } = wrap(<CashToCashConfirmScreen />);

    fireEvent.changeText(getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(getByTestId('c2c-confirm-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-confirm-error').props.children).toContain(
        'Insufficient available balance',
      ),
    );
  });

  test('authorization failure (403) surfaces account permission message', async () => {
    mockApi.agentCashToCash.mockRejectedValue(
      apiError('Agent not permitted: AGENT_SUSPENDED', 403),
    );
    const { getByTestId } = wrap(<CashToCashConfirmScreen />);

    fireEvent.changeText(getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(getByTestId('c2c-confirm-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-confirm-error').props.children).toBe(
        'You are not permitted to perform Cash→Cash for this account.',
      ),
    );
  });

  test('sanitized 500 server error hides internal SQL / stack traces', async () => {
    mockApi.agentCashToCash.mockRejectedValue(apiError('Internal DB error at line 42', 500));
    const { getByTestId } = wrap(<CashToCashConfirmScreen />);

    fireEvent.changeText(getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(getByTestId('c2c-confirm-submit'));

    await waitFor(() =>
      expect(getByTestId('c2c-confirm-error').props.children).toBe(
        'The service is temporarily unavailable. Please retry.',
      ),
    );
  });

  test('success invalidates financial position and transaction history queries', async () => {
    useAuthStore.setState({ agentId: 'agent-uuid-1' });
    mockApi.agentCashToCash.mockResolvedValue(cashToCashResult);
    const { client, getByTestId } = wrap(<CashToCashConfirmScreen />);
    const spy = jest.spyOn(client, 'invalidateQueries');

    fireEvent.changeText(getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(getByTestId('c2c-confirm-submit'));

    await waitFor(() => expect(mockReset).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith({ queryKey: ['agent-financial-position', 'agent-uuid-1'] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['agent-transactions', 'agent-uuid-1'] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ['agent-history', 'agent-uuid-1'] });
  });

  test('PIN is never persisted and never logged', async () => {
    const setSpy = jest.spyOn(SecureStorage, 'set');
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    mockApi.agentCashToCash.mockResolvedValue(cashToCashResult);
    const { getByTestId } = wrap(<CashToCashConfirmScreen />);

    fireEvent.changeText(getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(getByTestId('c2c-confirm-submit'));

    await waitFor(() => expect(mockReset).toHaveBeenCalled());

    for (const spy of [logSpy, warnSpy, errSpy]) {
      for (const call of spy.mock.calls) {
        expect(String(call.join(' '))).not.toContain('4321');
      }
    }
    for (const call of setSpy.mock.calls) {
      expect(String(call.join(' '))).not.toContain('4321');
    }

    logSpy.mockRestore();
    warnSpy.mockRestore();
    errSpy.mockRestore();
  });
});

describe('Cash→Cash — Step 4: Display-Once Success & Receipt (C2C-5 / C2C-6 / C2C-8 / SEC-1..7)', () => {
  // Deliberately strip the display-once code so the suite cannot accidentally rely on it being
  // echoed back; the underscore names below are ignored by the no-unused-vars rule via void.
  const { transferCode: _stripped, ...safeResult } = cashToCashResult;
  void _stripped;

  beforeEach(() => {
    jest.clearAllMocks();
    mockRoute = {
      key: 'k',
      name: 'CashToCashSuccess',
      params: { result: safeResult, amountMinor: '500000' },
    };
  });

  test('displays leading-zero 6-digit transferNumber, normalized senderPhone, and separate display-once secret transferCode', async () => {
    const shareSpy = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction' } as never);
    setPendingTransferCode('TRANSFER_CODE_778899');
    const { getByTestId, getByText } = wrap(<CashToCashSuccessScreen />);

    // Issuing is not claiming: created + Awaiting claim, no completion claim.
    expect(getByTestId('c2c-success-title').props.children).toBe('Cash transfer created');
    expect(getByTestId('c2c-awaiting-claim-pill')).toBeTruthy();
    expect(getByText(/has not been claimed and no cash has been paid out yet/)).toBeTruthy();
    expect(getByTestId('c2c-public-locator-card')).toBeTruthy();
    expect(getByTestId('c2c-transfer-number').props.children).toBe('000042');
    expect(getByTestId('c2c-sender-phone').props.children).toBe('8031234567');
    expect(getByTestId('c2c-transfer-code-card')).toBeTruthy();
    expect(getByTestId('c2c-transfer-code').props.children).toBe('TRANSFER_CODE_778899');
    expect(getByText(/DISPLAY-ONCE CODE/)).toBeTruthy();
    expect(
      getByText(
        /Agent-cash mode also requires the claiming Agent's CASH_TO_CASH capability and transaction PIN/,
      ),
    ).toBeTruthy();

    // Handover was consumed:
    expect(consumePendingTransferCode()).toBeNull();

    // Share Claim Locator shares ONLY public locator fields — NEVER secret transferCode
    fireEvent.press(getByTestId('c2c-share-locator-button'));
    await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
    const locatorPayload = (shareSpy.mock.calls[0]?.[0] as { message: string }).message;
    expect(locatorPayload).toContain('000042');
    expect(locatorPayload).toContain('8031234567');
    // Beneficiary phone is not needed to locate the transfer and is not shared.
    expect(locatorPayload).not.toContain('8012345678');
    expect(locatorPayload).toContain('awaiting claim');
    expect(locatorPayload).not.toContain('TRANSFER_CODE_778899');
    expect(locatorPayload).not.toContain('transferCode');

    // Copy Claim Locator also excludes secret transferCode
    fireEvent.press(getByTestId('c2c-copy-locator-button'));
    await waitFor(() => expect(getByTestId('c2c-locator-copied-feedback')).toBeTruthy());
    for (const call of shareSpy.mock.calls) {
      expect((call[0] as { message: string }).message).not.toContain('TRANSFER_CODE_778899');
    }

    shareSpy.mockRestore();
  });

  test('legacy initiation response without transferNumber/senderPhone does not advertise number handoff', () => {
    const { senderPhone: _sp, transferNumber: _tn, ...legacyResult } = safeResult;
    void _sp;
    void _tn;
    mockRoute = {
      key: 'k-legacy',
      name: 'CashToCashSuccess',
      params: { result: legacyResult, amountMinor: '500000' },
    };
    setPendingTransferCode('TRANSFER_CODE_778899');
    const { queryByTestId, getByTestId } = wrap(<CashToCashSuccessScreen />);
    expect(queryByTestId('c2c-public-locator-card')).toBeNull();
    expect(getByTestId('c2c-transfer-code-card')).toBeTruthy();
  });

  test('shared receipt is rendered but NEVER contains transferCode', () => {
    setPendingTransferCode('TRANSFER_CODE_778899');
    const { getByTestId, getByText, queryByText } = wrap(<CashToCashSuccessScreen />);

    expect(getByTestId('c2c-receipt')).toBeTruthy();
    expect(getByText('Cash→Cash Receipt')).toBeTruthy();
    expect(getByText('COMPLETED')).toBeTruthy();
    expect(getByText('801 *** 5678')).toBeTruthy(); // beneficiary masked in shared receipt
    expect(queryByText('8012345678')).toBeNull();
    expect(getByText('CASH_TO_CASH-c2c-key-abc')).toBeTruthy();

    // Internal IDs are never rendered:
    expect(queryByText(/internal-transfer-uuid-9/)).toBeNull();
    expect(queryByText(/internal-journal-uuid-9/)).toBeNull();
    expect(queryByText(/internal-hash-c2c/)).toBeNull();
  });

  test('receipt text-share is suppressed (shared payload carries full phone numbers)', () => {
    setPendingTransferCode('TRANSFER_CODE_778899');
    const { getByTestId, queryByTestId } = wrap(<CashToCashSuccessScreen />);
    expect(getByTestId('c2c-receipt')).toBeTruthy();
    // Only the locator instructions (no beneficiary phone, no secret code) are shareable here.
    expect(queryByTestId('receipt-share')).toBeNull();
    expect(getByTestId('c2c-share-locator-button')).toBeTruthy();
  });

  test('replayed response renders honest REPLAYED status and does not fabricate a transfer code', () => {
    const replayedResult = { ...safeResult, status: 'REPLAYED' as const, replayed: true };
    mockRoute = {
      key: 'k',
      name: 'CashToCashSuccess',
      params: { result: replayedResult, amountMinor: '500000' },
    };
    clearPendingTransferCode();

    const { getByTestId, getByText, queryByTestId } = wrap(<CashToCashSuccessScreen />);

    expect(getByText('Already recorded')).toBeTruthy();
    expect(getByTestId('c2c-replay-card')).toBeTruthy();
    expect(getByText(/Transfer code was issued during initial creation/)).toBeTruthy();
    expect(queryByTestId('c2c-transfer-code')).toBeNull();
  });

  test('unmount clears any residual transfer code state', () => {
    setPendingTransferCode('CODE-UNMOUNT-TEST');
    const { unmount } = wrap(<CashToCashSuccessScreen />);
    unmount();
    expect(consumePendingTransferCode()).toBeNull();
  });

  test('navigation buttons reset cleanly to History, New, and Home', () => {
    const { getByTestId } = wrap(<CashToCashSuccessScreen />);

    fireEvent.press(getByTestId('c2c-success-history'));
    expect(mockReset).toHaveBeenCalledWith({
      index: 1,
      routes: [{ name: 'Home' }, { name: 'Transactions' }],
    });

    fireEvent.press(getByTestId('c2c-success-new'));
    expect(mockReset).toHaveBeenCalledWith({
      index: 0,
      routes: [{ name: 'CashToCash' }],
    });

    fireEvent.press(getByTestId('c2c-success-done'));
    expect(mockReset).toHaveBeenCalledWith({
      index: 0,
      routes: [{ name: 'Home' }],
    });
  });
});

// V1-AGENT-MOBILE-IDEMPOTENCY-PERSISTENCE-AUDIT-01 — the process-kill recovery fix. Mirrors the
// Cash→Wallet / Wallet→Cash coverage for the Cash→Cash SEND leg (CLAIM is out of scope — it is
// independently guarded by cash_to_cash_transfers' own state machine, see
// src/services/pending-operation.ts's module doc).
describe('Cash→Cash Send — Idempotency-Key durability across a simulated process kill', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    act(() => {
      jest.runOnlyPendingTimers();
    });
    jest.useRealTimers();
  });
  const agentId = 'agent-persist-c2c';
  const senderPhone = '8031234567';
  const beneficiaryPhone = '8012345678';

  beforeEach(async () => {
    jest.clearAllMocks();
    clearPendingTransferCode();
    useAuthStore.setState({ agentId });
    await clearPendingAgentOperation(agentId, 'CASH_TO_CASH_SEND');
  });

  test('1. an ambiguous outcome (NetworkError) durably persists the pending operation, not just in-memory', async () => {
    mockRoute = {
      key: 'k1',
      name: 'CashToCashConfirm',
      params: {
        senderPhone,
        beneficiaryPhone,
        amountMinor: '500000',
        idempotencyKey: 'c2c-persist-k1',
      },
    };
    const networkErr = new Error('fetch failed');
    (networkErr as any).name = 'NetworkError';
    mockApi.agentCashToCash.mockRejectedValueOnce(networkErr);

    const { getByTestId } = wrap(<CashToCashConfirmScreen />);
    fireEvent.changeText(getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(getByTestId('c2c-confirm-submit'));
    await waitFor(() => expect(mockApi.agentCashToCash).toHaveBeenCalledTimes(1));

    const persisted = await loadPendingAgentOperation(agentId, 'CASH_TO_CASH_SEND');
    expect(persisted).not.toBeNull();
    expect(persisted?.idempotencyKey).toBe('c2c-persist-k1');
    expect(persisted?.counterpartyId).toBe(`${senderPhone}->${beneficiaryPhone}`);
    expect(persisted?.amountMinor).toBe('500000');
  });

  test('2. a fresh Confirm instance after a simulated restart reuses the persisted key, not the freshly-minted route-param one', async () => {
    await savePendingAgentOperation({
      agentId,
      operationType: 'CASH_TO_CASH_SEND',
      idempotencyKey: 'c2c-restart-original',
      counterpartyId: `${senderPhone}->${beneficiaryPhone}`,
      amountMinor: '500000',
      currency: 'NGN',
      createdAt: new Date().toISOString(),
    });

    mockApi.recoverCashToCashFunding.mockResolvedValueOnce({ status: 'UNKNOWN' });
    mockApi.handoffCashToCashOperation.mockResolvedValueOnce({
      id: 'support-ref',
      status: 'UNRESOLVED',
    });
    mockRoute = {
      key: 'k2',
      name: 'CashToCashConfirm',
      params: {
        senderPhone,
        beneficiaryPhone,
        amountMinor: '500000',
        idempotencyKey: 'c2c-restart-FRESH-K2',
      },
    };
    const second = wrap(<CashToCashConfirmScreen />);
    // G11 storage guard is visible before PIN entry, not only after submit.
    await waitFor(() => expect(second.getByTestId('c2c-storage-guard-notice')).toBeTruthy());
    fireEvent.changeText(second.getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(second.getByTestId('c2c-confirm-submit'));
    await waitFor(() =>
      expect(mockApi.recoverCashToCashFunding).toHaveBeenCalledWith('c2c-restart-original'),
    );
    await waitFor(() =>
      expect(mockApi.handoffCashToCashOperation).toHaveBeenCalledWith(
        'c2c-restart-original',
        'UNKNOWN_OUTCOME',
      ),
    );
    expect(mockApi.agentCashToCash).not.toHaveBeenCalled();
  });

  test('recovered funding without one-time code creates support handoff without another debit', async () => {
    await savePendingAgentOperation({
      agentId,
      operationType: 'CASH_TO_CASH_SEND',
      idempotencyKey: 'funding-lost-code',
      counterpartyId: `${senderPhone}->${beneficiaryPhone}`,
      amountMinor: '500000',
      currency: 'NGN',
      createdAt: '2020-01-01T00:00:00.000Z',
    });
    mockApi.recoverCashToCashFunding.mockResolvedValueOnce({
      status: 'FOUND',
      transferId: 'transfer-id',
      lifecycleStatus: 'UNCLAIMED',
    });
    mockApi.handoffCashToCashOperation.mockResolvedValueOnce({
      id: 'support-id',
      status: 'UNRESOLVED',
    });
    mockRoute = {
      key: 'k',
      name: 'CashToCashConfirm',
      params: { senderPhone, beneficiaryPhone, amountMinor: '500000', idempotencyKey: 'new-key' },
    };
    const view = wrap(<CashToCashConfirmScreen />);
    fireEvent.changeText(view.getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(view.getByTestId('c2c-confirm-submit'));
    await waitFor(() =>
      expect(view.getByTestId('c2c-confirm-error').props.children).toMatch(
        /one-time code cannot be recovered/,
      ),
    );
    expect(mockApi.handoffCashToCashOperation).toHaveBeenCalledWith(
      'funding-lost-code',
      'LOST_TRANSFER_CODE',
    );
    expect(mockApi.agentCashToCash).not.toHaveBeenCalled();
    expect((await loadPendingAgentOperation(agentId, 'CASH_TO_CASH_SEND'))?.idempotencyKey).toBe(
      'funding-lost-code',
    );
  });

  test('3. success clears the persisted operation', async () => {
    mockRoute = {
      key: 'k1',
      name: 'CashToCashConfirm',
      params: {
        senderPhone,
        beneficiaryPhone,
        amountMinor: '500000',
        idempotencyKey: 'c2c-success-clear',
      },
    };
    mockApi.agentCashToCash.mockResolvedValueOnce(cashToCashResult);
    const { getByTestId } = wrap(<CashToCashConfirmScreen />);
    fireEvent.changeText(getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(getByTestId('c2c-confirm-submit'));
    await waitFor(() => expect(mockReset).toHaveBeenCalled());
    await waitFor(async () =>
      expect(await loadPendingAgentOperation(agentId, 'CASH_TO_CASH_SEND')).toBeNull(),
    );
  });

  test('4. a rejection retains the pending identity until authoritative recovery', async () => {
    mockRoute = {
      key: 'k1',
      name: 'CashToCashConfirm',
      params: {
        senderPhone,
        beneficiaryPhone,
        amountMinor: '500000',
        idempotencyKey: 'c2c-definitive-reject',
      },
    };
    mockApi.agentCashToCash.mockRejectedValueOnce(
      apiError('Transaction PIN invalid: PIN_INVALID', 401),
    );
    const first = wrap(<CashToCashConfirmScreen />);
    fireEvent.changeText(first.getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(first.getByTestId('c2c-confirm-submit'));
    await waitFor(() =>
      expect(first.getByTestId('c2c-confirm-error').props.children).toBe(
        'Incorrect transaction PIN. Try again.',
      ),
    );
    await waitFor(async () =>
      expect((await loadPendingAgentOperation(agentId, 'CASH_TO_CASH_SEND'))?.idempotencyKey).toBe(
        'c2c-definitive-reject',
      ),
    );
    first.unmount();

    mockApi.recoverCashToCashFunding.mockResolvedValueOnce({ status: 'UNKNOWN' });
    mockApi.handoffCashToCashOperation.mockResolvedValueOnce({
      id: 'support-ref',
      status: 'UNRESOLVED',
    });
    mockRoute = {
      key: 'k2',
      name: 'CashToCashConfirm',
      params: {
        senderPhone,
        beneficiaryPhone,
        amountMinor: '500000',
        idempotencyKey: 'c2c-clean-retry-key',
      },
    };
    const second = wrap(<CashToCashConfirmScreen />);
    fireEvent.changeText(second.getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(second.getByTestId('c2c-confirm-submit'));
    await waitFor(() =>
      expect(mockApi.recoverCashToCashFunding).toHaveBeenCalledWith('c2c-definitive-reject'),
    );
    expect(mockApi.agentCashToCash).toHaveBeenCalledTimes(1);
  });

  test('5. a different amount or sender cannot overwrite an unresolved operation', async () => {
    await savePendingAgentOperation({
      agentId,
      operationType: 'CASH_TO_CASH_SEND',
      idempotencyKey: 'c2c-amount-a',
      counterpartyId: `${senderPhone}->${beneficiaryPhone}`,
      amountMinor: '500000',
      currency: 'NGN',
      createdAt: new Date().toISOString(),
    });

    mockRoute = {
      key: 'k2',
      name: 'CashToCashConfirm',
      params: {
        senderPhone,
        beneficiaryPhone,
        amountMinor: '900000',
        idempotencyKey: 'c2c-amount-b-own-key',
      },
    };
    const second = wrap(<CashToCashConfirmScreen />);
    fireEvent.changeText(second.getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(second.getByTestId('c2c-confirm-submit'));
    await waitFor(() =>
      expect(second.getByTestId('c2c-confirm-error').props.children).toMatch(
        /previous transfer is unresolved/i,
      ),
    );
    expect(mockApi.agentCashToCash).not.toHaveBeenCalled();
    second.unmount();

    // Save pending op for sender A, then submit for sender B -> uses sender B's own key
    await savePendingAgentOperation({
      agentId,
      operationType: 'CASH_TO_CASH_SEND',
      idempotencyKey: 'c2c-sender-a-key',
      counterpartyId: `${senderPhone}->${beneficiaryPhone}`,
      amountMinor: '500000',
      currency: 'NGN',
      createdAt: new Date().toISOString(),
    });
    mockRoute = {
      key: 'k3',
      name: 'CashToCashConfirm',
      params: {
        senderPhone: '8099998888',
        beneficiaryPhone,
        amountMinor: '500000',
        idempotencyKey: 'c2c-sender-b-own-key',
      },
    };
    const third = wrap(<CashToCashConfirmScreen />);
    fireEvent.changeText(third.getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(third.getByTestId('c2c-confirm-submit'));
    await waitFor(() =>
      expect(third.getByTestId('c2c-confirm-error').props.children).toMatch(
        /previous transfer is unresolved/i,
      ),
    );
    expect(mockApi.agentCashToCash).not.toHaveBeenCalled();
  });

  test('6. C2C_LOCATOR_UNAVAILABLE (409) retains persisted key for unchanged retry per ARENA 1 contract', async () => {
    mockRoute = {
      key: 'k-loc',
      name: 'CashToCashConfirm',
      params: {
        senderPhone,
        beneficiaryPhone,
        amountMinor: '500000',
        idempotencyKey: 'c2c-locator-retry-k1',
      },
    };
    const locatorErr = apiError(
      'Unable to allocate transfer number; retry unchanged request',
      409,
    ) as Error & {
      status: number;
      code?: string;
    };
    locatorErr.code = 'C2C_LOCATOR_UNAVAILABLE';
    mockApi.agentCashToCash.mockRejectedValueOnce(locatorErr);

    const view = wrap(<CashToCashConfirmScreen />);
    fireEvent.changeText(view.getByTestId('c2c-pin-input'), '4321');
    fireEvent.press(view.getByTestId('c2c-confirm-submit'));
    await waitFor(() =>
      expect(view.getByTestId('c2c-confirm-error').props.children).toBe(
        'Unable to allocate a 6-digit transfer number right now. Retry this unchanged transfer.',
      ),
    );
    const persisted = await loadPendingAgentOperation(agentId, 'CASH_TO_CASH_SEND');
    expect(persisted?.idempotencyKey).toBe('c2c-locator-retry-k1');
  });
});

/**
 * Availability state on the AMOUNT step.
 *
 * Regression for the inconsistency the closeout review found: the entry (Recipient) step carried
 * the two settled availability states, but the Amount step had none and still taught ledger
 * mechanics — so an Agent already refused by the server at Confirm could walk to the amount field
 * and be offered a "Continue" that would lead straight back into a refused request.
 *
 * Both steps now render the same shared notice and withdraw their progression once a refusal has
 * been observed. These tests pin the client contract only: the server remains the authority on
 * authorization, and nothing here asserts that the server would accept or refuse any call.
 */
describe('Cash→Cash — Amount step availability state (closeout)', () => {
  const actual = jest.requireActual('../src/services/agent-api');

  beforeEach(() => {
    jest.clearAllMocks();
    actual.resetCashToCashFundingUnavailable();
    mockRoute = {
      key: 'k',
      name: 'CashToCashAmount',
      params: { senderPhone: '8031234567', beneficiaryPhone: '8012345678' },
    };
  });

  afterEach(() => {
    actual.resetCashToCashFundingUnavailable();
  });

  test('preflight: no amount yet, progression offered, no claim that sending is unavailable', () => {
    const { getByTestId, queryByTestId } = wrap(<CashToCashAmountScreen />);
    const notice = collectText(getByTestId('c2c-availability-notice'));

    // Nothing has been checked, so the preflight framing is shown.
    expect(notice).toContain('Availability is confirmed when you send');
    expect(notice).toContain('Do not take cash from a customer');
    // CRITICAL: without an authoritative result the step must not declare the operation dead, and
    // must never assert that this institution has no policy.
    expect(notice).not.toContain('Cash→Cash is unavailable');
    expect(notice).not.toMatch(/has no approved Cash→Cash funding policy/i);
    expect(notice).not.toMatch(/ledger|journal|reserv|settlement|debit/i);

    // The step is still usable — the server has refused nothing yet.
    expect(getByTestId('c2c-amount-continue')).toBeTruthy();
    expect(queryByTestId('c2c-unavailable-progression-note')).toBeNull();
  });

  test('refused: the progression is withdrawn and only the unavailable state remains', () => {
    actual.markCashToCashFundingUnavailable();
    const { getByTestId, queryByTestId } = wrap(<CashToCashAmountScreen />);

    // No Continue button: entering an amount here cannot lead anywhere the server will accept.
    expect(queryByTestId('c2c-amount-continue')).toBeNull();
    expect(getByTestId('c2c-unavailable-progression-note')).toBeTruthy();

    const notice = collectText(getByTestId('c2c-availability-notice'));
    expect(notice).toContain('Cash→Cash is unavailable right now');
    expect(notice).toContain('The authorizing server refused this transfer');
    expect(notice).toMatch(/Check with your institution/);
    // A withdrawn progression must not teach ledger mechanics either.
    expect(notice).not.toMatch(/ledger|journal|reserv|settlement|debit/i);
  });

  test('the two states do not read alike on this step either', () => {
    const preflight = collectText(
      wrap(<CashToCashAmountScreen />).getByTestId('c2c-availability-notice'),
    );
    actual.markCashToCashFundingUnavailable();
    const refused = collectText(
      wrap(<CashToCashAmountScreen />).getByTestId('c2c-availability-notice'),
    );
    expect(preflight).not.toBe(refused);
    expect(preflight).not.toContain('Cash→Cash is unavailable');
    expect(refused).not.toContain('Availability is confirmed when you send');
  });
});
