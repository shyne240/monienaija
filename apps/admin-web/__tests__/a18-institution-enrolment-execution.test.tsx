import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';
import type { InstitutionSummary } from '../src/services/institution-admin-api';
import { ApprovalEvaluationInbox } from '../src/components/ApprovalEvaluationInbox';
import { InstitutionEnrolmentsTab } from '../src/screens/authenticated/InstitutionRelationshipTabs';
import { InstitutionWorkspaceScreen } from '../src/screens/authenticated/InstitutionWorkspaceScreen';
import {
  approvedEnrolmentBlocker,
  approvedEnrolmentChange,
  approvedEnrolmentHandoff,
  enrolmentConsoleEntitlements,
} from '../src/screens/authenticated/institution-enrolment-console';

/**
 * ARENA 18 — regression cover for the customer-institution enrolment execution gap, and for the
 * follow-up that removed the copy-and-paste of the internal approval id.
 *
 * The defect: the enrolment execution control was rendered inside the prepare-scoped panel, so an
 * approving checker — who holds `institution.enrolment.approve` and not
 * `institution.enrolment.prepare` — was offered no way to execute the change they had approved,
 * while the requester could not execute their own request either. The governed change was
 * therefore impossible to complete through the console.
 *
 * The follow-up: even once the checker had a surface, the approval id had to be copied out of one
 * screen and pasted into another. That is how a change gets executed against the wrong approval,
 * or against one that was never approved. The id is now carried internally — the approvals inbox
 * derives it from the selected approval and hands it to the owning workflow — and the console
 * shows the approved change frozen instead of offering editable fields.
 *
 * These tests pin the console's own contract only: which principal is offered which control, what
 * the hand-off carries, and that the execution payload is the approved payload. The server remains
 * the authority on authorization, institution scope and separation of duties; nothing here asserts
 * that the server would accept the call.
 */

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
  },
}));

const INSTITUTION_ID = '11111111-1111-4111-8111-111111111111';
const CUSTOMER_ID = '44444444-4444-4444-8444-444444444444';
const APPROVAL_ID = '55555555-5555-4555-8555-555555555555';

const INSTITUTION: InstitutionSummary = {
  id: INSTITUTION_ID,
  reference: 'INST-001',
  code: 'MMO1',
  legalName: 'Example Mobile Money Ltd',
  displayName: 'Example MMO',
  institutionType: 'MMO',
  regulatorName: 'Central Regulator',
  licenceReference: 'LIC-REF-1',
  evidenceReference: 'EV-REF-1',
  evidenceDigest: null,
  status: 'REGISTERED',
  statusReason: null,
  operationalAuthority: true,
  operationalApprovedAt: null,
  suspendedAt: null,
  closedAt: null,
  version: 2,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-02T10:00:00.000Z',
};

const ENROLMENT_APPROVAL = {
  id: APPROVAL_ID,
  actionType: 'CUSTOMER_INSTITUTION_ENROLMENT_CHANGE',
  resourceType: 'CUSTOMER',
  resourceId: CUSTOMER_ID,
  customerId: CUSTOMER_ID,
  requesterPrincipalId: 'issuer:preparer',
  approvedBy: 'issuer:checker',
  reason: 'Enrolment requested after the customer signed the institution agreement.',
  approvalScope: 'privileged:approve',
  requiredAssurance: 'MFA',
  status: 'APPROVED',
  policy: {
    requestDetails: {
      customerId: CUSTOMER_ID,
      institutionId: INSTITUTION_ID,
      reference: 'ENR-ARENA18-1',
      targetStatus: 'ACTIVE',
      financialEligibility: 'PENDING_KYC',
      currentStatus: null,
      currentEnrolmentId: null,
      kycReuseAuthorized: false,
    },
  },
  requestedAt: '2026-12-09T10:00:00.000Z',
  expiresAt: '2999-12-10T10:00:00.000Z',
  approvedAt: '2026-12-09T10:05:00.000Z',
  rejectedAt: null,
  cancelledAt: null,
  consumedAt: null,
};

function setPrincipal(options: {
  scopes: string[];
  roles?: string[];
  principalId?: string;
  readOnlyPrincipal?: boolean;
}) {
  useAuthStore.setState({
    isAuthenticated: true,
    isLoading: false,
    token: 'test-token',
    sessionId: 'test-session',
    principal: {
      type: 'OPERATOR',
      principalId: options.principalId ?? 'issuer:checker',
      sessionId: 'test-session',
      audience: 'workforce-admin',
      roles: options.roles ?? ['FINANCE_CONTROLLER'],
      scopes: options.scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
      readOnlyPrincipal: options.readOnlyPrincipal ?? false,
    },
  } as never);
}

const CHECKER_SCOPES = [
  'institution.view',
  'institution.enrolment.approve',
  'privileged:approve',
  'audit.search',
];

const PREPARER_SCOPES = ['institution.view', 'institution.enrolment.prepare'];

beforeEach(() => {
  jest.resetAllMocks();
  (global as any).localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
    clear: () => {},
  };
  window.confirm = jest.fn(() => true);
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    if (path === `/internal/institutions/${INSTITUTION_ID}/enrolments`) return Promise.resolve([]);
    if (path === `/internal/a2/workforce/approvals/${APPROVAL_ID}`)
      return Promise.resolve(ENROLMENT_APPROVAL);
    return Promise.resolve([]);
  });
  (ApiClient.post as jest.Mock).mockResolvedValue({});
});

describe('ARENA 18 — enrolment entitlements', () => {
  test('the approving checker is offered execution without the preparer function', () => {
    const entitlements = enrolmentConsoleEntitlements(CHECKER_SCOPES);
    expect(entitlements.canExecute).toBe(true);
    expect(entitlements.canRequest).toBe(false);
  });

  test('the preparer is not offered execution and a read-only principal is offered neither', () => {
    const preparer = enrolmentConsoleEntitlements(PREPARER_SCOPES);
    expect(preparer.canRequest).toBe(true);
    expect(preparer.canExecute).toBe(false);

    const readOnly = enrolmentConsoleEntitlements(CHECKER_SCOPES, true);
    expect(readOnly.canRequest).toBe(false);
    expect(readOnly.canExecute).toBe(false);
  });
});

describe('ARENA 18 follow-up — the internal approval id is carried, never typed', () => {
  test('an approved enrolment change yields a hand-off carrying the approval and institution', () => {
    expect(approvedEnrolmentHandoff(ENROLMENT_APPROVAL as never)).toEqual({
      approvalId: APPROVAL_ID,
      institutionId: INSTITUTION_ID,
    });
  });

  test('nothing else yields a hand-off', () => {
    // Another governed action.
    expect(
      approvedEnrolmentHandoff({
        ...ENROLMENT_APPROVAL,
        actionType: 'WALLET_INSTITUTION_ATTRIBUTION',
      } as never),
    ).toBeNull();
    // Still awaiting a decision.
    expect(
      approvedEnrolmentHandoff({ ...ENROLMENT_APPROVAL, status: 'REQUESTED' } as never),
    ).toBeNull();
    // Already applied.
    expect(
      approvedEnrolmentHandoff({ ...ENROLMENT_APPROVAL, status: 'CONSUMED' } as never),
    ).toBeNull();
    // No institution to open, so no destination.
    expect(
      approvedEnrolmentHandoff({
        ...ENROLMENT_APPROVAL,
        policy: {
          requestDetails: { ...ENROLMENT_APPROVAL.policy.requestDetails, institutionId: '' },
        },
      } as never),
    ).toBeNull();
    expect(approvedEnrolmentHandoff(null)).toBeNull();
  });

  test('the approved change is read from the approval itself', () => {
    const change = approvedEnrolmentChange(ENROLMENT_APPROVAL as never);
    expect(change).toMatchObject({
      approvalId: APPROVAL_ID,
      institutionId: INSTITUTION_ID,
      customerId: CUSTOMER_ID,
      reference: 'ENR-ARENA18-1',
      targetStatus: 'ACTIVE',
      financialEligibility: 'PENDING_KYC',
      kycReuseAuthorized: false,
    });
    expect(change?.statusReason).toContain('institution agreement');
  });

  test('the server rules that block an execution are restated, not guessed', () => {
    const now = new Date('2026-12-09T12:00:00.000Z');
    expect(approvedEnrolmentBlocker(ENROLMENT_APPROVAL as never, now)).toBeNull();
    expect(
      approvedEnrolmentBlocker({ ...ENROLMENT_APPROVAL, status: 'CONSUMED' } as never, now),
    ).toMatch(/already been applied/i);
    expect(
      approvedEnrolmentBlocker({ ...ENROLMENT_APPROVAL, status: 'REQUESTED' } as never, now),
    ).toMatch(/\. Someone must approve it first\./i);
    expect(
      approvedEnrolmentBlocker(
        { ...ENROLMENT_APPROVAL, approvedBy: ENROLMENT_APPROVAL.requesterPrincipalId } as never,
        now,
      ),
    ).toMatch(/The same person asked and approved, so it cannot be used\./i);
    expect(
      approvedEnrolmentBlocker(
        { ...ENROLMENT_APPROVAL, expiresAt: '2026-12-09T11:00:00.000Z' } as never,
        now,
      ),
    ).toMatch(/Expired/i);
  });
});

describe('ARENA 18 follow-up — the approvals inbox hands the approved change over', () => {
  const inboxPage = (items: unknown[]) => ({ items, total: items.length });

  test('an approved enrolment change opens its owning workflow with the ids carried', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(
      inboxPage([
        {
          ...ENROLMENT_APPROVAL,
          resourceType: 'CUSTOMER',
          resourceId: CUSTOMER_ID,
        },
      ]),
    );
    const onOpenApprovedEnrolment = jest.fn();

    render(
      <ApprovalEvaluationInbox
        canDecide
        pollIntervalMs={0}
        onSelect={() => {}}
        onOpenApprovedEnrolment={onOpenApprovedEnrolment}
      />,
    );

    // An approved change sits in the "approved, not applied" group.
    fireEvent.click(await screen.findByRole('button', { name: /approved — not applied/i }));

    const button = await screen.findByRole('button', { name: /Open the approved link/i });
    fireEvent.click(button);

    expect(onOpenApprovedEnrolment).toHaveBeenCalledWith({
      approvalId: APPROVAL_ID,
      institutionId: INSTITUTION_ID,
    });
    // The inbox shows where the hand-off lands.
    expect(screen.getByText(INSTITUTION_ID)).toBeTruthy();
  });

  test('a request that is still awaiting a decision has nothing to open', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(
      inboxPage([{ ...ENROLMENT_APPROVAL, status: 'REQUESTED', approvedBy: null }]),
    );

    render(
      <ApprovalEvaluationInbox
        canDecide
        pollIntervalMs={0}
        onSelect={() => {}}
        onOpenApprovedEnrolment={() => {}}
      />,
    );

    await screen.findByTestId(`approval-row-${APPROVAL_ID}`);
    expect(screen.queryByRole('button', { name: /Open the approved link/i })).toBeNull();
  });

  test('a session without the hand-off is offered the evaluation only', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue(inboxPage([ENROLMENT_APPROVAL]));

    render(<ApprovalEvaluationInbox canDecide pollIntervalMs={0} onSelect={() => {}} />);

    fireEvent.click(await screen.findByRole('button', { name: /approved — not applied/i }));
    await screen.findByTestId(`approval-row-${APPROVAL_ID}`);
    expect(screen.queryByRole('button', { name: /Open the approved link/i })).toBeNull();
  });
});

describe('ARENA 18 — enrolment console surfaces', () => {
  test('the checker sees the execution panel and no request form', async () => {
    setPrincipal({ scopes: CHECKER_SCOPES });
    render(<InstitutionEnrolmentsTab institution={INSTITUTION} />);

    expect(
      await screen.findByRole('heading', { name: /Put an approved change into use/i }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Send for approval/i })).toBeNull();
    // Without a hand-off there is nothing to execute, and nothing to type.
    expect(screen.queryByRole('button', { name: /Put into use enrolment change/i })).toBeNull();
    expect(screen.queryByLabelText(/Approved request/i)).toBeNull();
    expect(screen.getByText(/no approved change open/i)).toBeTruthy();
  });

  test('the preparer sees the request form and no execution panel', async () => {
    setPrincipal({ scopes: PREPARER_SCOPES, roles: ['AGENT_NETWORK_MANAGER'] });
    render(<InstitutionEnrolmentsTab institution={INSTITUTION} />);

    expect(await screen.findByRole('button', { name: /Send for approval/i })).toBeTruthy();
    expect(
      screen.queryByRole('heading', { name: /Put an approved change into use/i }),
    ).toBeNull();
  });

  test('a principal with neither function is told what each step requires', async () => {
    setPrincipal({ scopes: ['institution.view'], roles: ['OPERATIONS'] });
    render(<InstitutionEnrolmentsTab institution={INSTITUTION} />);

    await waitFor(() =>
      expect(screen.getByText(/executing an approved change requires/i)).toBeTruthy(),
    );
    expect(screen.queryByRole('button', { name: /Put into use enrolment change/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Send for approval/i })).toBeNull();
  });
});

describe('ARENA 18 follow-up — the console applies the frozen approved change', () => {
  test('the handed-over approval is re-read and shown frozen, not as editable fields', async () => {
    setPrincipal({ scopes: CHECKER_SCOPES });
    render(
      <InstitutionEnrolmentsTab
        institution={INSTITUTION}
        approvedEnrolmentApprovalId={APPROVAL_ID}
      />,
    );

    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenCalledWith(`/internal/a2/workforce/approvals/${APPROVAL_ID}`),
    );

    const panel = await screen.findByTestId('approved-enrolment-change');
    expect(within(panel).getByTestId('approved-enrolment-approval-id').textContent).toBe(
      APPROVAL_ID,
    );
    expect(within(panel).getByTestId('approved-enrolment-customer').textContent).toBe(CUSTOMER_ID);
    expect(within(panel).getByTestId('approved-enrolment-reference').textContent).toBe(
      'ENR-ARENA18-1',
    );
    expect(within(panel).getByTestId('approved-enrolment-status').textContent).toBe("In use");
    expect(within(panel).getByTestId('approved-enrolment-eligibility').textContent).toBe(
      'PENDING KYC',
    );
    expect(within(panel).getByTestId('approved-enrolment-reason').textContent).toContain(
      'institution agreement',
    );

    // The approved fields are not editable anywhere: no input carries them.
    expect(screen.queryByLabelText(/Customer/i)).toBeNull();
    expect(screen.queryByLabelText(/Reference/i)).toBeNull();
    expect(screen.queryByLabelText(/New status/i)).toBeNull();
    expect(screen.queryByLabelText(/financial eligibility/i)).toBeNull();
    expect(screen.queryByLabelText(/status reason/i)).toBeNull();
    expect(screen.queryByLabelText(/Approved request/i)).toBeNull();
  });

  test('the execution submits the approved payload under the carried approval id', async () => {
    setPrincipal({ scopes: CHECKER_SCOPES });
    render(
      <InstitutionEnrolmentsTab
        institution={INSTITUTION}
        approvedEnrolmentApprovalId={APPROVAL_ID}
      />,
    );

    const execute = await screen.findByRole('button', {
      name: /Put into use enrolment change/i,
    });
    fireEvent.click(execute);

    await waitFor(() =>
      expect(ApiClient.post).toHaveBeenCalledWith(
        `/internal/institutions/${INSTITUTION_ID}/enrolments/execute`,
        expect.objectContaining({
          approvalId: APPROVAL_ID,
          customerId: CUSTOMER_ID,
          reference: 'ENR-ARENA18-1',
          targetStatus: 'ACTIVE',
          financialEligibility: 'PENDING_KYC',
          statusReason: 'Enrolment requested after the customer signed the institution agreement.',
        }),
      ),
    );
  });

  test('an approval that is not visible to the session is reported and never executed', async () => {
    setPrincipal({ scopes: CHECKER_SCOPES });
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path === `/internal/institutions/${INSTITUTION_ID}/enrolments`)
        return Promise.resolve([]);
      return Promise.reject({ status: 404, message: 'Approval not found' });
    });

    render(
      <InstitutionEnrolmentsTab
        institution={INSTITUTION}
        approvedEnrolmentApprovalId={APPROVAL_ID}
      />,
    );

    expect(await screen.findByText(/The approved change could not be opened/i)).toBeTruthy();
    expect(screen.queryByTestId('approved-enrolment-change')).toBeNull();
    expect(screen.queryByRole('button', { name: /Put into use enrolment change/i })).toBeNull();
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test('an approval that was already consumed is shown but cannot be executed again', async () => {
    setPrincipal({ scopes: CHECKER_SCOPES });
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path === `/internal/institutions/${INSTITUTION_ID}/enrolments`)
        return Promise.resolve([]);
      return Promise.resolve({ ...ENROLMENT_APPROVAL, status: 'CONSUMED' });
    });

    render(
      <InstitutionEnrolmentsTab
        institution={INSTITUTION}
        approvedEnrolmentApprovalId={APPROVAL_ID}
      />,
    );

    expect(await screen.findByText(/already been applied/i)).toBeTruthy();
    const execute = screen.getByRole('button', { name: /Put into use enrolment change/i });
    expect((execute as HTMLButtonElement).disabled).toBe(true);
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test('a KYC reuse is declared by the approval and its references are called out', async () => {
    setPrincipal({ scopes: CHECKER_SCOPES });
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path === `/internal/institutions/${INSTITUTION_ID}/enrolments`)
        return Promise.resolve([]);
      return Promise.resolve({
        ...ENROLMENT_APPROVAL,
        policy: {
          requestDetails: {
            ...ENROLMENT_APPROVAL.policy.requestDetails,
            kycReuseAuthorized: true,
          },
        },
      });
    });

    render(
      <InstitutionEnrolmentsTab
        institution={INSTITUTION}
        approvedEnrolmentApprovalId={APPROVAL_ID}
      />,
    );

    const panel = await screen.findByTestId('approved-enrolment-change');
    expect(within(panel).getByTestId('approved-enrolment-kyc-reuse').textContent).toMatch(
      /declared by the approved change/i,
    );
    expect(screen.getByText(/This change reused KYC documents\. Enter the three document numbers exactly as they were sent\./i)).toBeTruthy();
    expect(screen.getByLabelText(/kyc reuse evidence/i)).toBeTruthy();
  });
});

describe('ARENA 18 follow-up — the hand-off lands on the enrolment surface', () => {
  test('the institution workspace opens the enrolments tab with the approved change', async () => {
    setPrincipal({ scopes: CHECKER_SCOPES });
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path === `/internal/institutions/${INSTITUTION_ID}`) return Promise.resolve(INSTITUTION);
      if (path === `/internal/institutions/${INSTITUTION_ID}/enrolments`)
        return Promise.resolve([]);
      if (path === `/internal/a2/workforce/approvals/${APPROVAL_ID}`)
        return Promise.resolve(ENROLMENT_APPROVAL);
      return Promise.resolve([]);
    });

    render(
      <InstitutionWorkspaceScreen
        institutionId={INSTITUTION_ID}
        enrolmentApprovalId={APPROVAL_ID}
        onBackToDirectory={jest.fn()}
      />,
    );

    const panel = await screen.findByTestId('approved-enrolment-change');
    expect(within(panel).getByTestId('approved-enrolment-approval-id').textContent).toBe(
      APPROVAL_ID,
    );
    // The workspace opened the enrolments tab rather than the overview.
    expect(screen.getByRole('tab', { name: /enrolments/i }).getAttribute('aria-selected')).toBe(
      'true',
    );
  });

  test('without a hand-off the workspace keeps its default tab and offers nothing to execute', async () => {
    setPrincipal({ scopes: CHECKER_SCOPES });
    (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
      if (path === `/internal/institutions/${INSTITUTION_ID}`) return Promise.resolve(INSTITUTION);
      return Promise.resolve([]);
    });

    render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );

    await screen.findByRole('tab', { name: /Customers/i });
    expect(screen.getByRole('tab', { name: /overview/i }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect(screen.queryByRole('button', { name: /Put into use enrolment change/i })).toBeNull();
  });
});
