import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';
import { canAccessAdminView } from '../src/screens/authenticated/navigation-access';
import { InstitutionDirectoryScreen } from '../src/screens/authenticated/InstitutionDirectoryScreen';
import { InstitutionWorkspaceScreen } from '../src/screens/authenticated/InstitutionWorkspaceScreen';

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
const APPROVAL_ID = '22222222-2222-4222-8222-222222222222';
const WALLET_ID = '33333333-3333-4333-8333-333333333333';

const INSTITUTION = {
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
  status: 'EVIDENCE_SUBMITTED',
  statusReason: null,
  operationalAuthority: false,
  operationalApprovedAt: null,
  suspendedAt: null,
  closedAt: null,
  version: 2,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-02T10:00:00.000Z',
};

function setPrincipal(options: {
  scopes: string[];
  roles?: string[];
  principalId?: string;
  assuranceLevel?: 'MFA' | 'PASSWORD';
}) {
  useAuthStore.setState({
    isAuthenticated: true,
    isLoading: false,
    token: 'test-token',
    sessionId: 'test-session',
    principal: {
      type: 'OPERATOR',
      principalId: options.principalId ?? 'issuer:maker',
      sessionId: 'test-session',
      audience: 'workforce-admin',
      roles: options.roles ?? ['OPERATIONS'],
      scopes: options.scopes,
      customerAccess: 'NONE',
      assuranceLevel: options.assuranceLevel ?? 'MFA',
    },
  } as never);
}

const MAKER_SCOPES = ['institution.view', 'institution.manage', 'institution.lifecycle.prepare'];
const CHECKER_SCOPES = [
  'institution.view',
  'institution.lifecycle.approve',
  'institution.attribution.view',
  'privileged:approve',
  'audit.search',
];

function mockRoutes(overrides: Record<string, unknown> = {}) {
  (ApiClient.get as jest.Mock).mockImplementation((path: string) => {
    // Exact matches win, then the longest prefix. Without this an override for a specific
    // institution would be swallowed by the generic `/internal/institutions` list override.
    if (Object.prototype.hasOwnProperty.call(overrides, path))
      return Promise.resolve(overrides[path]);
    const prefixed = Object.entries(overrides)
      .filter(([prefix]) => path.startsWith(prefix))
      .sort((left, right) => right[0].length - left[0].length)[0];
    if (prefixed) return Promise.resolve(prefixed[1]);
    if (path === '/internal/institutions') return Promise.resolve([INSTITUTION]);
    if (path === `/internal/institutions/${INSTITUTION_ID}`) return Promise.resolve(INSTITUTION);
    if (path === '/internal/institution-ledger/coverage') return Promise.resolve([]);
    if (path === '/internal/institutions/attribution-gaps/summary') return Promise.resolve([]);
    return Promise.resolve([]);
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  (global as any).localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
    clear: () => {},
  };
  window.confirm = jest.fn(() => true);
  mockRoutes();
  setPrincipal({ scopes: MAKER_SCOPES });
});

describe('ARENA 4 institutional console — navigation guard', () => {
  test('institution views require institution.view and the workspace requires an institution context', () => {
    expect(canAccessAdminView('institutions', ['institution.view'], ['OPERATIONS'])).toBe(true);
    expect(canAccessAdminView('institutions', [], ['OPERATIONS'])).toBe(false);
    expect(canAccessAdminView('institutions', ['customer.view'], ['OPERATIONS'])).toBe(false);
    expect(
      canAccessAdminView('institutionWorkspace', ['institution.view'], ['OPERATIONS'], {
        institutionId: INSTITUTION_ID,
      }),
    ).toBe(true);
    expect(canAccessAdminView('institutionWorkspace', ['institution.view'], ['OPERATIONS'])).toBe(
      false,
    );
  });
});

describe('ARENA 4 institutional console — directory', () => {
  test('lists institutions and keeps secondary coverage available without crowding the directory', async () => {
    render(<InstitutionDirectoryScreen onOpenInstitution={jest.fn()} />);
    expect(await screen.findByText('Example MMO')).toBeTruthy();
    expect(screen.getByText('Not approved yet')).toBeTruthy();
    expect(screen.getByText(/never proof of a valid licence/i)).toBeTruthy();
    const directoryHeading = screen.getByRole('heading', { name: 'Institutions' });
    const coverageHeading = screen.getByRole('heading', { name: 'Totals' });
    const headings = screen.getAllByRole('heading');
    expect(headings.indexOf(directoryHeading)).toBeLessThan(headings.indexOf(coverageHeading));
    expect(coverageHeading.closest('details')?.open).toBe(false);
    fireEvent.click(screen.getByText('Totals and records to tidy up'));
    expect(screen.getByRole('heading', { name: 'Totals' })).toBeTruthy();
    expect(ApiClient.get).toHaveBeenCalledWith('/internal/institutions');
  });

  test('hides registration without institution.manage and shows it with the scope', async () => {
    setPrincipal({ scopes: ['institution.view'] });
    const readOnly = render(<InstitutionDirectoryScreen onOpenInstitution={jest.fn()} />);
    expect(await screen.findByText('Example MMO')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Register institution' })).toBeNull();
    readOnly.unmount();

    setPrincipal({ scopes: ['institution.view', 'institution.manage'] });
    render(<InstitutionDirectoryScreen onOpenInstitution={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Register institution' }));
    const panel = screen.getByRole('heading', { name: 'Register institution' });
    expect(panel).toBeTruthy();
    expect(screen.getByLabelText('Licence number (optional)')).toBeTruthy();
    expect(screen.getByText(/We still check it before approval\./i)).toBeTruthy();
  });

  test('registration posts the administrative payload and does not claim authority', async () => {
    (ApiClient.post as jest.Mock).mockResolvedValue({ ...INSTITUTION, reference: 'INST-002' });
    render(<InstitutionDirectoryScreen onOpenInstitution={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Register institution' }));
    fireEvent.change(screen.getByLabelText("Reference"), { target: { value: 'INST-002' } });
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'mmo2' } });
    fireEvent.change(screen.getByLabelText('Legal name'), {
      target: { value: 'Second Example MMO' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review registration' }));

    // I05: the review step shows the exact payload and posts nothing yet.
    const review = await screen.findByTestId('institution-register-review');
    expect(review.textContent).toMatch(/INST-002/);
    expect(review.textContent).toMatch(/MMO2/);
    expect(review.textContent).toMatch(/Second Example MMO/);
    expect(ApiClient.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm registration' }));

    await waitFor(() =>
      expect(ApiClient.post).toHaveBeenCalledWith('/internal/institutions', {
        reference: 'INST-002',
        code: 'MMO2',
        legalName: 'Second Example MMO',
        displayName: undefined,
        institutionType: 'MMO',
        regulatorName: undefined,
        licenceReference: undefined,
      }),
    );
    // The registration receipt (the mocked INSTITUTION is EVIDENCE_SUBMITTED) must name the
    // authority position AND the next step rather than a bare "created" claim.
    expect(await screen.findByText(/Not approved yet yet/i)).toBeTruthy();
    // The receipt AND the refreshed directory row both carry the next step.
    expect(screen.getAllByText(/Ask for approval\. Someone else must decide it\./i).length).toBeGreaterThan(0);
  });
});

describe('I05 registration review step', () => {
  test('back to edit preserves entered values and posts nothing', async () => {
    render(<InstitutionDirectoryScreen onOpenInstitution={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Register institution' }));
    fireEvent.change(screen.getByLabelText("Reference"), { target: { value: 'INST-009' } });
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'psp9' } });
    fireEvent.change(screen.getByLabelText('Legal name'), {
      target: { value: 'Ninth Example PSP' },
    });
    fireEvent.change(screen.getByLabelText('Licence number (optional)'), {
      target: { value: 'LIC-9' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review registration' }));
    const review = await screen.findByTestId('institution-register-review');
    expect(review.textContent).toMatch(/PSP9/);
    expect(review.textContent).toMatch(/unverified evidence/i);
    expect(ApiClient.post).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect((screen.getByLabelText("Business") as HTMLInputElement).value).toBe('INST-009');
    expect((screen.getByLabelText('Legal name') as HTMLInputElement).value).toBe(
      'Ninth Example PSP',
    );
    expect(ApiClient.post).not.toHaveBeenCalled();
  });
});

describe('ARENA 4 institutional console — registration → evidence → approval', () => {
  test('a freshly registered institution is reported as holding no authority with a named next step', async () => {
    // The real backend returns REGISTERED with operationalAuthority=false for a registration.
    (ApiClient.post as jest.Mock).mockResolvedValue({
      ...INSTITUTION,
      reference: 'INST-003',
      status: 'REGISTERED',
      evidenceReference: null,
      operationalAuthority: false,
    });
    render(<InstitutionDirectoryScreen onOpenInstitution={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Register institution' }));
    fireEvent.change(screen.getByLabelText("Reference"), { target: { value: 'INST-003' } });
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'psp3' } });
    fireEvent.change(screen.getByLabelText('Legal name'), {
      target: { value: 'Third Example PSP' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review registration' }));
    expect(ApiClient.post).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm registration' }));

    // Never "created successfully" — always "registered, no financial authority yet", plus what to
    // do next and who has to do it.
    expect(await screen.findByText(/Not approved yet yet/i)).toBeTruthy();
    expect(screen.getAllByText(/Add a licence or document/i).length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/Ask for approval\. Someone else must decide it\./i).length,
    ).toBeGreaterThan(0);
  });

  test('each lifecycle status states its authority position and its exact next action', async () => {
    mockRoutes({
      '/internal/institutions': [
        {
          ...INSTITUTION,
          reference: 'INST-REG',
          status: 'REGISTERED',
          operationalAuthority: false,
        },
        {
          ...INSTITUTION,
          reference: 'INST-EV',
          status: 'EVIDENCE_SUBMITTED',
          operationalAuthority: false,
        },
        { ...INSTITUTION, reference: 'INST-OK', status: 'APPROVED', operationalAuthority: true },
      ],
    });
    render(<InstitutionDirectoryScreen onOpenInstitution={jest.fn()} />);
    await screen.findAllByText(/INST-REG/);

    expect(screen.getByTestId('inst-next-action-INST-REG').textContent).toMatch(
      /Add a licence or document/,
    );
    expect(screen.getByTestId('inst-next-action-INST-EV').textContent).toMatch(
      /Ask for approval\. Someone else must decide it\./i,
    );
    expect(screen.getByTestId('inst-next-action-INST-OK').textContent).toMatch(
      /You can now link agents, customers and wallets\. Stopping it also needs approval\./i,
    );
    // Only the APPROVED row claims authority.
    expect(screen.getAllByText('Yes')).toHaveLength(1);
    expect(screen.getAllByText('Not approved yet')).toHaveLength(2);
  });

  test('the workspace states status, authority and next action before offering any lifecycle form', async () => {
    render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );
    await screen.findByRole('heading', { name: 'Example MMO' });
    fireEvent.click(screen.getByRole('tab', { name: 'Status and approval' }));

    const guidance = await screen.findByTestId('institution-lifecycle-guidance');
    expect(guidance.textContent).toMatch(/Still Not approved yet/i);
    expect(screen.getByTestId('institution-next-action').textContent).toMatch(
      /Ask for approval\. Someone else must decide it\./i,
    );
    expect(guidance.textContent).toMatch(/no, nothing can belong to it yet\./i);
    // Maker-side guidance: self-approval is impossible, not merely discouraged.
    expect(guidance.textContent).toMatch(/Ask here, then someone else approves it\./i);
  });

  test('an authority flag that contradicts the lifecycle status is surfaced as a warning', async () => {
    // APPROVED without operationalAuthority is a contradictory record; the console must not
    // reassure the operator by quietly trusting either half.
    mockRoutes({
      [`/internal/institutions/${INSTITUTION_ID}`]: {
        ...INSTITUTION,
        status: 'APPROVED',
        operationalAuthority: false,
      },
    });
    render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );
    await screen.findByRole('heading', { name: 'Example MMO' });
    fireEvent.click(screen.getByRole('tab', { name: 'Status and approval' }));
    expect(await screen.findByText(/This record does not agree with itself/i)).toBeTruthy();
    expect(screen.getByTestId('institution-lifecycle-guidance').textContent).toMatch(
      /\)\. Treat it as not approved and ask support\./i,
    );
  });

  test('the checker sees the approval action only with the approving function, role and MFA', async () => {
    const pending = [
      {
        approvalId: APPROVAL_ID,
        actionType: 'FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE',
        resourceType: 'FINANCIAL_INSTITUTION',
        resourceId: INSTITUTION_ID,
        status: 'REQUESTED',
        requesterPrincipalId: 'issuer:maker',
        approvedBy: null,
        reason: 'Promote to operational authority',
        approvalScope: 'privileged:approve',
        requiredAssurance: 'MFA',
        policy: {},
        requestedAt: '2026-11-02T10:00:00.000Z',
        expiresAt: '2026-11-02T11:00:00.000Z',
        approvedAt: null,
        awaitingChecker: true,
      },
    ];
    mockRoutes({
      [`/internal/institutions/${INSTITUTION_ID}/pending-approvals`]: pending,
    });

    // Maker: can request, must NOT see an approve control.
    mockRoutes({
      [`/internal/institutions/${INSTITUTION_ID}/pending-approvals`]: pending,
      [`/internal/institutions/${INSTITUTION_ID}`]: INSTITUTION,
    });
    const maker = render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );
    await screen.findByRole('heading', { name: 'Example MMO' });
    fireEvent.click(screen.getByRole('tab', { name: 'Status and approval' }));
    expect(await screen.findByText(/Change of institution status/i)).toBeTruthy();
    // The maker SEES the control but it is disabled with the reason — hiding it outright would
    // leave the requester wondering why nothing happens.
    const makerApprove = (await screen.findByRole('button', {
      name: /^Approve$/,
    })) as HTMLButtonElement;
    expect(makerApprove.disabled).toBe(true);
    expect(makerApprove.getAttribute('title')).toMatch(/Someone else has to approve this/i);
    maker.unmount();

    // Checker: holds the approving function, the FINANCE_CONTROLLER role and MFA.
    setPrincipal({
      scopes: CHECKER_SCOPES,
      roles: ['FINANCE_CONTROLLER'],
      principalId: 'issuer:checker',
    });
    (ApiClient.post as jest.Mock).mockResolvedValue({
      approvalId: APPROVAL_ID,
      status: 'APPROVED',
    });
    render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );
    await screen.findByRole('heading', { name: 'Example MMO' });
    fireEvent.click(screen.getByRole('tab', { name: 'Status and approval' }));
    const approve = await screen.findByRole('button', { name: /^Approve$/ });
    fireEvent.click(approve);
    await waitFor(() =>
      expect(ApiClient.post).toHaveBeenCalledWith(
        `/internal/a2/workforce/approvals/${APPROVAL_ID}/approve`,
        { comment: undefined },
      ),
    );
    expect(await screen.findByText(/Approval .* recorded/i)).toBeTruthy();
  });

  test('a PASSWORD-assurance checker is told approval needs MFA instead of being offered it', async () => {
    mockRoutes({
      [`/internal/institutions/${INSTITUTION_ID}/pending-approvals`]: [
        {
          approvalId: APPROVAL_ID,
          actionType: 'FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE',
          resourceType: 'FINANCIAL_INSTITUTION',
          resourceId: INSTITUTION_ID,
          status: 'REQUESTED',
          requesterPrincipalId: 'issuer:maker',
          approvedBy: null,
          reason: 'Promote to operational authority',
          approvalScope: 'privileged:approve',
          requiredAssurance: 'MFA',
          policy: {},
          requestedAt: '2026-11-02T10:00:00.000Z',
          expiresAt: '2026-11-02T11:00:00.000Z',
        },
      ],
    });
    setPrincipal({
      scopes: CHECKER_SCOPES,
      roles: ['FINANCE_CONTROLLER'],
      principalId: 'issuer:checker',
      assuranceLevel: 'PASSWORD',
    });
    render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );
    await screen.findByRole('heading', { name: 'Example MMO' });
    fireEvent.click(screen.getByRole('tab', { name: 'Status and approval' }));
    expect(await screen.findByText(/MFA-authenticated session/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Approve “$/i })).toBeNull();
    expect(ApiClient.post).not.toHaveBeenCalled();
  });
});

describe('ARENA 4 institutional console — workspace', () => {
  test('asks for an institution instead of guessing one', () => {
    render(<InstitutionWorkspaceScreen institutionId={undefined} onBackToDirectory={jest.fn()} />);
    expect(screen.getByText(/Choose an institution from the list first\./i)).toBeTruthy();
    expect(ApiClient.get).not.toHaveBeenCalled();
  });

  test('shows the record, warns about absent authority and exposes no execution without approval', async () => {
    render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );
    expect(await screen.findByRole('heading', { name: 'Example MMO' })).toBeTruthy();
    expect(screen.getByText(/This institution is not Approved/i)).toBeTruthy();
    expect(
      screen.getByText(/\(as given, not checked here\)/i),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Put into use change/i })).toBeNull();
  });

  test('a lifecycle request creates a governed approval and reports the checker requirement', async () => {
    (ApiClient.post as jest.Mock).mockResolvedValue({
      approvalId: APPROVAL_ID,
      status: 'REQUESTED',
      actionFingerprint: 'f'.repeat(64),
      expiresAt: '2026-11-13T12:00:00.000Z',
    });
    render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Status and approval' }));
    const reason = await screen.findByLabelText('Reason');
    fireEvent.change(reason, { target: { value: 'Regulator confirmed the operational licence.' } });
    fireEvent.click(screen.getByRole('button', { name: "Ask for the change" }));

    await waitFor(() =>
      expect(ApiClient.post).toHaveBeenCalledWith(
        `/internal/institutions/${INSTITUTION_ID}/lifecycle/request`,
        {
          targetStatus: 'APPROVED',
          reason: 'Regulator confirmed the operational licence.',
        },
      ),
    );
    expect(await screen.findByText(new RegExp(APPROVAL_ID))).toBeTruthy();
    expect(screen.getByText(/must be decided by a different principal/i)).toBeTruthy();
  });

  test('an open request cannot be approved by its own requester even with approval scopes', async () => {
    setPrincipal({
      scopes: [...CHECKER_SCOPES, 'institution.lifecycle.prepare'],
      roles: ['FINANCE_CONTROLLER'],
      principalId: 'issuer:self',
    });
    mockRoutes({
      [`/internal/institutions/${INSTITUTION_ID}/pending-approvals`]: [
        {
          approvalId: APPROVAL_ID,
          actionType: 'FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE',
          resourceType: 'FINANCIAL_INSTITUTION',
          resourceId: INSTITUTION_ID,
          requesterPrincipalId: 'issuer:self',
          approvedBy: null,
          status: 'REQUESTED',
          reason: 'Regulator confirmed the operational licence.',
          requestedAt: '2026-11-12T10:00:00.000Z',
          expiresAt: '2026-11-12T11:00:00.000Z',
          approvedAt: null,
          awaitingChecker: true,
        },
      ],
    });
    render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Status and approval' }));
    const approve = await screen.findByRole('button', { name: "Approve" });
    expect((approve as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(approve);
    expect(ApiClient.post).not.toHaveBeenCalledWith(
      `/internal/a2/workforce/approvals/${APPROVAL_ID}/approve`,
      expect.anything(),
    );
  });

  test('the approving function alone is not enough: the configured checker role is required', async () => {
    setPrincipal({
      scopes: CHECKER_SCOPES,
      roles: ['ADMINISTRATOR'],
      principalId: 'issuer:admin',
    });
    mockRoutes({
      [`/internal/institutions/${INSTITUTION_ID}/pending-approvals`]: [
        {
          approvalId: APPROVAL_ID,
          actionType: 'FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE',
          resourceType: 'FINANCIAL_INSTITUTION',
          resourceId: INSTITUTION_ID,
          requesterPrincipalId: 'issuer:maker',
          approvedBy: null,
          status: 'REQUESTED',
          reason: 'Regulator confirmed the operational licence.',
          requestedAt: '2026-11-12T10:00:00.000Z',
          expiresAt: '2026-11-12T11:00:00.000Z',
          approvedAt: null,
          awaitingChecker: true,
        },
      ],
    });
    render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Status and approval' }));
    const approve = await screen.findByRole('button', { name: "Approve" });
    expect((approve as HTMLButtonElement).disabled).toBe(true);
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test('an independent MFA checker approves through the existing approval endpoint', async () => {
    setPrincipal({
      scopes: CHECKER_SCOPES,
      roles: ['FINANCE_CONTROLLER'],
      principalId: 'issuer:checker',
    });
    (ApiClient.post as jest.Mock).mockResolvedValue({
      approved: true,
      approval: { status: 'APPROVED' },
    });
    mockRoutes({
      [`/internal/institutions/${INSTITUTION_ID}/pending-approvals`]: [
        {
          approvalId: APPROVAL_ID,
          actionType: 'FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE',
          resourceType: 'FINANCIAL_INSTITUTION',
          resourceId: INSTITUTION_ID,
          requesterPrincipalId: 'issuer:maker',
          approvedBy: null,
          status: 'REQUESTED',
          reason: 'Regulator confirmed the operational licence.',
          requestedAt: '2026-11-12T10:00:00.000Z',
          expiresAt: '2026-11-12T11:00:00.000Z',
          approvedAt: null,
          awaitingChecker: true,
        },
      ],
    });
    render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Status and approval' }));
    const approve = await screen.findByRole('button', { name: "Approve" });
    expect((approve as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(approve);
    await waitFor(() =>
      expect(ApiClient.post).toHaveBeenCalledWith(
        `/internal/a2/workforce/approvals/${APPROVAL_ID}/approve`,
        { comment: undefined },
      ),
    );
    expect(await screen.findByText(/Approval .* recorded/i)).toBeTruthy();
  });

  test('execution requires an approval id and a confirmation before the write', async () => {
    setPrincipal({ scopes: ['institution.view', 'institution.lifecycle.approve'] });
    mockRoutes({
      [`/internal/institutions/${INSTITUTION_ID}/pending-approvals`]: [
        {
          approvalId: APPROVAL_ID,
          actionType: 'FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE',
          resourceType: 'FINANCIAL_INSTITUTION',
          resourceId: INSTITUTION_ID,
          requesterPrincipalId: 'issuer:maker',
          approvedBy: 'issuer:checker',
          status: 'APPROVED',
          reason: 'Regulator confirmed the operational licence.',
          requestedAt: '2026-11-12T10:00:00.000Z',
          expiresAt: '2026-11-12T11:00:00.000Z',
          approvedAt: '2026-11-12T10:30:00.000Z',
          awaitingChecker: false,
        },
        {
          // Still awaiting a checker: must not be selectable for execution.
          approvalId: '44444444-4444-4444-8444-444444444444',
          actionType: 'FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE',
          resourceType: 'FINANCIAL_INSTITUTION',
          resourceId: INSTITUTION_ID,
          requesterPrincipalId: 'issuer:maker',
          approvedBy: null,
          status: 'REQUESTED',
          reason: 'Not yet decided by a checker.',
          requestedAt: '2026-11-12T10:05:00.000Z',
          expiresAt: '2026-11-12T11:05:00.000Z',
          approvedAt: null,
          awaitingChecker: true,
        },
      ],
    });
    render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Status and approval' }));
    const execute = await screen.findByRole('button', { name: /Put into use change/i });

    // I03/I04: the approval is selected from the already-fetched pending list, never typed,
    // and only checker-approved lifecycle changes are offered. The execute button renders
    // from the lifecycle-approve scope alone, before that pending-approvals fetch resolves,
    // so wait for the approved option itself rather than asserting on the placeholder-only
    // picker that exists while the fetch is still in flight.
    await waitFor(() => {
      const loadingPicker = screen.getByLabelText('Approved request') as HTMLSelectElement;
      expect(Array.from(loadingPicker.options).map((option) => option.value)).toContain(
        APPROVAL_ID,
      );
    });
    const picker = screen.getByLabelText('Approved request') as HTMLSelectElement;
    expect(picker.tagName).toBe('SELECT');
    expect(picker.value).toBe('');
    expect(Array.from(picker.options).map((option) => option.value)).not.toContain(
      '44444444-4444-4444-8444-444444444444',
    );

    // With no approval selected, executing must not confirm or write.
    fireEvent.click(execute);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(ApiClient.post).not.toHaveBeenCalled();
    fireEvent.change(picker, { target: { value: APPROVAL_ID } });
    // Selecting carries the approved reason over verbatim.
    expect((screen.getByLabelText('Reason (as approved)') as HTMLTextAreaElement).value).toBe(
      'Regulator confirmed the operational licence.',
    );
    (ApiClient.post as jest.Mock).mockResolvedValue({ ...INSTITUTION, status: 'APPROVED' });
    fireEvent.click(execute);

    await waitFor(() => expect(window.confirm).toHaveBeenCalled());
    await waitFor(() =>
      expect(ApiClient.post).toHaveBeenCalledWith(
        `/internal/institutions/${INSTITUTION_ID}/lifecycle`,
        {
          approvalId: APPROVAL_ID,
          targetStatus: 'APPROVED',
          reason: 'Regulator confirmed the operational licence.',
        },
      ),
    );
    expect(await screen.findByText(/now APPROVED/i)).toBeTruthy();
  });

  test('accounts tab explains why posted ledger history cannot be attributed', async () => {
    setPrincipal({ scopes: ['institution.view', 'institution.attribution.view'] });
    mockRoutes({
      '/internal/institution-ledger/unattributed': [
        {
          entity: 'WALLET',
          entityId: WALLET_ID,
          ownerClass: 'CUSTOMER',
          ownerReference: 'CUS-001',
          currency: 'NGN',
          status: 'ACTIVE',
          ledgerAccountId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          ledgerLineCount: 4,
          balanceMinor: '250000',
        },
      ],
    });
    render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Accounts' }));
    expect(await screen.findByText("Has transactions, cannot move")).toBeTruthy();
    expect(screen.getByText(/Accounts that already have transactions are shown, but cannot be given to an institution here\./i)).toBeTruthy();
    expect(screen.getByText(/It only records which institution a wallet belongs to\. The balance and history stay the same\. A wallet that already has transactions cannot be moved to another institution\./i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Send for approval/i })).toBeNull();
  });

  test('KYC limits matches the API and separates preparer from checker', async () => {
    const proposalId = '77777777-7777-4777-8777-777777777777';
    const proposalCreatedAt = new Date().toISOString();
    const proposalExpiresAt = new Date(
      Date.parse(proposalCreatedAt) + 24 * 60 * 60 * 1000,
    ).toISOString();
    const tierMappings = (['LEVEL_1', 'LEVEL_2', 'LEVEL_3'] as const).map((tier, index) => ({
      product: 'WALLET_TRANSFER',
      currency: 'NGN',
      serviceClass: null,
      tier,
      disposition: 'PROFILE' as const,
      profileCode: `TIER_${index + 1}_STANDARD`,
      profileDigest: `digest-${index + 1}`,
    }));
    const retainedMapping = {
      product: 'WALLET_TO_BANK',
      currency: 'NGN',
      serviceClass: null,
      tier: 'LEVEL_1' as const,
      disposition: 'PROFILE' as const,
      profileCode: 'BANK_TIER_1_STANDARD',
      profileDigest: 'digest-bank-tier-1',
    };
    const mobileMoneyDefaultsPath =
      `/internal/institutions/${INSTITUTION_ID}/kyc-tier-limit-policy/` +
      'proposed-nigeria-mobile-money-defaults';
    const matchingRuleStart = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const configuredProfiles = [1, 2, 3].map((tier) => ({
      code: `TIER_${tier}_STANDARD`,
      name: `Tier ${tier} standard`,
      kind: 'CUSTOMER',
      status: 'ACTIVE',
      enabled: true,
      configurationStatus: 'CONFIGURED',
    }));
    const matchingRules = [
      {
        profileCode: 'TIER_1_STANDARD',
        dailyLimit: '5000000',
        balanceLimit: '30000000',
        balanceUnlimited: false,
      },
      {
        profileCode: 'TIER_2_STANDARD',
        dailyLimit: '20000000',
        balanceLimit: '50000000',
        balanceUnlimited: false,
      },
      {
        profileCode: 'TIER_3_STANDARD',
        dailyLimit: '500000000',
        balanceLimit: null,
        balanceUnlimited: true,
      },
    ].flatMap(({ profileCode, dailyLimit, balanceLimit, balanceUnlimited }) => [
      {
        limitProfileCode: profileCode,
        product: 'WALLET_TRANSFER',
        direction: 'OUTGOING',
        currency: 'NGN',
        dimension: 'DAILY_AMOUNT',
        limitValueMinor: dailyLimit,
        limitValueCount: null,
        isUnlimited: false,
        effectiveFrom: matchingRuleStart,
        effectiveTo: null,
        isActive: true,
      },
      {
        limitProfileCode: profileCode,
        product: 'WALLET_TRANSFER',
        direction: 'INCOMING',
        currency: 'NGN',
        dimension: 'WALLET_BALANCE_MAX',
        limitValueMinor: balanceLimit,
        limitValueCount: null,
        isUnlimited: balanceUnlimited,
        effectiveFrom: matchingRuleStart,
        effectiveTo: null,
        isActive: true,
      },
    ]);
    mockRoutes({
      '/internal/limit-profiles?page=1&limit=100&kind=CUSTOMER&status=ACTIVE&enabled=true&configurationStatus=CONFIGURED':
        {
          data: configuredProfiles,
          page: 1,
          limit: 100,
          total: configuredProfiles.length,
          totalPages: 1,
          hasNextPage: false,
        },
      '/internal/limit-profiles?page=1&limit=100&kind=UNIVERSAL&status=ACTIVE&enabled=true&configurationStatus=CONFIGURED':
        {
          data: [],
          page: 1,
          limit: 100,
          total: 0,
          totalPages: 0,
          hasNextPage: false,
        },
      '/internal/limit-rules?page=1&limit=100&product=WALLET_TRANSFER&currency=NGN&isActive=true': {
        data: matchingRules,
        page: 1,
        limit: 100,
        total: matchingRules.length,
        totalPages: 1,
        hasNextPage: false,
      },
      [mobileMoneyDefaultsPath]: {
        institutionId: INSTITUTION_ID,
        deploymentState: 'SEEDED_PROPOSED',
        template: {
          template_code: 'NG_MMO_CBN_2021_TIER_LIMITS_V1_PROPOSED',
          version: 1,
          status: 'PROPOSED',
          jurisdiction: 'NG',
          currency: 'NGN',
          created_by: 'nigeria-mmo-proposed-reference-v1',
          created_at: '2026-12-04T00:00:00.000Z',
          definition: {
            templateCode: 'NG_MMO_CBN_2021_TIER_LIMITS_V1_PROPOSED',
            version: 1,
            status: 'PROPOSED',
            jurisdiction: 'NG',
            currency: 'NGN',
            source: {
              circular: {
                reference: 'BPS/DIR/GEN/CIR/04/007',
                title: 'CBN 2017 mobile-money circular',
                url: 'https://www.cbn.gov.ng/Out/2017/BPSD/Review%20of%20Daily%20MM%20Wallet%20Transaction%20&%20BVN%20Requirement%20for%20Mobile%20Money%20Wallet%20Holders.pdf',
              },
              reaffirmingGuidelines: {
                title: 'Framework and Guidelines on Mobile Money Services in Nigeria',
                section: 'Guidelines section 16.0',
                url: 'https://www.cbn.gov.ng/Out/2021/CCD/Framework%20and%20Guidelines%20on%20Mobile%20Money%20Services%20in%20Nigeria%20-%20July%202021.pdf',
              },
              listingUrl: 'https://www.cbn.gov.ng/Documents/BODcirculars.asp',
            },
            scope: {
              productLicensingConfirmed: false,
              statement: 'Reference values only; sponsor applicability is unconfirmed.',
            },
            tiers: [
              {
                tier: 'LEVEL_1',
                label: 'Tier 1',
                dailyCumulativeOutflowMinor: '5000000',
                cumulativeBalanceMinor: '30000000',
                balanceUnlimited: false,
              },
              {
                tier: 'LEVEL_2',
                label: 'Tier 2',
                dailyCumulativeOutflowMinor: '20000000',
                cumulativeBalanceMinor: '50000000',
                balanceUnlimited: false,
              },
              {
                tier: 'LEVEL_3',
                label: 'Tier 3',
                dailyCumulativeOutflowMinor: '500000000',
                cumulativeBalanceMinor: null,
                balanceUnlimited: true,
              },
            ],
            customerWalletDebitRoutes: [
              {
                product: 'WALLET_TRANSFER',
                movement: 'Source customer wallet debit.',
                codeEvidence: ['src/transfer/transfer.service.ts'],
                testEvidence: ['test/v1-limit-04-limit-runtime.integration.spec.ts'],
                proposedTreatment: 'Daily outflow candidate.',
                decisionRequired: 'Confirm aggregation scope.',
              },
              {
                product: 'WALLET_TO_BANK',
                movement: 'Customer wallet debit.',
                codeEvidence: ['src/financial-commitment/financial-commitment.service.ts'],
                testEvidence: ['test/v1-bank-direction-preview-runtime-parity.integration.spec.ts'],
                proposedTreatment: 'Daily outflow candidate.',
                decisionRequired: 'Confirm aggregation scope.',
                aliases: ['WITHDRAWAL', 'EXTERNAL_BANK_TRANSFER'],
              },
              {
                product: 'WALLET_TO_CASH',
                movement: 'Customer wallet debit.',
                codeEvidence: ['src/agent/agent-cash-out.service.ts'],
                testEvidence: ['test/v1-limit-05-flow-matrix.integration.spec.ts'],
                proposedTreatment: 'Daily outflow candidate.',
                decisionRequired: 'Confirm aggregation scope.',
              },
            ],
            customerWalletCreditRoutes: [
              {
                product: 'CASH_TO_WALLET',
                movement: 'Customer wallet credit.',
                codeEvidence: ['src/agent/agent-cash-in.service.ts'],
                policyTreatment: 'Balance-ceiling candidate.',
              },
            ],
            openDecisions: ['Confirm a shared wallet-wide daily outflow counter.'],
            safety: { recordKind: 'Unassignable reference template.' },
          },
        },
      },
      [`/internal/institutions/${INSTITUTION_ID}/kyc-tier-limit-policy/proposals`]: [
        {
          id: proposalId,
          request_id: '88888888-8888-4888-8888-888888888888',
          expected_version: 1,
          definition: {
            schemaVersion: 1,
            enabled: true,
            effectiveFrom: '2026-01-01T00:00:00.000Z',
            effectiveUntil: null,
            mappings: tierMappings,
          },
          state: 'REQUESTED',
          maker_id: 'issuer:maker',
          checker_id: null,
          reason: 'Initial tier mapping',
          created_at: proposalCreatedAt,
          expires_at: proposalExpiresAt,
          decided_at: null,
        },
        {
          id: '99999999-9999-4999-8999-999999999999',
          request_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          expected_version: 1,
          definition: {
            schemaVersion: 1,
            enabled: true,
            effectiveFrom: '2026-01-01T00:00:00.000Z',
            effectiveUntil: null,
            mappings: tierMappings,
          },
          state: 'REQUESTED',
          maker_id: 'issuer:former-maker',
          checker_id: null,
          reason: 'Expired tier mapping',
          created_at: '2020-01-01T10:00:00.000Z',
          expires_at: '2020-01-02T10:00:00.000Z',
          decided_at: null,
        },
      ],
      [`/internal/institutions/${INSTITUTION_ID}/kyc-tier-limit-policy`]: {
        institutionId: INSTITUTION_ID,
        currentVersion: 1,
        enforcementActivationEnabled: false,
        versions: [
          {
            version: 1,
            definition: {
              schemaVersion: 1,
              enabled: true,
              effectiveFrom: '2026-01-01T00:00:00.000Z',
              effectiveUntil: null,
              mappings: [...tierMappings, retainedMapping],
            },
            approved_at: '2026-01-01T00:00:00.000Z',
            maker_id: 'issuer:maker-0',
            checker_id: 'issuer:checker-0',
          },
        ],
        proposals: [],
      },
    });
    (ApiClient.post as jest.Mock).mockResolvedValue({ state: 'APPROVED' });

    setPrincipal({
      scopes: ['institution.view', 'limit.view', 'limit.modify'],
      roles: ['FINANCE_PREPARER'],
      principalId: 'issuer:maker',
    });
    render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'KYC limits' }));
    expect(await screen.findByText(/Initial tier mapping/)).toBeTruthy();
    expect(await screen.findByText(/Expired tier mapping/)).toBeTruthy();
    expect(
      screen.getByText(/This request has expired, so it cannot be decided\./i),
    ).toBeTruthy();
    expect(await screen.findByText(/Approved version:/i)).toBeTruthy();
    expect(screen.getByText(/In use:/i).parentElement?.textContent).toMatch(
      /No, switched off/,
    );
    expect(screen.getByTestId('institution-kyc-limit-lifecycle').textContent).toMatch(
      /Approved, not switched on yet/i,
    );
    expect(
      (await screen.findByTestId('proposed-mobile-money-template-status')).textContent,
    ).toMatch(/PROPOSED · v1.*no maker\/checker approval.*cannot govern a transaction/i);
    expect(
      await screen.findByText(
        /Choose from limits you have already made\. Check the amounts in each one before you send\. To make new limits, go to Pricing, then Limits\./i,
      ),
    ).toBeTruthy();
    expect((await screen.findByTestId('eligible-tier-limit-profiles')).textContent).toContain(
      '3 active configured profiles',
    );
    expect(screen.getByLabelText("Limits for Level 1").tagName).toBe('SELECT');
    expect((screen.getByLabelText("Limits for Level 1") as HTMLSelectElement).value).toBe(
      'TIER_1_STANDARD',
    );
    expect(screen.getAllByText(/OUTGOING DAILY_AMOUNT: ₦50,000.00/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/INCOMING WALLET_BALANCE_MAX: ₦300,000.00/).length).toBeGreaterThan(
      0,
    );
    expect(await screen.findByText('₦50,000.00')).toBeTruthy();
    expect(await screen.findByText('₦300,000.00')).toBeTruthy();
    expect(screen.getByText(/Daily-outflow route candidates/).parentElement?.textContent).toMatch(
      /each service has its own limit\. They are not added together into one daily total\./i,
    );
    expect(
      screen.getByRole('list', { name: "Suggested for money going out" }).textContent,
    ).toMatch(/WALLET_TO_BANK.*WITHDRAWAL, EXTERNAL_BANK_TRANSFER/);
    expect(document.querySelectorAll('details a')[0]?.getAttribute('href')).toBe(
      'https://www.cbn.gov.ng/Out/2017/BPSD/Review%20of%20Daily%20MM%20Wallet%20Transaction%20&%20BVN%20Requirement%20for%20Mobile%20Money%20Wallet%20Holders.pdf',
    );
    expect(screen.queryByRole('button', { name: "Approve “" })).toBeNull();

    fireEvent.change(screen.getByLabelText('Tier policy reason'), {
      target: { value: 'Update institution tier limits' },
    });
    fireEvent.click(screen.getByRole('button', { name: "Send for approval" }));

    await waitFor(() =>
      expect(ApiClient.post).toHaveBeenCalledWith(
        `/internal/institutions/${INSTITUTION_ID}/kyc-tier-limit-policy/proposals`,
        expect.objectContaining({
          expectedVersion: 1,
          reason: 'Update institution tier limits',
          definition: expect.objectContaining({
            schemaVersion: 1,
            enabled: true,
            effectiveUntil: null,
            mappings: expect.arrayContaining([
              expect.objectContaining({
                product: 'WALLET_TRANSFER',
                currency: 'NGN',
                tier: 'LEVEL_1',
                profileCode: 'TIER_1_STANDARD',
              }),
            ]),
          }),
          requestId: expect.stringMatching(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
          ),
        }),
      ),
    );
    const proposalPost = (ApiClient.post as jest.Mock).mock.calls.find(
      ([path]) =>
        path === `/internal/institutions/${INSTITUTION_ID}/kyc-tier-limit-policy/proposals`,
    );
    const submittedDefinition = proposalPost?.[1] as
      | { definition?: { mappings?: Array<Record<string, unknown>> } }
      | undefined;
    const submittedMappings = submittedDefinition?.definition?.mappings ?? [];
    expect(submittedMappings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          product: 'WALLET_TO_BANK',
          profileCode: 'BANK_TIER_1_STANDARD',
        }),
      ]),
    );
    expect(submittedMappings.every((mapping) => !('profileDigest' in mapping))).toBe(true);

    await screen.findByText(/Change the rules submitted\./);
    await waitFor(() => expect(screen.queryByText("Loading requests…")).toBeNull());

    act(() =>
      setPrincipal({
        scopes: ['institution.view', 'limit.view', 'privileged:approve'],
        roles: ['FINANCE_CONTROLLER'],
        principalId: 'issuer:checker',
      }),
    );
    expect(screen.queryByRole('button', { name: "Approve “" })).toBeNull();

    act(() =>
      setPrincipal({
        scopes: ['institution.view', 'limit.view', 'limit.modify', 'privileged:approve'],
        roles: ['FINANCE_CONTROLLER'],
        principalId: 'issuer:checker',
      }),
    );
    expect(screen.getAllByRole('button', { name: "Approve “" })).toHaveLength(1);
    fireEvent.click(await screen.findByRole('button', { name: "Approve “" }));
    await waitFor(() =>
      expect(ApiClient.post).toHaveBeenCalledWith(
        `/internal/institutions/${INSTITUTION_ID}/kyc-tier-limit-policy/proposals/${proposalId}/approve`,
        {},
      ),
    );
  });
});

describe('I02 institution record — unavailable is not zero', () => {
  test('a missing coverage row renders unavailable counts, not zeroes', async () => {
    // Default mockRoutes returns [] for coverage: a successful read with no
    // row for this institution. MAKER_SCOPES also lacks attribution.view.
    render(
      <InstitutionWorkspaceScreen institutionId={INSTITUTION_ID} onBackToDirectory={jest.fn()} />,
    );
    expect(await screen.findByRole('heading', { name: 'Example MMO' })).toBeTruthy();
    expect(
      await screen.findByText('No numbers yet'),
    ).toBeTruthy();
    expect(screen.getByText(/Nothing has been linked to this institution\./i)).toBeTruthy();
    expect(screen.queryByText('Agents')).toBeNull();
    // Attribution badges the maker cannot see must not read as a zero count.
    expect(screen.getAllByText('hidden for your role').length).toBeGreaterThan(0);
  });
});
