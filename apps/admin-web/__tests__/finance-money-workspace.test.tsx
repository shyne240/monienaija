import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { FinanceMoneyWorkspace } from '../src/screens/authenticated/FinanceMoneyWorkspace';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../src/services/ordinary-agent-admin-api', () => ({
  fetchCashToCashExpiryStatus: jest.fn().mockResolvedValue({
    status: 'LIVE',
    data: { recognized: true, workerEnabled: false },
  }),
}));

const principal = (scopes = ['transaction.view']) =>
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'finance-ops',
      sessionId: 'finance-ops',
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
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path.startsWith('/internal/admin/transaction-history'))
      return Promise.resolve({ items: [], nextCursor: null });
    if (path.startsWith('/internal/admin/cash-to-cash/transfers'))
      return Promise.resolve({ data: [], total: 0, page: 1, limit: 20, totalPages: 0 });
    if (path.startsWith('/internal/finance-operations/transactions/'))
      return Promise.resolve({
        transaction: {
          id: 'txn-1',
          type: 'TRANSFER',
          reference: 'REF-1',
          status: 'COMPLETED',
          createdAt: '2026-01-01',
        },
        ledgerAccess: 'DENIED_LEDGER_VIEW',
        journal: null,
        outcome: 'LEDGER_ACCESS_DENIED',
        message: 'ledger.view is required to read the journal.',
      });
    return Promise.resolve({ templateKey: 'DEFAULT_FALLBACK', widgets: [] });
  });
});

test('Finance money workspace exposes History, a linked transaction and Cash-to-Cash as one guarded destination', async () => {
  const opened = render(<FinanceMoneyWorkspace />);
  expect(screen.getByRole('tablist', { name: 'Transactions' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: "All transactions" }).getAttribute('aria-selected')).toBe(
    'true',
  );

  // Nobody has to type a transaction number: this tab exists only when another page names one.
  expect(screen.queryByRole('tab', { name: 'Linked transaction' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Cash to cash' }));
  expect(await screen.findByRole('heading', { name: 'Cash to cash' })).toBeTruthy();
  expect(screen.getByText('Investigation only')).toBeTruthy();
  opened.unmount();

  render(<FinanceMoneyWorkspace initialTransactionId="22222222-2222-4222-8222-222222222222" />);
  expect(
    screen.getByRole('tab', { name: 'Linked transaction' }).getAttribute('aria-selected'),
  ).toBe('true');
  expect(await screen.findByRole('heading', { name: 'Transaction investigation' })).toBeTruthy();
});

test('workspace tabs are withheld without transaction.view', async () => {
  principal([]);
  render(<FinanceMoneyWorkspace />);
  expect(screen.queryByRole('tablist')).toBeNull();
});

test('F17/F19 deep link does not open the trace without transaction.view', async () => {
  principal([]);
  render(<FinanceMoneyWorkspace initialTransactionId="txn-1" />);
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Transaction investigation' })).toBeNull();
});

test('F17/F19 a scope string is not an exact transaction.view grant', () => {
  principal('transaction.view.extra' as never);
  render(<FinanceMoneyWorkspace initialTransactionId=" txn-1 " />);
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Transaction investigation' })).toBeNull();
});
