import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { HomeScreen } from '../src/screens/authenticated/HomeScreen';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
    post: jest.fn(),
  },
}));

jest.mock('../src/store/auth-store', () => ({
  useAuthStore: () => ({
    customerId: 'test-customer-uuid',
    logout: jest.fn(),
  }),
}));

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn().mockResolvedValue(true),
}));

const mockNavigate = jest.fn();
/**
 * The focus effect currently registered by HomeScreen's useFocusEffect. The mock runs a given
 * effect once when its identity first appears (the real hook runs on focus, not on every
 * render); tests re-invoke `mockFocusEffect` to simulate the screen regaining focus.
 */
let mockFocusEffect: (() => void) | null = null;
let mockLastFocusEffect: (() => void) | null = null;
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
  useFocusEffect: (effect: () => void) => {
    mockFocusEffect = effect;
    if (effect !== mockLastFocusEffect) {
      mockLastFocusEffect = effect;
      effect();
    }
  },
}));

const dashboardFixture = (overrides: Record<string, unknown> = {}) => ({
  identity: {
    id: 'customer-1',
    reference: 'CUS-0001',
    type: 'INDIVIDUAL',
    status: 'ACTIVE',
    kycLevel: 'LEVEL_1',
    kycStatus: 'APPROVED',
    createdAt: '2026-10-01T09:00:00.000Z',
  },
  profile: { id: 'profile-1', displayName: 'Amaka Obi', legalName: 'Amaka Obi' },
  balance: {
    wallets: [{ id: 'wallet-uuid-999', currency: 'NGN', status: 'ACTIVE', balanceMinor: '250000' }],
    primary: { id: 'wallet-uuid-999', currency: 'NGN', status: 'ACTIVE', balanceMinor: '250000' },
  },
  receivingIdentity: '08031234567',
  recentTransactions: { items: [] },
  ...overrides,
});

const kycFixture = (overrides: Record<string, unknown> = {}) => ({
  customerId: 'customer-1',
  kycLevel: 'LEVEL_1',
  kycStatus: 'APPROVED',
  assessment: { level: 'LEVEL_1', status: 'APPROVED', reason: null, expiresAt: null },
  policy: { configured: true, version: 1 },
  requirements: {
    level: 'LEVEL_2',
    regulatory: { all: ['PHONE'], any: [['BVN']] },
    operator: { all: [], any: [] },
  },
  evidenceAssessment: {
    status: 'UNAVAILABLE',
    reason: 'TRUSTED_EVIDENCE_UNAVAILABLE',
    note: 'Evidence cannot be assessed.',
  },
  lastEvaluation: null,
  manualHold: null,
  upgradePathway: { status: 'EVIDENCE_UNAVAILABLE', nextLevel: 'LEVEL_2' },
  asOf: '2026-11-13T10:00:00.000Z',
  ...overrides,
});

const routeGet = (mocks: { dashboard: unknown; kyc: unknown; activation?: unknown }) =>
  (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
    if (url === '/customers/me/dashboard') return Promise.resolve(mocks.dashboard);
    if (url === '/customers/me/kyc') return Promise.resolve(mocks.kyc);
    if (url === '/customers/me/activation' && mocks.activation !== undefined)
      return Promise.resolve(mocks.activation);
    return Promise.reject(new Error(`unexpected url ${url}`));
  });

const activationFixture = (overrides: Record<string, unknown> = {}) => ({
  customerId: 'test-customer-uuid',
  customerStatus: 'ACTIVE',
  kyc: {
    level: 'LEVEL_1',
    status: 'APPROVED',
    assessment: { level: 'LEVEL_1', status: 'APPROVED', expiresAt: null, reason: null },
  },
  customerClass: {
    configured: true,
    classCode: 'STANDARD',
    className: 'Standard',
    source: 'DEFAULT',
    effectiveFrom: null,
  },
  financialEligibility: 'ELIGIBLE',
  onboardingWorkflow: { status: 'COMPLETED', eligibility: 'ELIGIBLE', completed: true },
  requirements: [
    { code: 'phone_verified', label: 'Phone verified', state: 'MET' },
    { code: 'identity_evidence', label: 'Identity verified by an approved provider', state: 'MET' },
    { code: 'wallet', label: 'Wallet provisioned', state: 'OUTSTANDING' },
  ],
  outstanding: ['wallet'],
  activatable: true,
  wallet: null,
  wallets: [],
  evaluatedAt: '2026-11-23T06:00:00.000Z',
  ...overrides,
});

/**
 * ARENA 4 — the dashboard now reads ONE backend projection (`GET /customers/me/dashboard`) plus the
 * customer KYC projection, instead of composing `/me/wallets` and `/me/transactions` in the client.
 * Every assertion below checks that a value the backend returned is rendered as returned, and that
 * absent data is presented as absent rather than filled in.
 */
describe('HomeScreen banking dashboard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFocusEffect = null;
    mockLastFocusEffect = null;
  });

  test('renders the backend balance, greeting name and receiving number', async () => {
    routeGet({ dashboard: dashboardFixture(), kyc: kycFixture() });

    const { getByText, getAllByText } = render(<HomeScreen />);

    await waitFor(() => {
      expect(ApiClient.get).toHaveBeenCalledWith('/customers/me/dashboard');
      expect(getByText('Amaka Obi')).toBeTruthy();
      expect(getByText('₦2,500.00')).toBeTruthy();
      expect(getAllByText('08031234567').length).toBeGreaterThan(0);
    });

    // The receivable figure is presented as a receiving number, not as an invented NUBAN.
    expect(getByText('Your receiving number')).toBeTruthy();
  });

  test('ARENA 20: reloads the dashboard when Home regains focus after activity elsewhere', async () => {
    routeGet({ dashboard: dashboardFixture(), kyc: kycFixture() });
    render(<HomeScreen />);

    await waitFor(() => expect(ApiClient.get).toHaveBeenCalledWith('/customers/me/dashboard'));
    const dashboardCalls = () =>
      (ApiClient.get as jest.Mock).mock.calls.filter(([url]) => url === '/customers/me/dashboard')
        .length;
    const before = dashboardCalls();

    // Simulate returning to Home (e.g. after funding or a completed transfer elsewhere).
    expect(mockFocusEffect).not.toBeNull();
    mockFocusEffect!();

    await waitFor(() => expect(dashboardCalls()).toBeGreaterThan(before));
  });

  test('hides the balance on request without changing the underlying value', async () => {
    routeGet({ dashboard: dashboardFixture(), kyc: kycFixture() });
    const { getByText, queryByText, getByLabelText } = render(<HomeScreen />);

    await waitFor(() => expect(getByText('₦2,500.00')).toBeTruthy());

    fireEvent.press(getByLabelText('Hide balance'));

    expect(queryByText('₦2,500.00')).toBeNull();
    expect(getByText('••••••')).toBeTruthy();

    fireEvent.press(getByLabelText('Show balance'));
    expect(getByText('₦2,500.00')).toBeTruthy();
  });

  test('explains a customer record with no provisioned wallet instead of showing a balance', async () => {
    routeGet({
      dashboard: dashboardFixture({
        balance: { wallets: [], primary: null },
        receivingIdentity: null,
      }),
      kyc: kycFixture({ kycLevel: 'NONE', kycStatus: 'NOT_STARTED' }),
    });

    const { getByText, queryByText } = render(<HomeScreen />);

    await waitFor(() => expect(getByText('Your wallet is not ready yet')).toBeTruthy());

    expect(queryByText('Available balance')).toBeNull();
    expect(getByText('Contact support')).toBeTruthy();
    // Readiness is only fetched when there is no wallet; with no activation route mock available
    // the card stays explanatory and offers no provisioning action.
    expect(queryByText('Set up my wallet')).toBeNull();
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test('renders recent unified transactions and opens the receipt', async () => {
    routeGet({
      dashboard: dashboardFixture({
        recentTransactions: {
          items: [
            {
              id: 'transfer-1',
              type: 'WALLET_TRANSFER',
              narration: 'Rent split',
              reference: 'ref-1',
              amountMinor: '5000',
              currency: 'NGN',
              direction: 'SENT',
              status: 'COMPLETED',
              createdAt: '2026-11-12T08:00:00.000Z',
            },
          ],
        },
      }),
      kyc: kycFixture(),
    });

    const { getByText, getByLabelText } = render(<HomeScreen />);

    await waitFor(() => expect(getByText('Rent split')).toBeTruthy());
    fireEvent.press(getByLabelText(/Rent split/));

    expect(mockNavigate).toHaveBeenCalledWith('TransactionDetail', {
      transactionId: 'transfer-1',
      preview: expect.objectContaining({ reference: 'ref-1', status: 'COMPLETED' }),
    });
  });

  test('shows the real tier and an honest upgrade pathway, never a fabricated rejection', async () => {
    routeGet({ dashboard: dashboardFixture(), kyc: kycFixture() });
    const { getByText, getAllByText, queryByText } = render(<HomeScreen />);

    await waitFor(() => expect(getByText('Tier 1 · Verified')).toBeTruthy());

    expect(getAllByText('Approved').length).toBeGreaterThan(0);
    expect(getByText('Your Tier 2 · Enhanced upgrade is not available yet')).toBeTruthy();
    expect(queryByText(/unmet|failed requirement/i)).toBeNull();
  });

  test('reports a wallet load failure with the approved design state and offers refresh, not a balance', async () => {
    (ApiClient.get as jest.Mock).mockRejectedValue(new Error('Network request failed'));

    const { getByText, queryByText } = render(<HomeScreen />);

    await waitFor(() => expect(getByText('Your wallet couldn’t load')).toBeTruthy());

    expect(getByText('We can’t show your balance right now.')).toBeTruthy();
    expect(getByText('Check before you transact')).toBeTruthy();
    expect(getByText('Refresh your wallet before starting a payment.')).toBeTruthy();
    expect(getByText('Refresh wallet')).toBeTruthy();
    expect(getByText('Get help')).toBeTruthy();
    expect(queryByText('Available balance')).toBeNull();
    // v8 p41 shows the banner as the whole wallet state: a failed read must never
    // render the contradictory "No wallet provisioned yet" card underneath it.
    expect(queryByText('Your wallet is not ready yet')).toBeNull();
    expect(queryByText('Contact support')).toBeNull();
  });
});

describe('HomeScreen customer-owned wallet activation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('offers activation only when every backend requirement is met', async () => {
    routeGet({
      dashboard: dashboardFixture({
        balance: { wallets: [], primary: null },
        receivingIdentity: null,
      }),
      kyc: kycFixture({ kycLevel: 'LEVEL_1', kycStatus: 'APPROVED' }),
      activation: activationFixture(),
    });

    const { getByText } = render(<HomeScreen />);

    await waitFor(() =>
      expect(getByText('Every requirement is met. You can set up your wallet now.')).toBeTruthy(),
    );
    expect(getByText('Set up my wallet')).toBeTruthy();
  });

  test('lists what is outstanding and offers no action when the account is not ready', async () => {
    routeGet({
      dashboard: dashboardFixture({
        balance: { wallets: [], primary: null },
        receivingIdentity: null,
      }),
      kyc: kycFixture({ kycLevel: 'NONE', kycStatus: 'NOT_STARTED' }),
      activation: activationFixture({
        activatable: false,
        customerStatus: 'DRAFT',
        financialEligibility: 'NOT_ELIGIBLE',
        requirements: [
          { code: 'phone_verified', label: 'Phone verified', state: 'MET' },
          {
            code: 'kyc_assessment',
            label: 'KYC assessment approved',
            state: 'OUTSTANDING',
          },
          {
            code: 'identity_evidence',
            label: 'Identity verified by an approved provider',
            state: 'UNAVAILABLE',
          },
          { code: 'wallet', label: 'Wallet provisioned', state: 'OUTSTANDING' },
        ],
        outstanding: ['kyc_assessment', 'identity_evidence', 'wallet'],
      }),
    });

    const { getByText, queryByText } = render(<HomeScreen />);

    await waitFor(() =>
      expect(getByText('Your account is not ready for a wallet yet:')).toBeTruthy(),
    );
    expect(getByText(/KYC assessment approved/)).toBeTruthy();
    // An unreadable dependency is labelled as such instead of being shown as a customer failure.
    expect(getByText(/could not be confirmed/)).toBeTruthy();
    expect(queryByText('Set up my wallet')).toBeNull();
  });

  test('activates with a stable idempotency key and reports the result', async () => {
    routeGet({
      dashboard: dashboardFixture({
        balance: { wallets: [], primary: null },
        receivingIdentity: null,
      }),
      kyc: kycFixture({ kycLevel: 'LEVEL_1', kycStatus: 'APPROVED' }),
      activation: activationFixture(),
    });
    (ApiClient.post as jest.Mock).mockResolvedValue({
      customerId: 'test-customer-uuid',
      activated: true,
      replayed: false,
      currency: 'NGN',
      wallet: {
        walletId: 'wallet-1',
        provisioningWalletId: 'provisioning-1',
        currency: 'NGN',
        status: 'ACTIVE',
        balanceHint: 'LEDGER_DERIVED',
      },
      checks: { customerActive: true, verifiedPrimaryPhone: true, onboardingCompleted: true },
      activatedAt: '2026-11-23T06:00:00.000Z',
    });

    const { getByText } = render(<HomeScreen />);
    await waitFor(() => expect(getByText('Set up my wallet')).toBeTruthy());
    fireEvent.press(getByText('Set up my wallet'));

    await waitFor(() => expect(getByText(/Your NGN wallet is ready/)).toBeTruthy());
    expect(ApiClient.post).toHaveBeenCalledWith(
      '/customers/me/activation',
      {},
      { idempotencyKey: 'activate.test-customer-uuid.primary-wallet' },
    );
  });

  test('reports a refusal from the backend instead of claiming success', async () => {
    routeGet({
      dashboard: dashboardFixture({
        balance: { wallets: [], primary: null },
        receivingIdentity: null,
      }),
      kyc: kycFixture({ kycLevel: 'LEVEL_1', kycStatus: 'APPROVED' }),
      activation: activationFixture(),
    });
    (ApiClient.post as jest.Mock).mockRejectedValue(
      new Error('Account activation by MonieNaija is required before a wallet can be provisioned'),
    );

    const { getByText } = render(<HomeScreen />);
    await waitFor(() => expect(getByText('Set up my wallet')).toBeTruthy());
    fireEvent.press(getByText('Set up my wallet'));

    await waitFor(() => expect(getByText(/activation by MonieNaija is required/i)).toBeTruthy());
  });

  test('ARENA 20: separate transfer shortcuts open their own routes and the footer tabs render', async () => {
    routeGet({ dashboard: dashboardFixture(), kyc: kycFixture() });
    const screen = render(<HomeScreen />);
    await waitFor(() => expect(screen.getByText('To MonieNaija')).toBeTruthy());
    expect(screen.getByText('To Banks')).toBeTruthy();
    expect(screen.getByText('Add money')).toBeTruthy();
    fireEvent.press(screen.getByText('To MonieNaija'));
    expect(mockNavigate).toHaveBeenCalledWith('SendMoney');
    fireEvent.press(screen.getByText('To Banks'));
    expect(mockNavigate).toHaveBeenCalledWith('BankTransfer');
    fireEvent.press(screen.getByLabelText('Open saved recipients'));
    expect(mockNavigate).toHaveBeenCalledWith('SavedBeneficiaries');
    // Approved footer: Home / Transfer / History / Profile (History also exists as a tile).
    expect(screen.getByText('Home')).toBeTruthy();
    expect(screen.getAllByText('Transfer').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('History').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Profile')).toBeTruthy();
  });
});
