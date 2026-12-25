import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { FinanceOperationsApi } from '../src/services/finance-operations-api';
import { ReconciliationBreaksPanel } from '../src/screens/authenticated/ReconciliationBreaksPanel';

jest.mock('../src/services/finance-operations-api', () => ({
  FinanceOperationsApi: {
    reconciliationInstitutions: jest.fn(),
    reconciliationBreaks: jest.fn(),
  },
}));
jest.mock('../src/services/banking-admin-api', () => ({
  BankingAdminApi: { resolveException: jest.fn() },
}));

const mockInstitutions = FinanceOperationsApi.reconciliationInstitutions as jest.Mock;
const mockBreaks = FinanceOperationsApi.reconciliationBreaks as jest.Mock;

const institution = { id: 'inst-1', code: 'INST1', name: 'Institution One', status: 'ACTIVE' };

const emptyResult = {
  institution,
  generatedAt: '2026-12-23T10:00:00.000Z',
  sources: [],
  checks: [],
  breaks: [],
  providerReadiness: [],
  reconciliationEstablished: false,
  summary: {
    breaks: 0,
    errors: 0,
    warnings: 0,
    unavailableSources: 1,
    checksRun: 0,
    checksPassed: 0,
    externalExceptionsOpen: 0,
    providerReady: false,
  },
  filters: { source: 'ALL', state: '', from: null, to: null, reference: null },
  scope: { mode: 'INSTITUTIONS', institutionIds: ['inst-1'], platformFunctionGranted: false },
};

afterEach(() => {
  jest.resetAllMocks();
});

test('F12 a failed breaks read is not an empty result and retry recovers to a truthful empty', async () => {
  mockInstitutions.mockResolvedValue({ items: [institution], scope: emptyResult.scope });
  mockBreaks
    .mockRejectedValueOnce(Object.assign(new Error('breaks boom'), { status: 500 }))
    .mockResolvedValueOnce(emptyResult);
  render(<ReconciliationBreaksPanel />);
  expect(await screen.findByText(/The problems could not be loaded/i)).toBeTruthy();
  expect(screen.queryByTestId('reconciliation-breaks-empty')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: "Try again" }));
  expect(await screen.findByTestId('reconciliation-breaks-empty')).toBeTruthy();
  expect(screen.getByText(/Checked\. If something above could not be read, an empty list does not mean everything matches\./i)).toBeTruthy();
});

test('F12 a contradictory established claim is unverified, never a pass', async () => {
  mockInstitutions.mockResolvedValue({ items: [institution], scope: emptyResult.scope });
  mockBreaks.mockResolvedValue({
    ...emptyResult,
    reconciliationEstablished: true,
    summary: { ...emptyResult.summary, unavailableSources: 2 },
  });
  render(<ReconciliationBreaksPanel />);
  expect(await screen.findByText(/The problems could not be read\. Try again\./i)).toBeTruthy();
  expect(screen.queryByText(/Everything matches for this period/i)).toBeNull();
  expect(screen.queryByTestId('reconciliation-breaks-empty')).toBeNull();
});

test('F12 a result for another institution is unverified', async () => {
  mockInstitutions.mockResolvedValue({ items: [institution], scope: emptyResult.scope });
  mockBreaks.mockResolvedValue({
    ...emptyResult,
    institution: { ...institution, id: 'inst-other' },
  });
  render(<ReconciliationBreaksPanel />);
  expect(await screen.findByText(/The problems could not be read\. Try again\./i)).toBeTruthy();
  expect(screen.queryByTestId('reconciliation-breaks-empty')).toBeNull();
});
