import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import { AgentNetworkScreen } from '../src/screens/authenticated/AgentNetworkScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

// Approved frame G01: the Agent directory leads the page, and funding is kept on this screen
// below it for principals who hold the funding roles and scopes.

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));

const get = ApiClient.get as jest.Mock;
const classId = '10234567-89ab-4def-8111-123456789abc';
const agentRow = {
  id: '10234567-89ab-4def-8333-123456789abc',
  reference: 'AG-DEMO-042',
  businessName: 'Bola Retail Services',
  status: 'ACTIVE',
  agentClassId: classId,
  createdAt: '2026-11-20T12:00:00Z',
};

function session(roles: string[], scopes: string[]) {
  useAuthStore.setState({
    isAuthenticated: true,
    token: 'fixture',
    sessionId: 'fixture',
    principal: {
      type: 'OPERATOR',
      principalId: 'fixture',
      sessionId: 'fixture',
      audience: 'workforce-admin',
      roles,
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
}

function emptyPage(page = 1) {
  return { page, limit: 20, data: [], total: 0 };
}

beforeEach(() => {
  jest.resetAllMocks();
  get.mockImplementation((url: string) => {
    if (url.includes('/internal/agents') && !url.includes('/agents/')) {
      return Promise.resolve({ page: 1, limit: 20, data: [agentRow], total: 1 });
    }
    if (url.includes('agent-classes') || url.includes('agent-class')) {
      return Promise.resolve({ data: [], total: 0 });
    }
    return Promise.resolve(emptyPage());
  });
});

test('the directory precedes onboarding applications and funding in document order', async () => {
  session(
    ['AGENT_NETWORK_MANAGER'],
    ['agent.view', 'agent.fund', 'agent.review_application', 'agent.activate'],
  );
  const { container } = render(<AgentNetworkScreen />);
  // Wait on the directory row itself, not the bare reference text: this principal also
  // holds agent.fund, so the funding picker below loads the same Agent (debounced) and
  // renders the same reference a second time. A bare findByText(reference) races that
  // debounce and throws "multiple elements" whenever the picker lands first.
  const name = await screen.findByTestId(`agent-business-name-${agentRow.id}`);
  expect(within(name.closest('tr')!).getByText(agentRow.reference)).toBeTruthy();

  const directory = container.querySelector('#agent-directory');
  const applications = container.querySelector('#agent-applications');
  const funding = screen.getByText('Who are you funding?');
  expect(directory).not.toBeNull();
  expect(applications).not.toBeNull();
  // DOCUMENT_POSITION_FOLLOWING === 4
  expect(directory!.compareDocumentPosition(applications!) & 4).toBeTruthy();
  expect(applications!.compareDocumentPosition(funding) & 4).toBeTruthy();
});

test('each row shows the business name with its reference, and no separate Reference or Created column', async () => {
  session(['AGENT_NETWORK_MANAGER'], ['agent.view']);
  render(<AgentNetworkScreen />);
  const name = await screen.findByTestId(`agent-business-name-${agentRow.id}`);
  expect(name.textContent).toBe('Bola Retail Services');
  const row = name.closest('tr')!;
  expect(within(row).getByText(agentRow.reference).tagName).toBe('CODE');
  const headers = within(screen.getByRole('table'))
    .getAllByRole('columnheader')
    .map((h) => h.textContent);
  expect(headers).toEqual(['Agent / business', 'Class', 'Status', 'Actions']);
  // Each cell sits under its header: the status badge is in the third cell, not the second.
  const cells = Array.from(row.querySelectorAll('td'));
  expect(cells[2].textContent).toBe(agentRow.status);
  expect(cells[1].textContent).not.toBe(agentRow.status);
});

test('the directory offers a new onboarding entry only where applications can change', async () => {
  session(['AGENT_NETWORK_MANAGER'], ['agent.view', 'agent.review_application']);
  const { unmount } = render(<AgentNetworkScreen />);
  await screen.findByText(agentRow.reference);
  const entry = screen.getByRole('button', { name: 'New onboarding application' });
  expect((entry as HTMLButtonElement).disabled).toBe(false);
  unmount();

  session(['AGENT_NETWORK_MANAGER'], ['agent.view']);
  render(<AgentNetworkScreen />);
  await screen.findByText(agentRow.reference);
  expect(screen.queryByRole('button', { name: 'New onboarding application' })).toBeNull();
});

test('an unresolved class shows "Class details unavailable" and keeps the technical id in diagnostics only', async () => {
  session(['AGENT_NETWORK_MANAGER'], ['agent.view']);
  render(<AgentNetworkScreen />);
  const row = (await screen.findByTestId(`agent-business-name-${agentRow.id}`)).closest('tr')!;
  expect(within(row).getByText('Class details unavailable')).toBeTruthy();
  // The raw id is present only inside the diagnostics disclosure, not as the class name.
  const diag = within(row).getByTestId(`agent-class-id-${agentRow.id}`);
  expect(diag.closest('details')).not.toBeNull();
  expect(within(row).getByRole('button', { name: 'Open Agent' })).toBeTruthy();
});

test('the directory reads the class catalogue on mount for agent.view, not only when a drawer opens', async () => {
  session(['AGENT_NETWORK_MANAGER'], ['agent.view']);
  render(<AgentNetworkScreen />);
  await screen.findByText(agentRow.reference);
  const calls = get.mock.calls.map((c) => String(c[0]));
  expect(calls.some((u) => u.includes('/internal/agents/classes'))).toBe(true);
});

test('an empty directory read states that no agents match, not a load failure', async () => {
  session(['AGENT_NETWORK_MANAGER'], ['agent.view']);
  get.mockImplementation(() => Promise.resolve(emptyPage()));
  render(<AgentNetworkScreen />);
  expect(await screen.findByText('No agents match the current filters')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a failed directory read shows an error state with retry', async () => {
  session(['AGENT_NETWORK_MANAGER'], ['agent.view']);
  get.mockImplementation(() => Promise.reject(new Error('Directory unavailable')));
  render(<AgentNetworkScreen />);
  await waitFor(() => expect(screen.getByText('Agent records could not be loaded')).toBeTruthy());
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
});

test('a funding-only principal without agent.view gets the funding workspace and no directory table', async () => {
  session(['AGENT_NETWORK_MANAGER'], ['agent.fund']);
  render(<AgentNetworkScreen />);
  expect(await screen.findByTestId('agent-funding-only-workspace')).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
});

test('a principal with neither funding nor agent.view gets the denied workspace', async () => {
  session(['AGENT_NETWORK_MANAGER'], []);
  render(<AgentNetworkScreen />);
  expect(await screen.findByTestId('agent-funding-denied-workspace')).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
});
