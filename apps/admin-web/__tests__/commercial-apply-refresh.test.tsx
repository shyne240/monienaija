import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  CommercialApprovalInbox,
  type PrivilegedApprovalItem,
} from '../src/components/CommercialApprovalInbox';
import { ApiClient } from '../src/services/api-client';

/**
 * After Apply succeeds the record is CONSUMED on the server, so the evaluation inbox (a sibling
 * component) is stale until something tells it to re-read. These tests pin the contract:
 *
 *   1. A confirmed Apply notifies the parent exactly once, for every rule type that shares the
 *      execution path (fee, commission, reward) — not just the one that was reported.
 *   2. A refused Apply notifies nobody: a proposal the server did NOT consume must never be
 *      shown as decided.
 *   3. The receipt survives the re-read, so the operator keeps the saved-rule link.
 *   4. Execution authority is unchanged: a non-approver without privileged:execute cannot apply.
 */

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));

const APPROVER = 'checker-1';
const MAKER = 'maker-1';
const PROPOSAL_ID = 'aa110000-0000-4000-9000-000000000010';
const RULE_ID = 'bb220000-0000-4000-9000-000000000001';

function proposal(actionType: string, overrides: Record<string, unknown> = {}) {
  return {
    id: PROPOSAL_ID,
    actionType,
    resourceType: 'FEE_RULE',
    resourceId: null,
    requesterPrincipalId: MAKER,
    approvedBy: APPROVER,
    approvalScope: 'GLOBAL',
    policy: { requestDetails: { product: 'CUSTOMER_FUNDING', currency: 'NGN' } },
    status: 'APPROVED',
    requestedAt: '2026-12-06T08:00:00.000Z',
    expiresAt: '2026-12-07T08:00:00.000Z',
    approvedAt: '2026-12-06T08:10:00.000Z',
    rejectedAt: null,
    consumedAt: null,
    version: 2,
    ...overrides,
  } as unknown as PrivilegedApprovalItem;
}

/**
 * The status filter is server-side, so the component renders whatever the service returns for the
 * asked-for status. The mock returns the fixture for any status, which keeps these tests on the
 * callback wiring rather than on filter plumbing that has its own coverage.
 */
function mockInbox(items: PrivilegedApprovalItem[], presentationDelayMs = 0) {
  (ApiClient.get as jest.Mock).mockImplementation(async (url: string) => {
    if (url.startsWith('/internal/a2/workforce/approvals')) {
      return { items, total: items.length };
    }
    // Fee/commission create cards gate their Apply button on this read-only presentation.
    const presentation = /\/changes\/([^/]+)\/presentation$/.exec(url);
    if (presentation) {
      if (presentationDelayMs)
        await new Promise((resolve) => setTimeout(resolve, presentationDelayMs));
      const item = items.find((i) => i.id === presentation[1]);
      return {
        approvalId: item?.id,
        version: item?.version,
        names: { product: 'Customer Funding', currency: 'NGN' },
        result: item?.status === 'CONSUMED' ? 'AVAILABLE' : 'NOT_APPLIED',
      };
    }
    return { items: [], total: 0 };
  });
}

beforeEach(() => {
  jest.resetAllMocks();
});

it.each([
  ['FEE_RULE_CREATE', 'Apply approved fee', /Open saved fee rule/i],
  ['COMMISSION_RULE_CREATE', 'Apply approved commission', /Open saved commission rule/i],
])(
  'a confirmed %s notifies the evaluation inbox once and keeps its receipt',
  async (actionType, buttonName, linkName) => {
    mockInbox([proposal(actionType)]);
    (ApiClient.post as jest.Mock).mockResolvedValue({ id: RULE_ID, version: 1 });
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

    const apply = await screen.findByRole('button', { name: buttonName });
    await waitFor(() => expect((apply as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(apply);

    await waitFor(() => expect(onDecided).toHaveBeenCalledTimes(1));
    // The receipt is still on screen: the re-read must not trade away the saved-rule link.
    expect(await screen.findByText(/rule v1/)).toBeTruthy();
    expect(screen.getByRole('link', { name: linkName }).getAttribute('href')).toContain(RULE_ID);
  },
);

it('a confirmed REWARD_RULE_CREATE notifies the evaluation inbox once', async () => {
  // Rewards share the execution path but render no readback receipt, only the saved notice —
  // which is exactly the asymmetry the walkthrough recorded, not something this fix changes.
  mockInbox([proposal('REWARD_RULE_CREATE')]);
  (ApiClient.post as jest.Mock).mockResolvedValue({ id: RULE_ID, version: 1 });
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

  const apply = await screen.findByRole('button', { name: 'Execute approved change' });
  await waitFor(() => expect((apply as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(apply);

  await waitFor(() => expect(onDecided).toHaveBeenCalledTimes(1));
  expect(await screen.findByText(/executed and consumed/i)).toBeTruthy();
});

it('a refused Apply notifies nobody, because the proposal was not consumed', async () => {
  mockInbox([proposal('FEE_RULE_CREATE')]);
  // Apply returns a body that does not identify a saved rule, so the receipt is refused.
  (ApiClient.post as jest.Mock).mockResolvedValue({ id: 'not-a-rule-id' });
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

it.each([0, 50])(
  'keeps the applied/approved distinction with a %i ms presentation read: approval notifies, but it does not claim application',
  async (presentationDelayMs) => {
    mockInbox(
      [proposal('FEE_RULE_CREATE', { status: 'REQUESTED', approvedBy: null })],
      presentationDelayMs,
    );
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
        scopes={['privileged:execute']}
        onDecided={onDecided}
      />,
    );

    // The card exists before its separate fee-presentation read has completed. Wait for the
    // guarded decision control to be actionable; clicking a disabled button is intentionally inert.
    const approve = await screen.findByRole('button', { name: 'Approve' });
    await waitFor(() => expect((approve as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(approve);
    await waitFor(() => expect(ApiClient.post).toHaveBeenCalledTimes(1));

    // Since #92 an approval does notify, so the evaluation inbox can move the proposal out of
    // "Awaiting decision". Approving is still not applying: no receipt is produced, and the card
    // states the remaining step rather than claiming the rule was saved.
    await screen.findByText(/Approved — not applied\. Choose Apply approved fee/i);
    expect(onDecided).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('region', { name: 'Applied fee receipt' })).toBeNull();
    expect(screen.queryByText(/Applied · rule v/)).toBeNull();
  },
);

it('a reward approval lands on the approved-not-applied view so its execute control is reachable', async () => {
  // Regression: the reward branch used to fall through to the generic notice, leaving the status
  // filter on REQUESTED. The approved card then vanished from the list and Apply could not be
  // reached at all without the operator changing the filter by hand.
  mockInbox([proposal('REWARD_RULE_CREATE', { status: 'REQUESTED', approvedBy: null })]);
  (ApiClient.post as jest.Mock).mockResolvedValue({
    approved: true,
    reason: 'APPROVED',
    approval: { id: PROPOSAL_ID, status: 'APPROVED' },
  });
  const listUrls: string[] = [];
  const reward = proposal('REWARD_RULE_CREATE', { status: 'REQUESTED', approvedBy: null });
  (ApiClient.get as jest.Mock).mockImplementation(async (url: string) => {
    listUrls.push(url);
    return { items: [reward], total: 1 };
  });

  render(
    <CommercialApprovalInbox
      canApprove
      canWrite
      currentPrincipalId={APPROVER}
      scopes={['privileged:execute']}
    />,
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));

  await screen.findByText(/Approved — not applied\. Choose Execute approved change/i);
  // The re-read must have been requested against the approved view, not the stale pending one.
  await waitFor(() => expect(listUrls.some((u) => /[?&]status=APPROVED/.test(u))).toBe(true));
});

it('does not let a principal without execution authority apply', async () => {
  mockInbox([proposal('FEE_RULE_CREATE')]);
  const onDecided = jest.fn();

  render(
    <CommercialApprovalInbox
      canApprove
      canWrite
      currentPrincipalId="someone-else"
      scopes={['fee_rule.create']}
      onDecided={onDecided}
    />,
  );

  const apply = await screen.findByRole('button', { name: 'Apply approved fee' });
  expect((apply as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(apply);
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect(onDecided).not.toHaveBeenCalled();
});
