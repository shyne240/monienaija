import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AgentNetworkScreen } from '../src/screens/authenticated/AgentNetworkScreen';
import { useAuthStore } from '../src/store/auth-store';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({ ApiClient: { post: jest.fn(), get: jest.fn() } }));

beforeEach(() => {
  jest.resetAllMocks();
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
});

const agent = (id: string) => ({
  id,
  reference: `AG-${id}`,
  status: 'ACTIVE',
  agentClassId: null,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
});

function mockAgents() {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.startsWith('/internal/agents?')
      ? Promise.resolve({ data: [agent('one'), agent('two')], total: 2 })
      : Promise.resolve([]),
  );
}

test('the status filter has the accessible name "Status" in the directory form', async () => {
  mockAgents();
  render(<AgentNetworkScreen />);
  await screen.findByText('AG-one');
  const status = screen.getByRole('combobox', { name: 'Status' }) as HTMLSelectElement;
  expect(status.value).toBe('');
  expect(Array.from(status.options).map((o) => o.textContent)).toEqual([
    'All statuses',
    'Pending',
    'Active',
    'Suspended',
    'Terminated',
  ]);
});

test('the record is a full-page workspace; Back returns to the directory with its filters kept', async () => {
  mockAgents();
  render(<AgentNetworkScreen />);
  await screen.findByText('AG-one');

  // Set a status and a search term, then submit the search (normal directory use).
  fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'ACTIVE' } });
  fireEvent.change(screen.getByLabelText('Find an agent'), {
    target: { value: 'AG-two' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await waitFor(() =>
    expect((ApiClient.get as jest.Mock).mock.calls.some((c) => String(c[0]).includes('search=AG-two'))).toBe(true),
  );

  fireEvent.click(screen.getAllByRole('button', { name: "Open agent" })[0]);
  const workspace = await screen.findByRole('region', { name: /Ordinary Business|AG-|Agent/ });
  expect(workspace).toBeTruthy();
  // The directory is not rendered while a record is open.
  expect(document.getElementById('agent-directory')).toBeNull();
  expect(screen.queryByRole('combobox', { name: 'Status' })).toBeNull();
  // Focus moves to the record heading on open.
  expect(document.activeElement?.textContent).toBe('AG-one');

  fireEvent.click(screen.getByRole('button', { name: 'Back to directory' }));
  expect(screen.queryByRole('region', { name: 'Agent workspace' })).toBeNull();
  const status = screen.getByRole('combobox', { name: 'Status' }) as HTMLSelectElement;
  expect(status.value).toBe('ACTIVE');
  expect((screen.getByLabelText('Find an agent') as HTMLInputElement).value).toBe('AG-two');
  // Focus returns to the directory heading.
  expect(document.activeElement).toBe(document.getElementById('agent-directory'));
});

test('the record offers the six permitted tabs in a tablist', async () => {
  mockAgents();
  render(<AgentNetworkScreen />);
  await screen.findByText('AG-one');
  fireEvent.click(screen.getAllByRole('button', { name: "Open agent" })[0]);
  const tabs = await screen.findAllByRole('tab');
  expect(tabs.map((t) => t.textContent)).toEqual([
    "Overview",
    'Services & limits',
    'Outlets',
    'Activity',
    'Funding',
    'Access & support',
  ]);
});

test('Activity is restricted without transaction.view: no unified stream is offered or requested', async () => {
  // beforeEach session holds agent.view only.
  mockAgents();
  render(<AgentNetworkScreen />);
  await screen.findByText('AG-one');
  fireEvent.click(screen.getAllByRole('button', { name: "Open agent" })[0]);
  await screen.findByRole('region', { name: /Ordinary Business|AG-|Agent/ });
  fireEvent.click(screen.getByRole('tab', { name: 'Activity' }));
  const restricted = await screen.findByTestId('agent-unified-history-restricted');
  expect(restricted.textContent).toContain("Your role cannot see this agent’s transactions.");
  expect(restricted.textContent).toContain("Your role cannot see this agent’s transactions.");
  expect(screen.queryByRole('button', { name: 'Load unified stream' })).toBeNull();
  expect(
    (ApiClient.get as jest.Mock).mock.calls.some((c) => String(c[0]).includes('/transactions')),
  ).toBe(false);
});
