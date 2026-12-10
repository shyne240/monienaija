import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';
import type { InstitutionSummary } from '../src/services/institution-admin-api';
import { InstitutionEnrolmentsTab } from '../src/screens/authenticated/InstitutionRelationshipTabs';
import {
  enrolmentConsoleEntitlements,
  enrolmentExecutionPrefill,
} from '../src/screens/authenticated/institution-enrolment-console';

/**
 * ARENA 18 — regression cover for the customer-institution enrolment execution gap.
 *
 * The defect: the enrolment execution control was rendered inside the prepare-scoped panel, so an
 * approving checker — who holds `institution.enrolment.approve` and not
 * `institution.enrolment.prepare` — was offered no way to execute the change they had approved,
 * while the requester could not execute their own request either. The governed change was
 * therefore impossible to complete through the console.
 *
 * These tests pin the console's own contract only: which principal is offered which control, and
 * that the execution payload the checker submits is the approved payload. The server remains the
 * authority on authorization, institution scope and separation of duties; nothing here asserts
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
  expiresAt: '2026-12-10T10:00:00.000Z',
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

  test('the approved payload is derived from the approval, and KYC reuse is called out', () => {
    const prefill = enrolmentExecutionPrefill(ENROLMENT_APPROVAL as never, APPROVAL_ID);
    expect(prefill.draft.customerId).toBe(CUSTOMER_ID);
    expect(prefill.draft.reference).toBe('ENR-ARENA18-1');
    expect(prefill.draft.targetStatus).toBe('ACTIVE');
    expect(prefill.draft.financialEligibility).toBe('PENDING_KYC');
    expect(prefill.draft.statusReason).toContain('institution agreement');
    expect(prefill.kycReuseRequired).toBe(false);
    expect(prefill.notes.join(' ')).not.toMatch(/does not govern/i);

    const kycReuse = enrolmentExecutionPrefill(
      {
        ...ENROLMENT_APPROVAL,
        policy: {
          requestDetails: {
            ...ENROLMENT_APPROVAL.policy.requestDetails,
            kycReuseAuthorized: true,
          },
        },
      } as never,
      APPROVAL_ID,
    );
    expect(kycReuse.kycReuseRequired).toBe(true);
    expect(kycReuse.notes.join(' ')).toMatch(/KYC reuse references/i);
  });

  test('an approval for another governed action is reported as such', () => {
    const prefill = enrolmentExecutionPrefill(
      { ...ENROLMENT_APPROVAL, actionType: 'WALLET_INSTITUTION_ATTRIBUTION' } as never,
      APPROVAL_ID,
    );
    expect(prefill.notes.join(' ')).toMatch(/does not govern a customer institution enrolment/i);
  });
});

describe('ARENA 18 — enrolment console surfaces', () => {
  test('the checker sees the execution control and no request form', async () => {
    setPrincipal({ scopes: CHECKER_SCOPES });
    render(<InstitutionEnrolmentsTab institution={INSTITUTION} />);

    expect(
      await screen.findByRole('button', { name: /execute approved enrolment change/i }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /request enrolment change/i })).toBeNull();
    expect(
      screen.getByRole('heading', { name: /execute an approved enrolment change/i }),
    ).toBeTruthy();
  });

  test('the preparer sees the request form and no execution control', async () => {
    setPrincipal({ scopes: PREPARER_SCOPES, roles: ['AGENT_NETWORK_MANAGER'] });
    render(<InstitutionEnrolmentsTab institution={INSTITUTION} />);

    expect(await screen.findByRole('button', { name: /request enrolment change/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /execute approved enrolment change/i })).toBeNull();
  });

  test('a principal with neither function is told what each step requires', async () => {
    setPrincipal({ scopes: ['institution.view'], roles: ['OPERATIONS'] });
    render(<InstitutionEnrolmentsTab institution={INSTITUTION} />);

    await waitFor(() =>
      expect(screen.getByText(/executing an approved change requires/i)).toBeTruthy(),
    );
    expect(screen.queryByRole('button', { name: /execute approved enrolment change/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /request enrolment change/i })).toBeNull();
  });

  test('the checker loads the approved request and executes exactly that payload', async () => {
    setPrincipal({ scopes: CHECKER_SCOPES });
    render(<InstitutionEnrolmentsTab institution={INSTITUTION} />);

    const approvalField = await screen.findByLabelText(/approval id/i);
    fireEvent.change(approvalField, { target: { value: APPROVAL_ID } });
    fireEvent.click(screen.getByRole('button', { name: /load approved request/i }));

    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenCalledWith(`/internal/a2/workforce/approvals/${APPROVAL_ID}`),
    );
    await waitFor(() =>
      expect((screen.getByLabelText(/customer id/i) as HTMLInputElement).value).toBe(CUSTOMER_ID),
    );

    fireEvent.click(screen.getByRole('button', { name: /execute approved enrolment change/i }));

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
});
