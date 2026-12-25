import React from 'react';
import { Platform } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { ProfileScreen } from '../src/screens/authenticated/ProfileScreen';
import { KycStatusScreen } from '../src/screens/authenticated/KycStatusScreen';
import { TransactionPinScreen } from '../src/screens/authenticated/TransactionPinScreen';
import { ApiClient, ApiError } from '../src/services/api-client';

/**
 * Lane D closeout (O15 / O13+N02-N05+N26+N27 / N28-N30).
 * Every backend call is mocked; no PIN, identity, consent or provider
 * operation is submitted. Blocked-write assertions are explicit per test.
 */
jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
  ApiError: class extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
}));
jest.mock('../src/services/push-notifications', () => ({
  pushNotifications: { register: jest.fn(), notifyConsentChanged: jest.fn() },
}));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(async () => ({ status: 'undetermined' })),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
}));
jest.mock('../src/store/auth-store', () => ({
  useAuthStore: Object.assign(
    () => ({ customerId: 'synthetic-customer', session: null, logout: jest.fn() }),
    { getState: () => ({ customerId: 'synthetic-customer', session: null }) },
  ),
}));
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: jest.fn() }),
  useRoute: () => ({ params: undefined }),
  useFocusEffect: (callback: () => void | (() => void)) => {
    const ReactActual = jest.requireActual('react');
    ReactActual.useEffect(() => callback(), []);
  },
}));

describe('Lane D — Profile / KYC / PIN (mocked, no submissions)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (Platform as { OS: string }).OS = 'ios';
  });

  test('O15 profile: invalid registered date is Unavailable, menu navigates only on press, no writes', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
      if (url === '/customers/me')
        return Promise.resolve({
          id: 'synthetic-customer',
          type: 'INDIVIDUAL',
          status: 'ACTIVE',
          kycLevel: 'LEVEL_1',
          kycStatus: 'APPROVED',
          createdAt: 'not-a-date',
        });
      if (url.endsWith('/profile'))
        return Promise.resolve({ profile: { displayName: 'Synthetic Customer' } });
      return Promise.resolve({ products: [] });
    });
    const view = render(<ProfileScreen />);
    expect(await view.findByText('Synthetic Customer')).toBeTruthy();
    expect(view.getByText('Unavailable')).toBeTruthy();
    expect(view.queryByText('Invalid Date')).toBeNull();
    expect(mockNavigate).not.toHaveBeenCalled();
    fireEvent.press(view.getByTestId('profile-menu-verification'));
    expect(mockNavigate).toHaveBeenCalledWith('KycStatus');
    expect(ApiClient.post).not.toHaveBeenCalled();
    expect(ApiClient.patch).not.toHaveBeenCalled();
  });

  test('O13/N27 KYC: unknown status humanised, verification disabled collects no identity number', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
      if (url === '/customers/me/kyc')
        return Promise.resolve({
          customerId: 'synthetic-customer',
          kycLevel: 'LEVEL_1',
          kycStatus: 'MANUAL_REVIEW',
          assessment: null,
          policy: { configured: true, version: 1 },
          requirements: null,
          evidenceAssessment: { status: 'UNAVAILABLE', reason: 'X', note: 'Synthetic note.' },
          lastEvaluation: null,
          manualHold: null,
          upgradePathway: { status: 'MANUAL_REVIEW', nextLevel: 'LEVEL_2' },
          asOf: '2026-01-12T10:00:00.000Z',
        });
      return Promise.resolve({ products: [] });
    });
    // Read-like workflow status projection only (mocked).
    (ApiClient.post as jest.Mock).mockResolvedValue({
      customer: { status: 'ACTIVE', kycLevel: 'LEVEL_1', kycStatus: 'MANUAL_REVIEW' },
      policy: { configured: true, version: 'synthetic' },
      requirements: null,
      candidateAssessment: { status: 'UNAVAILABLE', level: null, reason: 'X' },
      consentNotice: null,
      verificationEnabled: false,
      consents: [],
      history: [],
    });
    const view = render(<KycStatusScreen />);
    expect(await view.findByText('Manual review')).toBeTruthy();
    expect(view.queryByText('MANUAL_REVIEW')).toBeNull();
    expect(await view.findByText(/Identity verification is not currently enabled/)).toBeTruthy();
    expect(view.queryByPlaceholderText(/BVN|NIN|identity number/i)).toBeNull();
    // Only the mocked status projection was called; no consent/verify write.
    const postPaths = (ApiClient.post as jest.Mock).mock.calls.map((c) => c[0]);
    expect(postPaths).toEqual(['/customers/me/kyc/status']);
  });

  test('N26 KYC status load failure shows dedicated unavailable state, no submission', async () => {
    (ApiClient.get as jest.Mock).mockRejectedValue(new Error('Synthetic outage'));
    (ApiClient.post as jest.Mock).mockRejectedValue(new Error('Synthetic outage'));
    const view = render(<KycStatusScreen />);
    expect(await view.findByText("Your status couldn't load")).toBeTruthy();
    expect(view.getByText('Refresh status')).toBeTruthy();
    const postPaths = (ApiClient.post as jest.Mock).mock.calls.map((c) => c[0]);
    expect(postPaths.every((p: string) => p.endsWith('/status'))).toBe(true);
  });

  test('N28/N30 PIN: client validation blocks submit; mocked rejection clears all PIN fields', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({
      status: 'ACTIVE',
      exists: true,
      accountLocked: false,
      pinVersion: 1,
    });
    const view = render(<TransactionPinScreen />);
    expect(await view.findByTestId('pin-submit-button')).toBeTruthy();
    // Mismatch: no API write at all.
    fireEvent.changeText(view.getByTestId('pin-current-input'), '1234');
    fireEvent.changeText(view.getByTestId('pin-new-input'), '5678');
    fireEvent.changeText(view.getByTestId('pin-confirm-input'), '9999');
    await act(async () => {
      fireEvent.press(view.getByTestId('pin-submit-button'));
    });
    expect(await view.findByTestId('pin-error')).toBeTruthy();
    expect(ApiClient.post).not.toHaveBeenCalled();

    // Mocked server rejection (N30): fields cleared, still ACTIVE form.
    (ApiClient.post as jest.Mock).mockRejectedValueOnce(
      new ApiError('Current PIN is incorrect', 401),
    );
    fireEvent.changeText(view.getByTestId('pin-current-input'), '0000');
    fireEvent.changeText(view.getByTestId('pin-new-input'), '5678');
    fireEvent.changeText(view.getByTestId('pin-confirm-input'), '5678');
    await act(async () => {
      fireEvent.press(view.getByTestId('pin-submit-button'));
    });
    await waitFor(() =>
      expect(
        view.getByText("Your current PIN wasn't accepted. Check it before trying again."),
      ).toBeTruthy(),
    );
    expect(view.getByTestId('pin-current-input').props.value).toBe('');
    expect(view.getByTestId('pin-new-input').props.value).toBe('');
    expect(view.getByTestId('pin-confirm-input').props.value).toBe('');
    expect(ApiClient.post).toHaveBeenCalledTimes(1); // mocked only, no real PIN op
  });
});
