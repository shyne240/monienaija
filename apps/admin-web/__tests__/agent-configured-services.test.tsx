import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { AgentNetworkScreen } from '../src/screens/authenticated/AgentNetworkScreen';
import { useAuthStore } from '../src/store/auth-store';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));

const page = (rows: any[]) => ({
  data: rows,
  page: 1,
  limit: 20,
  total: rows.length,
  totalPages: 1,
  hasNextPage: false,
});

function principal() {
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'manager',
      sessionId: 'session',
      audience: 'workforce-admin',
      roles: [],
      scopes: ['agent.view'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
}

function serve(agentClassId: string | null, classes: 'ok' | 'fail') {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.startsWith('/internal/agents?'))
      return Promise.resolve(
        page([
          {
            id: 'agent',
            reference: 'AG-agent',
            status: 'ACTIVE',
            agentClassId,
            createdAt: '2026-01-01',
            updatedAt: '2026-01-01',
          },
        ]),
      );
    if (path === '/internal/agents/classes') {
      if (classes === 'fail') return Promise.reject(new Error('catalogue down'));
      return Promise.resolve([
        {
          id: 'cls-1',
          name: 'Standard Agent',
          code: 'STD',
          status: 'ACTIVE',
          applicableServices: ['CASH_IN', 'WALLET_TRANSFER'],
        },
      ]);
    }
    return Promise.resolve([]);
  });
}

async function openRecord() {
  principal();
  render(<AgentNetworkScreen />);
  await screen.findByText('AG-agent');
  fireEvent.click(screen.getByRole('button', { name: 'View' }));
  return screen.getByLabelText('Agent configured services');
}

beforeEach(() => {
  jest.resetAllMocks();
});

test('configured services mirror the assigned class capability, with each service labelled Enabled or Not configured', async () => {
  serve('cls-1', 'ok');
  const section = await openRecord();
  const table = await within(section).findByTestId('agent-services-table');
  const rows = within(table).getAllByRole('row').slice(1);
  const byService = (label: string) =>
    rows.find((r) => r.querySelector('td')?.textContent === label)!;
  expect(within(byService('Cash-In (Cash → Customer Wallet)')).getByText('Enabled')).toBeTruthy();
  expect(within(byService('Wallet Transfer (Wallet → Wallet)')).getByText('Enabled')).toBeTruthy();
  expect(within(byService('Agent Float Funding')).getByText('Not configured')).toBeTruthy();
  expect(within(section).getByText('Class assignment is separate')).toBeTruthy();
});

test('an Agent with no class in force shows no configured services and never Enabled', async () => {
  serve(null, 'ok');
  const section = await openRecord();
  expect(within(section).getByTestId('agent-services-none').textContent).toContain(
    'no services are configured',
  );
  expect(within(section).queryByText('Enabled')).toBeNull();
});

test('when the assigned class cannot be read, services are reported unavailable rather than inferred', async () => {
  serve('cls-1', 'fail');
  const section = await openRecord();
  expect(await within(section).findByTestId('agent-services-unavailable')).toBeTruthy();
  expect(within(section).queryByText('Enabled')).toBeNull();
});
