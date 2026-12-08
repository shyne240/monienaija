import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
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
    { service: 'WALLET_TRANSFER', canonicalService: 'WALLET_TRANSFER', allowed: true, reason: null },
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

function wrap() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <HomeScreen />
    </QueryClientProvider>,
  );
}

function primeMocks(capabilities: unknown) {
  mockApi.getAgentProfile.mockResolvedValue(profileFixture);
  mockApi.getAgentFinancialPosition.mockResolvedValue(financialFixture);
  mockApi.getAgentCapabilities.mockResolvedValue(capabilities);
  mockApi.getAgentReceivingNumber.mockResolvedValue(receivingFixture);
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
    expect(getByText('Cash-in')).toBeTruthy();
    expect(getByTestId('nav-wallet-to-cash')).toBeTruthy();
    expect(getByText('Cash-out')).toBeTruthy();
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
    mockApi.getAgentProfile.mockResolvedValue(profileFixture);
    mockApi.getAgentFinancialPosition.mockResolvedValue(financialFixture);
    mockApi.getAgentCapabilities.mockReturnValue(new Promise(() => {}));
    mockApi.getAgentReceivingNumber.mockResolvedValue(receivingFixture);

    const { getByTestId, queryByTestId } = wrap();

    await waitFor(() => expect(getByTestId('capabilities-loading')).toBeTruthy());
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

  test('Add float is absent while capabilities are still loading (fail-closed)', () => {
    primeMocks(undefined);
    const { queryByTestId } = wrap();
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
