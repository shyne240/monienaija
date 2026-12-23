import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { InstitutionAdminApi } from '../src/services/institution-admin-api';
import { CustomerInstitutionPanel } from '../src/screens/authenticated/CustomerInstitutionPanel';

jest.mock('../src/services/institution-admin-api', () => ({
  InstitutionAdminApi: { customerEnrolments: jest.fn(), listInstitutions: jest.fn() },
}));

const mockCustomerEnrolments = InstitutionAdminApi.customerEnrolments as jest.Mock;
const mockListInstitutions = InstitutionAdminApi.listInstitutions as jest.Mock;

const customerId = '22222222-2222-4222-8222-222222222203';

afterEach(() => {
  jest.resetAllMocks();
});

describe('C08 Customer institution relationships', () => {
  test('shows enrolment and financial eligibility as two independent values', async () => {
    mockCustomerEnrolments.mockResolvedValueOnce([
      {
        id: 'enr-1',
        reference: 'ENR-001',
        customerId,
        institutionId: 'irewole-mfb',
        status: 'PENDING',
        statusReason: 'Awaiting physical address verification',
        financialEligibility: 'PENDING_KYC',
        kycReuseAuthorized: false,
        consentReference: null,
        policyReference: null,
        approvalId: 'apr-1',
        effectiveFrom: '2026-12-13T10:00:00.000Z',
        effectiveTo: null,
        version: 1,
      },
    ]);
    render(<CustomerInstitutionPanel customerId={customerId} />);
    expect(await screen.findByText('Pending')).toBeTruthy();
    // The frame's load-bearing rule: an active enrolment is NOT eligibility.
    expect(screen.getByText('Pending Kyc')).toBeTruthy();
    expect(screen.getByText('irewole-mfb')).toBeTruthy();
    expect(screen.getByText(/Reason: Awaiting physical address verification/)).toBeTruthy();
    expect(mockCustomerEnrolments).toHaveBeenCalledWith(customerId);
  });

  test('names the missing grant rather than showing an empty relationship list on 403', async () => {
    const forbidden = Object.assign(new Error('Forbidden'), { status: 403 });
    mockCustomerEnrolments.mockRejectedValueOnce(forbidden);
    render(<CustomerInstitutionPanel customerId={customerId} />);
    expect(await screen.findByText(/requires the institution enrolment view grant/i)).toBeTruthy();
    // A bare empty list would be indistinguishable from a permitted customer with no enrolments.
    expect(screen.queryByText(/No institution enrolments are recorded/i)).toBeNull();
  });

  test('states the one-customer-identity rule when there are no enrolments', async () => {
    mockCustomerEnrolments.mockResolvedValueOnce([]);
    render(<CustomerInstitutionPanel customerId={customerId} />);
    await waitFor(() => expect(mockCustomerEnrolments).toHaveBeenCalled());
    expect(await screen.findByText(/No institution enrolments are recorded/i)).toBeTruthy();
    expect(screen.getAllByText(/One customer identity/).length).toBeGreaterThan(0);
    expect(screen.getByText(/An active enrolment does not itself make/i)).toBeTruthy();
  });

  test('refresh re-reads the same contract', async () => {
    mockCustomerEnrolments.mockResolvedValue([]);
    render(<CustomerInstitutionPanel customerId={customerId} />);
    await waitFor(() => expect(mockCustomerEnrolments).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /Refresh/i }));
    await waitFor(() => expect(mockCustomerEnrolments).toHaveBeenCalledTimes(2));
  });

  test('C08 shows the institution name, chips, and hands Manage enrolment to the institution workspace', async () => {
    const onManageEnrolment = jest.fn();
    mockCustomerEnrolments.mockResolvedValueOnce([
      {
        id: 'enr-1',
        reference: 'ENR-001',
        customerId,
        institutionId: 'irewole-mfb',
        status: 'PENDING',
        statusReason: 'Awaiting physical address verification',
        financialEligibility: 'PENDING_KYC',
        kycReuseAuthorized: false,
        consentReference: null,
        policyReference: null,
        approvalId: 'apr-1',
        effectiveFrom: '2026-12-13T10:00:00.000Z',
        effectiveTo: null,
        version: 1,
      },
    ]);
    mockListInstitutions.mockResolvedValueOnce([
      {
        id: 'irewole-mfb',
        reference: 'INST-1',
        code: 'IREWOLE',
        legalName: 'Irewole Microfinance Bank Ltd',
        displayName: 'Irewole Microfinance Bank',
        institutionType: 'MICROFINANCE_BANK',
        status: 'ACTIVE',
      },
    ]);
    render(
      <CustomerInstitutionPanel customerId={customerId} onManageEnrolment={onManageEnrolment} />,
    );
    expect(await screen.findByRole('heading', { name: 'Institution enrolments' })).toBeTruthy();
    expect(await screen.findByText('Irewole Microfinance Bank')).toBeTruthy();
    expect(screen.getByText('Pending')).toBeTruthy();
    expect(screen.getByText('Pending Kyc')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Manage enrolment' }));
    expect(onManageEnrolment).toHaveBeenCalledWith('irewole-mfb');
  });

  test('C08 falls back to the institution id when the institution list is unavailable', async () => {
    mockCustomerEnrolments.mockResolvedValueOnce([
      {
        id: 'enr-1',
        reference: 'ENR-001',
        customerId,
        institutionId: 'irewole-mfb',
        status: 'ACTIVE',
        statusReason: null,
        financialEligibility: 'ELIGIBLE',
        kycReuseAuthorized: false,
        consentReference: null,
        policyReference: null,
        approvalId: 'apr-1',
        effectiveFrom: '2026-12-13T10:00:00.000Z',
        effectiveTo: null,
        version: 1,
      },
    ]);
    mockListInstitutions.mockRejectedValueOnce(
      Object.assign(new Error('Forbidden'), { status: 403 }),
    );
    render(<CustomerInstitutionPanel customerId={customerId} />);
    expect(await screen.findByText('Institution name not loaded')).toBeTruthy();
    expect(screen.getByText('irewole-mfb')).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();
    expect(screen.getByText('Eligible')).toBeTruthy();
    // No navigation handler → no dead Manage enrolment button.
    expect(screen.queryByRole('button', { name: 'Manage enrolment' })).toBeNull();
  });

  test('C08 a failed relationship read is not empty and retry recovers', async () => {
    mockCustomerEnrolments
      .mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 500 }))
      .mockResolvedValueOnce([]);
    render(<CustomerInstitutionPanel customerId={customerId} />);
    expect(await screen.findByText(/institution relationships could not be loaded/i)).toBeTruthy();
    expect(screen.queryByText(/No institution enrolments are recorded/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reload institution relationships' }));
    expect(await screen.findByText(/No institution enrolments are recorded/i)).toBeTruthy();
  });

  test('C08 a malformed or cross-customer read is an error, never empty', async () => {
    mockCustomerEnrolments.mockResolvedValueOnce([
      {
        id: 'enr-x',
        customerId: 'another-customer',
        institutionId: 'inst-1',
        status: 'ACTIVE',
        financialEligibility: 'ELIGIBLE',
      },
    ]);
    render(<CustomerInstitutionPanel customerId={customerId} />);
    expect(await screen.findByText(/institution relationships could not be loaded/i)).toBeTruthy();
    expect(screen.queryByText(/No institution enrolments are recorded/i)).toBeNull();
  });
});
