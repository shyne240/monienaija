import { render, screen, waitFor, fireEvent } from '@testing-library/react-native';
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { CashToCashClaimRecipientScreen } from '../src/screens/authenticated/cash-to-cash/CashToCashClaimRecipientScreen';
import type * as ApiModule from '../src/services/agent-api';
import * as api from '../src/services/agent-api';
import { useAuthStore } from '../src/store/auth-store';
import { clearPendingCashToCashLocatorClaim } from '../src/services/pending-operation';

/**
 * A086 — the advisory preflight must be ADVISORY.
 *
 * Three behaviours are load-bearing, and each is easy to break by "helpfully" wiring the verdict
 * into navigation:
 *
 *   1. UNABLE_TO_DETERMINE is never rendered as a refusal or as approval.
 *   2. A failed preflight does not block proceeding — settlement is the real gate.
 *   3. An INELIGIBLE verdict does not itself stop the flow; it informs.
 *
 * If any of these start gating, an Agent with a transient backend blip would be unable to serve a
 * perfectly valid claim, which is exactly the failure mode the tri-state exists to avoid.
 */

const mockNavigate = jest.fn();
// STABLE object — a fresh literal per call re-runs effects that list `navigation` as a dependency.
const mockNavigation = { navigate: mockNavigate, goBack: jest.fn(), setOptions: jest.fn() };
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({ key: 'k', name: 'route', params: {} }),
}));

jest.mock('../src/services/agent-api', () => ({
  resolveCustomerRecipient: jest.fn(),
  preflightIdentityEligibility: jest.fn(),
  // Real formatters: the screen calls these and they are not spies.
  describeApiError: jest.requireActual<typeof ApiModule>('../src/services/agent-api')
    .describeApiError,
  describeIdentityEligibility: jest.requireActual<typeof ApiModule>('../src/services/agent-api')
    .describeIdentityEligibility,
}));

const mocked = api as jest.Mocked<typeof api>;

const customer = {
  ownerType: 'CUSTOMER' as const,
  customerId: 'cust-1',
  receivingNumber: '8012345678',
  display: 'Emeka Obi',
  status: 'ACTIVE',
};

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

async function verifyBeneficiary() {
  await waitFor(() => expect(screen.getByTestId('c2c-claim-phone-input')).toBeTruthy());
  fireEvent.changeText(screen.getByTestId('c2c-claim-phone-input'), '8012345678');
  fireEvent.changeText(screen.getByTestId('c2c-claim-sender-phone-input'), '08031234567');
  fireEvent.changeText(screen.getByTestId('c2c-claim-transfer-number-input'), '482913');
  fireEvent.press(screen.getByTestId('c2c-claim-verify-button'));
  // The Continue affordance only exists once the beneficiary card has resolved.
  await waitFor(() => expect(screen.getByTestId('c2c-claim-continue')).toBeTruthy());
}

let agent = '';

describe('A086 preflight is advisory on the claim screen', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    // The form only mounts for an authenticated Agent with no pending claim outstanding; a unique
    // id per test guarantees the durable pending store starts empty.
    agent = `agent-a086-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    useAuthStore.setState({ agentId: agent, isAuthenticated: true });
    await clearPendingCashToCashLocatorClaim(agent).catch(() => undefined);
    mocked.resolveCustomerRecipient.mockResolvedValue(customer);
  });

  it('renders UNABLE_TO_DETERMINE without calling it approved or refused', async () => {
    mocked.preflightIdentityEligibility.mockResolvedValue({
      receivingNumber: customer.receivingNumber,
      display: customer.display,
      redemptionMethod: 'AGENT_CASH',
      eligibility: { verdict: 'UNABLE_TO_DETERMINE', reason: 'SYSTEM_UNAVAILABLE', checkedAt: '', advisory: true },
    });
    wrap(<CashToCashClaimRecipientScreen />);
    await verifyBeneficiary();

    // Asserted through visible text, not props: this is what the Agent actually reads.
    expect(await screen.findByTestId('c2c-claim-identity-eligibility')).toBeTruthy();
    expect(screen.getByText(/could not check the receiver’s ID/i)).toBeTruthy();
    // It must make no AFFIRMATIVE claim about the customer's standing. The copy legitimately says
    // "do not treat this as approved" — a negation, which is the point — so these assertions target
    // affirmations rather than the mere presence of a loaded word.
    expect(screen.queryByText(/^\s*Identity evidence looks eligible/i)).toBeNull();
    expect(screen.queryByText(/not currently eligible for this payout/i)).toBeNull();
    expect(screen.getByText(/do not treat this as approved/i)).toBeTruthy();
  });

  it('still allows the Agent to proceed when the preflight request outright fails', async () => {
    mocked.preflightIdentityEligibility.mockRejectedValue(new Error('network down'));
    wrap(<CashToCashClaimRecipientScreen />);
    await verifyBeneficiary();

    // Proceed button is present and enabled — a broken advisory check is not a block.
    expect(screen.getByTestId('c2c-claim-continue')).toBeTruthy();
    expect(await screen.findByTestId('c2c-claim-identity-eligibility-unknown')).toBeTruthy();
    expect(screen.getByText(/could not check the receiver’s ID/i)).toBeTruthy();
  });

  it('informs on INELIGIBLE but does not itself stop the flow', async () => {
    mocked.preflightIdentityEligibility.mockResolvedValue({
      receivingNumber: customer.receivingNumber,
      display: customer.display,
      redemptionMethod: 'AGENT_CASH',
      eligibility: { verdict: 'INELIGIBLE', reason: 'ASSESSMENT_NOT_CURRENT', checkedAt: '', advisory: true },
    });
    wrap(<CashToCashClaimRecipientScreen />);
    await verifyBeneficiary();

    expect(await screen.findByTestId('c2c-claim-identity-eligibility')).toBeTruthy();
    expect(screen.getByText(/cannot collect cash yet/i)).toBeTruthy();
    expect(screen.getByTestId('c2c-claim-continue')).toBeTruthy();
  });

  it('asks the backend for exactly the method it will settle with', async () => {
    mocked.preflightIdentityEligibility.mockResolvedValue({
      receivingNumber: customer.receivingNumber,
      display: customer.display,
      redemptionMethod: 'AGENT_CASH',
      eligibility: { verdict: 'ELIGIBLE', reason: 'CURRENT_APPROVED_ASSESSMENT', checkedAt: '', advisory: true },
    });
    wrap(<CashToCashClaimRecipientScreen />);
    await verifyBeneficiary();
    await waitFor(() =>
      expect(mocked.preflightIdentityEligibility).toHaveBeenCalledWith('8012345678', 'AGENT_CASH'),
    );
  });
});
