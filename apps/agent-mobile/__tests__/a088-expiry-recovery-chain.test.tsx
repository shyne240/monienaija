import { waitFor, render, fireEvent } from '@testing-library/react-native';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { CashToCashClaimConfirmScreen } from '../src/screens/authenticated/cash-to-cash/CashToCashClaimConfirmScreen';
import { CashToCashClaimRecipientScreen } from '../src/screens/authenticated/cash-to-cash/CashToCashClaimRecipientScreen';
import {
  clearPendingCashToCashLocatorClaim,
  loadPendingCashToCashLocatorClaim,
  savePendingCashToCashLocatorClaim,
  type PendingCashToCashLocatorClaim,
} from '../src/services/pending-operation';
import { useAuthStore } from '../src/store/auth-store';
import type * as AgentApi from '../src/services/agent-api';

/**
 * A088 — end-to-end proof of the expired-session recovery chain.
 *
 * The unit tests elsewhere assert individual links. This suite walks the WHOLE chain in one place,
 * because the requirement is a property of the chain, not of any link:
 *
 *   1. An authorized claim leaves a pending record holding the ORIGINAL idempotency key.
 *   2. The session expires on the money call (401 with the bearer-expiry message).
 *   3. The screen does NOT clear the pending record — the key survives the purge.
 *   4. After re-authentication the Agent is stopped at the claim entry point, cannot open the claim
 *      form, and gets an explicit recovery affordance instead.
 *   5. Recovery resubmits the SAME key, and nothing submits automatically.
 *
 * Step 5 is the one that cannot be established by copy alone: "do not start a replacement" is a
 * claim about behaviour, so it is asserted by counting calls to the money endpoint.
 */

jest.mock('../src/services/agent-api', () => ({
  resolveCustomerRecipient: jest.fn(),
  requestAgentMfaChallenge: jest.fn(),
  agentCashToCashClaim: jest.fn(),
  agentCashToCashClaimByNumber: jest.fn(),
  getAgentCashToCashClaim: jest.fn(),
  recoverAgentCashToCashClaimByNumber: jest.fn(),
  // Real implementations: these are pure formatters, not spies, and the screens call them.
  describeApiError: jest.requireActual<typeof AgentApi>(
    '../src/services/agent-api',
  ).describeApiError,
  describeCashToCashClaimError: jest.requireActual<typeof AgentApi>(
    '../src/services/agent-api',
  ).describeCashToCashClaimError,
}));

type ApiMock = {
  resolveCustomerRecipient: jest.Mock;
  requestAgentMfaChallenge: jest.Mock;
  agentCashToCashClaim: jest.Mock;
  agentCashToCashClaimByNumber: jest.Mock;
  getAgentCashToCashClaim: jest.Mock;
  recoverAgentCashToCashClaimByNumber: jest.Mock;
};
const mockApi = jest.requireMock<ApiMock>('../src/services/agent-api');

const mockNavigate = jest.fn();
const mockReset = jest.fn();
let mockRoute: { key: string; name: string; params: Record<string, unknown> } = {
  key: 'k',
  name: 'route',
  params: {},
};
// A STABLE navigation object, not a fresh literal per call. The confirm screen's recovery effect
// lists `navigation` in its dependency array; returning a new object each render makes the effect
// re-run on every render, which resets recoveryStatus to CHECKING and unmounts the MFA card. Real
// react-navigation returns a stable object, so this mirrors production rather than papering over it.
const mockNavigation = { navigate: mockNavigate, reset: mockReset };
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => mockRoute,
}));

const ORIGINAL_KEY = 'original-idempotency-key-0001';

const apiError = (message: string, status: number) => {
  const e = new Error(message) as Error & { status: number };
  e.name = 'ApiError';
  e.status = status;
  return e;
};

/** The exact server sentence ApiClient classifies as a bearer-expiry 401. */
const BEARER_EXPIRED = 'Invalid or expired session';

const seededClaim: PendingCashToCashLocatorClaim = {
  agentId: '',
  senderPhone: '08031234567',
  transferNumber: '482913',
  beneficiaryPhone: '08012345678',
  customerId: 'cust-uuid-chain-1',
  redemptionMethod: 'AGENT_CASH',
  idempotencyKey: ORIGINAL_KEY,
  createdAt: new Date().toISOString(),
};

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

let agent = '';
beforeEach(async () => {
  jest.clearAllMocks();
  // A unique agent id per test: durable storage is keyed by agentId, so this guarantees each test
  // starts from a genuinely empty record with no cross-test leakage.
  agent = `agent-a088-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  useAuthStore.setState({ agentId: agent, isAuthenticated: true });
  await clearPendingCashToCashLocatorClaim(agent).catch(() => undefined);
});

describe('A088 — expired session on a financial call: the full recovery chain', () => {
  it('step 1-3: production code writes the pending key, and an expired bearer does not clear it', async () => {
    // NOTE: nothing is seeded here. The pending record must be written by the screen itself —
    // that is the only way to prove the production path creates it before the call goes out.
    expect(await loadPendingCashToCashLocatorClaim(agent)).toBeNull();

    mockApi.getAgentCashToCashClaim.mockRejectedValue(
      apiError('Cash-to-Cash claim not found for this Agent', 404),
    );
    mockApi.requestAgentMfaChallenge.mockResolvedValue({
      challengeId: 'ch-1',
      customerId: seededClaim.customerId,
      purpose: 'CASH_TO_CASH_CLAIM',
      deliveryChannel: 'SMS',
      destinationMasked: '*******5678',
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
      ttlSeconds: 300,
      issuedAt: new Date().toISOString(),
      delivered: true,
    });
    // The money call dies on an expired bearer.
    mockApi.agentCashToCashClaimByNumber.mockRejectedValue(apiError(BEARER_EXPIRED, 401));

    mockRoute = {
      key: 'k',
      name: 'CashToCashClaimConfirm',
      params: {
        customer: {
          ownerType: 'CUSTOMER',
          customerId: seededClaim.customerId,
          receivingNumber: seededClaim.beneficiaryPhone,
          display: 'Emeka Obi',
          status: 'ACTIVE',
        },
        senderPhone: seededClaim.senderPhone,
        transferNumber: seededClaim.transferNumber,
        beneficiaryPhone: seededClaim.beneficiaryPhone,
      },
    };

    const { getByTestId } = wrap(<CashToCashClaimConfirmScreen />);
    await waitFor(() => expect(getByTestId('c2c-claim-mfa-card')).toBeTruthy());
    // Plain fireEvent (no act wrapper): MfaChallengeCard holds a 1s countdown timer, and wrapping
    // the press in act(async) waits on that timer instead of the mutation.
    fireEvent.press(getByTestId('mfa-request-button'));
    await waitFor(() => expect(getByTestId('mfa-ready-title')).toBeTruthy());
    fireEvent.changeText(getByTestId('c2c-claim-code-input'), '87654321');
    fireEvent.changeText(getByTestId('c2c-claim-otp-input'), '123456');
    fireEvent.press(getByTestId('c2c-claim-submit'));

    await waitFor(() => expect(mockApi.agentCashToCashClaimByNumber).toHaveBeenCalledTimes(1));

    // The key the screen actually transmitted, from the real call arguments.
    const firstCall = mockApi.agentCashToCashClaimByNumber.mock.calls[0] as [
      { idempotencyKey: string; redemptionMethod: string },
    ];
    const sent = firstCall[0];
    expect(sent.idempotencyKey).toBeTruthy();

    // THE ASSERTION THAT MATTERS: the durable record survived the 401, unchanged and unrotated.
    const after = await loadPendingCashToCashLocatorClaim(agent);
    expect(after).not.toBeNull();
    expect(after?.idempotencyKey).toBe(sent.idempotencyKey);
    expect(after?.transferNumber).toBe(seededClaim.transferNumber);
    expect(after?.agentId).toBe(agent);
  });

  it('step 4-5: after re-auth the claim form is unreachable and recovery reuses the SAME key', async () => {
    await savePendingCashToCashLocatorClaim({ ...seededClaim, agentId: agent });
    mockApi.recoverAgentCashToCashClaimByNumber.mockResolvedValue({
      status: 'COMPLETED',
      transferId: 'c2c-transfer-uuid-recovered',
      journalId: 'journal-recovered',
      beneficiaryPhone: seededClaim.beneficiaryPhone,
      principalMinor: '450000',
      currency: 'NGN',
      amountMinor: '450000',
      claimantCustomerId: seededClaim.customerId,
      redemptionMethod: 'AGENT_CASH',
      idempotencyKey: ORIGINAL_KEY,
      requestHash: 'hash-recovered',
      replayed: true,
      reference: `CASH_TO_CASH_CLAIM-${ORIGINAL_KEY}`,
      claimedAt: new Date().toISOString(),
    });

    const { getByTestId, queryByTestId } = wrap(<CashToCashClaimRecipientScreen />);

    // (a) The Agent lands on recovery, not on a fresh claim form.
    await waitFor(() => expect(getByTestId('c2c-pending-claim-notice')).toBeTruthy());
    expect(getByTestId('c2c-recover-pending-claim')).toBeTruthy();
    // The form inputs are NOT mounted while a pending claim exists — a replacement claim is
    // structurally impossible, not merely discouraged by copy.
    expect(queryByTestId('c2c-claim-phone-input')).toBeNull();
    expect(queryByTestId('c2c-claim-sender-phone-input')).toBeNull();

    // (b) Merely arriving submits nothing.
    expect(mockApi.recoverAgentCashToCashClaimByNumber).not.toHaveBeenCalled();
    expect(mockApi.agentCashToCashClaim).not.toHaveBeenCalled();

    // (c) Recovery is explicit and reuses the ORIGINAL key — no new key is generated anywhere.
    fireEvent.press(getByTestId('c2c-recover-pending-claim'));

    await waitFor(() =>
      expect(mockApi.recoverAgentCashToCashClaimByNumber).toHaveBeenCalledTimes(1),
    );
    expect(mockApi.recoverAgentCashToCashClaimByNumber).toHaveBeenCalledWith({
      senderPhone: seededClaim.senderPhone,
      transferNumber: seededClaim.transferNumber,
      idempotencyKey: ORIGINAL_KEY,
    });
    // A first-time claim submission must never have fired: recovery is not a replacement.
    expect(mockApi.agentCashToCashClaim).not.toHaveBeenCalled();
    expect(mockApi.agentCashToCashClaimByNumber).not.toHaveBeenCalled();
  });

  it('nothing is submitted automatically on mount, even with a pending record present', async () => {
    await savePendingCashToCashLocatorClaim({ ...seededClaim, agentId: agent });
    wrap(<CashToCashClaimRecipientScreen />);

    // Give any stray effect a chance to fire; a timer/effect-driven submit would surface here.
    await new Promise((r) => setTimeout(r, 80));

    expect(mockApi.recoverAgentCashToCashClaimByNumber).not.toHaveBeenCalled();
    expect(mockApi.agentCashToCashClaim).not.toHaveBeenCalled();
    expect(mockApi.agentCashToCashClaimByNumber).not.toHaveBeenCalled();
    expect(mockApi.resolveCustomerRecipient).not.toHaveBeenCalled();
  });

  it('a failed recovery preserves the record and says the claim is still unresolved', async () => {
    await savePendingCashToCashLocatorClaim({ ...seededClaim, agentId: agent });
    mockApi.recoverAgentCashToCashClaimByNumber.mockRejectedValue(
      apiError('Internal server error', 500),
    );

    const { getByTestId } = wrap(<CashToCashClaimRecipientScreen />);
    await waitFor(() => expect(getByTestId('c2c-recover-pending-claim')).toBeTruthy());
    fireEvent.press(getByTestId('c2c-recover-pending-claim'));

    await waitFor(() => expect(getByTestId('c2c-pending-claim-error')).toBeTruthy());
    const alert = getByTestId('c2c-pending-claim-error') as { props: { children?: unknown } };
    expect(String(alert.props.children)).toMatch(
      /remains unresolved|do not submit a replacement/i,
    );

    // Recovery failing must never discard the key — otherwise a real claim becomes untraceable.
    const still = await loadPendingCashToCashLocatorClaim(agent);
    expect(still?.idempotencyKey).toBe(ORIGINAL_KEY);
  });
});
