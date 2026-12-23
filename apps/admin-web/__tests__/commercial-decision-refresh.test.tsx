import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  CommercialApprovalInbox,
  type PrivilegedApprovalItem,
} from '../src/components/CommercialApprovalInbox';
import { ApiClient } from '../src/services/api-client';

/**
 * Issue #92: deciding a proposal in this card changes its status on the server, but the
 * evaluation inbox is a sibling component and was never told to re-read. The operator saw the card
 * say "Approved — not applied" while the counters beside it still said "Awaiting decision (1)".
 *
 * These tests pin the contract for the DECISION path, complementing
 * commercial-apply-refresh.test.tsx which covers the APPLY path:
 *
 *   1. A confirmed approval notifies the parent so the evaluation inbox re-reads.
 *   2. A confirmed rejection notifies too — the record moves to a decided state either way.
 *   3. A refused decision notifies nobody: a decision the server did not record must not be
 *      shown as if it had been.
 *   4. The parent is notified for fee, commission and reward alike, since all three share the card.
 */

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));

const APPROVER = 'checker-1';
const MAKER = 'maker-1';
const PROPOSAL_ID = 'cc330000-0000-4000-9000-000000000010';

function proposal(actionType: string, overrides: Record<string, unknown> = {}) {
  return {
    id: PROPOSAL_ID,
    actionType,
    resourceType: 'FEE_RULE',
    resourceId: null,
    requesterPrincipalId: MAKER,
    approvedBy: null,
    approvalScope: 'GLOBAL',
    policy: { requestDetails: { product: 'CUSTOMER_FUNDING', currency: 'NGN' } },
    status: 'REQUESTED',
    requestedAt: '2026-12-06T08:00:00.000Z',
    expiresAt: '2026-12-07T08:00:00.000Z',
    approvedAt: null,
    rejectedAt: null,
    consumedAt: null,
    version: 2,
    ...overrides,
  } as unknown as PrivilegedApprovalItem;
}

function mockInbox(items: PrivilegedApprovalItem[]) {
  (ApiClient.get as jest.Mock).mockImplementation(async (url: string) => {
    if (url.startsWith('/internal/a2/workforce/approvals')) return { items, total: items.length };
    const presentation = /\/changes\/([^/]+)\/presentation$/.exec(url);
    if (presentation)
      return {
        approvalId: presentation[1],
        version: 2,
        names: { product: 'Customer Funding', currency: 'NGN' },
        result: 'NOT_APPLIED',
      };
    return { items: [], total: 0 };
  });
}

beforeEach(() => {
  jest.resetAllMocks();
});

it.each([
  ['FEE_RULE_CREATE', /Approved — not applied\. Choose Apply approved fee/i],
  ['COMMISSION_RULE_CREATE', /Approved — not applied\. Choose Apply approved commission/i],
  ['REWARD_RULE_CREATE', /Approved — not applied\. Choose Execute approved change/i],
])(
  'a confirmed approval of %s tells the evaluation inbox to re-read',
  async (actionType, notice) => {
    mockInbox([proposal(actionType)]);
    (ApiClient.post as jest.Mock).mockResolvedValue({
      approved: true,
      reason: 'APPROVED',
      approval: { id: PROPOSAL_ID, status: 'APPROVED' },
    });
    const onDecided = jest.fn();

    render(
      <CommercialApprovalInbox
        canApprove
        canWrite
        currentPrincipalId={APPROVER}
        scopes={['privileged:approve']}
        onDecided={onDecided}
      />,
    );

    const approve = await screen.findByRole('button', { name: 'Approve' });
    await waitFor(() => expect((approve as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(approve);

    await screen.findByText(notice);
    await waitFor(() => expect(onDecided).toHaveBeenCalledTimes(1));
  },
);

it('a confirmed rejection also tells the evaluation inbox to re-read', async () => {
  mockInbox([proposal('FEE_RULE_CREATE')]);
  (ApiClient.post as jest.Mock).mockResolvedValue({
    approved: false,
    reason: 'REJECTED',
    approval: { id: PROPOSAL_ID, status: 'REJECTED' },
  });
  const onDecided = jest.fn();

  render(
    <CommercialApprovalInbox
      canApprove
      canWrite
      currentPrincipalId={APPROVER}
      scopes={['privileged:approve']}
      onDecided={onDecided}
    />,
  );

  const reject = await screen.findByRole('button', { name: 'Reject' });
  await waitFor(() => expect((reject as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(reject);

  await waitFor(() => expect(onDecided).toHaveBeenCalledTimes(1));
});

it('a refused approval tells nobody, because nothing was recorded', async () => {
  mockInbox([proposal('FEE_RULE_CREATE')]);
  // A refused decision: not approved, and the record is still REQUESTED.
  (ApiClient.post as jest.Mock).mockResolvedValue({
    approved: false,
    reason: 'SELF_APPROVAL_FORBIDDEN',
    approval: { id: PROPOSAL_ID, status: 'REQUESTED' },
  });
  const onDecided = jest.fn();

  render(
    <CommercialApprovalInbox
      canApprove
      canWrite
      currentPrincipalId={APPROVER}
      scopes={['privileged:approve']}
      onDecided={onDecided}
    />,
  );

  const refused = await screen.findByRole('button', { name: 'Approve' });
  await waitFor(() => expect((refused as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(refused);

  await screen.findByText(/Decision not confirmed: SELF_APPROVAL_FORBIDDEN/i);
  expect(onDecided).not.toHaveBeenCalled();
});

it('executing an approved proposal still notifies, and still only after confirmation', async () => {
  // Guards the #90 behaviour against this change: Apply keeps its own confirmation gate.
  mockInbox([proposal('FEE_RULE_CREATE', { status: 'APPROVED', approvedBy: APPROVER })]);
  (ApiClient.post as jest.Mock).mockResolvedValue({ id: 'not-a-saved-rule' });
  const onDecided = jest.fn();

  render(
    <CommercialApprovalInbox
      canApprove
      canWrite
      currentPrincipalId={APPROVER}
      scopes={['privileged:execute']}
      onDecided={onDecided}
    />,
  );

  const apply = await screen.findByRole('button', { name: 'Apply approved fee' });
  await waitFor(() => expect((apply as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(apply);

  await screen.findByText(/Apply response did not identify the saved rule/i);
  expect(onDecided).not.toHaveBeenCalled();
});

it('P05 a failed inbox read is an error with retry, never an empty inbox or a zero count', async () => {
  (ApiClient.get as jest.Mock).mockRejectedValue(new Error('Inbox down'));
  render(
    <CommercialApprovalInbox
      canApprove
      canWrite
      currentPrincipalId={APPROVER}
      scopes={['privileged:approve']}
    />,
  );
  expect(await screen.findByText('Commercial approval proposals could not be loaded')).toBeTruthy();
  expect(screen.getByText(/matching count unavailable/)).toBeTruthy();
  expect(screen.queryByText('No matching approval proposals in your authorized scope.')).toBeNull();
  expect(screen.queryByText(/\(0 matching\)/)).toBeNull();
  mockInbox([]);
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(
    await screen.findByText('No matching approval proposals in your authorized scope.'),
  ).toBeTruthy();
});

it('P05 a malformed inbox response is not verified as empty', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValue({ items: [] });
  render(
    <CommercialApprovalInbox
      canApprove
      canWrite
      currentPrincipalId={APPROVER}
      scopes={['privileged:approve']}
    />,
  );
  expect(
    await screen.findByText(/Commercial approval proposals could not be verified/),
  ).toBeTruthy();
  expect(screen.queryByText('No matching approval proposals in your authorized scope.')).toBeNull();
});
