import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { KycStatusScreen } from '../src/screens/authenticated/KycStatusScreen';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn() }),
}));

const kycProjection = (overrides: Record<string, unknown> = {}) => ({
  customerId: 'customer-1',
  kycLevel: 'LEVEL_1',
  kycStatus: 'APPROVED',
  assessment: {
    level: 'LEVEL_1',
    status: 'APPROVED',
    reason: null,
    expiresAt: '2027-01-01T00:00:00.000Z',
  },
  policy: { configured: true, version: 3 },
  requirements: {
    level: 'LEVEL_2',
    regulatory: { all: ['PHONE'], any: [['BVN', 'NIN']] },
    operator: { all: ['ADDRESS'], any: [] },
  },
  evidenceAssessment: {
    status: 'UNAVAILABLE',
    reason: 'TRUSTED_EVIDENCE_UNAVAILABLE',
    note: 'MonieNaije cannot yet assess verified identity evidence.',
  },
  lastEvaluation: null,
  manualHold: null,
  upgradePathway: { status: 'EVIDENCE_UNAVAILABLE', nextLevel: 'LEVEL_2' },
  asOf: '2026-11-13T10:00:00.000Z',
  ...overrides,
});

const limitsFixture = {
  customerId: 'customer-1',
  currency: 'NGN',
  asOf: '2026-11-13T10:00:00.000Z',
  products: [
    {
      product: 'WALLET_TRANSFER',
      direction: 'OUTGOING',
      currency: 'NGN',
      configured: true,
      perTransactionMinMinor: '10000',
      perTransactionMaxMinor: '5000000',
      walletBalanceMaxMinor: '50000000',
      windows: [
        {
          dimension: 'product',
          period: 'DAILY',
          kind: 'AMOUNT',
          limitMinor: '2000000',
          limitCount: null,
          remainingMinor: '1500000',
          remainingCount: null,
        },
      ],
    },
    {
      product: 'CASH_TO_CASH',
      direction: 'INCOMING',
      currency: 'NGN',
      configured: false,
      perTransactionMinMinor: null,
      perTransactionMaxMinor: null,
      walletBalanceMaxMinor: null,
      windows: [],
    },
  ],
};

const route = (kyc: unknown, limits: unknown) => {
  (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
    if (url === '/customers/me/kyc') {
      return kyc instanceof Error ? Promise.reject(kyc) : Promise.resolve(kyc);
    }
    if (url === '/customers/me/limits') {
      return limits instanceof Error ? Promise.reject(limits) : Promise.resolve(limits);
    }
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  (ApiClient.post as jest.Mock).mockResolvedValue({
    customer: { status: 'ACTIVE', kycLevel: 'LEVEL_1', kycStatus: 'APPROVED' },
    policy: { configured: true, version: 'test-policy-v1' },
    requirements: null,
    candidateAssessment: {
      status: 'UNAVAILABLE',
      level: null,
      reason: 'TRUSTED_EVIDENCE_UNAVAILABLE',
    },
    consentNotice: null,
    verificationEnabled: false,
    consents: [],
    history: [],
  });
};

describe('KycStatusScreen (real backend policy projection)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('shows the current tier, status and identity review without internal version labels', async () => {
    route(kycProjection(), limitsFixture);
    const { getByText, queryByText } = render(<KycStatusScreen />);

    await waitFor(() => expect(getByText('Current level: Tier 1 · Verified')).toBeTruthy());
    expect(getByText('Approved')).toBeTruthy();
    expect(
      getByText('Your tier follows the requirements MonieNaija currently applies to your account.'),
    ).toBeTruthy();
    expect(getByText(/Latest identity review · Tier 1 · Verified/)).toBeTruthy();
    // ARENA 20 review: internal assessment/policy terminology never reaches customer screens.
    expect(queryByText(/policy version/i)).toBeNull();
    expect(queryByText(/Latest assessment/)).toBeNull();
  });

  test('shows the tier requirement shape without claiming any of it is missing', async () => {
    route(kycProjection(), limitsFixture);
    const { getByText, queryByText, getAllByText } = render(<KycStatusScreen />);

    await waitFor(() => expect(getByText(/What Tier 2 · Enhanced requires/)).toBeTruthy());

    expect(
      getAllByText(/Bank Verification Number \(BVN\) or National Identification Number/).length,
    ).toBeGreaterThan(0);
    expect(getByText(/^• Residential address$/)).toBeTruthy();
    expect(getByText(/not a statement about your verification/)).toBeTruthy();

    // The screen must never assert a failed requirement or a rejection.
    expect(queryByText(/requirement failed|did not meet|rejected/i)).toBeNull();
  });

  test('offers a safe pathway to published requirements without starting identity submission', async () => {
    route(kycProjection(), limitsFixture);
    const { getByText } = render(<KycStatusScreen />);

    const action = await waitFor(() => getByText('See what the upgrade needs'));
    fireEvent.press(action);
    expect(getByText(/not a statement about your verification/)).toBeTruthy();
    expect(ApiClient.post).toHaveBeenCalledWith('/customers/me/kyc/status', {});
    expect(ApiClient.post).not.toHaveBeenCalledWith('/customers/me/kyc/consent', expect.anything());
    expect(ApiClient.post).not.toHaveBeenCalledWith(
      '/customers/me/kyc/verification',
      expect.anything(),
    );
  });

  test('states that an upgrade review is unavailable instead of implying a pass or fail', async () => {
    route(kycProjection(), limitsFixture);
    const { getByText, getAllByText, queryByText } = render(<KycStatusScreen />);

    await waitFor(() => expect(getByText('Verification evidence')).toBeTruthy());
    expect(getAllByText(/cannot open the next tier/).length).toBeGreaterThan(0);
    // ARENA 20 correction: raw internal reason codes never reach customer screens.
    expect(queryByText('TRUSTED_EVIDENCE_UNAVAILABLE')).toBeNull();
  });

  test('surfaces a manual hold as review in progress with no resubmission request', async () => {
    route(
      kycProjection({
        manualHold: { reason: 'IDENTITY_CONFLICT', since: '2026-11-10T09:00:00.000Z' },
        upgradePathway: { status: 'MANUAL_REVIEW', nextLevel: 'LEVEL_2' },
      }),
      limitsFixture,
    );
    const { getByText, queryByText } = render(<KycStatusScreen />);

    await waitFor(() => expect(getByText('Manual review in progress')).toBeTruthy());
    expect(getByText(/compliance reviewer must clear this/)).toBeTruthy();
    expect(queryByText(/please resubmit|upload again/i)).toBeNull();
  });

  test('renders configured limits and hides products that have none', async () => {
    route(kycProjection(), limitsFixture);
    const { getByText, queryByText } = render(<KycStatusScreen />);

    await waitFor(() => expect(getByText('Send to a MonieNaija wallet')).toBeTruthy());
    expect(getByText(/₦20,000\.00 limit · ₦15,000\.00 remaining/)).toBeTruthy();
    // Per-product Pending rows and missing-configuration messages are removed.
    expect(queryByText('No limits are configured for this product.')).toBeNull();
    expect(queryByText('Cash transfer received')).toBeNull();
  });

  test('reports an unconfigured policy instead of inventing requirements', async () => {
    route(
      kycProjection({
        policy: { configured: false, version: null },
        requirements: null,
        kycLevel: 'NONE',
        kycStatus: 'NOT_STARTED',
        assessment: null,
        upgradePathway: { status: 'POLICY_NOT_CONFIGURED', nextLevel: null },
      }),
      { customerId: 'customer-1', currency: 'NGN', asOf: '2026-11-13T10:00:00.000Z', products: [] },
    );
    const { getByText, queryByText } = render(<KycStatusScreen />);

    await waitFor(() => expect(getByText('Current level: Tier 0 · Unverified')).toBeTruthy());
    expect(getByText(/We have not published upgrade requirements/)).toBeTruthy();
    expect(getByText('No spending limits apply to your account right now.')).toBeTruthy();
    expect(queryByText(/What Tier/)).toBeNull();
  });

  // ARENA 20 — N26 (v8 p51): a failed status read shows the dedicated honest state.
  test('shows the dedicated status-couldnt-load state when the KYC read fails', async () => {
    route(new Error('Verification status is temporarily unavailable.'), new Error('down'));
    const { getByText, queryByText, getByTestId } = render(<KycStatusScreen />);

    await waitFor(() => expect(getByText("Your status couldn't load")).toBeTruthy());
    expect(getByTestId('unavailable-illustration', { includeHiddenElements: true })).toBeTruthy();
    expect(getByText('Try again before submitting more information.')).toBeTruthy();
    expect(getByText("We haven't changed your access")).toBeTruthy();
    expect(getByText('Your existing account eligibility still applies.')).toBeTruthy();
    expect(getByText('Refresh status')).toBeTruthy();
    expect(getByText('Get help')).toBeTruthy();
    // No dashboard of unknown values and no invented tier while the read has failed.
    expect(queryByText(/Current level/)).toBeNull();
    expect(queryByText('Tier unavailable')).toBeNull();
    // The raw transport message is not shown as if it were customer guidance.
    expect(queryByText('Verification status is temporarily unavailable.')).toBeNull();
  });
});
