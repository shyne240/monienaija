import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TransactionHistoryScreen } from '../src/screens/authenticated/TransactionHistoryScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

// Regression for the F02 click path: the rendered "View details" control is an anchor, not a
// button. Clicking it must set the hash, trigger exactly one read of the scoped detail, and render
// the drawer. Closing returns to the list, and reopening repeats the same read.

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), getFile: jest.fn() },
  ApiError: class ApiError extends Error {},
}));

const get = ApiClient.get as jest.Mock;
const agentFunding = {
  id: '3b2336b3-9b4e-4395-b39a-a779cf26df90',
  reference: 'FUND-synthetic-1',
  type: 'AGENT_FUNDING',
  status: 'EXECUTED',
  createdAt: '2026-12-14T17:53:33Z',
  completedAt: '2026-12-14T17:53:41Z',
  amountMinor: '500000',
  feeMinor: null,
  currency: 'NGN',
  agentId: '4461abe3-ae8c-401d-a70f-549e91a4fa5c',
  journals: [],
};

beforeEach(() => {
  window.location.hash = '';
  get.mockReset();
  get.mockImplementation((url: string) =>
    Promise.resolve(
      url.includes(`/AGENT_FUNDING/${agentFunding.id}`)
        ? agentFunding
        : { items: [agentFunding], nextCursor: null },
    ),
  );
  useAuthStore.setState({
    sessionId: 'synthetic',
    principal: {
      type: 'OPERATOR',
      principalId: 'synthetic-auditor',
      sessionId: 'synthetic',
      audience: 'workforce-admin',
      roles: ['FINANCE_AUDITOR'],
      scopes: ['transaction.view', 'ledger.view'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
});

const detailCalls = () =>
  get.mock.calls.filter(([url]) => String(url).includes(`/AGENT_FUNDING/${agentFunding.id}`))
    .length;

test('View details is a link that opens the drawer through one scoped detail read', async () => {
  render(<TransactionHistoryScreen />);
  const link = await screen.findByRole('link', { name: 'View details' });
  expect(link.getAttribute('href')).toBe(`#transaction-history/AGENT_FUNDING/${agentFunding.id}`);

  fireEvent.click(link);
  // Fragment navigation from an anchor is applied asynchronously, as in a browser.
  await waitFor(() =>
    expect(window.location.hash).toBe(`#transaction-history/AGENT_FUNDING/${agentFunding.id}`),
  );

  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByRole('heading', { name: agentFunding.reference });
  expect(detailCalls()).toBe(1);
});

test('closing the drawer returns to the list and reopening repeats the same scoped read', async () => {
  render(<TransactionHistoryScreen />);
  fireEvent.click(await screen.findByRole('link', { name: 'View details' }));
  await screen.findByRole('dialog');

  // Returning to the list is a hash change back to the empty route.
  window.location.hash = '';
  await waitFor(() => expect(screen.queryByRole('heading', { name: agentFunding.reference })).toBeNull());

  fireEvent.click(screen.getByRole('link', { name: 'View details' }));
  await within(await screen.findByRole('dialog')).findByRole('heading', {
    name: agentFunding.reference,
  });
  expect(detailCalls()).toBe(2);
});
