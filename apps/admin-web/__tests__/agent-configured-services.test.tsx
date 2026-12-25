import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  fireEvent.click(screen.getByRole('button', { name: 'Open Agent' }));
  return screen.getByLabelText("Services this agent can offer");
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
  expect(within(byService('Cash-In (Cash → Customer Wallet)')).getByText("Switched on")).toBeTruthy();
  expect(within(byService('Wallet Transfer (Wallet → Wallet)')).getByText("Switched on")).toBeTruthy();
  expect(within(byService('Agent Float Funding')).getByText("None")).toBeTruthy();
  expect(within(section).getByText('Class assignment is separate')).toBeTruthy();
});

test('an Agent with no class in force shows no configured services and never Enabled', async () => {
  serve(null, 'ok');
  const section = await openRecord();
  expect(within(section).getByTestId('agent-services-none').textContent).toContain(
    'no services are configured',
  );
  expect(within(section).queryByText("Switched on")).toBeNull();
});

test('when the assigned class cannot be read, services are reported unavailable rather than inferred', async () => {
  serve('cls-1', 'fail');
  const section = await openRecord();
  expect(await within(section).findByTestId('agent-services-unavailable')).toBeTruthy();
  expect(within(section).queryByText("Switched on")).toBeNull();
});

test('G03 six-tab Agent workspace: approved tab order, each block in its panel, and tab switching changes the active panel', async () => {
  serve('cls-1', 'ok');
  principal();
  render(<AgentNetworkScreen />);
  await screen.findByText('AG-agent');
  fireEvent.click(screen.getByRole('button', { name: 'Open Agent' }));
  const tablist = await screen.findByRole('tablist', { name: 'Agent record sections' });
  const tabs = within(tablist).getAllByRole('tab');
  expect(tabs.map((t) => t.textContent)).toEqual([
    'Overview',
    'Services & limits',
    'Outlets',
    'Activity',
    'Funding',
    "Sign-in and support",
  ]);
  expect(screen.getByTestId('agent-record-tab-overview').getAttribute('aria-selected')).toBe('true');
  const panelFor = (key: string) =>
    document.querySelector(`[data-record-tab-panel="${key}"]`) as HTMLElement;
  expect(panelFor('services').className).toContain('agent-record-tab-panel--inactive');
  expect(panelFor('services').contains(screen.getByLabelText("Services this agent can offer"))).toBe(true);
  expect(panelFor('overview').className).not.toContain('agent-record-tab-panel--inactive');

  fireEvent.click(screen.getByTestId('agent-record-tab-services'));
  expect(screen.getByTestId('agent-record-tab-services').getAttribute('aria-selected')).toBe('true');
  expect(screen.getByTestId('agent-record-tab-overview').getAttribute('aria-selected')).toBe('false');
  expect(panelFor('services').className).not.toContain('agent-record-tab-panel--inactive');
  expect(panelFor('overview').className).toContain('agent-record-tab-panel--inactive');
});

test('G03 tabs follow the WAI-ARIA keyboard pattern: Arrow keys, Home and End move selection and focus; the roving tabindex keeps one tab stop', async () => {
  serve('cls-1', 'ok');
  principal();
  render(<AgentNetworkScreen />);
  await screen.findByText('AG-agent');
  fireEvent.click(screen.getByRole('button', { name: 'Open Agent' }));
  const tablist = await screen.findByRole('tablist', { name: 'Agent record sections' });
  const overview = screen.getByTestId('agent-record-tab-overview');
  expect(overview.getAttribute('tabindex')).toBe('0');
  expect(screen.getByTestId('agent-record-tab-services').getAttribute('tabindex')).toBe('-1');

  fireEvent.keyDown(tablist, { key: 'ArrowRight' });
  await waitFor(() =>
    expect(screen.getByTestId('agent-record-tab-services').getAttribute('aria-selected')).toBe('true'),
  );
  await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('agent-record-tab-services')));
  expect(screen.getByTestId('agent-record-tab-services').getAttribute('tabindex')).toBe('0');

  fireEvent.keyDown(tablist, { key: 'End' });
  await waitFor(() =>
    expect(screen.getByTestId('agent-record-tab-access').getAttribute('aria-selected')).toBe('true'),
  );
  fireEvent.keyDown(tablist, { key: 'ArrowRight' });
  await waitFor(() =>
    expect(screen.getByTestId('agent-record-tab-overview').getAttribute('aria-selected')).toBe('true'),
  );
  fireEvent.keyDown(tablist, { key: 'ArrowLeft' });
  await waitFor(() =>
    expect(screen.getByTestId('agent-record-tab-access').getAttribute('aria-selected')).toBe('true'),
  );
  fireEvent.keyDown(tablist, { key: 'Home' });
  await waitFor(() =>
    expect(screen.getByTestId('agent-record-tab-overview').getAttribute('aria-selected')).toBe('true'),
  );
  const tabStops = within(tablist).getAllByRole('tab').filter((t) => t.getAttribute('tabindex') === '0');
  expect(tabStops).toHaveLength(1);
});
