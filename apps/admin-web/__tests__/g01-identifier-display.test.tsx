import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AgentNetworkScreen } from '../src/screens/authenticated/AgentNetworkScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

// Approved frame G01: the directory column shows the class NAME only. Technical codes and
// identifiers live in a collapsed Diagnostics disclosure (directory row and record drawer).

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
// Visible text only: content inside a <details> disclosure is excluded (it is collapsed by default).
function visibleText(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll('details').forEach((d) => d.remove());
  return clone.textContent ?? '';
}

const classCatalogRow = {
  id: classId,
  name: 'Standard Agent',
  code: 'STD_AGENT_L1',
  status: 'ACTIVE',
};

function session() {
  useAuthStore.setState({
    isAuthenticated: true,
    token: 'fixture',
    sessionId: 'fixture',
    principal: {
      type: 'OPERATOR',
      principalId: 'fixture',
      sessionId: 'fixture',
      audience: 'workforce-admin',
      roles: ['AGENT_NETWORK_MANAGER'],
      scopes: ['agent.view'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  get.mockImplementation((url: string) => {
    if (url.includes('/internal/agents/classes')) {
      return Promise.resolve({ data: [classCatalogRow], total: 1 });
    }
    if (url.includes('/internal/agents') && !url.includes('/agents/')) {
      return Promise.resolve({ page: 1, limit: 20, data: [agentRow], total: 1 });
    }
    if (url.includes(`/internal/agents/${agentRow.id}`) && !url.includes('/class')) {
      return Promise.resolve(agentRow);
    }
    return Promise.resolve({ data: [], total: 0 });
  });
});

test('directory class column shows the class name only; the code is inside a collapsed Diagnostics disclosure', async () => {
  session();
  render(<AgentNetworkScreen />);
  const nameEl = await screen.findByTestId(`agent-class-name-${agentRow.id}`);
  expect(nameEl.textContent).toBe('Standard Agent');
  const cell = nameEl.closest('td')!;
  // The class column must not show the code as visible text.
  expect(visibleText(cell)).not.toContain('STD_AGENT_L1');
  expect(visibleText(cell)).not.toMatch(/\(.*\)/);
  const code = within(cell).getByTestId(`agent-class-code-${agentRow.id}`);
  expect(code.textContent).toBe('STD_AGENT_L1');
  const details = code.closest('details')!;
  expect(details).not.toBeNull();
  expect(details.hasAttribute('open')).toBe(false);
  expect(within(details).getByText('Diagnostics')).toBeTruthy();
});

test('the directory keeps supported exact-match search: the typed term is sent as the search parameter', async () => {
  session();
  render(<AgentNetworkScreen />);
  await screen.findByTestId(`agent-class-name-${agentRow.id}`);
  const input = screen.getByPlaceholderText('Business name, reference or exact Agent ID');
  fireEvent.change(input, { target: { value: agentRow.reference } });
  fireEvent.click(screen.getByRole('button', { name: 'Search agents' }));
  await waitFor(() => {
    const calls = get.mock.calls.map((c) => String(c[0]));
    expect(calls.some((u) => u.includes('/internal/agents') && u.includes(`search=${encodeURIComponent(agentRow.reference)}`))).toBe(true);
  });
});

test('the record drawer shows the class name, and the Agent ID and class code only inside Diagnostics', async () => {
  session();
  render(<AgentNetworkScreen />);
  const row = (await screen.findByTestId(`agent-business-name-${agentRow.id}`)).closest('tr')!;
  fireEvent.click(within(row).getByRole('button', { name: 'Open Agent' }));
  const diag = await screen.findByTestId('agent-record-diagnostics');
  expect(diag.hasAttribute('open')).toBe(false);
  expect(within(diag).getByTestId('agent-record-id').textContent).toBe(agentRow.id);
  expect(within(diag).getByTestId('agent-record-class-code').textContent).toBe('STD_AGENT_L1');
  // Outside the collapsed Diagnostics disclosures, the page must not show the raw Agent ID or the class code.
  const page = visibleText(document.body);
  expect(page).not.toContain(agentRow.id);
  expect(page).not.toContain('STD_AGENT_L1');
  expect(page).toContain('Standard Agent');
});
