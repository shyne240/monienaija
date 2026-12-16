/**
 * A081–A083: Contact details / Services & limits / Outlets & terminals.
 *
 * These screens were approved as real destinations, not inline blocks on Account. The assertions
 * that used to live in account.test.tsx moved here alongside the data they exercise, so each
 * screen is tested against the surface that actually owns the query.
 */
import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ContactDetailsScreen } from '../src/screens/authenticated/account/ContactDetailsScreen';
import { ServicesLimitsScreen } from '../src/screens/authenticated/account/ServicesLimitsScreen';
import { OutletsTerminalsScreen } from '../src/screens/authenticated/account/OutletsTerminalsScreen';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/agent-api', () => ({
  getAgentProfile: jest.fn(),
  getAgentReceivingNumber: jest.fn(),
  getAgentCapabilities: jest.fn(),
  getAgentOutlets: jest.fn(),
  getAgentTerminals: jest.fn(),
  getAgentLimits: jest.fn(),
  // These suites assert the error STATE (message + retry), not the wording, so a static string
  // stands in for the real translator instead of pulling the unmocked module through jest.
  describeApiError: () => 'Could not load this information.',
}));

const mockApi = jest.requireMock<Record<string, jest.Mock>>('../src/services/agent-api');

const profileFixture = {
  id: 'agent-uuid-9',
  reference: 'ref-agent-9',
  status: 'ACTIVE',
  agentClassId: 'class-2',
  agentClass: {
    id: 'class-2',
    reference: 'ac-2',
    code: 'GOLD',
    name: 'Gold Agent',
    isActive: true,
  },
  createdAt: '2025-06-15T00:00:00.000Z',
  updatedAt: '2025-06-15T00:00:00.000Z',
};

const receivingFixture = {
  id: 'recv-9',
  agentId: 'agent-uuid-9',
  receivingNumber: '2348000009',
  status: 'ACTIVE',
  assignedAt: '2025-06-16T00:00:00.000Z',
  revokedAt: null,
  createdAt: '2025-06-16T00:00:00.000Z',
  updatedAt: '2025-06-16T00:00:00.000Z',
};

const capabilitiesFixture = {
  agentId: 'agent-uuid-9',
  permittedServices: ['CASH_IN', 'CASH_OUT'],
  evaluations: [
    { service: 'CASH_IN', canonicalService: 'CASH_IN', allowed: true, reason: null },
    { service: 'CASH_OUT', canonicalService: 'CASH_OUT', allowed: true, reason: null },
    {
      service: 'CASH_TO_CASH',
      canonicalService: 'CASH_TO_CASH',
      allowed: false,
      reason: 'Requires upgraded class',
    },
  ],
};

const limitsFixture = {
  agentId: 'agent-uuid-9',
  currency: 'NGN',
  asOf: '2026-11-22T12:00:00.000Z',
  products: [
    {
      product: 'CASH_TO_WALLET',
      direction: 'OUTGOING' as const,
      currency: 'NGN',
      configured: true,
      perTransactionMinMinor: '10000',
      perTransactionMaxMinor: '500000',
      walletBalanceMaxMinor: null,
      windows: [
        {
          dimension: 'DAILY_AMOUNT',
          period: 'DAILY' as const,
          kind: 'AMOUNT' as const,
          limitMinor: '1000000',
          limitCount: null,
          usedMinor: '250000',
          usedCount: null,
          reservedMinor: '50000',
          reservedCount: null,
          remainingMinor: '700000',
          remainingCount: null,
          windowResetsAt: '2026-11-23T00:00:00.000Z',
        },
      ],
    },
    {
      product: 'EXTERNAL_BANK_TRANSFER',
      direction: 'OUTGOING' as const,
      currency: 'NGN',
      configured: false,
      perTransactionMinMinor: null,
      perTransactionMaxMinor: null,
      walletBalanceMaxMinor: null,
      windows: [],
    },
  ],
};

const outletsFixture = [
  {
    id: 'outlet-1',
    agentId: 'agent-uuid-9',
    reference: 'o-ref-1',
    code: 'OUT-01',
    name: 'HQ Outlet',
    displayName: 'HQ — Wuse 2',
    status: 'ACTIVE',
    addressLine: '12 Aminu Kano Cres',
    city: 'Abuja',
    state: 'FCT',
    country: 'NG',
    createdAt: '2025-06-15T00:00:00.000Z',
    updatedAt: '2025-06-15T00:00:00.000Z',
  },
  {
    id: 'outlet-2',
    agentId: 'agent-uuid-9',
    reference: 'o-ref-2',
    code: 'OUT-02',
    name: 'Branch Outlet',
    displayName: null,
    status: 'SUSPENDED',
    addressLine: null,
    city: 'Lagos',
    state: 'Lagos',
    country: 'NG',
    createdAt: '2025-06-15T00:00:00.000Z',
    updatedAt: '2025-06-15T00:00:00.000Z',
  },
];

const terminalsFixture = [
  {
    id: 'term-1',
    agentId: 'agent-uuid-9',
    outletId: 'outlet-1',
    reference: 't-ref-1',
    code: 'TERM-01',
    label: 'Counter POS',
    status: 'ACTIVE',
    serialNumber: 'SN-9981',
    createdAt: '2025-06-15T00:00:00.000Z',
    updatedAt: '2025-06-15T00:00:00.000Z',
  },
];

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <SafeAreaProvider
      initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }}
    >
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </SafeAreaProvider>,
  );
}

// Settle TouchableOpacity animation frames in act rather than leaking them across tests.
beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  act(() => {
    jest.runOnlyPendingTimers();
  });
  jest.useRealTimers();
});

beforeEach(() => {
  jest.clearAllMocks();
  useAuthStore.setState({
    isAuthenticated: true,
    isLoading: false,
    agentId: 'agent-uuid-9',
    session: {
      accessToken: 't',
      tokenType: 'Bearer',
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      agentId: 'agent-uuid-9',
      sessionId: 's',
    },
    pendingRotation: null,
    error: null,
  });
  mockApi.getAgentProfile.mockResolvedValue(profileFixture);
  mockApi.getAgentReceivingNumber.mockResolvedValue(receivingFixture);
  mockApi.getAgentCapabilities.mockResolvedValue(capabilitiesFixture);
  mockApi.getAgentOutlets.mockResolvedValue(outletsFixture);
  mockApi.getAgentTerminals.mockResolvedValue(terminalsFixture);
  mockApi.getAgentLimits.mockResolvedValue(limitsFixture);
});

describe('A081 Contact details', () => {
  test('shows the real receiving number and offers no free-text profile edit', async () => {
    const { getByTestId, getByText, queryByDisplayValue } = wrap(<ContactDetailsScreen />);
    await waitFor(() => expect(getByTestId('contact-receiving-number')).toBeTruthy());
    expect(getByText('2348000009')).toBeTruthy();
    // A081 footnote: "Existing phone verification only; no invented profile write." Editing the
    // registered phone must go through OTP verification, never a prefilled free-text field.
    expect(queryByDisplayValue('2348000009')).toBeNull();
    expect(queryByDisplayValue('ref-agent-9')).toBeNull();
  });
});

describe('A082 Services & limits', () => {
  test('capability summary is fail-closed (requires upgraded class never shown as enabled)', async () => {
    const { getAllByText, getByText, getByTestId } = wrap(<ServicesLimitsScreen />);
    await waitFor(() => expect(getByTestId('services-capabilities-list')).toBeTruthy());
    expect(getAllByText('Enabled')).toHaveLength(2);
    expect(getAllByText('Unavailable')).toHaveLength(1);
    expect(getByText('Requires upgraded class')).toBeTruthy();
  });

  test('renders only server-configured buckets with server-provided values', async () => {
    const { getByTestId, getByText, queryByTestId } = wrap(<ServicesLimitsScreen />);
    await waitFor(() => expect(getByTestId('limit-bucket-cash_to_wallet-outgoing')).toBeTruthy());
    expect(getByText('Cash→Wallet — float spend')).toBeTruthy();
    expect(getByTestId('limit-window-daily_amount')).toBeTruthy();
    expect(getByText(/Max per transaction/)).toBeTruthy();
    // Never substitute illustrative limits for configured values (A082 footnote).
    expect(queryByTestId('limit-bucket-external_bank_transfer-outgoing')).toBeNull();
  });

  test('renders an unknown remaining amount as — instead of inventing 0', async () => {
    mockApi.getAgentLimits.mockResolvedValue({
      ...limitsFixture,
      products: [
        {
          ...limitsFixture.products[0],
          windows: [
            { ...limitsFixture.products[0].windows[0], remainingMinor: null, remainingCount: null },
          ],
        },
      ],
    });
    const { getByTestId } = wrap(<ServicesLimitsScreen />);
    await waitFor(() => expect(getByTestId('limit-window-daily_amount')).toBeTruthy());
    const node = getByTestId('limit-window-daily_amount') as unknown as { props: { children: unknown } };
    const rendered = JSON.stringify(node.props.children);
    expect(rendered).toContain('—');
    expect(rendered).not.toContain('₦0');
  });

  test('states plainly when nothing is configured, and says money movement stays blocked', async () => {
    mockApi.getAgentLimits.mockResolvedValue({
      ...limitsFixture,
      products: [limitsFixture.products[1]],
    });
    const { getByTestId, getByText } = wrap(<ServicesLimitsScreen />);
    await waitFor(() => expect(getByTestId('account-limits-none')).toBeTruthy());
    expect(getByText(/stay blocked until your institution assigns your limits/i)).toBeTruthy();
  });

  test('exposes an error + retry state without blocking the capabilities list', async () => {
    mockApi.getAgentLimits.mockRejectedValue(new Error('boom'));
    const { getByTestId } = wrap(<ServicesLimitsScreen />);
    await waitFor(() => expect(getByTestId('services-limits-error')).toBeTruthy());
    expect(getByTestId('services-limits-retry')).toBeTruthy();
    expect(getByTestId('services-capabilities-list')).toBeTruthy();
    mockApi.getAgentLimits.mockResolvedValue(limitsFixture);
    fireEvent.press(getByTestId('services-limits-retry'));
    await waitFor(() => expect(getByTestId('limit-bucket-cash_to_wallet-outgoing')).toBeTruthy());
  });
});

describe('A083 Outlets & terminals', () => {
  test('renders outlets and terminals joined to their outlet, read-only', async () => {
    const { getAllByText, getByText } = wrap(<OutletsTerminalsScreen />);
    await waitFor(() => expect(getByText('HQ — Wuse 2')).toBeTruthy());
    expect(getByText(/12 Aminu Kano Cres/)).toBeTruthy();
    expect(getByText('Branch Outlet')).toBeTruthy();
    expect(getByText('Counter POS')).toBeTruthy();
    expect(getAllByText(/HQ — Wuse 2/).length).toBeGreaterThan(1);
    expect(getByText(/SN-9981/)).toBeTruthy();
  });

  test('empty outlets and terminals render explicit empty states', async () => {
    mockApi.getAgentOutlets.mockResolvedValue([]);
    mockApi.getAgentTerminals.mockResolvedValue([]);
    const { getByTestId } = wrap(<OutletsTerminalsScreen />);
    await waitFor(() => expect(getByTestId('outlets-empty')).toBeTruthy());
    expect(getByTestId('terminals-empty')).toBeTruthy();
  });
});
