import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { TransactionObservabilityScreen } from '../src/screens/authenticated/TransactionObservabilityScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';
jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn(), post: jest.fn() } }));
const principal = (id = 'synthetic', scopes = ['transaction.view']) =>
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: id,
      sessionId: id,
      audience: 'workforce-admin',
      roles: ['OPERATIONS'],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
beforeEach(() => {
  jest.resetAllMocks();
  principal();
});
test('simulation converts naira exactly without float rounding and clears results on edit', async () => {
  (ApiClient.post as jest.Mock).mockResolvedValue({
    paymentType: 'VIRTUAL_ACCOUNT',
    currency: 'NGN',
    amountMinor: '9007199254740991',
    feeMinor: '1',
    vatMinor: '0',
    totalMinor: '9007199254740992',
  });
  render(<TransactionObservabilityScreen />);
  fireEvent.change(screen.getByLabelText('Transaction Amount (NGN)'), {
    target: { value: '90071992547409.91' },
  });
  fireEvent.change(screen.getByLabelText('Flat Fee Rule (NGN)'), { target: { value: '0.01' } });
  fireEvent.change(screen.getByLabelText('Variable Fee (BPS)'), { target: { value: '0' } });
  fireEvent.change(screen.getByLabelText('VAT Tax Rate (BPS)'), { target: { value: '0' } });
  fireEvent.click(screen.getByRole('button', { name: 'Run Simulation' }));
  expect(await screen.findByText('₦90,071,992,547,409.92')).toBeTruthy();
  expect(ApiClient.post).toHaveBeenCalledWith(
    '/fees/calculate',
    expect.objectContaining({ amountMinor: '9007199254740991', flatFeeMinor: '1' }),
  );
  fireEvent.change(screen.getByLabelText('Transaction Amount (NGN)'), { target: { value: '2' } });
  expect(screen.queryByText('₦90,071,992,547,409.92')).toBeNull();
});
test('fractional kobo is rejected rather than rounded into a different financial value', async () => {
  render(<TransactionObservabilityScreen />);
  fireEvent.change(screen.getByLabelText('Transaction Amount (NGN)'), {
    target: { value: '1.005' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Run Simulation' }));
  expect(await screen.findByText(/at most two decimal places/)).toBeTruthy();
  expect(ApiClient.post).not.toHaveBeenCalled();
});
test('a mismatched trace or inconsistent fee response cannot appear as authoritative', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({
    id: 'another',
    status: 'COMPLETED',
    currency: 'NGN',
    amountMinor: '100',
    createdAt: '2026-01-01',
  });
  (ApiClient.post as jest.Mock).mockResolvedValue({
    feeMinor: '1',
    vatMinor: '0',
    totalMinor: '1',
  });
  render(<TransactionObservabilityScreen />);
  fireEvent.change(screen.getByLabelText('Exact transaction identifier (UUID)'), {
    target: { value: 'requested' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Inspect known transaction' }));
  expect(await screen.findByText(/invalid or mismatched record/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Run Simulation' }));
  expect(await screen.findByText(/invalid or inconsistent result/)).toBeTruthy();
  expect(screen.queryByText('Fee Calculation Results')).toBeNull();
});
test('late trace is ignored when the principal changes', async () => {
  let resolve!: (v: any) => void;
  const pending = new Promise<any>((r) => (resolve = r));
  (ApiClient.get as jest.Mock).mockReturnValue(pending);
  render(<TransactionObservabilityScreen />);
  fireEvent.change(screen.getByLabelText('Exact transaction identifier (UUID)'), {
    target: { value: 'old' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Inspect known transaction' }));
  act(() => principal('other'));
  await act(async () => {
    resolve({
      id: 'old',
      status: 'COMPLETED',
      currency: 'NGN',
      amountMinor: '100',
      createdAt: '2026-01-01',
    });
    await pending;
  });
  expect(screen.queryByText('TRANSFER Detail View')).toBeNull();
});

test('a mathematically inconsistent but self-adding fee response cannot confirm the scenario', async () => {
  (ApiClient.post as jest.Mock).mockResolvedValue({
    paymentType: 'VIRTUAL_ACCOUNT',
    currency: 'NGN',
    amountMinor: '100000',
    feeMinor: '5000',
    vatMinor: '375',
    totalMinor: '105375',
  });
  render(<TransactionObservabilityScreen />);
  fireEvent.click(screen.getByRole('button', { name: 'Run Simulation' }));
  expect(await screen.findByText(/invalid or inconsistent result/)).toBeTruthy();
  expect(screen.queryByText('Fee Calculation Results')).toBeNull();
});
test('read-only workforce session cannot call the POST simulator', async () => {
  act(() =>
    useAuthStore.setState((state) => ({
      principal: state.principal ? { ...state.principal, readOnlyPrincipal: true } : null,
    })),
  );
  render(<TransactionObservabilityScreen />);
  expect(screen.getByText(/read-only session cannot run/)).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: 'Run Simulation' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(ApiClient.post).not.toHaveBeenCalled();
});
test('switching sessions with the same principal invalidates an in-flight trace', async () => {
  let resolve!: (v: any) => void;
  const pending = new Promise<any>((r) => (resolve = r));
  (ApiClient.get as jest.Mock).mockReturnValue(pending);
  render(<TransactionObservabilityScreen />);
  fireEvent.change(screen.getByLabelText('Exact transaction identifier (UUID)'), {
    target: { value: 'old' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Inspect known transaction' }));
  act(() =>
    useAuthStore.setState((state) => ({
      principal: state.principal ? { ...state.principal, sessionId: 'new-session' } : null,
    })),
  );
  await act(async () => {
    resolve({
      id: 'old',
      status: 'COMPLETED',
      currency: 'NGN',
      amountMinor: '100',
      createdAt: '2026-01-01',
    });
    await pending;
  });
  expect(screen.queryByText('TRANSFER Detail View')).toBeNull();
  expect(
    (screen.getByLabelText('Exact transaction identifier (UUID)') as HTMLInputElement).value,
  ).toBe('');
});
test('customer history rejects a mismatched page instead of showing it as current', async () => {
  principal('customer-reviewer', ['customer.view_transactions']);
  (ApiClient.get as jest.Mock).mockResolvedValue({
    items: [],
    pagination: { page: 2, limit: 20, total: 0, totalPages: 0, hasNextPage: false },
  });
  render(<TransactionObservabilityScreen initialCustomerId="customer-1" />);
  expect(await screen.findByText(/Transaction history returned an invalid response/)).toBeTruthy();
  expect(screen.queryByText(/No transactions found/)).toBeNull();
});

test('an empty later customer history page is recoverable without claiming no history exists', async () => {
  principal('customer-reviewer', ['customer.view_transactions']);
  const item = {
    id: 'one',
    type: 'FUNDING',
    status: 'APPROVED',
    direction: 'CREDIT',
    currency: 'NGN',
    amountMinor: '100',
    createdAt: '2026-01-01',
  };
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path.includes('page=2')
      ? Promise.resolve({
          items: [],
          pagination: { page: 2, limit: 20, total: 1, totalPages: 1, hasNextPage: false },
        })
      : Promise.resolve({
          items: [item],
          pagination: { page: 1, limit: 20, total: 21, totalPages: 2, hasNextPage: true },
        }),
  );
  render(<TransactionObservabilityScreen initialCustomerId="customer-1" />);
  await screen.findByText('FUNDING');
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(
    await screen.findByText('No transactions on this page. Return to an earlier page.'),
  ).toBeTruthy();
  expect(screen.queryByText(/No transactions found for this customer/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
  expect(await screen.findByText('FUNDING')).toBeTruthy();
});

test('category controls route trace to the selected existing endpoint', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({
    id: 'requested',
    status: 'PENDING',
    currency: 'NGN',
    amountMinor: '100',
    createdAt: '2026-01-01',
  });
  render(<TransactionObservabilityScreen />);
  fireEvent.change(screen.getByLabelText('Transaction type'), { target: { value: 'WITHDRAWAL' } });
  fireEvent.change(screen.getByLabelText('Exact transaction identifier (UUID)'), {
    target: { value: 'requested' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Inspect known transaction' }));
  expect(await screen.findByText('WITHDRAWAL Detail View')).toBeTruthy();
  expect(ApiClient.get).toHaveBeenCalledWith('/withdrawals/requested');
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('customer history detail drawer uses returned fields and restores focus', async () => {
  principal('customer-reviewer', ['customer.view_transactions']);
  (ApiClient.get as jest.Mock).mockResolvedValue({
    items: [
      {
        id: 'one',
        type: 'FUNDING',
        status: 'APPROVED',
        direction: 'CREDIT',
        currency: 'NGN',
        amountMinor: '100',
        createdAt: '2026-01-01',
        reference: 'local-ref',
      },
    ],
    pagination: { page: 1, limit: 20, total: 1, totalPages: 1, hasNextPage: false },
  });
  render(<TransactionObservabilityScreen initialCustomerId="customer-1" />);
  const trigger = await screen.findByRole('button', { name: 'View transaction one' });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', { name: 'Customer transaction details' });
  expect(dialog.textContent).toContain('local-ref');
  expect(dialog.textContent).toContain('one');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog', { name: 'Customer transaction details' })).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('F03/F04 deposit and withdrawal traces lead with recorded status and never infer success', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path === '/deposits/dep-1')
      return Promise.resolve({
        id: 'dep-1',
        status: 'PENDING',
        currency: 'NGN',
        amountMinor: '500000',
        createdAt: '2026-01-01T10:00:00Z',
        paymentReference: 'DEP-REF-1',
      });
    return Promise.resolve({
      transaction: {
        id: 'dep-1',
        type: 'DEPOSIT',
        reference: 'DEP-REF-1',
        status: 'PENDING',
        createdAt: '2026-01-01T10:00:00Z',
      },
      ledgerAccess: 'GRANTED',
      journal: null,
      outcome: 'NO_JOURNAL_POSTED',
      message: 'No journal posted yet.',
    });
  });
  const onOpenSupport = jest.fn();
  render(
    <TransactionObservabilityScreen
      initialType="DEPOSIT"
      initialTransactionId="dep-1"
      onOpenSupport={onOpenSupport}
    />,
  );
  expect(await screen.findByText('Deposit trace · DEP-REF-1')).toBeTruthy();
  expect(screen.getByText('Not yet confirmed')).toBeTruthy();
  expect(screen.getByText('Do not mark success from elapsed time')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Support case' }));
  expect(onOpenSupport).toHaveBeenCalledWith(expect.objectContaining({ reference: 'DEP-REF-1' }));
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('F19 failed transfer investigation shows a failure banner and no refund instruction', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path === '/transfers/fail-1')
      return Promise.resolve({
        id: 'fail-1',
        status: 'FAILED',
        currency: 'NGN',
        amountMinor: '1000000',
        createdAt: '2026-01-01T10:00:00Z',
        completedAt: '2026-01-01T10:01:00Z',
        paymentReference: 'MN-FAIL-1',
        failureCode: 'INSUFFICIENT_FUNDS',
      });
    return Promise.resolve({
      transaction: {
        id: 'fail-1',
        type: 'TRANSFER',
        reference: 'MN-FAIL-1',
        status: 'FAILED',
        createdAt: '2026-01-01T10:00:00Z',
      },
      ledgerAccess: 'GRANTED',
      journal: null,
      outcome: 'NO_JOURNAL_POSTED',
      message: 'No journal posted.',
    });
  });
  const onBackToReconciliation = jest.fn();
  render(
    <TransactionObservabilityScreen
      initialType="TRANSFER"
      initialTransactionId="fail-1"
      onBackToReconciliation={onBackToReconciliation}
    />,
  );
  expect(await screen.findByTestId('trace-failure-banner')).toBeTruthy();
  expect(screen.getByText('Failure is not a refund instruction')).toBeTruthy();
  expect(screen.getByText('INSUFFICIENT_FUNDS')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back to reconciliation' }));
  expect(onBackToReconciliation).toHaveBeenCalledTimes(1);
});

test('F03/F04 a journal link for another transaction is unverified and reload recovers', async () => {
  let journalReads = 0;
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path === '/deposits/dep-9')
      return Promise.resolve({
        id: 'dep-9',
        status: 'PENDING',
        currency: 'NGN',
        amountMinor: '500000',
        createdAt: '2026-01-01T10:00:00Z',
        paymentReference: 'DEP-REF-9',
      });
    journalReads += 1;
    return Promise.resolve({
      transaction: {
        id: journalReads === 1 ? 'another-transaction' : 'dep-9',
        type: 'DEPOSIT',
        reference: 'DEP-REF-9',
        status: 'PENDING',
        createdAt: '2026-01-01T10:00:00Z',
      },
      ledgerAccess: 'GRANTED',
      journal: null,
      outcome: 'NO_JOURNAL_POSTED',
      message: 'No journal posted yet.',
    });
  });
  render(<TransactionObservabilityScreen initialType="DEPOSIT" initialTransactionId="dep-9" />);
  expect(await screen.findByText(/Ledger posting link returned an unverified record/)).toBeTruthy();
  expect(screen.queryByTestId('transaction-journal-status')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reload ledger posting' }));
  expect(await screen.findByTestId('transaction-journal-status')).toBeTruthy();
  expect(screen.getByTestId('trace-linked-journal').textContent).toContain('No journal returned');
});

test('F03/F04 a denied journal outcome carrying a journal is never shown or opened', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path === '/withdrawals/wd-9')
      return Promise.resolve({
        id: 'wd-9',
        status: 'PENDING',
        currency: 'NGN',
        amountMinor: '500000',
        createdAt: '2026-01-01T10:00:00Z',
        paymentReference: 'WD-REF-9',
      });
    return Promise.resolve({
      transaction: {
        id: 'wd-9',
        type: 'WITHDRAWAL',
        reference: 'WD-REF-9',
        status: 'PENDING',
        createdAt: '2026-01-01T10:00:00Z',
      },
      ledgerAccess: 'DENIED_LEDGER_VIEW',
      journal: {
        id: 'journal-9',
        reference: 'JRN-9',
        status: 'POSTED',
        currency: 'NGN',
        totalMinor: '500000',
        institution: null,
        reversal: { kind: 'NORMAL' },
      },
      outcome: 'LEDGER_ACCESS_DENIED',
      message: 'Withheld.',
    });
  });
  render(<TransactionObservabilityScreen initialType="WITHDRAWAL" initialTransactionId="wd-9" />);
  expect(await screen.findByText(/Ledger posting link returned an unverified record/)).toBeTruthy();
  expect(screen.queryByText('JRN-9')).toBeNull();
  expect(screen.queryByTestId('open-journal-record')).toBeNull();
});

test('customer history failure is not empty and reload recovers to a truthful empty', async () => {
  principal('customer-reviewer', ['customer.view_transactions']);
  let reads = 0;
  (ApiClient.get as jest.Mock).mockImplementation(() => {
    reads += 1;
    return reads === 1
      ? Promise.reject(new Error('history unavailable'))
      : Promise.resolve({
          items: [],
          pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasNextPage: false },
        });
  });
  render(<TransactionObservabilityScreen initialCustomerId="customer-1" />);
  expect(await screen.findByText('history unavailable')).toBeTruthy();
  expect(screen.queryByText(/No transactions found/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reload transaction history' }));
  expect(
    await screen.findByText('No transactions found for this customer and type filter.'),
  ).toBeTruthy();
  expect(screen.getByText(/history read succeeded/)).toBeTruthy();
});

test('an empty trace id is validation, not a server error, and sends no read', async () => {
  render(<TransactionObservabilityScreen />);
  fireEvent.click(screen.getByRole('button', { name: 'Inspect known transaction' }));
  expect(await screen.findByText('Transaction ID (UUID) is required')).toBeTruthy();
  expect(screen.getByText('There is one problem to fix')).toBeTruthy();
  expect(ApiClient.get).not.toHaveBeenCalled();
});
