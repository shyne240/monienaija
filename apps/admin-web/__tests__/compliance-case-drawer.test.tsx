import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { ComplianceCaseDrawer } from '../src/components/ComplianceCaseDrawer';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));

const mockGet = ApiClient.get as jest.Mock;
const customerId = '11111111-1111-4111-8111-111111111111';
const caseId = '22222222-2222-4222-8222-222222222222';

const record = {
  id: caseId,
  customerId,
  caseNumber: 'CASE-1',
  category: 'SANCTIONS',
  severity: 'HIGH',
  status: 'OPEN',
  allowedNextStatuses: ['IN_REVIEW'],
  assignedTo: null,
  resolution: null,
  openedAt: '2026-12-20T10:00:00.000Z',
  version: 1,
};

afterEach(() => {
  jest.resetAllMocks();
});

test('K05 a failed comments read is not an empty comment history and retry recovers', async () => {
  let commentsCalls = 0;
  mockGet.mockImplementation(async (url: string) => {
    if (url.endsWith('/comments')) {
      commentsCalls += 1;
      if (commentsCalls === 1) throw Object.assign(new Error('comments boom'), { status: 500 });
      return [];
    }
    if (url.endsWith('/evidence') || url.endsWith('/assignments') || url.endsWith('/history')) {
      return [];
    }
    return record;
  });
  render(<ComplianceCaseDrawer record={record} onClose={jest.fn()} />);
  expect(await screen.findByText(/investigation comments could not be loaded/i)).toBeTruthy();
  expect(screen.queryByText(/No investigation comments recorded yet/i)).toBeNull();
  // The other sections still show their own truthful empty states.
  expect(await screen.findByText(/No evidence references attached yet/i)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Reload investigation comments' }));
  expect(await screen.findByText(/No investigation comments recorded yet/i)).toBeTruthy();
});

test('K05 subresource rows for another case are unverified, never shown', async () => {
  mockGet.mockImplementation(async (url: string) => {
    if (url.endsWith('/evidence')) {
      return [
        {
          id: 'ev-1',
          caseId: '33333333-3333-4333-8333-333333333333',
          documentName: 'Other case evidence',
          documentType: 'SCREENING_REPORT',
          reference: 'EVD-OTHER',
          uploadedBy: 'operator-1',
          createdAt: '2026-12-20T10:00:00.000Z',
        },
      ];
    }
    if (url.endsWith('/comments') || url.endsWith('/assignments') || url.endsWith('/history')) {
      return [];
    }
    return record;
  });
  render(<ComplianceCaseDrawer record={record} onClose={jest.fn()} />);
  expect(await screen.findByText(/case evidence could not be loaded/i)).toBeTruthy();
  expect(screen.queryByText(/Other case evidence/i)).toBeNull();
  expect(screen.queryByText(/No evidence references attached yet/i)).toBeNull();
});
