import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AgentCredentialPanel } from '../src/screens/authenticated/AgentCredentialPanel';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));
jest.mock('../src/services/ordinary-agent-admin-api', () => ({
  revokeAgentActiveSessions: jest.fn(),
}));

describe('G25 Agent temporary sign-in credential', () => {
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
        scopes: [],
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      } as any,
    });
  });

  test('a non-ACTIVE Agent shows issuance unavailable and offers no issue action', () => {
    render(<AgentCredentialPanel agentId="agent-1" agentStatus="SUSPENDED" canManage />);
    expect(screen.getByText('Credential issuance is unavailable for this Agent')).toBeTruthy();
    expect(
      screen.getByText('Credential issuance is available only for an ACTIVE Agent.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Issue initial credential' })).toBeNull();
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test('an unconfirmed credential response locks further action behind review, one alert', async () => {
    (ApiClient.post as jest.Mock).mockResolvedValue({ agentId: 'other-agent' });
    render(<AgentCredentialPanel agentId="agent-1" agentStatus="ACTIVE" canManage />);
    fireEvent.click(screen.getByRole('button', { name: 'Issue initial credential' }));
    expect(await screen.findByText(/We could not confirm whether this was applied/)).toBeTruthy();
    expect(screen.getByText(/Independent review required/)).toBeTruthy();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(
      (screen.getByRole('button', { name: 'Reissue + invalidate sessions' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.queryByTestId('temporary-agent-password')).toBeNull();
  });
});
