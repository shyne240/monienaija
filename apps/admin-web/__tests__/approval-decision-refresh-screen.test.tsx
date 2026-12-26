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
 * "Approved, not in use yet".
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
    expiresAt: '2026-12-07T08:00:00.000Z',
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

test('approving moves the proposal out of "Awaiting decision" with no manual refresh', async () => {
  mockService();
  render(<ApprovalsScreen />);

  // Before: the proposal is waiting for a decision.
  await waitFor(() => {
    expect(screen.getByRole('button', { name: /Awaiting decision \(1\)/i })).toBeTruthy();
  });

  const approve = await waitFor(() => {
    const inCard = screen
      .getAllByRole('button', { name: 'Approve' })
      .find((button) => button.closest('[data-approval-id]'));
    if (!inCard) throw new Error('The request is not listed yet');
    return inCard;
  });
  await waitFor(() => expect((approve as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(approve);

  // The card switches to approved-not-applied...
  expect(
    await screen.findByText(/Approved, but not in use yet\. Press Put into use/i),
  ).toBeTruthy();

  // ...and the counters follow on their own, no refresh control touched.
  await waitFor(() => {
    expect(screen.getByRole('button', { name: /Awaiting decision \(0\)/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Approved, not in use yet \(1\)/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Decided or closed \(0\)/i })).toBeTruthy();
  });

  // Approved is still not applied, and the proposal is not claimed as decided.
  fireEvent.click(screen.getByRole('button', { name: /Decided or closed \(0\)/i }));
  expect(await screen.findByText(/No approvals in "Decided or closed"/i)).toBeTruthy();
});

test('the approved proposal stays available for Apply, and only application files it as decided', async () => {
  mockService();
  render(<ApprovalsScreen />);

  const approve = await waitFor(() => {
    const inCard = screen
      .getAllByRole('button', { name: 'Approve' })
      .find((button) => button.closest('[data-approval-id]'));
    if (!inCard) throw new Error('The request is not listed yet');
    return inCard;
  });
  await waitFor(() => expect((approve as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(approve);
  await screen.findByText(/Approved, but not in use yet/i);

  const apply = await screen.findByRole('button', { name: 'Put into use' });
  await waitFor(() => expect((apply as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(apply);

  expect(await screen.findByText(/In use · version 1/)).toBeTruthy();
  await waitFor(() => {
    expect(screen.getByRole('button', { name: /Decided or closed \(1\)/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Approved, not in use yet \(0\)/i })).toBeTruthy();
  });

  fireEvent.click(screen.getByRole('button', { name: /Decided or closed \(1\)/i }));
  const decided = await screen.findByRole('list', { name: 'Visible approvals' });
  expect(within(decided).getByTestId(`approval-row-${PROPOSAL_ID}`)).toBeTruthy();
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

  const approve = await waitFor(() => {
    const inCard = screen
      .getAllByRole('button', { name: 'Approve' })
      .find((button) => button.closest('[data-approval-id]'));
    if (!inCard) throw new Error('The request is not listed yet');
    return inCard;
  });
  await waitFor(() => expect((approve as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(approve);

  expect(await screen.findByText(/Decision not confirmed: SELF_APPROVAL_FORBIDDEN/i)).toBeTruthy();
  // Counts stay exactly where they were: the proposal is still awaiting a decision.
  expect(screen.getByRole('button', { name: /Awaiting decision \(1\)/i })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Approved, not in use yet \(0\)/i })).toBeTruthy();
  expect(screen.getByRole('button', { name: /Decided or closed \(0\)/i })).toBeTruthy();
});
