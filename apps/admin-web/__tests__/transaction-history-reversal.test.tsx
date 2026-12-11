import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TransactionHistoryScreen } from '../src/screens/authenticated/TransactionHistoryScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), getFile: jest.fn() },
  ApiError: class ApiError extends Error {
    constructor(
      message: string,
      public readonly status: number,
      public readonly code?: string,
    ) {
      super(message);
      this.name = 'ApiError';
    }
  },
}));
const get = ApiClient.get as jest.Mock;

/**
 * N7 — Transaction History must show a governed reversal while preserving the original
 * transaction status, and must disclose the reversal journal id only to `ledger.view`.
 */
const original = {
  id: '22222222-2222-4222-8222-222222222222',
  reference: 'MN000000000001',
  type: 'WALLET_TRANSFER',
  status: 'COMPLETED',
  createdAt: '2026-12-09T22:23:04Z',
  completedAt: '2026-12-09T22:23:04Z',
  amountMinor: '17500',
  feeMinor: '0',
  vatMinor: '0',
  currency: 'NGN',
};
const REVERSAL_ID = '6f624da5-9c13-4e3c-8673-378d2c023101';

function signIn(scopes: string[]) {
  useAuthStore.setState({
    sessionId: 'synthetic',
    principal: {
      type: 'OPERATOR',
      principalId: 'synthetic',
      sessionId: 'synthetic',
      audience: 'workforce-admin',
      roles: ['OPERATIONS'],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
}

beforeEach(() => {
  window.location.hash = '';
  get.mockReset();
});

test('a reversed transfer keeps COMPLETED and gains a second Reversed badge', async () => {
  signIn(['transaction.view']);
  get.mockResolvedValue({
    items: [{ ...original, reversed: true, reversedAt: '2026-12-09T22:23:47Z' }],
    nextCursor: null,
  });
  render(<TransactionHistoryScreen />);

  await waitFor(() => expect(screen.getByText('MN000000000001')).toBeTruthy());
  // The business status is preserved exactly as recorded, and the reversal sits beside it as a
  // second marker in the same cell — never replacing the status.
  const badge = screen.getByTestId('reversed-badge');
  expect(badge.textContent).toBe('Reversed');
  const statusCell = badge.parentElement!;
  expect(statusCell.textContent).toBe('COMPLETEDReversed');
  // No row ever reports a fabricated REVERSED status. (The filter dropdown legitimately lists
  // REVERSED as a queryable status; that is not a rendered result row.)
  const table = document.querySelector('table')!;
  expect(table.textContent).not.toContain('REVERSED');
});

test('a transaction with no reversal carries no badge', async () => {
  signIn(['transaction.view']);
  get.mockResolvedValue({ items: [{ ...original, reversed: false }], nextCursor: null });
  render(<TransactionHistoryScreen />);

  await waitFor(() => expect(screen.getByText('MN000000000001')).toBeTruthy());
  expect(screen.queryByTestId('reversed-badge')).toBeNull();
});

test('without ledger.view the drawer explains the reversal but discloses no journal id', async () => {
  signIn(['transaction.view']);
  get.mockImplementation((url: string) =>
    Promise.resolve(
      url.includes('/transaction-history?') || url.endsWith('/transaction-history')
        ? { items: [{ ...original, reversed: true }], nextCursor: null }
        : // The server strips reversalJournalId for this caller; the fixture mirrors that.
          { ...original, reversed: true, reversedAt: '2026-12-09T22:23:47Z', journals: null },
    ),
  );
  render(<TransactionHistoryScreen />);
  await waitFor(() => expect(screen.getByText('View details')).toBeTruthy());
  fireEvent.click(screen.getByText('View details'));

  await waitFor(() => expect(screen.getByTestId('reversal-panel')).toBeTruthy());
  const panel = screen.getByTestId('reversal-panel');
  expect(panel.textContent).toContain('The original business record is preserved unchanged');
  expect(panel.textContent).toContain('requires ledger.view');
  expect(panel.textContent).not.toContain(REVERSAL_ID);
  expect(screen.queryByTestId('open-reversal-journal')).toBeNull();
});

test('with ledger.view the drawer offers the exact reversal journal and its link', async () => {
  signIn(['transaction.view', 'ledger.view']);
  const onOpenJournal = jest.fn();
  get.mockImplementation((url: string) =>
    Promise.resolve(
      url.includes('/transaction-history?') || url.endsWith('/transaction-history')
        ? { items: [{ ...original, reversed: true }], nextCursor: null }
        : {
            ...original,
            reversed: true,
            reversedAt: '2026-12-09T22:23:47Z',
            journals: [REVERSAL_ID],
            reversalJournalId: REVERSAL_ID,
          },
    ),
  );
  render(<TransactionHistoryScreen onOpenJournal={onOpenJournal} />);
  await waitFor(() => expect(screen.getByText('View details')).toBeTruthy());
  fireEvent.click(screen.getByText('View details'));

  await waitFor(() => expect(screen.getByTestId('reversal-panel')).toBeTruthy());
  const panel = screen.getByTestId('reversal-panel');
  // The exact compensating journal, named once, and a link that opens that journal.
  expect(panel.textContent).toContain(REVERSAL_ID);
  const open = screen.getByTestId('open-reversal-journal');
  fireEvent.click(open);
  expect(onOpenJournal).toHaveBeenCalledWith(REVERSAL_ID);
});
