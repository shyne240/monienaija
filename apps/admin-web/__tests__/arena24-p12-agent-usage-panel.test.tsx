import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';
import { AgentLimitUsagePanel } from '../src/screens/authenticated/AgentLimitUsagePanel';

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
  },
}));

const AGENT = '4461abe3-ae8c-401d-a70f-549e91a4fa5c';

describe('P12 Agent usage and reservations panel (read-only)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      token: 't',
      sessionId: 's',
      principal: {
        type: 'OPERATOR',
        principalId: 'x',
        sessionId: 's',
        audience: 'workforce-admin',
        roles: [],
        scopes: ['limit.view'],
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      } as any,
    });
  });

  it('requests AGENT-scoped reads only and never a write', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({
      page: 1,
      total: 0,
      totalPages: 1,
      data: [],
      staleThresholdMinutes: 30,
    });
    render(<AgentLimitUsagePanel agentId={AGENT} canRead />);
    await waitFor(() => expect(screen.getByTestId('agent-usage-empty')).toBeTruthy());
    const urls = (ApiClient.get as jest.Mock).mock.calls.map((c) => c[0]);
    expect(
      urls.every(
        (u: string) => u.includes('principalType=AGENT') && u.includes(`principalId=${AGENT}`),
      ),
    ).toBe(true);
    expect(ApiClient.post).not.toHaveBeenCalled();
    expect(screen.getByTestId('agent-reservations-empty')).toBeTruthy();
  });

  it('shows a failed read as an error, never as an empty result or zero', async () => {
    (ApiClient.get as jest.Mock).mockRejectedValue(new Error('Forbidden by scope'));
    render(<AgentLimitUsagePanel agentId={AGENT} canRead />);
    await waitFor(() => expect(screen.getByTestId('agent-usage-error')).toBeTruthy());
    expect(screen.queryByTestId('agent-usage-empty')).toBeNull();
    expect(screen.getByTestId('agent-usage-error').textContent).toContain(
      'Missing values are not shown as zero',
    );
  });

  it('shows absent amounts as Not reported and flags stale reservations as diagnostic only', async () => {
    (ApiClient.get as jest.Mock).mockImplementation(async (url: string) =>
      url.startsWith('/internal/limit-usages')
        ? {
            page: 1,
            total: 1,
            totalPages: 1,
            data: [
              {
                id: 'u1',
                limitProfileCode: 'P',
                product: 'WALLET_TRANSFER',
                dimension: 'DAILY_AMOUNT',
                windowType: 'DAILY',
                windowKey: '2026-12-15',
                usedAmountMinor: '150000',
                reservedAmountMinor: null,
              },
            ],
          }
        : {
            page: 1,
            total: 1,
            totalPages: 1,
            staleThresholdMinutes: 30,
            data: [
              {
                id: 'r1',
                status: 'RESERVED',
                product: 'WALLET_TRANSFER',
                windowType: 'DAILY',
                windowKey: '2026-12-15',
                amountMinor: '20000',
                reservedAt: '2026-12-15T03:10:00Z',
                stale: true,
              },
            ],
          },
    );
    render(<AgentLimitUsagePanel agentId={AGENT} canRead />);
    await waitFor(() => expect(screen.getByTestId('agent-usage-table')).toBeTruthy());
    expect(screen.getByTestId('agent-usage-table').textContent).toContain('Not reported');
    expect(screen.getByTestId('agent-reservation-stale').textContent).toContain("minutes. That alone does not prove a problem.");
    expect(screen.queryByRole('button', { name: /release/i })).toBeNull();
    expect(screen.queryByText(/^remaining/i)).toBeNull();
  });

  it('does not read when limit.view is absent', () => {
    render(<AgentLimitUsagePanel agentId={AGENT} canRead={false} />);
    expect(ApiClient.get).not.toHaveBeenCalled();
    expect(screen.getByText(/Your role cannot see limits\./i)).toBeTruthy();
  });
});

describe('P12 batch5 unverified reads', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      token: 't',
      sessionId: 's',
      principal: {
        type: 'OPERATOR',
        principalId: 'x',
        sessionId: 's',
        audience: 'workforce-admin',
        roles: [],
        scopes: ['limit.view'],
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      } as any,
    });
  });
  it('a malformed page is an error with retry, never an empty result', async () => {
    (ApiClient.get as jest.Mock)
      .mockResolvedValueOnce({ page: 1, total: '0', totalPages: 1, data: [] })
      .mockResolvedValue({ page: 1, total: 0, totalPages: 1, data: [], staleThresholdMinutes: 30 });
    render(<AgentLimitUsagePanel agentId={AGENT} canRead />);
    await waitFor(() => expect(screen.getByTestId('agent-usage-error')).toBeTruthy());
    expect(screen.queryByTestId('agent-usage-empty')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reload usage' }));
    await waitFor(() => expect(screen.getByTestId('agent-usage-empty')).toBeTruthy());
  });
});
