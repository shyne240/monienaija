import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { ApiClient } from '../src/services/api-client';
import { CommercialApplyPanel } from '../src/screens/authenticated/CommercialApplyPanel';

jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn(), post: jest.fn() } }));

const feeApproval = (overrides: Record<string, unknown> = {}) => ({
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  actionType: 'FEE_RULE_MODIFY',
  resourceType: 'FEE_RULE',
  resourceId: 'fee-rule-demo',
  requesterPrincipalId: 'p-requester',
  approvedBy: 'p-checker',
  approvalScope: 'SCOPE',
  policy: {
    requestDetails: {
      flatFeeMinor: 2500,
      percentageBps: 50,
      effectiveFrom: '2026-12-14T08:00:00.000Z',
    },
  },
  status: 'APPROVED',
  requestedAt: '2026-12-13T10:00:00.000Z',
  expiresAt: '2026-12-20T10:00:00.000Z',
  approvedAt: '2026-12-13T11:00:00.000Z',
  rejectedAt: null,
  consumedAt: null,
  version: 1,
  ...overrides,
});

const nonCommercial = {
  ...feeApproval(),
  id: 'x-9',
  actionType: 'USER_ROLE_CHANGE',
  resourceType: 'ROLE',
};

beforeEach(() => {
  jest.clearAllMocks();
});

test('lists only approved commercial changes and shows the approved apply layout', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValueOnce({ items: [feeApproval(), nonCommercial] });
  render(
    <CommercialApplyPanel
      scopes={['fee_rule.modify']}
      readOnly={false}
      currentPrincipalId="p-checker"
    />,
  );
  expect(await screen.findByText('Approved change')).toBeTruthy();
  expect(screen.queryByText('USER_ROLE_CHANGE')).toBeNull();
  expect(screen.getByText('Version conflict stops application')).toBeTruthy();
  expect(screen.getByText('Approved, not applied')).toBeTruthy();
  expect(screen.getByText(/flat 2500 minor; rate 0.5%/)).toBeTruthy();
  expect(ApiClient.get).toHaveBeenCalledWith('/internal/a2/workforce/approvals?status=APPROVED');
});

test('the requester never sees Apply, even holding the function', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValueOnce({ items: [feeApproval()] });
  render(
    <CommercialApplyPanel
      scopes={['fee_rule.modify']}
      readOnly={false}
      currentPrincipalId="p-requester"
    />,
  );
  const btn = await screen.findByRole('button', { name: 'Apply approved change' });
  expect((btn as HTMLButtonElement).disabled).toBe(true);
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('Apply is withheld without the required function and never calls the server', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValueOnce({ items: [feeApproval()] });
  render(
    <CommercialApplyPanel
      scopes={['reward_rule.modify']}
      readOnly={false}
      currentPrincipalId="p-checker"
    />,
  );
  const btn = await screen.findByRole('button', { name: 'Apply approved change' });
  expect((btn as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('Requires fee_rule.modify.')).toBeTruthy();
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('applies through the execute route and shows applied only after the approval re-reads as consumed', async () => {
  const onApplied = jest.fn();
  (ApiClient.get as jest.Mock)
    .mockResolvedValueOnce({ items: [feeApproval()] }) // initial list
    .mockResolvedValueOnce(
      feeApproval({ status: 'CONSUMED', consumedAt: '2026-12-13T12:00:00.000Z' }),
    ) // re-read
    .mockResolvedValueOnce({ items: [] }); // list after apply
  (ApiClient.post as jest.Mock).mockResolvedValueOnce({ ok: true });
  render(
    <CommercialApplyPanel
      scopes={['fee_rule.modify']}
      readOnly={false}
      currentPrincipalId="p-checker"
      onApplied={onApplied}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Apply approved change' }));
  expect(await screen.findByText('Commercial change applied')).toBeTruthy();
  expect(ApiClient.post).toHaveBeenCalledWith(
    '/internal/fee-rules/changes/a1b2c3d4-0000-4000-8000-000000000001/execute-modify',
    expect.objectContaining({ flatFeeMinor: 2500 }),
  );
  expect(onApplied).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Applied')).toBeTruthy();
});

test('a refused application is not reported as applied and the approval stays open', async () => {
  const onApplied = jest.fn();
  (ApiClient.get as jest.Mock)
    .mockResolvedValueOnce({ items: [feeApproval()] })
    .mockResolvedValueOnce(feeApproval()) // still APPROVED on re-read
    .mockResolvedValueOnce({ items: [feeApproval()] });
  (ApiClient.post as jest.Mock).mockRejectedValueOnce(new Error('version conflict'));
  render(
    <CommercialApplyPanel
      scopes={['fee_rule.modify']}
      readOnly={false}
      currentPrincipalId="p-checker"
      onApplied={onApplied}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Apply approved change' }));
  const refusal = await screen.findByTestId('commercial-apply-refusal');
  expect(refusal.textContent).toMatch(/refused/);
  expect(screen.queryByText('Commercial change applied')).toBeNull();
  expect(onApplied).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Apply approved change' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
});

test('P06 failed approved-changes read is not empty and retry recovers to truthful empty', async () => {
  (ApiClient.get as jest.Mock)
    .mockRejectedValueOnce(new Error('approvals unavailable'))
    .mockResolvedValueOnce({ items: [] });
  render(
    <CommercialApplyPanel
      scopes={['fee_rule.modify']}
      readOnly={false}
      currentPrincipalId="p-checker"
    />,
  );
  expect(await screen.findByText('approvals unavailable')).toBeTruthy();
  expect(screen.queryByText('No approved commercial change is waiting to be applied.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reload approved changes' }));
  expect(
    await screen.findByText('No approved commercial change is waiting to be applied.'),
  ).toBeTruthy();
});

test('P06 malformed approved-changes response is unverified, not empty', async () => {
  (ApiClient.get as jest.Mock).mockResolvedValueOnce({
    items: [{ actionType: 'FEE_RULE_MODIFY' }],
  });
  render(
    <CommercialApplyPanel
      scopes={['fee_rule.modify']}
      readOnly={false}
      currentPrincipalId="p-checker"
    />,
  );
  expect(
    await screen.findByText('Approved changes could not be verified. Reload to try again.'),
  ).toBeTruthy();
  expect(screen.queryByText('No approved commercial change is waiting to be applied.')).toBeNull();
});
