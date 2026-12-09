import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApprovalsScreen } from '../src/screens/authenticated/ApprovalsScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

/**
 * Issue #92 at the screen level.
 *
 * The commercial card and the evaluation inbox are siblings on the Approvals page. Approving in
 * the card changed the record's status on the server, but the card never told the page, so the
 * evaluation inbox kept counting the proposal under "Awaiting decision" while the card said
 * "Approved — not applied".
 *
 * This drives the real screen against a service stub whose state changes when a decision is
 * recorded, and asserts the counters and the grouping settle without a manual refresh.
 */

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));

const APPROVER = 'checker-1';
const PROPOSAL_ID = 'cc330000-0000-4000-9000-000000000010';
const RULE_ID = 'dd440000-0000-4000-9000-000000000001';

// The deadline is generated from the clock: a fixed date silently becomes past and the
// card would (correctly) stop offering Approve.
function record(status: string) {
  return {
    id: PROPOSAL_ID,
    actionType: 'FEE_RULE_CREATE',
    resourceType: 'FEE_RULE',
    resourceId: null,
    requesterPrincipalId: 'maker-1',
    approvedBy: status === 'REQUESTED' ? null : APPROVER,
    approvalScope: 'GLOBAL',
    policy: { requestDetails: { product: 'CUSTOMER_FUNDING', currency: 'NGN' } },
    status,
    requestedAt: '2026-12-06T08:00:00.000Z',
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    approvedAt: status === 'REQUESTED' ? null : '2026-12-06T08:10:00.000Z',
    rejectedAt: null,
    consumedAt: status === 'CONSUMED' ? '2026-12-06T08:20:00.000Z' : null,
    version: 2,
  };
}

let serverStatus = 'REQUESTED';

beforeEach(() => {
  jest.resetAllMocks();
  serverStatus = 'REQUESTED';
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: APPROVER,
      sessionId: APPROVER,
      audience: 'workforce-admin',
      roles: ['FINANCE_CONTROLLER'],
      scopes: ['privileged:approve', 'privileged:execute', 'fee_rule.create'],
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
});

function mockService() {
  (ApiClient.get as jest.Mock).mockImplementation(async (url: string) => {
    if (url.startsWith('/internal/a2/workforce/approvals')) {
      return { items: [record(serverStatus)], total: 1 };
    }
    const presentation = /\/changes\/([^/]+)\/presentation$/.exec(url);
    if (presentation)
      return {
        approvalId: presentation[1],
        version: 2,
        names: { product: 'Customer Funding', currency: 'NGN' },
        result: serverStatus === 'CONSUMED' ? 'AVAILABLE' : 'NOT_APPLIED',
        ruleId: serverStatus === 'CONSUMED' ? RULE_ID : undefined,
      };
    return { items: [], total: 0 };
  });
  (ApiClient.post as jest.Mock).mockImplementation(async (url: string) => {
    if (/\/approve$/.test(url)) {
      serverStatus = 'APPROVED';
      return { approved: true, reason: 'APPROVED', approval: record('APPROVED') };
    }
    if (/\/execute-create$/.test(url)) {
      serverStatus = 'CONSUMED';
      return { id: RULE_ID, version: 1 };
    }
    return {};
  });
}

test('approving in the queue moves the card to approved-not-applied with no manual refresh', async () => {
  mockService();
  render(<ApprovalsScreen />);

  const approve = await screen.findByRole('button', { name: 'Approve' });
  await waitFor(() => expect((approve as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(approve);

  // The same card states the new truth, and offers the separate Apply step...
  const card = await screen.findByTestId('commercial-proposal-card');
  await waitFor(() =>
    expect(card.getAttribute('data-proposal-state')).toBe('awaiting_apply'),
  );
  expect(await screen.findByRole('button', { name: 'Apply approved fee' })).toBeTruthy();

  // ...and nothing else on the page still claims the proposal is awaiting a decision. The
  // evaluation inbox used to keep counting it there until a manual refresh (#92); a commercial
  // proposal now has exactly one decision surface, so there is nothing left to disagree with.
  expect(screen.queryByRole('button', { name: /Awaiting decision \(1\)/i })).toBeNull();
  expect(screen.queryByText(/No decision possible/i)).toBeNull();
});

test('the approved proposal stays available for Apply, and only application files it as live', async () => {
  mockService();
  render(<ApprovalsScreen />);

  const approve = await screen.findByRole('button', { name: 'Approve' });
  await waitFor(() => expect((approve as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(approve);
  const apply = await screen.findByRole('button', { name: 'Apply approved fee' });
  await waitFor(() => expect((apply as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(apply);

  // Applied is terminal for this proposal: the card says the rule is live and stops offering
  // either action, so the same proposal can never be approved or applied twice from one card.
  // Re-query inside waitFor: the card element is replaced when its state changes, so holding the
  // node from before the request would assert on a detached copy.
  await waitFor(() =>
    expect(
      screen.getByTestId('commercial-proposal-card').getAttribute('data-proposal-state'),
    ).toBe('applied'),
  );
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Apply approved fee' })).toBeNull();
  expect(await screen.findByText(/rule v1/i)).toBeTruthy();
});

test('a refused approval leaves the proposal and the counts unchanged', async () => {
  mockService();
  (ApiClient.post as jest.Mock).mockImplementation(async (url: string) => {
    if (/\/approve$/.test(url)) {
      // Refused: nothing recorded, the record is still REQUESTED.
      return { approved: false, reason: 'SELF_APPROVAL_FORBIDDEN', approval: record('REQUESTED') };
    }
    return {};
  });
  render(<ApprovalsScreen />);

  const approve = await screen.findByRole('button', { name: 'Approve' });
  await waitFor(() => expect((approve as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(approve);

  expect(await screen.findByText(/Decision not confirmed: SELF_APPROVAL_FORBIDDEN/i)).toBeTruthy();
  // The record did not move: still awaiting a checker, no Apply offered, no rule created.
  const card = await screen.findByTestId('commercial-proposal-card');
  expect(card.getAttribute('data-proposal-state')).toBe('awaiting_checker');
  expect(screen.queryByRole('button', { name: 'Apply approved fee' })).toBeNull();
  expect(serverStatus).toBe('REQUESTED');
});
