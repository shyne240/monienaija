import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AgentLimitAssignmentFlow } from '../src/screens/authenticated/AgentLimitAssignmentFlow';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));

const AGENT_ID = '11111111-1111-4111-8111-111111111111';

function mockReads(assignments: unknown, profiles: unknown) {
  (ApiClient.get as jest.Mock).mockImplementation(async (url: string) => {
    if (url === `/internal/agents/${AGENT_ID}`) {
      return { id: AGENT_ID, businessName: 'Ada Stores', status: 'ACTIVE' };
    }
    if (url.startsWith('/internal/limit-assignments/agent/')) return assignments;
    if (url.startsWith('/internal/limit-profiles')) return profiles;
    throw new Error(`unexpected ${url}`);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  useAuthStore.setState({
    isAuthenticated: true,
    sessionId: 's',
    principal: {
      type: 'OPERATOR',
      principalId: 'x',
      sessionId: 's',
      audience: 'workforce-admin',
      roles: [],
      scopes: ['limit.view', 'agent.assign_limit'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    } as never,
  });
});

test('G03 malformed assignment read is an error, never Not configured', async () => {
  mockReads({ unexpected: true }, [
    { code: 'STANDARD', name: 'Standard', kind: 'AGENT', enabled: true },
  ]);
  render(<AgentLimitAssignmentFlow initialAgentId={AGENT_ID} />);
  expect(await screen.findByText(/current assignment could not be loaded/i)).toBeTruthy();
  expect(screen.getByTestId('agent-current-assignment').textContent).not.toMatch(/None/i);
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('G03 duplicate profile catalogue is an error, never an empty catalogue', async () => {
  mockReads(
    [],
    [
      { code: 'STANDARD', name: 'Standard', kind: 'AGENT', enabled: true },
      { code: 'STANDARD', name: 'Standard again', kind: 'AGENT', enabled: true },
    ],
  );
  render(<AgentLimitAssignmentFlow initialAgentId={AGENT_ID} />);
  expect(await screen.findByText(/The same limits appear twice\. Please check\./i)).toBeTruthy();
  expect(screen.queryByTestId('agent-profiles-empty')).toBeNull();
});

test('G03 reviewing without a verified profile is validation and sends no write', async () => {
  mockReads([], [{ code: 'STANDARD', name: 'Standard', kind: 'AGENT', enabled: true }]);
  render(<AgentLimitAssignmentFlow initialAgentId={AGENT_ID} />);
  await screen.findByRole('option', { name: /Standard/ });
  fireEvent.click(screen.getByRole('button', { name: 'Review assignment' }));
  expect(screen.getByText(/Choose a set of limits from the list\./i)).toBeTruthy();
  expect(ApiClient.post).not.toHaveBeenCalled();
});
