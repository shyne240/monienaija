import { shortReference } from '../src/utils/short-reference';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { RewardProposalPanel } from '../src/screens/authenticated/RewardProposalPanel';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));

const id = '5b0b0d7e-1e1f-4f3c-9d55-2c1a9b7e4c10';
const appliedId = 'dd1c6e2a-7a4b-4d19-9c4e-6f7a2b9d0e11';
const ruleId = 'e4a807e5-298a-48af-90f0-a93e51c1a342';

const terms = {
  productCode: 'P2P_TRANSFER',
  currency: 'NGN',
  beneficiaryType: 'CUSTOMER',
  rewardType: 'CASHBACK',
  calculationModel: 'PERCENTAGE_MAX',
  calculationBasis: 'PRINCIPAL',
  flatRewardMinor: null,
  percentageBps: 50,
  minimumRewardMinor: null,
  maximumRewardMinor: '20000',
  customerKycLevel: 'LEVEL_2',
  campaignCode: null,
  effectiveFrom: '2026-12-04T18:02:00.000Z',
  effectiveTo: null,
  priority: 0,
  isActive: true,
};

const awaiting = {
  approvalId: id,
  actionType: 'REWARD_RULE_CREATE',
  lifecycle: 'APPROVED_NOT_APPLIED',
  status: 'APPROVED',
  change: 'CREATE',
  reason: 'Q4 customer cashback pilot',
  requestedAt: '2026-12-04T18:03:15.726Z',
  expiresAt: '2026-12-04T18:18:15.726Z',
  approvedAt: '2026-12-04T18:04:13.020Z',
  consumedAt: null,
  terms,
  savedRule: null,
  canApply: true,
  execution: {
    path: `/internal/reward-rules/changes/${id}/execute-create`,
    payload: { reason: 'Q4 customer cashback pilot', productCode: 'P2P_TRANSFER' },
  },
};

const applied = {
  ...awaiting,
  approvalId: appliedId,
  lifecycle: 'APPLIED',
  status: 'CONSUMED',
  consumedAt: '2026-12-04T18:09:00.000Z',
  canApply: false,
  execution: null,
  savedRule: { id: ruleId, version: 2 },
};

const principal = (roles: string[], scopes: string[]) =>
  useAuthStore.setState({
    isAuthenticated: true,
    isLoading: false,
    token: 'test-token',
    sessionId: 'session-1',
    principal: {
      type: 'OPERATOR',
      principalId: 'principal-preparer',
      sessionId: 'session-1',
      audience: 'workforce',
      roles,
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
    error: null,
  });

beforeEach(() => {
  jest.clearAllMocks();
});

it('keeps the maker receipt with a copyable reference and lists only their own proposals', async () => {
  principal(['FINANCE_PREPARER'], ['reward_rule.view', 'reward_rule.create']);
  (ApiClient.get as jest.Mock).mockResolvedValue({
    scope: 'own',
    generatedAt: '2026-12-04T18:10:00.000Z',
    items: [{ ...awaiting, canApply: false, execution: null }],
  });
  render(<RewardProposalPanel receipt={{ approvalId: id, status: 'REQUESTED' }} />);

  const receipt = await screen.findByText(
    "A finance controller has your request",
  );
  expect(receipt).toBeTruthy();
  expect(screen.getAllByText(shortReference(id)).length).toBeGreaterThan(0);
  expect(screen.getAllByRole('button', { name: "Copy request number" }).length).toBeGreaterThan(
    0,
  );
  // A preparer never sees the controller queue.
  expect(screen.queryByText('Reward approval queue')).toBeNull();
  // The receipt status line and the proposal badge agree once the ledger read returns.
  expect((await screen.findAllByText(/Approved, but not saved yet\. Put it into use to save it\./i)).length).toBeGreaterThanOrEqual(1);
  // The saved-rule row is absent until application.
  expect(screen.queryByText('Saved rule')).toBeNull();
});

it('reloads the maker list when a fresh receipt arrives, so the receipt never sits on "loading"', async () => {
  principal(['FINANCE_PREPARER'], ['reward_rule.view', 'reward_rule.create']);
  const get = ApiClient.get as jest.Mock;
  get.mockResolvedValue({ scope: 'own', generatedAt: '2026-12-04T18:10:00.000Z', items: [] });

  const { rerender } = render(<RewardProposalPanel />);
  expect(await screen.findByText(/No requests yet/)).toBeTruthy();

  // The drawer hands the panel the proposal it just created; the panel is already mounted.
  get.mockResolvedValue({
    scope: 'own',
    generatedAt: '2026-12-04T18:11:00.000Z',
    items: [
      {
        ...awaiting,
        lifecycle: 'AWAITING_APPROVAL',
        status: 'REQUESTED',
        canApply: false,
        execution: null,
      },
    ],
  });
  rerender(<RewardProposalPanel receipt={{ approvalId: id, status: 'REQUESTED' }} />);

  expect(
    await screen.findByText("A finance controller has your request"),
  ).toBeTruthy();
  const card = await screen.findByLabelText(/^Reward (proposal|request)/);
  expect(within(card).getByText('Waiting for approval')).toBeTruthy();
  // The receipt names the live status rather than falling back to the ledger-loading placeholder.
  expect(screen.queryByText(/Loading the status…/i)).toBeNull();
  expect(screen.queryByText(/No requests yet/)).toBeNull();
});

it('gives a controller one queue, one apply action, and reopens the exact saved rule afterwards', async () => {
  principal(
    ['FINANCE_CONTROLLER'],
    ['reward_rule.view', 'reward_rule.create', 'privileged:approve'],
  );
  const get = ApiClient.get as jest.Mock;
  const post = ApiClient.post as jest.Mock;

  get.mockImplementation(async (url: string) => {
    if (url.startsWith('/internal/reward-proposals?scope=own')) {
      return { scope: 'own', generatedAt: '2026-12-04T18:10:00.000Z', items: [] };
    }
    if (url.startsWith('/internal/reward-proposals?scope=queue')) {
      return {
        scope: 'queue',
        generatedAt: '2026-12-04T18:10:00.000Z',
        items: [awaiting],
      };
    }
    throw new Error(`unexpected ${url}`);
  });
  post.mockResolvedValue({ id: ruleId, version: 1 });

  const onApplied = jest.fn();
  render(<RewardProposalPanel onApplied={onApplied} />);
  const queue = await screen.findByText('Reward approval queue');
  expect(queue).toBeTruthy();
  // One statement that applying configures the rule and pays nothing, on the queue itself.
  expect(screen.getByText(/Requests waiting for a decision, and approved ones waiting to be put into use\. Neither step pays anyone\./i)).toBeTruthy();

  const apply = await screen.findByRole('button', { name: 'Put into use' });
  expect(screen.getAllByRole('button', { name: /Put into use/ })).toHaveLength(1);

  // After the POST, the list is refreshed and shows the applied proposal with the exact rule.
  get.mockImplementation(async (url: string) => {
    if (url.startsWith('/internal/reward-proposals?scope=own')) {
      return { scope: 'own', generatedAt: '2026-12-04T18:11:00.000Z', items: [] };
    }
    return {
      scope: 'queue',
      generatedAt: '2026-12-04T18:11:00.000Z',
      items: [applied],
    };
  });
  fireEvent.click(apply);

  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(post.mock.calls[0][0]).toBe(`/internal/reward-rules/changes/${id}/execute-create`);
  expect(post.mock.calls[0][1]).toEqual(awaiting.execution!.payload);
  const notice = await screen.findByText(
    /Reward rule v1 saved\. Nobody has been paid a reward yet\./i,
  );
  expect(notice).toBeTruthy();

  // The registry below the panel is told to reload, so "rule saved" and the registry agree.
  expect(onApplied).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText(/Recently completed/));
  const card = await screen.findByLabelText(`Reward request ${shortReference(appliedId)}`);
  expect(within(card).getByText(shortReference(ruleId))).toBeTruthy();
  expect(within(card).queryByText(ruleId)).toBeNull();
  expect(within(card).getByText(/v2/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Put into use' })).toBeNull();
});

it('says so when the API refuses proposal access instead of showing an empty success state', async () => {
  principal(['FINANCE_PREPARER'], ['reward_rule.view']);
  (ApiClient.get as jest.Mock).mockRejectedValue(
    Object.assign(new Error('forbidden'), { status: 403 }),
  );
  render(<RewardProposalPanel />);
  expect(await screen.findByRole('alert')).toHaveProperty(
    'textContent',
    expect.stringMatching(/Your role cannot/),
  );
});

it('P09 a failed queue read does not discard own proposals or claim an empty queue', async () => {
  principal(
    ['FINANCE_CONTROLLER'],
    ['reward_rule.view', 'reward_rule.create', 'privileged:approve'],
  );
  const get = ApiClient.get as jest.Mock;
  get.mockImplementation(async (url: string) => {
    if (url.startsWith('/internal/reward-proposals?scope=own')) {
      return {
        scope: 'own',
        generatedAt: '2026-12-04T18:10:00.000Z',
        items: [{ ...awaiting, canApply: false, execution: null }],
      };
    }
    throw Object.assign(new Error('queue boom'), { status: 500 });
  });
  render(<RewardProposalPanel />);
  expect(await screen.findByLabelText(/^Reward (proposal|request)/)).toBeTruthy();
  expect(await screen.findByText(/reward approval queue could not be loaded/i)).toBeTruthy();
  expect(
    screen.queryByText(/No Changes waiting for approval are awaiting a decision or an application/i),
  ).toBeNull();
  get.mockImplementation(async (url: string) => ({
    scope: url.includes('scope=queue') ? 'queue' : 'own',
    generatedAt: '2026-12-04T18:11:00.000Z',
    items: [],
  }));
  fireEvent.click(screen.getByRole('button', { name: 'Reload reward approval queue' }));
  expect(
    await screen.findByText(/Changes waiting for approval/i),
  ).toBeTruthy();
});

it('P09 a receipt absent from the loaded list does not sit on loading forever', async () => {
  principal(['FINANCE_PREPARER'], ['reward_rule.view', 'reward_rule.create']);
  (ApiClient.get as jest.Mock).mockResolvedValue({
    scope: 'own',
    generatedAt: '2026-12-04T18:10:00.000Z',
    items: [],
  });
  render(<RewardProposalPanel receipt={{ approvalId: id, status: 'REQUESTED' }} />);
  expect(await screen.findByText(/This is not in your latest list\. Press Refresh\./i)).toBeTruthy();
  expect(screen.queryByText(/Loading the status…/i)).toBeNull();
});
