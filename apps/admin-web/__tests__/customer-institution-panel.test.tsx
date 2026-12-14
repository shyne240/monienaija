import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { InstitutionAdminApi } from '../src/services/institution-admin-api';
import { CustomerInstitutionPanel } from '../src/screens/authenticated/CustomerInstitutionPanel';

jest.mock('../src/services/institution-admin-api', () => ({
  InstitutionAdminApi: { customerEnrolments: jest.fn() },
}));

const mockCustomerEnrolments = InstitutionAdminApi.customerEnrolments as jest.Mock;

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
    expect(screen.getByText('Awaiting physical address verification')).toBeTruthy();
    expect(mockCustomerEnrolments).toHaveBeenCalledWith(customerId);
  });

  test('names the missing grant rather than showing an empty relationship list on 403', async () => {
    const forbidden = Object.assign(new Error('Forbidden'), { status: 403 });
    mockCustomerEnrolments.mockRejectedValueOnce(forbidden);
    render(<CustomerInstitutionPanel customerId={customerId} />);
    expect(
      await screen.findByText(/requires the institution enrolment view grant/i),
    ).toBeTruthy();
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
});
