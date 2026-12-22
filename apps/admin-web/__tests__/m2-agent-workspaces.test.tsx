import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  AgentUnifiedHistoryPanel,
  AdminAgentUnifiedHistoryResponse,
} from '../src/components/AgentUnifiedHistoryPanel';
import {
  AgentTransactionPinSupportPanel,
  AgentAdminPinStatus,
} from '../src/components/AgentTransactionPinSupportPanel';
import { AgentCredentialPanel } from '../src/screens/authenticated/AgentCredentialPanel';
import { AgentNetworkScreen } from '../src/screens/authenticated/AgentNetworkScreen';
import { useAuthStore } from '../src/store/auth-store';
import { ApiClient } from '../src/services/api-client';
import { revokeAgentActiveSessions } from '../src/services/ordinary-agent-admin-api';

jest.mock('../src/services/api-client', () => ({ ApiClient: { post: jest.fn(), get: jest.fn() } }));
jest.mock('../src/services/ordinary-agent-admin-api', () => ({
  ...jest.requireActual('../src/services/ordinary-agent-admin-api'),
  revokeAgentActiveSessions: jest.fn(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
const empty: AdminAgentUnifiedHistoryResponse = {
  items: [],
  pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasNextPage: false },
};

beforeEach(() => jest.resetAllMocks());

test('history response from a prior Agent does not appear for the newly selected Agent', async () => {
  const previous = deferred<AdminAgentUnifiedHistoryResponse>();
  const load = jest.fn().mockReturnValueOnce(previous.promise).mockResolvedValueOnce(empty);
  const view = render(
    <AgentUnifiedHistoryPanel agentId="old" canViewAgent canViewTransactions loadTransactions={load} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Load unified stream' }));
  expect(
    (screen.getByLabelText('Unified history service filter') as HTMLSelectElement).disabled,
  ).toBe(true);
  view.rerender(<AgentUnifiedHistoryPanel agentId="new" canViewAgent canViewTransactions loadTransactions={load} />);
  fireEvent.click(screen.getByRole('button', { name: 'Load unified stream' }));
  expect(await screen.findByText('No unified Agent history entries found.')).toBeTruthy();
  await act(async () => {
    previous.resolve({ ...empty, pagination: { ...empty.pagination, total: 42 } });
    await previous.promise;
  });
  expect(screen.queryByText(/42 total/)).toBeNull();
});

test('invalid history data is reported as an error rather than empty results', async () => {
  const load = jest.fn().mockResolvedValue({});
  render(<AgentUnifiedHistoryPanel agentId="agent" canViewAgent canViewTransactions loadTransactions={load} />);
  fireEvent.click(screen.getByRole('button', { name: 'Load unified stream' }));
  expect(await screen.findByText('Invalid Agent transaction history response.')).toBeTruthy();
  expect(screen.queryByText('No unified Agent history entries found.')).toBeNull();
});

test('PIN state cannot leak between agents or remain current after a failed refresh', async () => {
  const previous = deferred<AgentAdminPinStatus>();
  const load = jest
    .fn()
    .mockReturnValueOnce(previous.promise)
    .mockResolvedValueOnce({ agentId: 'new', status: 'ACTIVE' })
    .mockRejectedValueOnce(new Error('PIN status unavailable'));
  const view = render(
    <AgentTransactionPinSupportPanel agentId="old" canManageSupport loadPinStatus={load} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Inspect PIN state' }));
  view.rerender(
    <AgentTransactionPinSupportPanel agentId="new" canManageSupport loadPinStatus={load} />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Inspect PIN state' }));
  expect(await screen.findByText('ACTIVE')).toBeTruthy();
  await act(async () => {
    previous.resolve({ agentId: 'old', status: 'LOCKED' });
    await previous.promise;
  });
  expect(screen.queryByText('LOCKED')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh PIN state' }));
  expect(await screen.findByText('PIN status unavailable')).toBeTruthy();
  expect(screen.queryByText('ACTIVE')).toBeNull();
});

test('a late one-time credential is not displayed under a different Agent', async () => {
  const previous = deferred<unknown>();
  (ApiClient.post as jest.Mock).mockReturnValueOnce(previous.promise);
  const view = render(<AgentCredentialPanel agentId="old" agentStatus="ACTIVE" canManage />);
  fireEvent.click(screen.getByRole('button', { name: 'Issue initial credential' }));
  view.rerender(<AgentCredentialPanel agentId="new" agentStatus="ACTIVE" canManage />);
  await act(async () => {
    previous.resolve({
      agentId: 'old',
      credentialId: 'old-credential',
      temporaryPassword: 'synthetic-secret',
      rotationRequired: true,
      passwordExpiresAt: null,
      deliveryNotice: 'test',
    });
    await previous.promise;
  });
  expect(screen.queryByText('synthetic-secret')).toBeNull();
  expect(screen.queryByText('Initial temporary credential issued.')).toBeNull();
  expect(
    (screen.getByRole('button', { name: 'Issue initial credential' }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});

test('credential result is not presented as issued when the receipt is incomplete', async () => {
  (ApiClient.post as jest.Mock).mockResolvedValueOnce({ agentId: 'agent', credentialId: 'id' });
  render(<AgentCredentialPanel agentId="agent" agentStatus="ACTIVE" canManage />);
  fireEvent.click(screen.getByRole('button', { name: 'Issue initial credential' }));
  expect(await screen.findByText(/Credential response could not be confirmed/)).toBeTruthy();
  expect(screen.queryByText('Initial temporary credential issued.')).toBeNull();
  expect(screen.queryByTestId('temporary-agent-password')).toBeNull();
});

test('session revocation requires a matching Agent and a non-negative integer count', async () => {
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  (revokeAgentActiveSessions as jest.Mock)
    .mockResolvedValueOnce({ status: 'LIVE', data: { agentId: 'other', revokedCount: 2 } })
    .mockResolvedValueOnce({ status: 'LIVE', data: { agentId: 'agent', revokedCount: -1 } })
    .mockResolvedValueOnce({ status: 'LIVE', data: { agentId: 'agent', revokedCount: 0 } });
  render(<AgentCredentialPanel agentId="agent" agentStatus="ACTIVE" canManage />);
  const button = screen.getByRole('button', { name: 'Invalidate active sessions' });
  fireEvent.click(button);
  expect(
    await screen.findByText(/Session revocation response could not be confirmed/),
  ).toBeTruthy();
  expect(screen.queryByText(/Active Agent sessions invalidated/)).toBeNull();
  expect((button as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(
    screen.getByRole('button', { name: 'I reviewed Agent access and audit history' }),
  );
  fireEvent.click(button);
  expect(
    await screen.findByText(/Session revocation response could not be confirmed/),
  ).toBeTruthy();
  expect((button as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(
    screen.getByRole('button', { name: 'I reviewed Agent access and audit history' }),
  );
  fireEvent.click(button);
  expect(
    await screen.findByText('Active Agent sessions invalidated (0 sessions revoked).'),
  ).toBeTruthy();
  jest.restoreAllMocks();
});

test('a credential response from a previous session is discarded even for the same Agent and grants', async () => {
  const principal = {
    type: 'OPERATOR' as const,
    principalId: 'old-user',
    sessionId: 'old-session',
    audience: 'workforce-admin' as const,
    roles: ['AGENT_NETWORK_MANAGER'],
    scopes: ['agent.manage_credentials'],
    customerAccess: 'NONE' as const,
    assuranceLevel: 'MFA' as const,
  };
  useAuthStore.setState({ principal, sessionId: 'old-session' });
  const pending = deferred<unknown>();
  (ApiClient.post as jest.Mock).mockReturnValueOnce(pending.promise);
  render(<AgentCredentialPanel agentId="agent" agentStatus="ACTIVE" canManage />);
  fireEvent.click(screen.getByRole('button', { name: 'Issue initial credential' }));
  act(() =>
    useAuthStore.setState({
      principal: { ...principal, principalId: 'new-user', sessionId: 'new-session' },
      sessionId: 'new-session',
    }),
  );
  await act(async () => {
    pending.resolve({
      agentId: 'agent',
      credentialId: 'id',
      temporaryPassword: 'synthetic-secret',
      rotationRequired: true,
      passwordExpiresAt: null,
      deliveryNotice: 'test',
    });
    await pending.promise;
  });
  expect(screen.queryByText('synthetic-secret')).toBeNull();
  expect(screen.queryByText('Initial temporary credential issued.')).toBeNull();
});

test('funding inbox discards obsolete refreshes and never treats failed reads as empty', async () => {
  const {
    PendingFundingApprovalsQueue,
  } = require('../src/components/PendingFundingApprovalsQueue');
  const old = deferred<unknown>();
  const current = deferred<unknown>();
  const loader = jest
    .fn()
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(current.promise)
    .mockRejectedValueOnce(new Error('Funding inbox unavailable'));
  const view = render(
    <PendingFundingApprovalsQueue
      canReviewFunding
      loadInboxPage={loader}
      onSelectRequest={() => {}}
    />,
  );
  view.rerender(
    <PendingFundingApprovalsQueue
      canReviewFunding
      loadInboxPage={loader}
      onSelectRequest={() => {}}
      refreshTrigger={1}
    />,
  );
  await act(async () => {
    current.resolve({ items: [], page: 1, limit: 20, total: 0 });
    await current.promise;
  });
  expect(await screen.findByTestId('funding-inbox-empty')).toBeTruthy();
  await act(async () => {
    old.resolve({ items: [{ id: 'stale', agentId: 'old' }], page: 1, limit: 20, total: 1 });
    await old.promise;
  });
  expect(screen.queryByText('stale')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh inbox' }));
  expect(await screen.findByText('Funding inbox unavailable')).toBeTruthy();
  expect(screen.queryByTestId('funding-inbox-empty')).toBeNull();
  expect(screen.queryByTestId('funding-inbox-pagination')).toBeNull();
});

test('malformed funding inbox data is reported as unavailable, not as zero instructions', async () => {
  const {
    PendingFundingApprovalsQueue,
  } = require('../src/components/PendingFundingApprovalsQueue');
  render(
    <PendingFundingApprovalsQueue
      canReviewFunding
      loadInboxPage={jest.fn().mockResolvedValue({})}
      onSelectRequest={() => {}}
    />,
  );
  expect(await screen.findByText('Invalid funding inbox response.')).toBeTruthy();
  expect(screen.queryByTestId('funding-inbox-empty')).toBeNull();
});

test('late financial position from another Agent never replaces the selected Agent position', async () => {
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'synthetic',
      sessionId: 'synthetic',
      audience: 'workforce-admin',
      roles: [],
      scopes: ['agent.view'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
  const old = deferred<unknown>();
  const agent = (id: string) => ({
    id,
    reference: `AG-${id}`,
    status: 'ACTIVE',
    agentClassId: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  });
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.startsWith('/internal/agents?'))
      return Promise.resolve({ data: [agent('old'), agent('new')], total: 2 });
    if (path.includes('/old/financial-position')) return old.promise;
    if (path.includes('/new/financial-position'))
      return Promise.resolve({
        agentId: 'new',
        balanceMinor: '12345',
        currency: 'USD',
        walletExists: true,
        walletId: 'new-wallet',
      });
    return Promise.resolve([]);
  });
  render(<AgentNetworkScreen />);
  await screen.findByText('AG-old');
  const views = screen.getAllByRole('button', { name: 'Open Agent' });
  fireEvent.click(views[0]);
  if (screen.queryByRole('button', { name: 'Back to directory' })) fireEvent.click(screen.getByRole('button', { name: 'Back to directory' }));
  if (screen.queryByRole('button', { name: 'Back to directory' })) fireEvent.click(screen.getByRole('button', { name: 'Back to directory' }));
  fireEvent.click(screen.getAllByRole('button', { name: 'Open Agent' })[1]);
  expect((await screen.findAllByText('USD 12,345 minor units')).length).toBeGreaterThan(0);
  await act(async () => {
    old.resolve({
      agentId: 'old',
      balanceMinor: '999999',
      currency: 'NGN',
      walletExists: true,
      walletId: 'old-wallet',
    });
    await old.promise;
  });
  expect(screen.queryByText('old-wallet')).toBeNull();
  // The live balance now appears in both the record summary and the financial-position card;
  // what this test proves is that the STALE old-Agent value never replaced it.
  expect(screen.getAllByText('USD 12,345 minor units').length).toBeGreaterThan(0);
});

test('Agent list discards a late response from the previous filter', async () => {
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'synthetic',
      sessionId: 'synthetic',
      audience: 'workforce-admin',
      roles: [],
      scopes: ['agent.view'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
  const old = deferred<unknown>();
  const current = deferred<unknown>();
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.startsWith('/internal/agents?')
      ? path.includes('status=ACTIVE')
        ? current.promise
        : old.promise
      : Promise.resolve([]),
  );
  render(<AgentNetworkScreen />);
  // Status filter is a select in the G01 directory row (same ACTIVE value and handler as before).
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'ACTIVE' } });
  const row = (id: string) => ({
    id,
    reference: `REF-${id}`,
    status: 'ACTIVE',
    agentClassId: null,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  });
  await act(async () => {
    current.resolve({ data: [row('current')], total: 1 });
    await current.promise;
  });
  expect(screen.getByText('REF-current')).toBeTruthy();
  await act(async () => {
    old.resolve({ data: [row('old')], total: 1 });
    await old.promise;
  });
  expect(screen.queryByText('REF-old')).toBeNull();
  expect(screen.getByText('REF-current')).toBeTruthy();
});

test('Cash-to-Cash list discards an older search response', async () => {
  const {
    CashToCashOperationsScreen,
  } = require('../src/screens/authenticated/CashToCashOperationsScreen');
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'synthetic',
      sessionId: 'synthetic',
      audience: 'workforce-admin',
      roles: [],
      scopes: ['transaction.view'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
  const old = deferred<unknown>();
  const current = deferred<unknown>();
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('/cash-to-cash/transfers?')
      ? path.includes('reference=current')
        ? current.promise
        : old.promise
      : Promise.reject(new Error('synthetic unavailable')),
  );
  render(<CashToCashOperationsScreen />);
  fireEvent.change(screen.getByLabelText('Reference'), { target: { value: 'current' } });
  fireEvent.submit(screen.getByRole('form', { name: 'Cash-to-Cash filters' }));
  const row = (id: string) => ({
    id,
    reference: id,
    agentId: 'a',
    agentReference: null,
    beneficiaryPhoneMasked: '***',
    status: 'UNCLAIMED',
    principalMinor: '1200',
    feeMinor: '0',
    vatMinor: '0',
    totalMinor: '1200',
    currency: 'USD',
    redemptionMethod: null,
    expiresAt: '2026-01-01',
    claimedAt: null,
    createdAt: '2026-01-01',
  });
  await act(async () => {
    current.resolve({ data: [row('current')], total: 1, page: 1, limit: 20, totalPages: 1 });
    await current.promise;
  });
  expect(screen.getByText('current')).toBeTruthy();
  expect(screen.getByText('USD 1,200 minor units')).toBeTruthy();
  await act(async () => {
    old.resolve({ data: [row('old')], total: 1, page: 1, limit: 20, totalPages: 1 });
    await old.promise;
  });
  expect(screen.queryByText('old')).toBeNull();
  expect(screen.getByText('current')).toBeTruthy();
});

test('late Agent reclassification completion does not change the new Agent workspace', async () => {
  const { AgentClassAssignmentPanel } = require('../src/components/AgentClassAssignmentPanel');
  const old = deferred<void>();
  const reclassify = jest.fn().mockReturnValue(old.promise);
  const classes = [
    { id: 'one', code: 'ONE', name: 'One', isActive: true },
    { id: 'two', code: 'TWO', name: 'Two', isActive: true },
  ];
  const view = render(
    <AgentClassAssignmentPanel
      agentId="old"
      currentClassId="one"
      availableClasses={classes}
      canManageClasses
      onReclassify={reclassify}
    />,
  );
  fireEvent.change(screen.getByLabelText('Target Agent class'), { target: { value: 'two' } });
  fireEvent.change(screen.getByLabelText('Class change reason'), {
    target: { value: 'Synthetic reason' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Reclassify Agent' }));
  expect(reclassify).toHaveBeenCalledWith('old', 'two', 'Synthetic reason');
  view.rerender(
    <AgentClassAssignmentPanel
      agentId="new"
      currentClassId="one"
      availableClasses={classes}
      canManageClasses
      onReclassify={reclassify}
    />,
  );
  await act(async () => {
    old.resolve();
    await old.promise;
  });
  expect(screen.queryByText('Agent class updated.')).toBeNull();
  expect((screen.getByLabelText('Class change reason') as HTMLInputElement).value).toBe('');
});

test('read-only Agent detail keeps permitted reads and hides lifecycle and credential writes', async () => {
  const scopes = [
    'agent.view',
    'agent.suspend',
    'agent.terminate',
    'agent.reactivate',
    'agent.activate',
    'agent.manage_credentials',
    'agent.manage_outlets_terminals',
    'agent.assign_limit',
    'agent.manage_classes',
    'limit.view',
  ];
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'reader',
      sessionId: 'reader',
      audience: 'workforce-admin',
      roles: [],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
      readOnlyPrincipal: true,
    },
  });
  const agent = {
    id: 'agent',
    reference: 'AG-READ',
    status: 'ACTIVE',
    agentClassId: null,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  };
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.startsWith('/internal/agents?')
      ? Promise.resolve({ data: [agent], total: 1 })
      : Promise.resolve([]),
  );
  render(<AgentNetworkScreen />);
  await screen.findByText('AG-READ');
  fireEvent.click(screen.getByRole('button', { name: 'Open Agent' }));
  expect(screen.queryByRole('button', { name: 'Suspend' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Terminate' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Issue initial credential' })).toBeNull();
  expect(screen.getByLabelText('Agent outlets and terminals')).toBeTruthy();
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('credential component independently blocks read-only principals even when passed canManage', () => {
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'reader',
      sessionId: 'reader',
      audience: 'workforce-admin',
      roles: [],
      scopes: ['agent.manage_credentials'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
      readOnlyPrincipal: true,
    },
  });
  render(<AgentCredentialPanel agentId="agent" agentStatus="ACTIVE" canManage />);
  expect(screen.queryByRole('button', { name: 'Issue initial credential' })).toBeNull();
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('uncertain credential issuance blocks all access actions until independent review and survives status changes', async () => {
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'manager',
      sessionId: 'session',
      audience: 'workforce-admin',
      roles: [],
      scopes: ['agent.manage_credentials'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
  (ApiClient.post as jest.Mock).mockRejectedValue(new Error('network lost'));
  const view = render(<AgentCredentialPanel agentId="agent" agentStatus="ACTIVE" canManage />);
  fireEvent.click(screen.getByRole('button', { name: 'Issue initial credential' }));
  expect(await screen.findByText(/Credential request outcome may be uncertain/)).toBeTruthy();
  for (const name of [
    'Issue initial credential',
    'Reissue + invalidate sessions',
    'Invalidate active sessions',
  ])
    expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
  view.rerender(<AgentCredentialPanel agentId="agent" agentStatus="SUSPENDED" canManage />);
  view.rerender(<AgentCredentialPanel agentId="agent" agentStatus="ACTIVE" canManage />);
  expect(
    (screen.getByRole('button', { name: 'Issue initial credential' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
  fireEvent.click(
    screen.getByRole('button', { name: 'I reviewed Agent access and audit history' }),
  );
  expect(
    (screen.getByRole('button', { name: 'Issue initial credential' }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});

test('credential conflict requires explicit review and warns on browser unload', async () => {
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'manager',
      sessionId: 'session',
      audience: 'workforce-admin',
      roles: [],
      scopes: ['agent.manage_credentials'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
  (ApiClient.post as jest.Mock).mockRejectedValue(
    Object.assign(new Error('conflict'), { status: 409 }),
  );
  render(<AgentCredentialPanel agentId="agent" agentStatus="ACTIVE" canManage />);
  fireEvent.click(screen.getByRole('button', { name: 'Issue initial credential' }));
  expect(await screen.findByText(/Credential request was rejected \(HTTP 409\)/)).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: 'Reissue + invalidate sessions' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  fireEvent.click(
    screen.getByRole('button', { name: 'I reviewed Agent access and audit history' }),
  );
  const after = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(after);
  expect(after.defaultPrevented).toBe(false);
});

test('uncertain Agent access action warns before changing the selected Agent or closing the detail', async () => {
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'manager',
      sessionId: 'session',
      audience: 'workforce-admin',
      roles: [],
      scopes: ['agent.view', 'agent.manage_credentials'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
  const agent = (id: string) => ({
    id,
    reference: `AG-${id}`,
    status: 'ACTIVE',
    agentClassId: null,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  });
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.startsWith('/internal/agents?')
      ? Promise.resolve({ data: [agent('one'), agent('two')], total: 2 })
      : Promise.resolve([]),
  );
  (ApiClient.post as jest.Mock).mockRejectedValue(new Error('network lost'));
  render(<AgentNetworkScreen />);
  await screen.findByText('AG-one');
  fireEvent.click(screen.getAllByRole('button', { name: 'Open Agent' })[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Issue initial credential' }));
  await screen.findByText(/Credential request outcome may be uncertain/);
  // The full-page workspace has no directory row to open while a record is open: leaving it is the
  // only way to change Agent, and that leave is the guarded action.
  fireEvent.click(screen.getByRole('button', { name: 'Back to directory' }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/Credential request outcome may be uncertain/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back to directory' }));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(screen.getByText(/Credential request outcome may be uncertain/)).toBeTruthy();
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Back to directory' }));
  expect(screen.queryByText(/Credential request outcome may be uncertain/)).toBeNull();
  confirm.mockRestore();
});

test('unconfirmed Agent lifecycle receipt locks actions until a matching fresh status and explicit audit review', async () => {
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'manager',
      sessionId: 'session',
      audience: 'workforce-admin',
      roles: [],
      scopes: ['agent.view', 'agent.suspend', 'agent.terminate', 'agent.reactivate'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
  const agent = {
    id: 'agent',
    reference: 'AG-life',
    status: 'ACTIVE',
    agentClassId: null,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  };
  let detail: any = { ...agent, id: 'other' };
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.startsWith('/internal/agents?')
      ? Promise.resolve({ data: [agent], total: 1 })
      : path === '/internal/agents/agent'
        ? Promise.resolve(detail)
        : Promise.resolve([]),
  );
  (ApiClient.post as jest.Mock).mockResolvedValue({ id: 'other', status: 'SUSPENDED' });
  const report = jest.fn();
  render(<AgentNetworkScreen onAgentGuardChange={report} />);
  await screen.findByText('AG-life');
  fireEvent.click(screen.getByRole('button', { name: 'Open Agent' }));
  fireEvent.click(screen.getByRole('button', { name: 'Suspend' }));
  await screen.findByText(/Agent lifecycle outcome is unconfirmed/);
  expect((screen.getByRole('button', { name: 'Suspend' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect((screen.getByRole('button', { name: 'Terminate' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(report).toHaveBeenLastCalledWith(true, false);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh Agent for review' }));
  expect(await screen.findByText(/Agent review response did not match/)).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: 'I reviewed the status and audit history' }),
  ).toBeNull();
  detail = { ...agent, status: 'SUSPENDED' };
  fireEvent.click(screen.getByRole('button', { name: 'Refresh Agent for review' }));
  await screen.findByText('Reviewed Agent status: SUSPENDED');
  expect((screen.getByRole('button', { name: 'Reactivate' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(screen.getByRole('button', { name: 'I reviewed the status and audit history' }));
  expect((screen.getByRole('button', { name: 'Reactivate' }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
});

test('Agent lifecycle conflict locks until review; rejected termination confirmation sends no request', async () => {
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'manager',
      sessionId: 'session',
      audience: 'workforce-admin',
      roles: [],
      scopes: ['agent.view', 'agent.suspend', 'agent.terminate'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
  const agent = {
    id: 'agent',
    reference: 'AG-conflict',
    status: 'ACTIVE',
    agentClassId: null,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  };
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.startsWith('/internal/agents?')
      ? Promise.resolve({ data: [agent], total: 1 })
      : Promise.resolve([]),
  );
  (ApiClient.post as jest.Mock).mockRejectedValue(
    Object.assign(new Error('conflict'), { status: 409 }),
  );
  render(<AgentNetworkScreen />);
  await screen.findByText('AG-conflict');
  fireEvent.click(screen.getByRole('button', { name: 'Open Agent' }));
  fireEvent.click(screen.getByRole('button', { name: 'Terminate' }));
  expect(ApiClient.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Suspend' }));
  await screen.findByText(/Agent lifecycle outcome is unconfirmed/);
  expect((screen.getByRole('button', { name: 'Suspend' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  confirm.mockRestore();
});

test('Agent detail drawer closes with Back to directory and restores focus without a write', async () => {
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'reader',
      sessionId: 'reader',
      audience: 'workforce-admin',
      roles: [],
      scopes: ['agent.view'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
  const agent = {
    id: 'agent',
    reference: 'AG-DRAWER',
    status: 'ACTIVE',
    agentClassId: null,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  };
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.startsWith('/internal/agents?')
      ? Promise.resolve({ data: [agent], total: 1 })
      : Promise.resolve([]),
  );
  render(<AgentNetworkScreen />);
  await screen.findByText('AG-DRAWER');
  const trigger = screen.getByRole('button', { name: 'Open Agent' });
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getByRole('region', { name: 'Agent workspace' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back to directory' }));
  expect(screen.queryByRole('region', { name: 'Agent workspace' })).toBeNull();
  // The directory row that opened the record is unmounted on return, so focus moves to the directory heading.
  expect(document.activeElement).toBe(document.getElementById('agent-directory'));
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('funding inspection respects checker guard, restores focus and hands off without writing', async () => {
  const {
    PendingFundingApprovalsQueue,
  } = require('../src/components/PendingFundingApprovalsQueue');
  const row = {
    id: 'request',
    approvalId: 'approval',
    agentId: 'agent',
    direction: 'FUND',
    amountMinor: '1200',
    currency: 'NGN',
    status: 'PENDING',
    approvalStatus: 'REQUESTED',
    reason: 'Synthetic',
    requesterPrincipalId: 'maker',
  };
  const choose = jest.fn().mockReturnValue(false);
  render(
    <PendingFundingApprovalsQueue
      canReviewFunding
      loadQueue={jest.fn().mockResolvedValue([row])}
      onSelectRequest={choose}
    />,
  );
  /*
   * This test previously drove the `funding-inbox-detail` drawer: click "Inspect details", expect a
   * dialog named "Inspected funding request details", click "Proceed to Checker Decision", expect
   * Escape to dismiss it and restore focus.
   *
   * None of that is reachable. The drawer is gated on `inspectedItem`, and `setInspectedItem` is
   * only ever called with `null` in the component — nothing opens it. "Proceed to Checker Decision"
   * exists only inside that dead branch, so the test was asserting a screen an operator cannot
   * reach, and its passing or failing told us nothing about the product.
   *
   * "Inspect details" now opens the real C2 AgentFundingDetail surface (detailItem), which is
   * read-only and returns via "Back to inbox". The Checker hand-off is the row button, which calls
   * onSelectRequest directly. The intent of the test — the queue hands the correct identifiers to
   * the Checker and posts nothing itself — is preserved below against the reachable path.
   */
  fireEvent.click(await screen.findByRole('button', { name: 'Inspect details' }));
  const detail = await screen.findByRole('region', { name: 'Funding request detail' });
  expect(detail.textContent).toContain('request');
  fireEvent.click(screen.getByRole('button', { name: /Back to inbox/ }));
  expect(screen.queryByRole('region', { name: 'Funding request detail' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Review in Checker' }));
  expect(choose).toHaveBeenCalledWith('agent', undefined, {
    agentId: 'agent',
    idempotencyKey: undefined,
    requestId: 'request',
    approvalId: 'approval',
  });
  // Handing off does not itself perform the write; the Checker surface owns that.
  expect(ApiClient.post).not.toHaveBeenCalled();
});
