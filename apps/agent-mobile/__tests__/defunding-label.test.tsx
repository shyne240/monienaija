import React from 'react';
import { render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { HomeScreen } from '../src/screens/authenticated/HomeScreen';
import { TransactionsScreen } from '../src/screens/authenticated/TransactionsScreen';
import { TransactionRow } from '../src/components/TransactionRow';
import { LimitsSummary } from '../src/components/LimitsSummary';
import { receiptFromHistoryItem } from '../src/components/AgentReceipt';
import { useAuthStore } from '../src/store/auth-store';
import type { AgentHistoryItem, AgentLimitProductView } from '../src/services/agent-api';

/**
 * Regression: AGENT_DEFUNDING must never be labelled as a bank transfer.
 *
 * Backend contract (product catalogue): AGENT_DEFUNDING is governed
 * agent-to-platform defunding — DEBIT agent wallet, CREDIT agent funding
 * pool — executed by MonieNaija workforce under maker-checker. It is NOT
 * money sent to the agent's bank account. EXTERNAL_BANK_TRANSFER is the
 * separate agent-initiated transfer from the operating wallet to an
 * external bank beneficiary, and keeps the "Transfer to bank" label.
 * Home previously labelled the defund row "Transfer to bank ₦2,000.00"
 * with counterparty "To your bank account", conflating the two.
 */

jest.mock('../src/services/agent-api', () => ({
  getAgentProfile: jest.fn(),
  getAgentFinancialPosition: jest.fn(),
  getAgentCapabilities: jest.fn(),
  getAgentReceivingNumber: jest.fn(),
  getAgentTransactions: jest.fn(),
  describeApiError: jest.requireActual('../src/services/agent-api').describeApiError,
}));

const mockApi = jest.requireMock('../src/services/agent-api') as {
  getAgentProfile: jest.Mock;
  getAgentFinancialPosition: jest.Mock;
  getAgentCapabilities: jest.Mock;
  getAgentReceivingNumber: jest.Mock;
  getAgentTransactions: jest.Mock;
};

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn() }),
  useRoute: () => ({ key: 'k', name: 'Transactions', params: {} }),
}));

const defundingRow: AgentHistoryItem = {
  id: 'defund-journal-1',
  type: 'AGENT_DEFUNDING',
  status: 'COMPLETED',
  amountMinor: '200000',
  currency: 'NGN',
  direction: 'DEBIT',
  createdAt: '2026-06-02T10:15:00.000Z',
  completedAt: '2026-06-02T10:15:01.000Z',
  reference: 'DEFUND-1',
  narration: null,
  feeMinor: '0',
  counterparty: { type: 'WORKFORCE' },
  commission: null,
  failureCode: null,
  failureMessage: null,
};

const bankTransferRow: AgentHistoryItem = {
  ...defundingRow,
  id: 'bank-transfer-1',
  type: 'EXTERNAL_BANK_TRANSFER',
  amountMinor: '150000',
  reference: 'BANK-1',
  counterparty: null,
};

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  return render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </SafeAreaProvider>,
  );
}

describe('AGENT_DEFUNDING vs EXTERNAL_BANK_TRANSFER labels', () => {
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

  test('Home recent activity: defunding is "Float returned / To MonieNaija", bank transfer stays "Transfer to bank"', async () => {
    mockApi.getAgentProfile.mockResolvedValue({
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
    });
    mockApi.getAgentFinancialPosition.mockResolvedValue({
      agentId: 'agent-uuid-1',
      currency: 'NGN',
      balanceMinor: '300000',
      availableBalanceMinor: '300000',
      walletExists: true,
      walletId: 'wallet-internal-id',
      ledgerAccountId: 'ledger-internal-id',
      status: 'ACTIVE',
    });
    // No service allowed: the "Transfer to bank" action section is withheld,
    // so the only "Transfer to bank" text on screen can come from activity.
    mockApi.getAgentCapabilities.mockResolvedValue({
      agentId: 'agent-uuid-1',
      permittedServices: [],
      evaluations: [],
    });
    mockApi.getAgentReceivingNumber.mockResolvedValue(null);
    mockApi.getAgentTransactions.mockResolvedValue({
      items: [defundingRow, bankTransferRow],
      pagination: { page: 1, limit: 3, total: 2, totalPages: 1, hasNextPage: false },
    });

    const { getByText, getAllByText, queryByText } = wrap(<HomeScreen />);

    await waitFor(() => expect(getByText('Float returned')).toBeTruthy());
    expect(getByText('To MonieNaija')).toBeTruthy();
    expect(getByText('₦2,000.00')).toBeTruthy();
    // Exactly one bank-transfer row, labelled as such, to the agent's bank.
    expect(getAllByText('Transfer to bank')).toHaveLength(1);
    expect(getByText('To your bank account')).toBeTruthy();
    expect(queryByText('Agent Defunding')).toBeNull();
  });

  test('History rows: defunding and bank transfer carry distinct labels', () => {
    const defund = render(<TransactionRow item={defundingRow} />);
    expect(defund.getByTestId('tx-type').props.children).toBe('Float returned');
    expect(defund.queryByText(/bank/i)).toBeNull();

    const bank = render(<TransactionRow item={bankTransferRow} />);
    expect(bank.getByTestId('tx-type').props.children).toBe('Transfer to bank');
  });

  test('History filter chips distinguish float returned from transfer to bank', async () => {
    mockApi.getAgentTransactions.mockResolvedValue({
      items: [defundingRow, bankTransferRow],
      pagination: { page: 1, limit: 20, total: 2, totalPages: 1, hasNextPage: false },
    });
    const { getByTestId, getAllByText } = wrap(<TransactionsScreen />);
    await waitFor(() => expect(getByTestId('filter-agent_defunding')).toBeTruthy());
    expect(getAllByText('Float returned').length).toBeGreaterThanOrEqual(1);
    expect(getAllByText('Transfer to bank').length).toBeGreaterThanOrEqual(1);
  });

  test('Receipt Type line: defunding is float returned, bank transfer is transfer to bank (no raw enum)', () => {
    const defundReceipt = receiptFromHistoryItem(defundingRow);
    expect(defundReceipt.lines.find((l) => l.label === 'Type')?.value).toBe('Float returned');
    expect(defundReceipt.shareText).not.toMatch(/bank/i);

    const bankReceipt = receiptFromHistoryItem(bankTransferRow);
    expect(bankReceipt.lines.find((l) => l.label === 'Type')?.value).toBe('Transfer to bank');
  });

  test('Limits buckets: defunding and bank transfer are distinct', () => {
    const bucket = (product: string): AgentLimitProductView => ({
      product,
      direction: 'OUTGOING',
      currency: 'NGN',
      configured: true,
      perTransactionMinMinor: null,
      perTransactionMaxMinor: null,
      walletBalanceMaxMinor: null,
      windows: [],
    });
    const { getByText, queryByText } = render(
      <LimitsSummary products={[bucket('AGENT_DEFUNDING'), bucket('EXTERNAL_BANK_TRANSFER')]} />,
    );
    expect(getByText('Float returned')).toBeTruthy();
    expect(getByText('Bank transfer out')).toBeTruthy();
    expect(queryByText('Float defunding')).toBeNull();
  });
});
