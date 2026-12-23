import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RoleDefinitionsPanel } from '../src/components/RoleDefinitionsPanel';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));

const FUNCTIONS = [
  {
    functionCode: 'fee_rule.view',
    name: 'View fee rules',
    domain: 'commercial',
    sensitivity: 'READ',
    v1Status: 'IMPLEMENTED',
    financeClassRestricted: false,
  },
  {
    functionCode: 'audit.search',
    name: 'Search audit events',
    domain: 'audit',
    sensitivity: 'READ',
    v1Status: 'IMPLEMENTED',
    financeClassRestricted: false,
  },
];

const proposal = (overrides: Record<string, unknown> = {}) => ({
  id: 'p-1',
  proposalType: 'CREATE',
  targetRoleKey: 'SOC_ANALYST',
  proposedDisplayName: 'SOC Analyst',
  proposedDescription: 'Read-only commercial and audit visibility.',
  proposedReadOnly: true,
  proposedFunctionGrants: [{ functionCode: 'fee_rule.view', accessType: 'VIEW' }],
  deactivate: false,
  status: 'REQUESTED',
  approvalId: 'a-1',
  appliedRoleId: null,
  reason: 'Need read-only visibility',
  decisionReason: null,
  requestedAt: '2026-11-25T09:00:00.000Z',
  expiresAt: '2026-11-25T10:00:00.000Z',
  ...overrides,
});

beforeEach(() => jest.resetAllMocks());

test('nothing is requested until the workspace is opened', () => {
  render(<RoleDefinitionsPanel canDefine canDecide canApply />);
  expect(ApiClient.get).not.toHaveBeenCalled();
  expect(screen.getByTestId('rd-closed')).toBeTruthy();
});

test('the function catalogue and definitions load on open, with an empty state', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    Promise.resolve(url.includes('/functions') ? FUNCTIONS : []),
  );
  render(<RoleDefinitionsPanel canDefine canDecide canApply />);
  fireEvent.click(screen.getByTestId('rd-open'));
  await waitFor(() => expect(screen.getByTestId('rd-function-fee_rule.view')).toBeTruthy());
  expect(screen.getByText(/No role definition has been proposed yet/)).toBeTruthy();
  expect(ApiClient.get).toHaveBeenCalledWith('/internal/a2/workforce/role-definitions/functions');
});

test('a definition submits the selected catalogue functions and states why it cannot act yet', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    Promise.resolve(url.includes('/functions') ? FUNCTIONS : []),
  );
  (ApiClient.post as jest.Mock).mockResolvedValue({ success: true, proposal: proposal() });
  render(<RoleDefinitionsPanel canDefine canDecide canApply />);
  fireEvent.click(screen.getByTestId('rd-open'));
  await waitFor(() => expect(screen.getByTestId('rd-function-audit.search')).toBeTruthy());

  fireEvent.change(screen.getByLabelText('Role key'), { target: { value: 'soc_analyst' } });
  fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'SOC Analyst' } });
  fireEvent.change(screen.getByLabelText('Description'), {
    target: { value: 'Read-only commercial and audit visibility.' },
  });
  fireEvent.click(screen.getByTestId('rd-function-fee_rule.view'));
  fireEvent.click(screen.getByTestId('rd-function-audit.search'));
  fireEvent.change(screen.getByLabelText('Reason for the definition'), {
    target: { value: 'Need read-only visibility' },
  });
  fireEvent.click(screen.getByTestId('rd-submit'));
  // W02: review dialog first — no POST until the operator confirms the exact payload.
  expect(ApiClient.post).not.toHaveBeenCalled();
  const review = screen.getByTestId('rd-proposal-review-dialog');
  expect(review.textContent).toContain('SOC_ANALYST');
  expect(review.textContent).toContain('fee_rule.view (VIEW)');
  expect(review.textContent).toContain('audit.search (VIEW)');
  expect(review.textContent).toContain('Need read-only visibility');
  expect(review.textContent).toContain('does not approve it, apply it');
  fireEvent.click(screen.getByTestId('rd-proposal-review-cancel'));
  expect(screen.queryByTestId('rd-proposal-review-dialog')).toBeNull();
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect((screen.getByLabelText('Role key') as HTMLInputElement).value).toBe('SOC_ANALYST');

  fireEvent.click(screen.getByTestId('rd-submit'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('rd-proposal-review-confirm'));
  });

  expect(ApiClient.post).toHaveBeenCalledTimes(1);
  expect(ApiClient.post).toHaveBeenCalledWith('/internal/a2/workforce/role-definitions/proposals', {
    proposalType: 'CREATE',
    roleKey: 'SOC_ANALYST',
    displayName: 'SOC Analyst',
    description: 'Read-only commercial and audit visibility.',
    readOnly: true,
    functionGrants: [
      { functionCode: 'fee_rule.view', accessType: 'VIEW' },
      { functionCode: 'audit.search', accessType: 'VIEW' },
    ],
    reason: 'Need read-only visibility',
  });
  expect(screen.getByRole('status').textContent).toContain('independent checker');
  // W04: recorded is distinguished from approved/applied.
  const receipt = screen.getByTestId('rd-result-receipt');
  expect(receipt.getAttribute('data-stage')).toBe('recorded');
  expect(receipt.textContent).toContain('Proposal recorded — awaiting independent approval');
  expect(receipt.textContent).toContain('Recorded is not approved and not applied');
});

test('seeded-role grant editor submits a MODIFY proposal and preserves locked authority grants', async () => {
  const seededRole = {
    roleKey: 'OPERATIONS',
    displayName: 'Operations',
    description: 'Operational staff role.',
    readOnly: false,
    isActive: true,
    isSystemSeeded: true,
    definitionVersion: 4,
    functionGrants: [
      { functionCode: 'workforce.role.modify', accessType: 'INITIATE' },
      { functionCode: 'institution.view', accessType: 'VIEW' },
    ],
  };
  const agentView = {
    functionCode: 'agent.view',
    name: 'View agent profile',
    domain: 'agent',
    sensitivity: 'READ',
    v1Status: 'IMPLEMENTED',
    financeClassRestricted: false,
  };
  const institutionView = {
    functionCode: 'institution.view',
    name: 'View institution',
    domain: 'institution',
    sensitivity: 'READ',
    v1Status: 'IMPLEMENTED',
    financeClassRestricted: false,
  };
  (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
    if (url.endsWith('/functions'))
      return Promise.resolve([...FUNCTIONS, agentView, institutionView]);
    if (url.endsWith('/roles')) return Promise.resolve([seededRole]);
    return Promise.resolve([]);
  });
  (ApiClient.post as jest.Mock).mockResolvedValue({
    success: true,
    proposal: proposal({
      proposalType: 'MODIFY',
      targetRoleKey: 'OPERATIONS',
      priorSnapshot: { isSystemSeeded: true, functionGrants: seededRole.functionGrants },
    }),
  });

  render(<RoleDefinitionsPanel canDefine canDecide canApply />);
  fireEvent.click(screen.getByTestId('rd-open'));
  await waitFor(() =>
    expect(screen.getByRole('option', { name: /Operations \(OPERATIONS\)/ })).toBeTruthy(),
  );
  fireEvent.change(screen.getByTestId('rd-seeded-role-select'), {
    target: { value: 'OPERATIONS' },
  });
  await waitFor(() => expect(screen.getByTestId('rd-seeded-function-agent.view')).toBeTruthy());
  expect(screen.getByTestId('rd-seeded-locked-workforce.role.modify')).toBeTruthy();
  fireEvent.click(screen.getByTestId('rd-seeded-function-agent.view'));
  fireEvent.change(screen.getByLabelText('Reason for the grant change'), {
    target: { value: 'Operations needs read-only agent directory access.' },
  });
  fireEvent.click(screen.getByTestId('rd-seeded-submit'));
  expect(ApiClient.post).not.toHaveBeenCalled();
  const seededReview = screen.getByTestId('rd-proposal-review-dialog');
  expect(seededReview.textContent).toContain('MODIFY');
  expect(seededReview.textContent).toContain('OPERATIONS');
  expect(seededReview.textContent).toContain('Expected definition version: 4');
  expect(seededReview.textContent).toContain('workforce.role.modify (INITIATE)');
  await act(async () => {
    fireEvent.click(screen.getByTestId('rd-proposal-review-confirm'));
  });

  expect(ApiClient.post).toHaveBeenCalledTimes(1);
  expect(ApiClient.post).toHaveBeenCalledWith('/internal/a2/workforce/role-definitions/proposals', {
    proposalType: 'MODIFY',
    roleKey: 'OPERATIONS',
    displayName: 'Operations',
    description: 'Operational staff role.',
    readOnly: false,
    functionGrants: [
      { functionCode: 'workforce.role.modify', accessType: 'INITIATE' },
      { functionCode: 'agent.view', accessType: 'VIEW' },
      { functionCode: 'institution.view', accessType: 'VIEW' },
    ],
    expectedDefinitionVersion: 4,
    reason: 'Operations needs read-only agent directory access.',
  });
  expect(screen.getByRole('status').textContent).toContain('independent FINANCE_CONTROLLER');
  expect(screen.getByTestId('rd-result-receipt').getAttribute('data-stage')).toBe('recorded');
});

test('a checker decides a pending definition and a SUPER_ADMIN applies the approved one', async () => {
  let proposals = [proposal()];
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    Promise.resolve(url.includes('/functions') ? FUNCTIONS : proposals),
  );
  (ApiClient.post as jest.Mock).mockImplementation((url: string) => {
    if (url.endsWith('/approve')) {
      proposals = [proposal({ status: 'APPROVED' })];
      return Promise.resolve({ success: true, proposal: proposals[0] });
    }
    proposals = [proposal({ status: 'APPLIED', appliedRoleId: 'role-1' })];
    return Promise.resolve({ success: true, proposal: proposals[0] });
  });
  render(<RoleDefinitionsPanel canDefine canDecide canApply />);
  fireEvent.click(screen.getByTestId('rd-open'));
  await waitFor(() => expect(screen.getByTestId('rd-proposal-p-1')).toBeTruthy());
  expect(screen.getByTestId('rd-proposal-p-1').textContent).toContain(
    'Awaiting independent approval',
  );

  // W03: decision review first — cancelling sends nothing.
  fireEvent.click(screen.getByTestId('rd-reject-p-1'));
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect(screen.getByTestId('rd-decision-review-dialog').textContent).toContain('Reject');
  fireEvent.click(screen.getByTestId('rd-decision-review-cancel'));
  expect(screen.queryByTestId('rd-decision-review-dialog')).toBeNull();
  expect(ApiClient.post).not.toHaveBeenCalled();

  fireEvent.click(screen.getByTestId('rd-approve-p-1'));
  expect(ApiClient.post).not.toHaveBeenCalled();
  const decisionReview = screen.getByTestId('rd-decision-review-dialog');
  expect(decisionReview.textContent).toContain('Approve');
  expect(decisionReview.textContent).toContain('SOC_ANALYST');
  expect(decisionReview.textContent).toContain('fee_rule.view (VIEW)');
  expect(decisionReview.textContent).toContain('Approving does not apply');
  await act(async () => {
    fireEvent.click(screen.getByTestId('rd-decision-review-confirm'));
  });
  expect(ApiClient.post).toHaveBeenCalledWith(
    '/internal/a2/workforce/role-definitions/proposals/p-1/approve',
    expect.objectContaining({ comment: expect.any(String) }),
  );
  // W04: approved is distinguished from applied.
  expect(screen.getByTestId('rd-result-receipt').getAttribute('data-stage')).toBe('approved');
  expect(screen.getByTestId('rd-result-receipt').textContent).toContain(
    'Proposal approved — not yet applied',
  );
  await waitFor(() =>
    expect(screen.getByTestId('rd-proposal-p-1').textContent).toContain(
      'Approved — not yet applied',
    ),
  );

  await act(async () => {
    fireEvent.click(screen.getByTestId('rd-apply-p-1'));
  });
  expect(ApiClient.post).toHaveBeenCalledWith(
    '/internal/a2/workforce/role-definitions/proposals/p-1/apply',
  );
  await waitFor(() =>
    expect(screen.getByTestId('rd-proposal-p-1').textContent).toContain('Applied to the catalogue'),
  );
  expect(screen.getByTestId('rd-result-receipt').getAttribute('data-stage')).toBe('applied');
  expect(screen.getByTestId('rd-result-receipt').textContent).toContain(
    'Role applied to the catalogue',
  );
  expect(screen.getByTestId('rd-result-receipt').textContent).toContain(
    'has not been granted to anyone',
  );
});

test('a checker rejection is reviewed before POST and receipted as rejected, not applied', async () => {
  let proposals = [proposal()];
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    Promise.resolve(url.includes('/functions') ? FUNCTIONS : proposals),
  );
  (ApiClient.post as jest.Mock).mockImplementation((url: string) => {
    proposals = [proposal({ status: 'REJECTED' })];
    return Promise.resolve({ success: true, proposal: proposals[0] });
  });
  render(<RoleDefinitionsPanel canDefine canDecide canApply />);
  fireEvent.click(screen.getByTestId('rd-open'));
  await waitFor(() => expect(screen.getByTestId('rd-reject-p-1')).toBeTruthy());

  fireEvent.click(screen.getByTestId('rd-reject-p-1'));
  expect(ApiClient.post).not.toHaveBeenCalled();
  expect(screen.getByTestId('rd-decision-review-dialog').textContent).toContain(
    'Rejecting closes this proposal without applying anything',
  );
  await act(async () => {
    fireEvent.click(screen.getByTestId('rd-decision-review-confirm'));
  });
  expect(ApiClient.post).toHaveBeenCalledWith(
    '/internal/a2/workforce/role-definitions/proposals/p-1/reject',
    expect.objectContaining({ comment: expect.any(String) }),
  );
  expect(screen.getByTestId('rd-result-receipt').getAttribute('data-stage')).toBe('rejected');
  expect(screen.getByTestId('rd-result-receipt').textContent).toContain(
    'Proposal rejected — nothing applied',
  );
});

test('a rejected catalogue read is stated, not hidden behind an empty list', async () => {
  (ApiClient.get as jest.Mock).mockRejectedValue({ status: 403 });
  render(<RoleDefinitionsPanel canDefine={false} canDecide={false} canApply={false} />);
  fireEvent.click(screen.getByTestId('rd-open'));
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toContain(
      'your role does not hold the required authorization function',
    ),
  );
  expect(screen.getByTestId('rd-no-authoring')).toBeTruthy();
});

test('W01: a failed catalogue read never renders as empty, and retry recovers', async () => {
  (ApiClient.get as jest.Mock).mockRejectedValue({ status: 500 });
  render(<RoleDefinitionsPanel canDefine canDecide canApply />);
  expect(screen.getByRole('heading', { name: 'Roles & configured functions' })).toBeTruthy();
  fireEvent.click(screen.getByTestId('rd-open'));
  expect(await screen.findByText('Role definitions could not be loaded')).toBeTruthy();
  // X02: failure is not "none proposed" and not "no function matches".
  expect(screen.queryByText(/No role definition has been proposed yet/)).toBeNull();
  expect(screen.queryByText(/No function matches this filter/)).toBeNull();
  expect(screen.getByText(/no function can be selected from a failed read/)).toBeTruthy();

  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    Promise.resolve(url.includes('/functions') ? FUNCTIONS : []),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Retry loading role definitions' }));
  expect(await screen.findByText(/No role definition has been proposed yet/)).toBeTruthy();
  expect(screen.getByTestId('rd-function-fee_rule.view')).toBeTruthy();
});

test('W01: a filter with no match is an empty state naming the applied filter', async () => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) =>
    Promise.resolve(url.includes('/functions') ? FUNCTIONS : []),
  );
  render(<RoleDefinitionsPanel canDefine canDecide canApply />);
  fireEvent.click(screen.getByTestId('rd-open'));
  await waitFor(() => expect(screen.getByTestId('rd-function-fee_rule.view')).toBeTruthy());
  fireEvent.change(screen.getByLabelText(/Permitted functions/), {
    target: { value: 'no-such-function' },
  });
  expect(screen.getByText('No function matches this filter')).toBeTruthy();
  expect(screen.getByText('Filter: no-such-function')).toBeTruthy();
  expect(screen.queryByTestId('rd-function-fee_rule.view')).toBeNull();
});
