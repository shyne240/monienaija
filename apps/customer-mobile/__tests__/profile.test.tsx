import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { ProfileScreen } from '../src/screens/authenticated/ProfileScreen';
import { ApiClient, ApiError } from '../src/services/api-client';
import { pushNotifications } from '../src/services/push-notifications';

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
    patch: jest.fn(),
  },
  ApiError: class extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
}));

jest.mock('../src/services/push-notifications', () => ({
  pushNotifications: {
    register: jest.fn(async () => ({ outcome: 'REGISTERED' })),
    notifyConsentChanged: jest.fn(),
  },
}));

jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ status: 'undetermined' })),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
}));

const mockNotifications = jest.requireMock('expo-notifications') as {
  getPermissionsAsync: jest.Mock;
};

jest.mock('../src/store/auth-store', () => ({
  useAuthStore: () => ({
    customerId: 'cust-uuid-888',
    logout: jest.fn(),
  }),
}));

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
  }),
}));

/**
 * V1-CUSTOMER-02 — rewritten against the REAL, authenticated
 * `GET /customers/me` + `GET /customers/me/profile` endpoints. The previous
 * version of this test asserted the legacy unauthenticated
 * `GET /customers/:id` route.
 */
describe('Profile Screen Account Tests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (pushNotifications.register as jest.Mock).mockClear();
    (pushNotifications.notifyConsentChanged as jest.Mock).mockClear();
  });

  test('saves explicit push consent before registering the device', async () => {
    const mockIdentity = {
      id: 'cust-uuid-888',
      reference: 'MN-08012345678',
      type: 'INDIVIDUAL',
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    };
    (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
      if (url === '/customers/me') return Promise.resolve(mockIdentity);
      if (url === '/customers/cust-uuid-888/preferences')
        return Promise.resolve({ notifications: { push: false } });
      if (url === '/customers/me/profile')
        return Promise.resolve({ profile: { displayName: 'Femi Kuti' } });
      if (url === '/customers/me/limits') return Promise.resolve({ products: [] });
      return Promise.reject(new Error('unexpected url'));
    });
    (ApiClient.patch as jest.Mock).mockResolvedValue({ notifications: { push: true } });

    const { getByTestId } = render(<ProfileScreen />);
    const pushSwitch = await waitFor(() => getByTestId('profile-push-preference-switch'));
    expect(mockNotifications.getPermissionsAsync).not.toHaveBeenCalled();
    fireEvent(pushSwitch, 'valueChange', true);

    await waitFor(() => {
      expect(ApiClient.patch).toHaveBeenCalledWith('/customers/cust-uuid-888/preferences', {
        notifications: { push: true },
      });
      expect(pushNotifications.register).toHaveBeenCalledWith('cust-uuid-888', {
        requestPermission: true,
      });
      expect(pushNotifications.notifyConsentChanged).toHaveBeenCalledWith('cust-uuid-888', true);
    });
  });

  test('does not register a device when consent is switched off', async () => {
    const mockIdentity = {
      id: 'cust-uuid-888',
      reference: 'MN-08012345678',
      type: 'INDIVIDUAL',
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    };
    (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
      if (url === '/customers/me') return Promise.resolve(mockIdentity);
      if (url === '/customers/cust-uuid-888/preferences')
        return Promise.resolve({ notifications: { push: true } });
      if (url === '/customers/me/profile')
        return Promise.resolve({ profile: { displayName: 'Femi Kuti' } });
      if (url === '/customers/me/limits') return Promise.resolve({ products: [] });
      return Promise.reject(new Error('unexpected url'));
    });
    (ApiClient.patch as jest.Mock).mockResolvedValue({ notifications: { push: false } });

    const { getByTestId } = render(<ProfileScreen />);
    const pushSwitch = await waitFor(() => getByTestId('profile-push-preference-switch'));
    fireEvent(pushSwitch, 'valueChange', false);

    await waitFor(() => {
      expect(ApiClient.patch).toHaveBeenCalledWith('/customers/cust-uuid-888/preferences', {
        notifications: { push: false },
      });
      expect(pushNotifications.notifyConsentChanged).toHaveBeenCalledWith('cust-uuid-888', false);
    });
    expect(pushNotifications.register).not.toHaveBeenCalled();
  });

  test('should load and display customer identity information correctly', async () => {
    const mockIdentity = {
      id: 'cust-uuid-888',
      reference: 'MN-08012345678',
      type: 'INDIVIDUAL',
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    };
    const mockProfileDetail = {
      profile: { displayName: 'Femi Kuti', legalName: 'Olufemi Anikulapo Kuti' },
    };

    (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
      if (url === '/customers/me') return Promise.resolve(mockIdentity);
      if (url === '/customers/me/profile') return Promise.resolve(mockProfileDetail);
      return Promise.reject(new Error('unexpected url'));
    });

    const { getByText, queryByText } = render(<ProfileScreen />);

    await waitFor(() => {
      expect(ApiClient.get).toHaveBeenCalledWith('/customers/me');
      expect(ApiClient.get).toHaveBeenCalledWith('/customers/me/profile');
      expect(getByText('Femi Kuti')).toBeTruthy();
      expect(getByText('Personal account')).toBeTruthy();
    });
    // ARENA 20 correction: raw customer IDs and audit references never reach customer screens.
    expect(queryByText('Ref: MN-08012345678')).toBeNull();
    expect(queryByText('cust-uuid-888')).toBeNull();
    expect(queryByText('INDIVIDUAL')).toBeNull();
  });

  test('should render error banner when the identity API call fails', async () => {
    (ApiClient.get as jest.Mock).mockRejectedValue(
      new ApiError('Failed to establish contact connection', 500),
    );

    const { getByText } = render(<ProfileScreen />);

    await waitFor(() => {
      expect(getByText('Failed to load profile details.')).toBeTruthy();
    });
  });

  // V1-CUSTOMER-08
  test('renders KYC level/status from the authoritative backend response (previously fetched but never displayed)', async () => {
    const mockIdentity = {
      id: 'cust-uuid-888',
      reference: 'MN-08012345678',
      type: 'INDIVIDUAL',
      status: 'ACTIVE',
      kycLevel: 'LEVEL_2',
      kycStatus: 'APPROVED',
      createdAt: new Date().toISOString(),
    };
    (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
      if (url === '/customers/me') return Promise.resolve(mockIdentity);
      if (url === '/customers/me/profile')
        return Promise.resolve({ profile: { displayName: 'Femi Kuti' } });
      if (url === '/customers/me/limits') return Promise.resolve({ products: [] });
      return Promise.reject(new Error('unexpected url'));
    });

    const { getByText, queryByText } = render(<ProfileScreen />);

    await waitFor(() => {
      // Plain language instead of raw backend codes.
      expect(getByText('Tier 2 · Enhanced')).toBeTruthy();
      expect(getByText('Approved')).toBeTruthy();
      expect(getByText('Active')).toBeTruthy();
    });
    expect(queryByText('LEVEL_2')).toBeNull();
    expect(queryByText('APPROVED')).toBeNull();
    expect(queryByText('ACTIVE')).toBeNull();
  });

  // V1-CUSTOMER-08
  test('a SUSPENDED status is shown verbatim (never overridden to ACTIVE) with a support-contact explanation', async () => {
    const mockIdentity = {
      id: 'cust-uuid-888',
      reference: 'MN-08012345678',
      type: 'INDIVIDUAL',
      status: 'SUSPENDED',
      kycLevel: 'LEVEL_1',
      kycStatus: 'APPROVED',
      createdAt: new Date().toISOString(),
    };
    (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
      if (url === '/customers/me') return Promise.resolve(mockIdentity);
      if (url === '/customers/me/profile')
        return Promise.resolve({ profile: { displayName: 'Femi Kuti' } });
      if (url === '/customers/me/limits') return Promise.resolve({ products: [] });
      return Promise.reject(new Error('unexpected url'));
    });

    const { getByText, queryByText } = render(<ProfileScreen />);

    await waitFor(() => {
      expect(getByText('Suspended')).toBeTruthy();
      expect(getByText(/account is suspended/i)).toBeTruthy();
    });
    expect(queryByText('SUSPENDED')).toBeNull();
  });

  // V1-CUSTOMER-08
  test('renders only configured transaction limits, using customer-safe labels (no raw profile/rule ids ever shown)', async () => {
    const mockIdentity = {
      id: 'cust-uuid-888',
      reference: 'MN-08012345678',
      type: 'INDIVIDUAL',
      status: 'ACTIVE',
      kycLevel: 'LEVEL_1',
      kycStatus: 'APPROVED',
      createdAt: new Date().toISOString(),
    };
    const mockLimits = {
      products: [
        {
          product: 'WALLET_TRANSFER',
          direction: 'OUTGOING',
          configured: true,
          perTransactionMinMinor: null,
          perTransactionMaxMinor: '500000',
          windows: [
            {
              dimension: 'DAILY_AMOUNT',
              period: 'DAILY',
              kind: 'AMOUNT',
              limitMinor: '1000000',
              limitCount: null,
              remainingMinor: '700000',
              remainingCount: null,
            },
          ],
        },
        {
          product: 'CASH_TO_WALLET',
          direction: 'INCOMING',
          configured: false,
          perTransactionMinMinor: null,
          perTransactionMaxMinor: null,
          windows: [],
        },
      ],
    };
    (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
      if (url === '/customers/me') return Promise.resolve(mockIdentity);
      if (url === '/customers/me/profile')
        return Promise.resolve({ profile: { displayName: 'Femi Kuti' } });
      if (url === '/customers/me/limits') return Promise.resolve(mockLimits);
      return Promise.reject(new Error('unexpected url'));
    });

    const { getByText, queryByText } = render(<ProfileScreen />);

    await waitFor(() => {
      expect(getByText('Transaction Limits')).toBeTruthy();
      expect(getByText('Send to Wallet')).toBeTruthy();
      expect(getByText(/Max ₦5,000.00/)).toBeTruthy();
      expect(getByText(/₦7,000.00 of ₦10,000.00/)).toBeTruthy();
      // Unconfigured product never rendered
      expect(queryByText('Cash-In via Agent')).toBeNull();
    });
  });

  // V1-CUSTOMER-08
  test('omits the Transaction Limits card entirely when nothing is configured (never fabricates a limit)', async () => {
    const mockIdentity = {
      id: 'cust-uuid-888',
      reference: 'MN-08012345678',
      type: 'INDIVIDUAL',
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
    };
    (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
      if (url === '/customers/me') return Promise.resolve(mockIdentity);
      if (url === '/customers/me/profile')
        return Promise.resolve({ profile: { displayName: 'Femi Kuti' } });
      if (url === '/customers/me/limits')
        return Promise.resolve({
          products: [
            {
              product: 'WALLET_TRANSFER',
              direction: 'OUTGOING',
              configured: false,
              perTransactionMinMinor: null,
              perTransactionMaxMinor: null,
              windows: [],
            },
          ],
        });
      return Promise.reject(new Error('unexpected url'));
    });

    const { queryByText, getByText } = render(<ProfileScreen />);

    await waitFor(() => {
      expect(getByText('Personal account')).toBeTruthy();
    });
    expect(queryByText('cust-uuid-888')).toBeNull();
    expect(queryByText('Transaction Limits')).toBeNull();
  });

  // ARENA 20 — O24: the account menu exposes the saved-beneficiary management surface.
  test('offers the saved-beneficiaries management entry that opens the O24 screen', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
      if (url === '/customers/me')
        return Promise.resolve({
          id: 'cust-uuid-888',
          reference: 'MN-08012345678',
          type: 'INDIVIDUAL',
          status: 'ACTIVE',
          createdAt: new Date().toISOString(),
        });
      if (url === '/customers/me/profile')
        return Promise.resolve({ profile: { displayName: 'Femi Kuti' } });
      if (url === '/customers/me/limits') return Promise.resolve({ products: [] });
      return Promise.reject(new Error('unexpected url'));
    });
    const v = render(<ProfileScreen />);
    expect(await v.findByTestId('profile-menu-beneficiaries')).toBeTruthy();
    expect(v.getByText('Saved beneficiaries')).toBeTruthy();
    fireEvent.press(v.getByTestId('profile-menu-beneficiaries'));
    expect(mockNavigate).toHaveBeenCalledWith('SavedBeneficiaries');
  });
});
