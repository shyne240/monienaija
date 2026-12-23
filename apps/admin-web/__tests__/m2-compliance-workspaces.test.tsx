import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ComplianceScreen } from '../src/screens/authenticated/ComplianceScreen';
import { RiskFraudScreen } from '../src/screens/authenticated/RiskFraudScreen';
import { ApiClient } from '../src/services/api-client';
import { useAuthStore } from '../src/store/auth-store';
jest.mock('../src/services/api-client', () => ({ ApiClient: { get: jest.fn(), post: jest.fn() } }));
const principal = (scopes: string[]) =>
  useAuthStore.setState({
    principal: {
      type: 'OPERATOR',
      principalId: 'synthetic',
      sessionId: 'synthetic',
      audience: 'workforce-admin',
      roles: ['COMPLIANCE'],
      scopes,
      customerAccess: 'NONE',
      assuranceLevel: 'MFA',
    },
  });
function deferred() {
  let resolve!: (v: any) => void;
  const promise = new Promise<any>((r) => (resolve = r));
  return { promise, resolve };
}
beforeEach(() => jest.resetAllMocks());
test('KYC response for a previous lookup cannot appear after changing the customer', async () => {
  principal(['kyc.view']);
  const old = deferred();
  (ApiClient.get as jest.Mock)
    .mockReturnValueOnce(old.promise)
    .mockResolvedValueOnce({ customerId: 'new', level: 'LEVEL_2', status: 'PENDING' });
  render(<ComplianceScreen mode="kyc" />);
  fireEvent.change(screen.getByLabelText('Customer UUID'), { target: { value: 'old' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  fireEvent.change(screen.getByLabelText('Customer UUID'), { target: { value: 'new' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  expect(await screen.findByText(/Level LEVEL_2/)).toBeTruthy();
  await act(async () => {
    old.resolve({ customerId: 'old', level: 'LEVEL_3', status: 'APPROVED' });
    await old.promise;
  });
  expect(screen.queryByText(/LEVEL_3/)).toBeNull();
  expect(screen.getByText(/Level LEVEL_2/)).toBeTruthy();
});
test('switching the fraud customer clears prior results and ignores obsolete responses', async () => {
  principal(['risk_fraud.manage_fraud_case']);
  const old = deferred();
  const oldCustomerId = '11111111-1111-4111-8111-111111111111';
  const newCustomerId = '22222222-2222-4222-8222-222222222222';
  (ApiClient.get as jest.Mock).mockReturnValueOnce(old.promise).mockResolvedValueOnce([
    {
      id: 'new-fraud',
      customerId: newCustomerId,
      caseNumber: 'new case',
      category: 'FRAUD',
      severity: 'HIGH',
      status: 'OPEN',
    },
  ]);
  render(<RiskFraudScreen />);
  fireEvent.change(screen.getByLabelText('Customer UUID'), { target: { value: oldCustomerId } });
  fireEvent.click(screen.getByRole('button', { name: 'Search FRAUD cases' }));
  fireEvent.change(screen.getByLabelText('Customer UUID'), { target: { value: newCustomerId } });
  fireEvent.click(screen.getByRole('button', { name: 'Search FRAUD cases' }));
  expect(await screen.findByText('new case')).toBeTruthy();
  await act(async () => {
    old.resolve([
      {
        id: 'old-fraud',
        customerId: oldCustomerId,
        caseNumber: 'old case',
        category: 'FRAUD',
        severity: 'HIGH',
        status: 'OPEN',
      },
    ]);
    await old.promise;
  });
  expect(screen.queryByText('old case')).toBeNull();
});
test('KYC submission distinguishes an incomplete receipt and keeps successful feedback visible after refresh', async () => {
  principal(['kyc.view', 'kyc.approve']);
  const customerId = '22222222-2222-4222-8222-222222222201';
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) =>
    path.includes('review-workspace/customers')
      ? {
          customer: { id: customerId },
          supportedDecisions: {
            canApprove: true,
            approvalEligibleNow: true,
            approvalEligibleLevel: 'LEVEL_1',
          },
        }
      : {
          customerId: customerId,
          level: 'LEVEL_1',
          status: 'APPROVED',
        },
  );
  (ApiClient.post as jest.Mock).mockResolvedValueOnce({}).mockResolvedValueOnce({
    id: 'assessment',
    customerId: customerId,
    level: 'LEVEL_1',
    status: 'APPROVED',
    assessedBy: 'synthetic',
    reason: null,
    isCurrent: true,
  });
  render(<ComplianceScreen mode="kyc" />);
  fireEvent.change(screen.getByLabelText('Customer UUID'), {
    target: { value: customerId },
  });
  expect(screen.getByRole('button', { name: 'Submit Assessment' })).toHaveProperty(
    'disabled',
    true,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Load KYC evidence dossier' }));
  await screen.findByText(/Eligible tier: LEVEL_1/);
  fireEvent.click(screen.getByRole('button', { name: 'Submit Assessment' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm KYC decision' }));
  expect(await screen.findByText(/Assessment outcome not confirmed/)).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: 'Submit Assessment' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Reload assessment for review' }));
  fireEvent.click(
    await screen.findByRole('button', { name: 'I reviewed the assessment and audit history' }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Submit Assessment' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm KYC decision' }));
  expect(await screen.findByText('KYC assessment submitted.')).toBeTruthy();
  expect(await screen.findByText(/Level LEVEL_1/)).toBeTruthy();
  expect(screen.getByText('KYC assessment submitted.')).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: 'Submit Assessment' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'I reviewed the submitted assessment' }));
  expect(
    (screen.getByRole('button', { name: 'Submit Assessment' }) as HTMLButtonElement).disabled,
  ).toBe(false);
});
test('a 404 does not imply whether the customer or assessment was absent', async () => {
  principal(['kyc.view']);
  (ApiClient.get as jest.Mock).mockRejectedValue(
    Object.assign(new Error('Not found'), { status: 404 }),
  );
  render(<ComplianceScreen mode="kyc" />);
  fireEvent.change(screen.getByLabelText('Customer UUID'), { target: { value: 'missing' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  expect(await screen.findByText('Customer or current KYC assessment not found.')).toBeTruthy();
  expect(screen.queryByText('No KYC assessment found for this customer.')).toBeNull();
});
test('an incomplete case row or a case for another customer is an error, not an empty result', async () => {
  principal(['compliance.manage_case']);
  (ApiClient.get as jest.Mock)
    .mockResolvedValueOnce([
      { id: 'case', customerId: 'one', caseNumber: 'CASE-1', status: 'OPEN', severity: 'HIGH' },
    ])
    .mockResolvedValueOnce([
      {
        id: 'case',
        customerId: 'other',
        caseNumber: 'CASE-1',
        category: 'AML',
        status: 'OPEN',
        severity: 'HIGH',
      },
    ]);
  render(<ComplianceScreen mode="cases" />);
  fireEvent.change(screen.getByLabelText('Customer UUID'), { target: { value: 'one' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  expect(await screen.findByText('Compliance lookup returned an invalid response.')).toBeTruthy();
  expect(screen.queryByText(/No compliance cases match/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  expect(await screen.findByText('Compliance lookup returned an invalid response.')).toBeTruthy();
});
test('MFA KYC reviewers can load and open customer-scoped tier-review queue items', async () => {
  principal(['kyc.view', 'kyc.review']);
  const customerId = '123e4567-e89b-42d3-a456-426614174000';
  (ApiClient.get as jest.Mock)
    .mockResolvedValueOnce([
      {
        customer_id: customerId,
        reason: 'EVIDENCE_REQUIRES_REVIEW',
        policy_version: 2,
        created_at: '2026-11-15T10:00:00.000Z',
        hold_reason: 'IDENTITY_CONFLICT',
      },
    ])
    .mockResolvedValueOnce({ customerId, level: 'LEVEL_1', status: 'PENDING' });

  render(<ComplianceScreen mode="kyc" />);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh review queue' }));
  expect(await screen.findByText('IDENTITY_CONFLICT')).toBeTruthy();
  expect(screen.getByText(customerId)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: `Open KYC review for ${customerId}` }));

  expect(await screen.findByText('KYC: Level LEVEL_1 — Status PENDING')).toBeTruthy();
  expect(ApiClient.get).toHaveBeenNthCalledWith(1, '/internal/kyc/tier-reviews');
  expect(ApiClient.get).toHaveBeenNthCalledWith(2, `/customers/${customerId}/kyc`);
});

test('a customer-context KYC review opens first and keeps broader queues reopenable', async () => {
  principal(['kyc.view', 'kyc.review']);
  const customerId = 'a123e456-e89b-42d3-a456-426614174000';
  (ApiClient.get as jest.Mock).mockResolvedValue({
    customerId,
    level: 'LEVEL_1',
    status: 'PENDING',
  });

  render(<ComplianceScreen mode="kyc" initialCustomerId={customerId} />);
  expect(await screen.findByText('KYC: Level LEVEL_1 — Status PENDING')).toBeTruthy();
  const queues = screen.getByText('Open the operational KYC review queues').closest('details');
  expect(queues?.open).toBe(false);
  expect(
    screen.getByRole('heading', { name: 'Operational KYC customer queue' }).closest('details')
      ?.open,
  ).toBe(false);

  fireEvent.click(screen.getByText('Open the operational KYC review queues'));
  expect(screen.getByRole('heading', { name: 'Operational KYC customer queue' })).toBeTruthy();
  expect(screen.getByText(/Institution-scoped customer KYC queue/)).toBeTruthy();
});

test('supporting KYC evidence and provider context remain available behind explicit disclosures', async () => {
  principal(['kyc.view', 'kyc.review']);
  const customerId = 'b123e456-e89b-42d3-a456-426614174000';
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    path === `/customers/${customerId}/kyc`
      ? Promise.resolve({ customerId, level: 'LEVEL_1', status: 'PENDING' })
      : Promise.resolve({
          customer: { id: customerId, type: 'INDIVIDUAL', status: 'ACTIVE' },
          supportedDecisions: { canApprove: false, approvalEligibleNow: false },
          evidenceStatus: { trustedVerificationEngine: { readerStatus: 'READY' } },
        }),
  );

  render(<ComplianceScreen mode="kyc" initialCustomerId={customerId} />);
  await screen.findByText('KYC: Level LEVEL_1 — Status PENDING');
  fireEvent.click(screen.getByRole('button', { name: 'Load KYC evidence dossier' }));
  await screen.findByText('Customer KYC Review Dossier & Tier Progression');

  expect(
    screen.getByRole('heading', { name: 'Permission-Bounded Customer Evidence' }).closest('details')
      ?.open,
  ).toBe(false);
  expect(
    screen
      .getByRole('heading', { name: 'Active KYC Policy & Provider Routing Context' })
      .closest('details')?.open,
  ).toBe(false);
  fireEvent.click(screen.getByText('Supporting verification and permission-bounded evidence'));
  expect(
    screen.getByRole('heading', { name: 'Permission-Bounded Customer Evidence' }),
  ).toBeTruthy();
  fireEvent.click(screen.getByText('Active policy and provider routing context'));
  expect(
    screen.getByRole('heading', { name: 'Active KYC Policy & Provider Routing Context' }),
  ).toBeTruthy();
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('review-only KYC functions cannot select an approval or rejection', () => {
  principal(['kyc.review']);
  render(<ComplianceScreen mode="kyc" />);
  expect(screen.getByRole('option', { name: 'PENDING' })).toBeTruthy();
  expect(screen.queryByRole('option', { name: 'APPROVED' })).toBeNull();
  expect(screen.queryByRole('option', { name: 'REJECTED' })).toBeNull();
});
test('a new session for the same reviewer clears the prior customer and draft', () => {
  principal(['kyc.view', 'kyc.review']);
  render(<ComplianceScreen mode="kyc" />);
  fireEvent.change(screen.getByLabelText('Customer UUID'), { target: { value: 'one' } });
  fireEvent.change(screen.getByLabelText('Assessment reason (optional)'), {
    target: { value: 'sensitive draft' },
  });
  act(() =>
    useAuthStore.setState((state) => ({
      principal: { ...state.principal!, sessionId: 'new-session' },
    })),
  );
  expect((screen.getByLabelText('Customer UUID') as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText('Assessment reason (optional)') as HTMLInputElement).value).toBe(
    '',
  );
});

test('read-only KYC principals retain reads but cannot submit decisions', () => {
  principal(['kyc.view', 'kyc.approve']);
  act(() =>
    useAuthStore.setState((state) => ({
      principal: { ...state.principal!, readOnlyPrincipal: true },
    })),
  );
  render(<ComplianceScreen mode="kyc" />);
  expect(screen.getByRole('button', { name: 'Search' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Submit Assessment' })).toBeNull();
  expect(ApiClient.post).not.toHaveBeenCalled();
});

test('failed or cross-customer KYC review cannot unlock an uncertain decision', async () => {
  principal(['kyc.view', 'kyc.review']);
  const report = jest.fn();
  (ApiClient.post as jest.Mock).mockResolvedValue({});
  (ApiClient.get as jest.Mock)
    .mockResolvedValueOnce({ customerId: 'other', level: 'LEVEL_1', status: 'APPROVED' })
    .mockRejectedValueOnce(Object.assign(new Error('not found'), { status: 404 }))
    .mockResolvedValueOnce({ customerId: 'one', level: 'NONE', status: 'NOT_STARTED' });
  render(<ComplianceScreen mode="kyc" onComplianceGuardChange={report} />);
  fireEvent.change(screen.getByLabelText('Customer UUID'), { target: { value: 'one' } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit Assessment' }));
  expect(screen.getByRole('dialog', { name: 'Confirm KYC decision?' }).textContent).toContain(
    'one',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Confirm KYC decision' }));
  await screen.findByText(/Assessment outcome not confirmed/);
  expect(report).toHaveBeenLastCalledWith(true, false);
  fireEvent.click(screen.getByRole('button', { name: 'Reload assessment for review' }));
  await screen.findByText(/KYC review response did not match/);
  expect(
    screen.queryByRole('button', { name: 'I reviewed the assessment and audit history' }),
  ).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reload assessment for review' }));
  await screen.findByText(/review remains required/);
  expect(
    screen.queryByRole('button', { name: 'I reviewed the assessment and audit history' }),
  ).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Reload assessment for review' }));
  await screen.findByRole('button', { name: 'I reviewed the assessment and audit history' });
  expect(
    (screen.getByRole('button', { name: 'Submit Assessment' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(
    screen.getByRole('button', { name: 'I reviewed the assessment and audit history' }),
  );
  expect(
    (screen.getByRole('button', { name: 'Submit Assessment' }) as HTMLButtonElement).disabled,
  ).toBe(false);
  expect(ApiClient.post).toHaveBeenCalledTimes(1);
});

test('write-only KYC decisions require explicit externally authorized review after uncertainty', async () => {
  principal(['kyc.approve']);
  (ApiClient.post as jest.Mock).mockRejectedValue(new Error('network lost'));
  render(<ComplianceScreen mode="kyc" />);
  fireEvent.change(screen.getByLabelText('Customer UUID'), { target: { value: 'one' } });
  fireEvent.click(screen.getByRole('button', { name: 'Submit Assessment' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm KYC decision' }));
  await screen.findByText(/Assessment outcome not confirmed/);
  expect(screen.getByText(/independently authorized source/)).toBeTruthy();
  expect(screen.getByText(/fresh read cannot exclude a late commit/)).toBeTruthy();
  expect(ApiClient.get).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole('button', { name: 'I reviewed the assessment and audit history' }),
  );
  expect(
    (screen.getByRole('button', { name: 'Submit Assessment' }) as HTMLButtonElement).disabled,
  ).toBe(false);
});

test('decision draft protects target changes and browser unload', () => {
  principal(['kyc.review']);
  const report = jest.fn();
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  render(<ComplianceScreen mode="kyc" onComplianceGuardChange={report} />);
  fireEvent.change(screen.getByLabelText('Customer UUID'), { target: { value: 'one' } });
  fireEvent.change(screen.getByLabelText('Assessment reason (optional)'), {
    target: { value: 'draft' },
  });
  expect(report).toHaveBeenLastCalledWith(true, false);
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  fireEvent.change(screen.getByLabelText('Customer UUID'), { target: { value: 'two' } });
  expect(screen.getByLabelText('Customer UUID')).toHaveProperty('value', 'one');
  expect(screen.getByLabelText('Assessment reason (optional)')).toHaveProperty('value', 'draft');
  confirm.mockRestore();
});

test('shell navigation protects a KYC decision draft', async () => {
  const { Layout } = await import('../src/screens/authenticated/Layout');
  principal(['kyc.view', 'kyc.review']);
  useAuthStore.setState({ isAuthenticated: true });
  const view = render(<Layout />);
  fireEvent.click(view.getByTestId('nav-kycQueue'));
  fireEvent.change(view.getByLabelText('Customer UUID'), { target: { value: 'one' } });
  fireEvent.change(view.getByLabelText('Assessment reason (optional)'), {
    target: { value: 'draft' },
  });
  fireEvent.click(view.getByTestId('nav-dashboard'));
  expect(view.getByRole('dialog', { name: 'Leave KYC decision review?' })).toBeTruthy();
  fireEvent.click(view.getByRole('button', { name: 'Keep working' }));
  expect(view.getByLabelText('Assessment reason (optional)')).toHaveProperty('value', 'draft');
  fireEvent.click(view.getByTestId('nav-dashboard'));
  fireEvent.click(view.getByRole('button', { name: 'Discard and leave' }));
  expect(view.queryByLabelText('Assessment reason (optional)')).toBeNull();
});

test('identity verification is impossible until the operator records the customer consent', async () => {
  principal(['kyc.view', 'kyc.review']);
  const customerId = '11111111-1111-4111-8111-111111111111';
  // The base KYC read must succeed before the review dossier is requested, so the mock answers by
  // path rather than relying on call order.
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    Promise.resolve(
      path.includes('/review-workspace/customers/')
        ? {
            customer: {
              id: customerId,
              reference: 't1-x',
              kycLevel: 'LEVEL_1',
              kycStatus: 'PASSED',
            },
            consentNotice: {
              version: 'v1.0-ng',
              text: 'I consent to MonieNaija verifying my BVN.',
            },
            evidenceStatus: { trustedVerificationEngine: { consents: [] } },
          }
        : { customerId, level: 'LEVEL_1', status: 'PASSED', customerType: 'INDIVIDUAL' },
    ),
  );
  render(<ComplianceScreen mode="kyc" initialCustomerId={customerId} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Load KYC evidence dossier' }));
  const verify = await screen.findByRole('button', { name: 'Verify identity' });
  // No consent recorded yet: the governed action must be unavailable, not merely discouraged.
  expect((verify as HTMLButtonElement).disabled).toBe(true);
  expect(ApiClient.post as jest.Mock).not.toHaveBeenCalled();
});

test('recording consent sends the attested notice with the verification and reports the consent link', async () => {
  principal(['kyc.view', 'kyc.review']);
  const customerId = '11111111-1111-4111-8111-111111111111';
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    Promise.resolve(
      path.includes('/review-workspace/customers/')
        ? {
            customer: {
              id: customerId,
              reference: 't1-x',
              kycLevel: 'LEVEL_1',
              kycStatus: 'PASSED',
            },
            consentNotice: {
              version: 'v1.0-ng',
              text: 'I consent to MonieNaija verifying my BVN.',
            },
            evidenceStatus: { trustedVerificationEngine: { consents: [] } },
          }
        : { customerId, level: 'LEVEL_1', status: 'PASSED', customerType: 'INDIVIDUAL' },
    ),
  );
  (ApiClient.post as jest.Mock).mockResolvedValue({
    id: 'attempt-1',
    consentId: 'consent-1',
    kind: 'BVN',
    status: 'VERIFIED',
    provider: 'PREMBLY',
    routeVersion: 1,
  });
  render(<ComplianceScreen mode="kyc" initialCustomerId={customerId} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Load KYC evidence dossier' }));
  const verify = await screen.findByRole('button', { name: 'Verify identity' });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.change(screen.getByPlaceholderText('11 digits'), { target: { value: '12345678901' } });
  await act(async () => {
    fireEvent.click(verify);
  });
  const call = (ApiClient.post as jest.Mock).mock.calls[0] as [string, any] | undefined;
  expect(call).toBeDefined();
  const [path, body] = call!;
  expect(path).toBe(`/internal/kyc/review-workspace/customers/${customerId}/verify-identity`);
  // The customer's consent is attested explicitly against the notice version they were read.
  expect(body).toMatchObject({
    kind: 'BVN',
    customerConsentConfirmed: true,
    noticeVersion: 'v1.0-ng',
  });
  expect(String(body.consentRequestId)).toHaveLength(36);
  expect(await screen.findByTestId('kyc-verify-result')).toBeTruthy();
});

test('approval is bound to the current dossier and exact eligible tier; a definitive refusal refreshes eligibility', async () => {
  principal(['kyc.view', 'kyc.approve']);
  const old = '11111111-1111-4111-8111-111111111111';
  const target = '22222222-2222-4222-8222-222222222222';
  const delayed = deferred();
  let eligible = true;
  (ApiClient.get as jest.Mock).mockImplementation(async (path: string) => {
    if (path.endsWith(old)) return delayed.promise;
    return {
      customer: { id: target },
      supportedDecisions: {
        canApprove: true,
        approvalEligibleNow: eligible,
        approvalEligibleLevel: eligible ? 'LEVEL_2' : null,
        approvalBlockedReason: eligible ? null : 'Evidence is no longer current.',
      },
    };
  });
  (ApiClient.post as jest.Mock).mockImplementation(async () => {
    eligible = false;
    throw Object.assign(new Error('Evidence requirements are not satisfied'), { status: 409 });
  });
  render(<ComplianceScreen mode="kyc" />);
  const customer = screen.getByLabelText('Customer UUID');
  const submit = screen.getByRole('button', { name: 'Submit Assessment' });
  fireEvent.change(customer, { target: { value: old } });
  fireEvent.click(screen.getByText('Load KYC evidence dossier'));
  fireEvent.change(customer, { target: { value: target } });
  await act(async () => {
    delayed.resolve({
      customer: { id: old },
      supportedDecisions: {
        canApprove: true,
        approvalEligibleNow: true,
        approvalEligibleLevel: 'LEVEL_1',
      },
    });
    await delayed.promise;
  });
  expect(submit).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByText('Load KYC evidence dossier'));
  await screen.findByText(/Eligible tier: LEVEL_2/);
  fireEvent.click(submit);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm KYC decision' }));
  await screen.findByText(/Assessment refused: Evidence requirements/);
  await screen.findByText('Approval unavailable: Evidence is no longer current.');
  expect(submit).toHaveProperty('disabled', true);
  expect(ApiClient.post).toHaveBeenCalledWith(
    `/customers/${target}/kyc-assessment`,
    expect.objectContaining({ level: 'LEVEL_2', status: 'APPROVED' }),
  );
  expect(screen.queryByText(/outcome not confirmed/i)).toBeNull();
});
