import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ApiClient } from '../src/services/api-client';
import { CustomerAllowancePanel } from '../src/screens/authenticated/CustomerAllowancePanel';
import { parseStaffCustomerAllowance } from '../src/screens/authenticated/customer-limit-allowance-contract';

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
  },
}));

const customerId = 'dc112e82-df56-41d7-8fca-156ead8823f2';
const allowance = {
  customerId,
  currency: 'NGN',
  asOf: '2026-12-04T10:00:00.000Z',
  products: [
    {
      product: 'WALLET_TRANSFER',
      direction: 'OUTGOING',
      currency: 'NGN',
      configured: true,
      perTransactionMinMinor: '100',
      perTransactionMaxMinor: '1000000',
      walletBalanceMaxMinor: null,
      unlimitedDimensions: ['WEEKLY_AMOUNT'],
      windows: [
        {
          dimension: 'DAILY_AMOUNT',
          period: 'DAILY',
          kind: 'AMOUNT',
          limitMinor: '100000',
          limitCount: null,
          usedMinor: '20000',
          usedCount: null,
          reservedMinor: '10000',
          reservedCount: null,
          remainingMinor: '70000',
          remainingCount: null,
          windowResetsAt: '2026-12-05T00:00:00.000Z',
        },
      ],
    },
  ],
  profileResolution: {
    assignmentProfileResolved: true,
    tierPolicyStatus: 'TIER_POLICY_DISABLED',
  },
  sharedDailyOutbound: {
    status: 'NOT_ENFORCED',
    currency: 'NGN',
    limitMinor: null,
    usedMinor: null,
    reservedMinor: null,
    remainingMinor: null,
    windowResetsAt: null,
  },
};

describe('CustomerAllowancePanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (ApiClient.get as jest.Mock).mockResolvedValue(allowance);
  });

  it('loads only the path-scoped customer projection and presents limits, use, holds, remaining and reset separately from the shared policy', async () => {
    render(<CustomerAllowancePanel customerId={customerId} />);

    await waitFor(() =>
      expect(ApiClient.get).toHaveBeenCalledWith(
        `/internal/limit-allowances/customer/${customerId}?currency=NGN`,
      ),
    );
    expect(await screen.findByText('Wallet Transfer')).toBeTruthy();
    expect(screen.getByText('₦10,000.00')).toBeTruthy();
    expect(screen.getByText('₦200.00 used · ₦100.00 reserved')).toBeTruthy();
    expect(screen.getByText('₦700.00').parentElement?.textContent).toContain('Remaining:');
    expect(screen.getByText(/Resets 5 Dec 2026/)).toBeTruthy();
    expect(screen.getByText('weekly amount limit')).toBeTruthy();
    expect(screen.getByText('Unlimited')).toBeTruthy();
    expect(screen.getByText('Not enforced — this policy is off.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /assign|change|edit/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(ApiClient.get).toHaveBeenCalledTimes(2));
  });

  it('rejects a response for a different customer instead of rendering its amounts', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({
      ...allowance,
      customerId: '9a576df3-36c2-49e2-85f2-f3ac776543de',
    });
    render(<CustomerAllowancePanel customerId={customerId} />);

    expect((await screen.findByRole('alert')).textContent).toContain(
      'allowance could not be loaded',
    );
    expect(screen.queryByText('₦10,000.00')).toBeNull();
  });

  it('fails closed on malformed or mismatched allowance response contracts', () => {
    expect(parseStaffCustomerAllowance(allowance, customerId)).not.toBeNull();
    expect(
      parseStaffCustomerAllowance(allowance, '9a576df3-36c2-49e2-85f2-f3ac776543de'),
    ).toBeNull();
    expect(
      parseStaffCustomerAllowance(
        {
          ...allowance,
          products: [{ ...allowance.products[0], unlimitedDimensions: ['NOT_A_LIMIT_DIMENSION'] }],
        },
        customerId,
      ),
    ).toBeNull();
  });
});
