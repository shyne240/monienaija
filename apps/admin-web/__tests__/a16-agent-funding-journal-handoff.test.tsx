import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react';

import { AgentFundingPanel } from '../src/screens/authenticated/AgentFundingPanel';
import { AgentNetworkScreen } from '../src/screens/authenticated/AgentNetworkScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
  },
}));

const AGENT_ID = '11111111-2222-4333-8444-555555555555';
const REQUEST_ID = 'request-1';
const JOURNAL_ID = 'journal-1';

const executedRow = {
  id: REQUEST_ID,
  approvalId: 'approval-1',
  direction: 'FUND',
  agentId: AGENT_ID,
  aggregatorId: null,
  amountMinor: '12500',
  currency: 'NGN',
  idempotencyKey: 'funding-idempotency-1',
  reference: 'FUND-001',
  requestHash: 'request-hash',
  approvalFingerprint: 'approval-fingerprint',
  status: 'EXECUTED',
  approvalStatus: 'CONSUMED',
  approvalExpiresAt: '2026-10-26T10:00:00.000Z',
  approvalApprovedBy: 'checker-1',
  reason: 'Liquidity allocation',
  actionType: 'AGENT_FUND',
  requesterPrincipalId: 'maker-1',
  checkerPrincipalId: 'checker-1',
  journalId: JOURNAL_ID,
  policy: { requestDetails: { reason: 'Liquidity allocation' } },
};

function setPrincipal(roles: string[], scopes: string[], principalId = 'checker-1') {
  act(() => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      token: 'test-token',
      sessionId: 'test-session',
      principal: {
        type: 'OPERATOR',
        principalId,
        sessionId: 'test-session',
        audience: 'workforce-admin',
        roles,
        scopes,
        customerAccess: 'NONE',
        assuranceLevel: 'MFA',
      },
    });
  });
}

function mockFundingReads() {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.includes('/funding-requests')) return Promise.resolve([executedRow]);
    if (path.startsWith('/internal/agents?')) return Promise.resolve({ data: [], total: 0 });
    return Promise.resolve([]);
  });
  (ApiClient.post as jest.Mock).mockResolvedValue({});
}

async function loadExecutedRow(view: ReturnType<typeof render>) {
  const agentInput = view.queryByLabelText('Agent');
  if (agentInput) fireEvent.change(agentInput, { target: { value: AGENT_ID } });
  fireEvent.click(view.getByRole('button', { name: "Show requests" }));
  fireEvent.click(
    await view.findByRole('button', { name: /· Done, the money has moved$/ }),
  );
  await view.findByTestId('funding-journal-receipt');
}

describe('Arena 16 — agent-funding journal handoff', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    mockFundingReads();
  });
  afterEach(() => jest.restoreAllMocks());

  test('a ledger-capable session on an unwired surface is never told its access is missing', async () => {
    // The host rendered the panel without the ledger navigation callback. The session still
    // holds `ledger.view`, so the receipt must point at the Ledger workspace — never claim the
    // function is missing, and never offer a dead button.
    setPrincipal(['FINANCE_CONTROLLER'], ['agent.fund', 'ledger.view']);
    // No onOpenJournal: the host did not wire the ledger navigation.
    const view = render(<AgentFundingPanel agentId={AGENT_ID} />);

    await loadExecutedRow(view);

    expect(view.queryByTestId('open-funding-journal')).toBeNull();
    const receipt = view.getByTestId('funding-journal-receipt');
    expect(receipt.textContent).toContain(`Record number: ${JOURNAL_ID}`);
    expect(receipt.textContent).not.toContain('does not hold');
    const note = view.getByTestId('funding-journal-handoff-unwired');
    expect(note.textContent).toContain('You can open this record under');
    expect(note.textContent).toContain('Accounting records');
  });

  test('the funding-only workspace hands the posted journal to a checker holding ledger.view', async () => {
    // FINANCE_CONTROLLER holds agent.fund + ledger.view but not agent.view: it lands in the
    // funding-only workspace, which must still pass the ledger handoff through.
    setPrincipal(['FINANCE_CONTROLLER'], ['agent.fund', 'ledger.view']);
    const openJournal = jest.fn();
    const view = render(<AgentNetworkScreen onOpenJournal={openJournal} />);
    await view.findByTestId('agent-funding-only-workspace');

    await loadExecutedRow(view);

    const open = view.getByTestId('open-funding-journal') as HTMLButtonElement;
    expect(open.textContent).toBe("Open the record");
    expect(
      view.getByTestId('funding-journal-receipt').textContent,
    ).not.toContain('does not hold');
    fireEvent.click(open);
    await waitFor(() => expect(openJournal).toHaveBeenCalledTimes(1));
    expect(openJournal).toHaveBeenCalledWith(JOURNAL_ID);
  });

  test('the funding-only workspace never hands the journal to a session without ledger.view', async () => {
    setPrincipal(['FINANCE_CONTROLLER'], ['agent.fund']);
    const openJournal = jest.fn();
    const view = render(<AgentNetworkScreen onOpenJournal={openJournal} />);
    await view.findByTestId('agent-funding-only-workspace');

    await loadExecutedRow(view);

    expect(view.queryByTestId('open-funding-journal')).toBeNull();
    const receipt = view.getByTestId('funding-journal-receipt');
    expect(receipt.textContent).toContain('Your role cannot see accounting records.');
    expect(receipt.textContent).toContain('Ask someone in finance to open this one for you.');
    expect(openJournal).not.toHaveBeenCalled();
  });
});
