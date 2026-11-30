import React from 'react';
import { mockEligibility, eligibleJournal } from './ledger-eligibility-fixture';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { LedgerOperationsScreen } from '../src/screens/authenticated/LedgerOperationsScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';
jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn(), post: jest.fn() } }));
const account = (id: string) => ({
  id,
  code: id,
  name: `Account ${id}`,
  currency: 'NGN',
  balanceMinor: '100',
  accountType: 'ASSET',
  normalBalance: 'DEBIT',
});
const journal = {
  id: 'journal',
  status: 'POSTED',
  currency: 'NGN',
  accountingUnit: 'CUSTOMER_FUNDS',
  lines: [
    { id: 'debit', accountId: 'a', direction: 'DEBIT', amountMinor: '100' },
    { id: 'credit', accountId: 'b', direction: 'CREDIT', amountMinor: '100' },
  ],
};
const principal = (id = 'one') =>
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: id,
      sessionId: id,
      audience: 'workforce-admin',
      roles: ['FINANCE_CONTROLLER'],
      scopes: ['ledger.view'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
function deferred() {
  let resolve!: (v: any) => void;
  const promise = new Promise<any>((r) => (resolve = r));
  return { promise, resolve };
}
beforeEach(() => {
  jest.resetAllMocks();
  mockEligibility();
  principal();
});
test('ledger account requests do not overwrite the selected currency with older results', async () => {
  const old = deferred();
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/ledger/accounts' ? old.promise : Promise.resolve([account('new')]),
  );
  render(<LedgerOperationsScreen />);
  fireEvent.change(screen.getByLabelText('Account currency'), { target: { value: 'NGN' } });
  expect(await screen.findByText('Account new')).toBeTruthy();
  await act(async () => {
    old.resolve([account('old')]);
    await old.promise;
  });
  expect(screen.queryByText('Account old')).toBeNull();
});
test('a mismatched journal is never made actionable for reversal', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/ledger/accounts' ? Promise.resolve([]) : Promise.resolve({ ...journal, id: 'other' }),
  );
  render(<LedgerOperationsScreen />);
  fireEvent.change(screen.getByLabelText('Audit Journal ID (UUID)'), {
    target: { value: 'journal' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Audit Journal' }));
  expect(await screen.findByText(/invalid or does not match/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Execute Approved Reversal' })).toBeNull();
});
test('a reversal receipt followed by failed reload remains confirmed but not actionable', async () => {
  let journalReads = 0;
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/ledger/accounts'
      ? Promise.resolve([])
      : ++journalReads === 1
        ? Promise.resolve(journal)
        : Promise.reject(new Error('Synthetic reload failure')),
  );
  (ApiClient.post as jest.Mock).mockImplementation((_url: string, body: any) =>
    Promise.resolve({
      ...journal,
      id: 'reverse',
      idempotencyKey: body.idempotencyKey,
      reversalOfJournalId: 'journal',
      lines: journal.lines.map((line) => ({
        ...line,
        direction: line.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT',
      })),
    }),
  );
  render(<LedgerOperationsScreen />);
  fireEvent.change(screen.getByLabelText('Audit Journal ID (UUID)'), {
    target: { value: 'journal' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Audit Journal' }));
  await screen.findByRole('button', { name: 'Execute Approved Reversal' });
  fireEvent.change(
    screen.getByLabelText('Audit Reason for Reversal (must match the approved request exactly)'),
    { target: { value: 'synthetic reason' } },
  );
  fireEvent.change(screen.getByLabelText('Approved Maker-Checker Request ID'), {
    target: { value: 'synthetic-approval' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Execute Approved Reversal' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm reversal execution' }));
  expect(await screen.findByText(/Reversal was recorded, but journal refresh failed/)).toBeTruthy();
  expect(
    screen.getByText('Governed journal reversal executed from the approved request.'),
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Execute Approved Reversal' })).toBeNull();
});

test('unconfirmed reversal blocks another action until refreshed journal and explicit approval review', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/ledger/accounts' ? Promise.resolve([]) : Promise.resolve(journal),
  );
  (ApiClient.post as jest.Mock).mockResolvedValue({
    id: 'other',
    status: 'POSTED',
    reversalOfJournalId: 'wrong',
  });
  render(<LedgerOperationsScreen />);
  fireEvent.change(screen.getByLabelText('Audit Journal ID (UUID)'), {
    target: { value: 'journal' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Audit Journal' }));
  await screen.findByRole('button', { name: 'Execute Approved Reversal' });
  fireEvent.change(
    screen.getByLabelText('Audit Reason for Reversal (must match the approved request exactly)'),
    { target: { value: 'synthetic reason' } },
  );
  fireEvent.change(screen.getByLabelText('Approved Maker-Checker Request ID'), {
    target: { value: 'approval' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Execute Approved Reversal' }));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep editing' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm reversal execution' }));
  expect(await screen.findByText(/Reversal outcome not confirmed/)).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: 'Execute Approved Reversal' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (
      screen.getByRole('button', {
        name: 'I reviewed the journal and approval records',
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh journal for review' }));
  await screen.findByRole('button', { name: 'I reviewed the journal and approval records' });
  await act(async () => {
    await Promise.resolve();
  });
  expect(
    (
      screen.getByRole('button', {
        name: 'I reviewed the journal and approval records',
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
  fireEvent.click(
    screen.getByRole('button', { name: 'I reviewed the journal and approval records' }),
  );
  expect(
    (screen.getByRole('button', { name: 'Execute Approved Reversal' }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
});
test('read-only session cannot initiate or execute a reversal with otherwise granted scopes', async () => {
  act(() =>
    useAuthStore.setState((state) => ({
      principal: state.principal
        ? {
            ...state.principal,
            readOnlyPrincipal: true,
            scopes: ['ledger.view', 'ledger.reverse', 'privileged:execute'],
          }
        : null,
    })),
  );
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/ledger/accounts' ? Promise.resolve([]) : Promise.resolve(journal),
  );
  render(<LedgerOperationsScreen />);
  fireEvent.change(screen.getByLabelText('Audit Journal ID (UUID)'), {
    target: { value: 'journal' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Audit Journal' }));
  await screen.findByText('Journal Entry Details');
  expect(screen.queryByRole('button', { name: 'Execute Approved Reversal' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Request Reversal Approval' })).toBeNull();
  expect(ApiClient.post).not.toHaveBeenCalled();
});
test('local reversal details cannot silently carry into another journal lookup', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/ledger/accounts' ? Promise.resolve([]) : Promise.resolve(journal),
  );
  render(<LedgerOperationsScreen />);
  fireEvent.change(screen.getByLabelText('Audit Journal ID (UUID)'), {
    target: { value: 'journal' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Audit Journal' }));
  await screen.findByRole('button', { name: 'Execute Approved Reversal' });
  fireEvent.change(
    screen.getByLabelText('Audit Reason for Reversal (must match the approved request exactly)'),
    { target: { value: 'local reason' } },
  );
  expect((screen.getByLabelText('Audit Journal ID (UUID)') as HTMLInputElement).disabled).toBe(
    true,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Clear reversal details' }));
  fireEvent.click(screen.getByRole('button', { name: 'Keep details' }));
  expect(
    (
      screen.getByLabelText(
        'Audit Reason for Reversal (must match the approved request exactly)',
      ) as HTMLInputElement
    ).value,
  ).toBe('local reason');
  fireEvent.click(screen.getByRole('button', { name: 'Clear reversal details' }));
  fireEvent.click(screen.getByRole('button', { name: 'Discard details' }));
  expect((screen.getByLabelText('Audit Journal ID (UUID)') as HTMLInputElement).disabled).toBe(
    false,
  );
});
test('new session under the same principal suppresses an old journal response', async () => {
  const late = deferred();
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/ledger/accounts' ? Promise.resolve([]) : late.promise,
  );
  render(<LedgerOperationsScreen />);
  fireEvent.change(screen.getByLabelText('Audit Journal ID (UUID)'), {
    target: { value: 'journal' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Audit Journal' }));
  act(() =>
    useAuthStore.setState((state) => ({
      principal: state.principal ? { ...state.principal, sessionId: 'two' } : null,
    })),
  );
  await act(async () => {
    late.resolve(journal);
    await late.promise;
  });
  expect(screen.queryByText('Journal Entry Details')).toBeNull();
  expect((screen.getByLabelText('Audit Journal ID (UUID)') as HTMLInputElement).value).toBe('');
});
test('successful maker request locks duplicate requests even after a lookup of the same journal', async () => {
  act(() =>
    useAuthStore.setState((state) => ({
      principal: state.principal
        ? {
            ...state.principal,
            roles: ['FINANCE_PREPARER'],
            scopes: ['ledger.view', 'ledger.reverse'],
          }
        : null,
    })),
  );
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/ledger/accounts' ? Promise.resolve([]) : Promise.resolve(journal),
  );
  (ApiClient.post as jest.Mock).mockResolvedValue({
    approvalId: 'request',
    status: 'REQUESTED',
    actionType: 'LEDGER_JOURNAL_REVERSAL',
    resourceType: 'LEDGER_JOURNAL',
    resourceId: 'journal',
    actionFingerprint: 'fingerprint',
  });
  render(<LedgerOperationsScreen />);
  fireEvent.change(screen.getByLabelText('Audit Journal ID (UUID)'), {
    target: { value: 'journal' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Audit Journal' }));
  await screen.findByRole('button', { name: 'Request Reversal Approval' });
  fireEvent.change(screen.getByLabelText('Audit Reason for Reversal'), {
    target: { value: 'maker reason' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Request Reversal Approval' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm reversal request' }));
  await screen.findByText(/Reversal maker request created/);
  expect(
    (screen.getByRole('button', { name: 'Request Reversal Approval' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Audit Journal' }));
  await screen.findByText('Journal Entry Details');
  expect(
    (screen.getByRole('button', { name: 'Request Reversal Approval' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (
      screen.getByRole('button', {
        name: 'I reviewed the journal and approval records',
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
});
test('a confirmed reversal remains locked when the original journal still says POSTED', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/ledger/accounts' ? Promise.resolve([]) : Promise.resolve(journal),
  );
  const result = deferred();
  (ApiClient.post as jest.Mock).mockReturnValue(result.promise);
  render(<LedgerOperationsScreen />);
  fireEvent.change(screen.getByLabelText('Audit Journal ID (UUID)'), {
    target: { value: 'journal' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Audit Journal' }));
  await screen.findByRole('button', { name: 'Execute Approved Reversal' });
  fireEvent.change(
    screen.getByLabelText('Audit Reason for Reversal (must match the approved request exactly)'),
    { target: { value: 'reason' } },
  );
  fireEvent.change(screen.getByLabelText('Approved Maker-Checker Request ID'), {
    target: { value: 'approval' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Execute Approved Reversal' }));
  const confirm = screen.getByRole('button', { name: 'Confirm reversal execution' });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
  const body = (ApiClient.post as jest.Mock).mock.calls[0][1];
  await act(async () => {
    result.resolve({
      ...journal,
      id: 'reverse',
      idempotencyKey: body.idempotencyKey,
      reversalOfJournalId: 'journal',
      lines: journal.lines.map((line) => ({
        ...line,
        direction: line.direction === 'DEBIT' ? 'CREDIT' : 'DEBIT',
      })),
    });
    await result.promise;
  });
  expect(await screen.findByText(/Further reversal attempts are unavailable/)).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: 'Execute Approved Reversal' }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    screen.queryByRole('button', { name: 'I reviewed the journal and approval records' }),
  ).toBeNull();
});

test('reversal draft and uncertain journal lock guard unload and remain visible across lookups', async () => {
  const report = jest.fn();
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/ledger/accounts' ? Promise.resolve([]) : Promise.resolve(journal),
  );
  (ApiClient.post as jest.Mock).mockResolvedValue({});
  render(<LedgerOperationsScreen onLedgerGuardChange={report} />);
  fireEvent.change(screen.getByLabelText('Audit Journal ID (UUID)'), {
    target: { value: 'journal' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Audit Journal' }));
  await screen.findByRole('button', { name: 'Execute Approved Reversal' });
  fireEvent.change(
    screen.getByLabelText('Audit Reason for Reversal (must match the approved request exactly)'),
    { target: { value: 'reason' } },
  );
  fireEvent.change(screen.getByLabelText('Approved Maker-Checker Request ID'), {
    target: { value: 'approval' },
  });
  expect(report).toHaveBeenLastCalledWith(true, false);
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Execute Approved Reversal' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm reversal execution' }));
  await screen.findByText(/Reversal outcome not confirmed/);
  expect(screen.getByText(/Local journal safeguards:/).textContent).toContain(
    'journal (uncertain)',
  );
  expect(screen.getByText(/Local journal safeguards:/).textContent).toContain(
    'cannot exclude a late commit',
  );
  expect(report).toHaveBeenLastCalledWith(true, false);
});

test('shell navigation protects a ledger reversal draft', async () => {
  const { Layout } = await import('../src/screens/authenticated/Layout');
  useAuthStore.setState({ isAuthenticated: true });
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    url === '/ledger/accounts'
      ? Promise.resolve([])
      : url.startsWith('/ledger/journals/')
        ? Promise.resolve(journal)
        : Promise.resolve([]),
  );
  const view = render(<Layout />);
  fireEvent.click(view.getByTestId('nav-ledgerExplorer'));
  fireEvent.change(view.getByLabelText('Audit Journal ID (UUID)'), {
    target: { value: 'journal' },
  });
  fireEvent.click(view.getByRole('button', { name: 'Audit Journal' }));
  await view.findByRole('button', { name: 'Execute Approved Reversal' });
  fireEvent.change(
    view.getByLabelText('Audit Reason for Reversal (must match the approved request exactly)'),
    { target: { value: 'reason' } },
  );
  fireEvent.click(view.getByTestId('nav-dashboard'));
  expect(view.getByRole('dialog', { name: 'Leave ledger reversal review?' })).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: 'Keep working' }));
  expect(
    view.getByLabelText('Audit Reason for Reversal (must match the approved request exactly)'),
  ).toHaveProperty('value', 'reason');
  fireEvent.click(view.getByTestId('nav-dashboard'));
  fireEvent.click(view.getByRole('button', { name: 'Discard and leave' }));
  expect(
    view.queryByLabelText('Audit Reason for Reversal (must match the approved request exactly)'),
  ).toBeNull();
});

it('renders the real account-list contract without inventing an absent balance', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue([
    {
      id: 'real-account',
      code: 'CASH',
      name: 'Cash control',
      currency: 'NGN',
      accountType: 'ASSET',
      normalBalance: 'DEBIT',
      accountingUnit: 'NGN',
      isActive: true,
    },
  ]);
  render(<LedgerOperationsScreen />);
  expect(await screen.findByText('Cash control')).toBeTruthy();
  expect(screen.getByText('Balance unavailable · NGN')).toBeTruthy();
  expect(screen.queryByText('Ledger account list returned an invalid response.')).toBeNull();
});

test('account search and drawer use returned values without inventing a balance', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue([
    {
      id: 'real-account',
      code: 'CASH',
      name: 'Cash control',
      currency: 'NGN',
      accountType: 'ASSET',
      normalBalance: 'DEBIT',
    },
  ]);
  render(<LedgerOperationsScreen />);
  const trigger = await screen.findByRole('button', { name: 'View account CASH' });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', { name: 'Ledger account details' });
  expect(dialog.textContent).toContain('real-account');
  expect(dialog.textContent).toContain('Balance unavailable · NGN');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Ledger account details' })).toBeNull();
  expect(document.activeElement).toBe(trigger);
  fireEvent.change(screen.getByLabelText('Search returned accounts'), {
    target: { value: 'missing' },
  });
  expect(screen.getByText('No returned accounts match this search.')).toBeTruthy();
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('confirmed reversal refreshes eligibility even though the original remains POSTED', async () => {
  const read = mockEligibility()
    .mockResolvedValueOnce(eligibleJournal(journal.id))
    .mockResolvedValue({
      ...eligibleJournal(journal.id),
      eligible: false,
      nextAction: 'NONE',
      reasonCode: 'ALREADY_REVERSED',
      nextActionLabel: 'No further action',
      reason: 'A compensating journal already exists.',
    });
  (ApiClient.get as jest.Mock).mockImplementation(async (url: string) =>
    url.startsWith('/ledger/journals/') ? journal : [],
  );
  (ApiClient.post as jest.Mock).mockImplementation(
    async (_url: string, body: { idempotencyKey: string }) => ({
      ...journal,
      id: 'inverse',
      idempotencyKey: body.idempotencyKey,
      reversalOfJournalId: journal.id,
      lines: journal.lines.map((l) => ({
        ...l,
        direction: l.direction === 'CREDIT' ? 'DEBIT' : 'CREDIT',
      })),
    }),
  );
  render(<LedgerOperationsScreen initialJournalId={journal.id} />);
  await screen.findByRole('button', { name: 'Execute Approved Reversal' });
  fireEvent.change(screen.getByLabelText(/Audit Reason for Reversal/), {
    target: { value: 'correction' },
  });
  fireEvent.change(screen.getByLabelText('Approved Maker-Checker Request ID'), {
    target: { value: 'approval' },
  });
  fireEvent.click(screen.getByText('Execute Approved Reversal'));
  fireEvent.click(screen.getByText('Confirm reversal execution'));
  await screen.findByText('Governed journal reversal executed from the approved request.');
  expect(await screen.findByText('A compensating journal already exists.')).toBeTruthy();
  expect(read).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('button', { name: 'Execute Approved Reversal' })).toBeNull();
});

test('a provider recovery refusal after inspection is definitive, not an uncertain posting', async () => {
  const message = 'Confirmed bank transfer settlement requires governed provider recovery';
  mockEligibility()
    .mockResolvedValueOnce(eligibleJournal(journal.id))
    .mockResolvedValue({
      ...eligibleJournal(journal.id),
      eligible: false,
      nextAction: 'NONE',
      nextActionLabel: 'No reversal action available',
      reasonCode: 'PROVIDER_RECOVERY_REQUIRED',
      reason: message,
    });
  (ApiClient.get as jest.Mock).mockImplementation(async (url: string) =>
    url.startsWith('/ledger/journals/') ? journal : [],
  );
  (ApiClient.post as jest.Mock).mockRejectedValue(
    Object.assign(new Error(message), { status: 409 }),
  );
  render(<LedgerOperationsScreen initialJournalId={journal.id} />);
  await screen.findByRole('button', { name: 'Execute Approved Reversal' });
  fireEvent.change(screen.getByLabelText(/Audit Reason for Reversal/), {
    target: { value: 'correction' },
  });
  fireEvent.change(screen.getByLabelText('Approved Maker-Checker Request ID'), {
    target: { value: 'approval' },
  });
  fireEvent.click(screen.getByText('Execute Approved Reversal'));
  fireEvent.click(screen.getByText('Confirm reversal execution'));
  expect(await screen.findByText(`Reversal action refused: ${message}`)).toBeTruthy();
  await screen.findByText(message, { exact: true });
  expect(screen.queryByText(/outcome not confirmed/i)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Execute Approved Reversal' })).toBeNull();
});
