import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApprovalsScreen } from '../src/screens/authenticated/ApprovalsScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

/**
 * The fee case from the walkthrough, at the screen level.
 *
 * The receipt and the evaluation inbox live in two sibling components on the same page. Apply
 * re-read the commercial inbox but not the evaluation inbox, so after a successful Apply the
 * operator saw "Create fee rule · Applied" directly above "Awaiting decision (1)" for the same
 * proposal, and only a manual "Refresh from server" reconciled them.
 *
 * These tests drive the real ApprovalsScreen against a service stub whose state changes when the
 * execution endpoint is called — i.e. the same way the real API behaves. Nothing is clicked twice
 * and no refresh button is pressed.
 */

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));

const APPROVER = 'checker-1';
const PROPOSAL_ID = 'aa110000-0000-4000-9000-000000000010';
const RULE_ID = 'bb220000-0000-4000-9000-000000000001';

function countRefreshes(calls: string[]) {
  // The manual refresh button and the automatic re-read both call the same list endpoint, so the
  // assertion is on how many times the screen asked for the list, not on which control caused it.
  // The default "open" lens sends no status parameter (the list endpoint takes one status only),
  // so this matches the bare endpoint as well as a query string.
  return calls.filter((url) => url.startsWith('/internal/a2/workforce/approvals')).length;
}

// The deadline is generated from the clock: a fixed date silently becomes past and the
// card would (correctly) stop offering Approve.
function record(status: string) {
  return {
    id: PROPOSAL_ID,
    actionType: 'FEE_RULE_CREATE',
    resourceType: 'FEE_RULE',
    resourceId: null,
    requesterPrincipalId: 'maker-1',
    approvedBy: APPROVER,
    approvalScope: 'GLOBAL',
    policy: { requestDetails: { product: 'CUSTOMER_FUNDING', currency: 'NGN' } },
    status,
    requestedAt: '2026-12-06T08:00:00.000Z',
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    approvedAt: '2026-12-06T08:10:00.000Z',
    rejectedAt: null,
    consumedAt: status === 'CONSUMED' ? '2026-12-06T08:20:00.000Z' : null,
    version: 2,
  };
}

let serverStatus = 'APPROVED';

beforeEach(() => {
  jest.resetAllMocks();
  serverStatus = 'APPROVED';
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

function mockService(calls: string[]) {
  (ApiClient.get as jest.Mock).mockImplementation(async (url: string) => {
    calls.push(url);
    if (url.startsWith('/internal/a2/workforce/approvals')) {
      // Return the record with whatever status the server currently holds. The evaluation inbox
      // groups it client-side from that status, which is what the counters are derived from.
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
    calls.push(url);
    if (url.includes('/execute-create')) {
      // Executing consumes the approval, exactly as the service does.
      serverStatus = 'CONSUMED';
      return { id: RULE_ID, version: 1 };
    }
    return {};
  });
}

test('a successful Apply shows the saved rule and stops offering either action, with no manual refresh', async () => {
  const calls: string[] = [];
  mockService(calls);
  render(<ApprovalsScreen />);

  // Before: the proposal is approved and waiting to be applied, on the same card.
  const apply = await screen.findByRole('button', { name: 'Apply approved fee' });
  await waitFor(() => expect((apply as HTMLButtonElement).disabled).toBe(false));
  const listReadsBeforeApply = countRefreshes(calls);

  fireEvent.click(apply);

  // The receipt is on screen, naming the saved rule this Apply actually created...
  expect(await screen.findByText(/rule v1/i)).toBeTruthy();
  expect(screen.getByRole('link', { name: /Open saved fee rule/i }).getAttribute('href')).toContain(
    RULE_ID,
  );

  // ...and the proposal has left the open queue by itself: an applied rule is no longer open work,
  // so nothing here still offers Approve or Apply for it.
  await waitFor(() =>
    expect(screen.queryByTestId('commercial-proposal-card')).toBeNull(),
  );

  // ...and the inbox re-read itself rather than waiting for the operator to press Refresh.
  expect(countRefreshes(calls)).toBeGreaterThan(listReadsBeforeApply);
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Apply approved fee' })).toBeNull();
  expect(screen.queryByText(/No decision possible/i)).toBeNull();
});

test('a refused Apply leaves the proposal exactly where it was', async () => {
  const calls: string[] = [];
  mockService(calls);
  // The execution endpoint returns a body that does not identify a saved rule, so this Apply is
  // refused: the server did NOT consume the approval.
  (ApiClient.post as jest.Mock).mockImplementation(async (url: string) => {
    calls.push(url);
    return url.includes('/execute-create') ? { id: 'not-a-rule-id' } : {};
  });
  render(<ApprovalsScreen />);

  const apply = await screen.findByRole('button', { name: 'Apply approved fee' });
  await waitFor(() => expect((apply as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(apply);

  expect(await screen.findByText(/Apply response did not identify the saved rule/i)).toBeTruthy();
  // Still approved-not-applied, because that is the truth: nothing was written. The Apply control
  // is still there, so a refusal does not strand the proposal.
  expect(
    screen.getByTestId('commercial-proposal-card').getAttribute('data-proposal-state'),
  ).toBe('awaiting_apply');
  expect(screen.getByRole('button', { name: 'Apply approved fee' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /Open saved fee rule/i })).toBeNull();
  expect(serverStatus).toBe('APPROVED');
});
