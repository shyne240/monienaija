import React from 'react';
import { fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { HomeScreen } from '../src/screens/authenticated/HomeScreen';
import { useAuthStore } from '../src/store/auth-store';

/**
 * Redesign-specific behaviour for Agent Home.
 *
 * The existing home.test.tsx covers the data contract (server-authoritative money, retry, 401 copy,
 * identifier hygiene). This file covers what the redesign added or could plausibly break:
 *   - the four primary journeys remain fail-closed on backend capabilities
 *   - "Add float" and "Transfer to bank" are never conflated
 *   - Help is reachable from Home
 *   - the float can be hidden without changing any server value
 */

const mockNavigate = jest.fn();

jest.mock('../src/services/agent-api', () => ({
  getAgentProfile: jest.fn(),
  getAgentFinancialPosition: jest.fn(),
  getAgentCapabilities: jest.fn(),
  getAgentReceivingNumber: jest.fn(),
  getAgentTransactions: jest.fn(),
  describeApiError: jest.requireActual('../src/services/agent-api').describeApiError,
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

const mockApi = jest.requireMock('../src/services/agent-api') as {
  getAgentProfile: jest.Mock;
  getAgentFinancialPosition: jest.Mock;
  getAgentCapabilities: jest.Mock;
  getAgentReceivingNumber: jest.Mock;
  getAgentTransactions: jest.Mock;
};

const activityFixture = {
  items: [
    {
      id: 'txn-1',
      type: 'CASH_OUT',
      status: 'COMPLETED',
      amountMinor: '2000000',
      currency: 'NGN',
      direction: 'DEBIT',
      createdAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      reference: 'ref-1',
      narration: null,
      feeMinor: '0',
      counterparty: { type: 'CUSTOMER', beneficiaryPhone: '08031234567' },
      commission: null,
      failureCode: null,
      failureMessage: null,
    },
    {
      id: 'txn-2',
      type: 'CASH_IN',
      status: 'COMPLETED',
      amountMinor: '5000000',
      currency: 'NGN',
      direction: 'CREDIT',
      createdAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      reference: 'ref-2',
      narration: null,
      feeMinor: '0',
      counterparty: { type: 'CUSTOMER', beneficiaryPhone: '0813999908' },
      commission: null,
      failureCode: null,
      failureMessage: null,
    },
  ],
  pagination: { page: 1, limit: 3, total: 2, totalPages: 1, hasNextPage: false },
};

const emptyActivityFixture = {
  items: [],
  pagination: { page: 1, limit: 3, total: 0, totalPages: 0, hasNextPage: false },
};

const profileFixture = {
  id: 'agent-uuid-1',
  reference: 'agent-ref-42',
  status: 'ACTIVE',
  agentClassId: 'class-1',
  agentClass: {
    id: 'class-1',
    reference: 'ac-1',
    code: 'SILVER',
    name: 'Silver Agent',
    isActive: true,
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const financialFixture = {
  agentId: 'agent-uuid-1',
  currency: 'NGN',
  balanceMinor: '18500000',
  availableBalanceMinor: '18500000',
  walletExists: true,
  walletId: 'wallet-internal-id',
  status: 'ACTIVE',
};

const receivingFixture = {
  id: 'recv-1',
  agentId: 'agent-uuid-1',
  receivingNumber: '2348000001',
  status: 'ACTIVE',
  assignedAt: '2026-01-01T00:00:00.000Z',
  revokedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const allAllowed = {
  agentId: 'agent-uuid-1',
  permittedServices: [
    'CASH_IN',
    'CASH_OUT',
    'CASH_TO_CASH',
    'WALLET_TRANSFER',
    'EXTERNAL_BANK_TRANSFER',
    'AGENT_FUNDING',
  ],
  evaluations: [
    { service: 'CASH_IN', canonicalService: 'CASH_IN', allowed: true, reason: null },
    { service: 'CASH_OUT', canonicalService: 'CASH_OUT', allowed: true, reason: null },
    { service: 'CASH_TO_CASH', canonicalService: 'CASH_TO_CASH', allowed: true, reason: null },
    {
      service: 'WALLET_TRANSFER',
      canonicalService: 'WALLET_TRANSFER',
      allowed: true,
      reason: null,
    },
    {
      service: 'EXTERNAL_BANK_TRANSFER',
      canonicalService: 'EXTERNAL_BANK_TRANSFER',
      allowed: true,
      reason: null,
    },
    { service: 'AGENT_FUNDING', canonicalService: 'AGENT_FUNDING', allowed: true, reason: null },
  ],
};

function deny(service: string) {
  return {
    ...allAllowed,
    evaluations: allAllowed.evaluations.map((e) =>
      e.canonicalService === service
        ? { ...e, allowed: false, reason: 'Not assigned to your agent class' }
        : e,
    ),
  };
}

/** Home now hosts the persistent tab bar, which reads the bottom safe-area inset. */
const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

function wrap() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <QueryClientProvider client={client}>
        <HomeScreen />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
}

function primeMocks(capabilities: unknown) {
  mockApi.getAgentProfile.mockResolvedValue(profileFixture);
  mockApi.getAgentFinancialPosition.mockResolvedValue(financialFixture);
  mockApi.getAgentCapabilities.mockResolvedValue(capabilities);
  mockApi.getAgentReceivingNumber.mockResolvedValue(receivingFixture);
  mockApi.getAgentTransactions.mockResolvedValue(activityFixture);
}

describe('Agent Home redesign', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      agentId: 'agent-uuid-1',
      session: {
        accessToken: 't',
        tokenType: 'Bearer',
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        agentId: 'agent-uuid-1',
        sessionId: 's',
      },
      pendingRotation: null,
      error: null,
    });
  });

  test('all four primary journeys are reachable when the backend allows them', async () => {
    primeMocks(allAllowed);
    const { getByTestId, getByText } = wrap();

    await waitFor(() => expect(getByTestId('nav-cash-to-wallet')).toBeTruthy());
    // Scoped to the grid: activity rows reuse the same journey words, so a bare getByText would be
    // ambiguous. What this test is actually about is that all four TILES exist.
    const grid = within(getByTestId('home-tiles'));
    expect(grid.getByText('Cash-in')).toBeTruthy();
    expect(getByTestId('nav-wallet-to-cash')).toBeTruthy();
    expect(grid.getByText('Cash-out')).toBeTruthy();
    expect(getByTestId('nav-cash-to-cash')).toBeTruthy();
    expect(getByText('Send cash')).toBeTruthy();
    expect(getByTestId('nav-cash-to-cash-claim')).toBeTruthy();
    expect(getByText('Claim cash')).toBeTruthy();
  });

  test('each tile navigates to its existing journey', async () => {
    primeMocks(allAllowed);
    const { getByTestId } = wrap();

    await waitFor(() => expect(getByTestId('nav-cash-to-wallet')).toBeTruthy());
    fireEvent.press(getByTestId('nav-cash-to-wallet'));
    expect(mockNavigate).toHaveBeenCalledWith('CashToWallet');

    fireEvent.press(getByTestId('nav-wallet-to-cash'));
    expect(mockNavigate).toHaveBeenCalledWith('WalletToCash');

    fireEvent.press(getByTestId('nav-cash-to-cash'));
    expect(mockNavigate).toHaveBeenCalledWith('CashToCash');

    fireEvent.press(getByTestId('nav-cash-to-cash-claim'));
    expect(mockNavigate).toHaveBeenCalledWith('CashToCashClaim');
  });

  test('a denied service renders no tile at all (fail-closed)', async () => {
    primeMocks(deny('CASH_OUT'));
    const { getByTestId, queryByTestId } = wrap();

    await waitFor(() => expect(getByTestId('nav-cash-to-wallet')).toBeTruthy());
    // Denied means absent, not merely disabled.
    expect(queryByTestId('nav-wallet-to-cash')).toBeNull();
  });

  test('while capabilities are still loading, no journey tile is offered', async () => {
    mockApi.getAgentTransactions.mockResolvedValue(activityFixture);
    mockApi.getAgentProfile.mockResolvedValue(profileFixture);
    mockApi.getAgentFinancialPosition.mockResolvedValue(financialFixture);
    mockApi.getAgentCapabilities.mockReturnValue(new Promise(() => {}));
    mockApi.getAgentReceivingNumber.mockResolvedValue(receivingFixture);

    const { getByTestId, queryByTestId } = wrap();

    await waitFor(() => {
      expect(getByTestId('capabilities-loading')).toBeTruthy();
      expect(getByTestId('financial-balance')).toBeTruthy();
      expect(getByTestId('agent-reference')).toBeTruthy();
      expect(getByTestId('activity-row-txn-1')).toBeTruthy();
    });
    expect(queryByTestId('nav-cash-to-wallet')).toBeNull();
    expect(queryByTestId('nav-wallet-to-cash')).toBeNull();
  });

  test('Add float funds the float while Transfer to bank withdraws it — kept as distinct actions', async () => {
    primeMocks(allAllowed);
    const { getByTestId } = wrap();

    // Add float is not capability-gated, so it appears before the capability queries settle.
    // Wait for the capability-driven entry points too, otherwise this races the query.
    await waitFor(() => expect(getByTestId('nav-bank-withdrawal')).toBeTruthy());
    expect(getByTestId('nav-add-float')).toBeTruthy();

    // Add float is a top-up: it opens the funding-account instructions, never a bank withdrawal.
    fireEvent.press(getByTestId('nav-add-float'));
    expect(mockNavigate).toHaveBeenCalledWith('FundingAccount');
    expect(mockNavigate).not.toHaveBeenCalledWith('BankWithdrawal');

    mockNavigate.mockClear();

    // Transfer to bank is the opposite movement and has its own entry point.
    fireEvent.press(getByTestId('nav-bank-withdrawal'));
    expect(mockNavigate).toHaveBeenCalledWith('BankWithdrawal');
    expect(mockNavigate).not.toHaveBeenCalledWith('FundingAccount');
  });

  test('Transfer to bank is withheld when EXTERNAL_BANK_TRANSFER is denied', async () => {
    primeMocks(deny('EXTERNAL_BANK_TRANSFER'));
    const { getByTestId, queryByTestId } = wrap();

    await waitFor(() => expect(getByTestId('nav-add-float')).toBeTruthy());
    // Add float is not gated on the bank-withdrawal capability; they are different operations.
    expect(getByTestId('nav-add-float')).toBeTruthy();
    expect(queryByTestId('nav-bank-withdrawal')).toBeNull();
  });

  test('Add float is withheld when AGENT_FUNDING is denied (fail-closed)', async () => {
    primeMocks(deny('AGENT_FUNDING'));
    const { getByTestId, queryByTestId, findByTestId } = wrap();

    // Wait for capabilities to settle, then confirm the gated action is gone while the rest of
    // the float panel still renders.
    await findByTestId('nav-bank-withdrawal');
    expect(queryByTestId('nav-add-float')).toBeNull();
    expect(getByTestId('financial-balance')).toBeTruthy();
  });

  test('Add float is absent while capabilities are still loading (fail-closed)', async () => {
    primeMocks(allAllowed);
    mockApi.getAgentCapabilities.mockReturnValue(new Promise(() => {}));
    const { queryByTestId, getByTestId } = wrap();
    await waitFor(() => {
      expect(getByTestId('financial-balance')).toBeTruthy();
      expect(getByTestId('agent-reference')).toBeTruthy();
      expect(getByTestId('activity-row-txn-1')).toBeTruthy();
    });
    expect(getByTestId('capabilities-loading')).toBeTruthy();
    expect(queryByTestId('nav-add-float')).toBeNull();
  });

  test('Help is reachable from Home in every state, including a failed balance', async () => {
    mockApi.getAgentProfile.mockResolvedValue(profileFixture);
    mockApi.getAgentFinancialPosition.mockRejectedValue(new Error('boom'));
    mockApi.getAgentCapabilities.mockResolvedValue(allAllowed);
    mockApi.getAgentReceivingNumber.mockResolvedValue(receivingFixture);

    const { getByTestId } = wrap();

    await waitFor(() => expect(getByTestId('financial-retry')).toBeTruthy());
    fireEvent.press(getByTestId('nav-support-home'));
    expect(mockNavigate).toHaveBeenCalledWith('Support');
  });

  test('each Home read error offers a distinctly labelled retry button', async () => {
    primeMocks(allAllowed);
    mockApi.getAgentProfile.mockRejectedValue(new Error('offline'));
    mockApi.getAgentFinancialPosition.mockRejectedValue(new Error('offline'));
    mockApi.getAgentReceivingNumber.mockRejectedValue(new Error('offline'));
    mockApi.getAgentCapabilities.mockRejectedValue(new Error('offline'));
    const { getByRole } = wrap();
    for (const name of ['Retry profile', 'Retry balance', 'Retry receiving number', 'Retry agent services']) {
      await waitFor(() => expect(getByRole('button', { name })).toBeTruthy());
    }
  });

  test('hiding the float masks only the displayed value, never the server figure', async () => {
    primeMocks(allAllowed);
    const { getByTestId, queryByText, getByText } = wrap();

    await waitFor(() => expect(getByText('₦185,000.00')).toBeTruthy());

    fireEvent.press(getByTestId('float-visibility-toggle'));
    expect(queryByText('₦185,000.00')).toBeNull();

    // The underlying data is untouched — unhiding restores the same server value.
    fireEvent.press(getByTestId('float-visibility-toggle'));
    expect(getByText('₦185,000.00')).toBeTruthy();
  });

  test('Home no longer repeats the wordmark (Arena 3 correction)', async () => {
    primeMocks(allAllowed);
    const { getByTestId, queryByTestId, getByText } = wrap();

    await waitFor(() => expect(getByTestId('financial-balance')).toBeTruthy());
    // The board leads with the "Agent workspace" title instead of the logo.
    expect(queryByTestId('home-wordmark')).toBeNull();
    expect(getByText('Agent workspace')).toBeTruthy();
    // Help must still be reachable with the wordmark gone.
    expect(getByTestId('nav-support-home')).toBeTruthy();
  });

  test('Recent activity sits directly after the action grid and owns the "See all" entry point', async () => {
    primeMocks(allAllowed);
    const { getByTestId, getByText, queryByText } = wrap();

    // Wait for a ROW, not just the section: the container mounts immediately while the feed resolves.
    await waitFor(() => expect(getByTestId('activity-row-txn-1')).toBeTruthy());

    // The section exists, is populated, and its "See all" link reaches the full history.
    expect(getByTestId('home-activity')).toBeTruthy();
    expect(getByText('Recent activity')).toBeTruthy();
    fireEvent.press(getByText('See all'));
    expect(mockNavigate).toHaveBeenCalledWith('Transactions');

    // The old full-width control is gone — "See all" is now the only history entry point.
    expect(queryByText('Transaction History')).toBeNull();
  });

  test('activity rows never render an unmasked customer phone number', async () => {
    primeMocks(allAllowed);
    const { getByTestId, queryByText } = wrap();

    await waitFor(() => expect(getByTestId('activity-row-txn-1')).toBeTruthy());

    // Fixture holds 08031234567; the dashboard must show a masked form only.
    expect(queryByText(/08031234567/)).toBeNull();
    expect(queryByText(/080•••••567/)).toBeTruthy();
  });

  test('activity labels follow the transaction type, not the float-side direction', async () => {
    /*
      Regression guard for a real defect found against live data: the API reports `direction` from
      the FLOAT's point of view, so a CASH_OUT arrives as CREDIT. Driving the subtitle off direction
      printed "Money in" under the words "Cash-out". The row must read "To <customer>".
    */
    primeMocks(allAllowed);
    const { getByTestId } = wrap();

    await waitFor(() => expect(getByTestId('activity-row-txn-1')).toBeTruthy());

    // txn-1 is CASH_OUT with direction CREDIT — the exact combination that used to mislabel.
    const row = within(getByTestId('activity-row-txn-1'));
    expect(row.getByText('Cash-out')).toBeTruthy();
    expect(row.getByText(/^To 080/)).toBeTruthy();
    expect(row.queryByText('Money in')).toBeNull();
  });

  test('a failed activity feed does not take the dashboard down', async () => {
    primeMocks(allAllowed);
    mockApi.getAgentTransactions.mockRejectedValue(new Error('feed down'));
    const { getByTestId, getByText } = wrap();

    await waitFor(() => expect(getByTestId('activity-unavailable')).toBeTruthy());
    // Money, grid and Help all still render.
    expect(getByTestId('financial-balance')).toBeTruthy();
    expect(getByTestId('nav-cash-to-wallet')).toBeTruthy();
    expect(getByText('Help')).toBeTruthy();
  });

  test('an empty feed says so instead of showing a blank block', async () => {
    primeMocks(allAllowed);
    mockApi.getAgentTransactions.mockResolvedValue(emptyActivityFixture);
    const { getByTestId } = wrap();

    await waitFor(() => expect(getByTestId('activity-empty')).toBeTruthy());
  });

  test('Transfer to bank copy never says "withdraw"', async () => {
    primeMocks(allAllowed);
    const { getByTestId, queryByText } = wrap();

    await waitFor(() => expect(getByTestId('nav-bank-withdrawal')).toBeTruthy());
    // Arena 3 correction: "withdraw" was removed from user-facing copy.
    expect(queryByText(/withdraw/i)).toBeNull();
  });

  test('the redesigned Home never renders internal wallet or ledger identifiers', async () => {
    primeMocks(allAllowed);
    const { getByTestId, queryByText } = wrap();

    await waitFor(() => expect(getByTestId('financial-balance')).toBeTruthy());
    // Internal identifiers must never surface. Note the claim-reason copy legitimately contains the
    // word "ledger" ("separate from ledger settlement"), so this asserts on the id values rather
    // than doing a substring sweep that would flag that required sentence.
    expect(queryByText(/wallet-internal-id/)).toBeNull();
    expect(queryByText(/ledger-internal-id/)).toBeNull();
  });
});
