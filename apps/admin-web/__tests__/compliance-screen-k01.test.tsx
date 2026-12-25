import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ComplianceScreen } from '../src/screens/authenticated/ComplianceScreen';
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

const queue = (items: unknown[]) => ({
  items,
  counts: {
    actionable: items.length,
    pending: items.length,
    rejected: 0,
    notStarted: 0,
    approved: 0,
    tierReviewHolds: 0,
  },
  pagination: { page: 1, totalPages: 1 },
});

beforeEach(() => jest.resetAllMocks());

test('K01 malformed operational queue is an error with reload, never empty or zero counts', async () => {
  principal(['kyc.view']);
  let malformed = true;
  (ApiClient.get as jest.Mock).mockImplementation((path: string) =>
    Promise.resolve(
      path.includes('review-workspace/queue')
        ? malformed
          ? { items: [{ customerId: 'c1' }] }
          : queue([])
        : [],
    ),
  );
  render(<ComplianceScreen mode="kyc" liveWorkspace />);
  expect(
    await screen.findByText(/Operational Held by the automatic checks returned an invalid response/),
  ).toBeTruthy();
  expect(screen.queryByText(/Nobody is waiting/i)).toBeNull();
  expect(screen.queryByTestId('operational-kyc-kpis')).toBeNull();
  malformed = false;
  fireEvent.click(screen.getByRole('button', { name: 'Reload operational KYC queue' }));
  expect(await screen.findByText(/Nobody is waiting/i)).toBeTruthy();
  expect(screen.getByText(/queue read succeeded and returned no customers/)).toBeTruthy();
});

test('K01 empty customer lookup is validation and sends no read', async () => {
  principal(['kyc.view']);
  render(<ComplianceScreen mode="kyc" />);
  fireEvent.click(screen.getByRole('button', { name: "Choose a customer above." }));
  expect(await screen.findByText('Choose a customer first')).toBeTruthy();
  expect(ApiClient.get).not.toHaveBeenCalled();
});

test('K01 denied KYC lookup names the required functions without a search form', () => {
  principal([]);
  render(<ComplianceScreen mode="kyc" />);
  expect(screen.getByText(/Your role cannot see KYC records/i)).toBeTruthy();
  expect(screen.getByText(/Your role cannot see KYC records\./i)).toBeTruthy();
  expect(screen.queryByRole('button', { name: "alert" })).toBeNull();
});
