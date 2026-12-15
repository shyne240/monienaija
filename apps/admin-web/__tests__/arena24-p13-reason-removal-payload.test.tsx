import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';
import { AgentLimitAssignmentFlow } from '../src/screens/authenticated/AgentLimitAssignmentFlow';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));

const AGENT = '4461abe3-ae8c-401d-a70f-549e91a4fa5c';

describe('P13 review: Reason input removed; save payload has no reason', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({ isAuthenticated: true, isLoading: false, token: 't', sessionId: 's',
      principal: { type: 'OPERATOR', principalId: 'x', sessionId: 's', audience: 'workforce-admin', roles: [],
        scopes: ['limit.view', 'agent.assign_limit'], customerAccess: 'NONE', assuranceLevel: 'MFA' } as any });
    (ApiClient.get as jest.Mock).mockImplementation(async (url: string) => {
      if (url.startsWith('/internal/agents/')) return { id: AGENT, displayName: 'Arena24 Synthetic Agent A', status: 'ACTIVE' };
      if (url.startsWith('/internal/limit-assignments/agent/')) return { data: [] };
      if (url.startsWith('/internal/limit-profiles')) return { data: [{ code: 'SYN_AGENT_LIMIT_P11', name: 'Synthetic', kind: 'AGENT', enabled: true }] };
      return {};
    });
    (ApiClient.post as jest.Mock).mockResolvedValue({ id: 'a1', limitProfileCode: 'SYN_AGENT_LIMIT_P11', version: 1 });
  });

  it('review step offers no reason input and no reason note', async () => {
    render(<AgentLimitAssignmentFlow initialAgentId={AGENT} />);
    await waitFor(() => expect(screen.getByLabelText('Named limit profile')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Named limit profile'), { target: { value: 'SYN_AGENT_LIMIT_P11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review assignment' }));
    await waitFor(() => expect(screen.getByTestId('agent-limit-save')).toBeTruthy());
    expect(screen.queryByLabelText('Assignment reason')).toBeNull();
    expect(screen.queryByTestId('agent-reason-note')).toBeNull();
    expect(screen.queryByText(/Reason \(review only\)/)).toBeNull();
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  it('save sends exactly the contract payload, with no reason field', async () => {
    render(<AgentLimitAssignmentFlow initialAgentId={AGENT} />);
    await waitFor(() => expect(screen.getByLabelText('Named limit profile')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Named limit profile'), { target: { value: 'SYN_AGENT_LIMIT_P11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review assignment' }));
    await waitFor(() => expect(screen.getByTestId('agent-limit-save')).toBeTruthy());
    fireEvent.click(screen.getByTestId('agent-limit-save'));
    await waitFor(() => expect(ApiClient.post).toHaveBeenCalledTimes(1));
    const [path, body] = (ApiClient.post as jest.Mock).mock.calls[0];
    expect(path).toBe('/internal/limit-assignments');
    expect(body).toEqual({ limitProfileCode: 'SYN_AGENT_LIMIT_P11', subjectType: 'AGENT', subjectId: AGENT });
    expect(Object.keys(body).sort()).toEqual(['limitProfileCode', 'subjectId', 'subjectType']);
  });
});
