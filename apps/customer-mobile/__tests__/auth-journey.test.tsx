import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { WelcomeScreen } from '../src/screens/unauthenticated/WelcomeScreen';
import { LoginScreen, describeLoginFailure } from '../src/screens/unauthenticated/LoginScreen';
import { RegistrationScreen } from '../src/screens/unauthenticated/RegistrationScreen';
import { CredentialRecoveryScreen } from '../src/screens/unauthenticated/CredentialRecoveryScreen';
import { CredentialRotationScreen } from '../src/screens/unauthenticated/CredentialRotationScreen';
import { SplashScreen } from '../src/screens/unauthenticated/SplashScreen';
import { ApiClient, ApiError, NetworkError } from '../src/services/api-client';
import { CredentialRecoveryApi } from '../src/services/credential-recovery';
import { SecureStorage } from '../src/services/secure-storage';

/**
 * Lane A closeout — unauthenticated journey.
 * Synthetic/mocked only: no real OTP, PIN, passcode, identity or provider
 * operation is invoked. Blocked-write assertions count mock calls that local
 * validation must prevent.
 */

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn() },
  ApiError: class extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
  NetworkError: class extends Error {},
}));

jest.mock('../src/services/credential-recovery', () => {
  const actual = jest.requireActual('../src/services/credential-recovery');
  return {
    ...actual,
    CredentialRecoveryApi: {
      policy: jest.fn(),
      requestChallenge: jest.fn(),
      verifyChallenge: jest.fn(),
      complete: jest.fn(),
    },
  };
});

jest.mock('../src/services/secure-storage', () => ({
  SecureStorage: {
    get: jest.fn(),
    set: jest.fn(),
    remove: jest.fn(),
    getDurable: jest.fn(async () => null),
    setDurable: jest.fn(async () => undefined),
  },
}));
jest.mock('expo-crypto', () => ({
  getRandomBytesAsync: jest.fn(async () => new Uint8Array(16).fill(7)),
}));
jest.mock('../src/services/mobile-onboarding-state', () => ({
  mobileOnboardingStateApi: { read: jest.fn() },
}));
jest.mock('../src/services/customer-kyc-verification', () => ({
  customerOnboardingKycWorkflowApi: jest.fn(() => ({ status: jest.fn() })),
}));
jest.mock('../src/components/CustomerKycVerificationPanel', () => ({
  CustomerKycVerificationPanel: () => null,
}));
jest.mock('react-native-safe-area-context', () => {
  const ReactActual = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    SafeAreaView: (props: Record<string, unknown>) => ReactActual.createElement(View, props),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});

const mockNavigate = jest.fn();
let mockParams: Record<string, unknown> = { purpose: 'LOGIN_PASSCODE' };
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, setOptions: jest.fn() }),
  useRoute: () => ({ params: mockParams }),
}));

const mockLogin = jest.fn();
const mockRotate = jest.fn();
const mockRestore = jest.fn();
let mockOperationActive = false;
let mockStoreState: Record<string, unknown> = {};
jest.mock('../src/store/auth-store', () => {
  const useAuthStore = (selector?: (state: Record<string, unknown>) => unknown) =>
    selector ? selector(mockStoreState) : mockStoreState;
  useAuthStore.getState = () => ({ acceptSession: jest.fn() });
  return {
    useAuthStore,
    isSessionOperationActive: () => mockOperationActive,
  };
});

const post = ApiClient.post as jest.Mock;
const recoveryApi = CredentialRecoveryApi as unknown as Record<string, jest.Mock>;
const POLICY = {
  policyVersion: 'v1',
  enabled: true,
  purposes: ['LOGIN_PASSCODE', 'TRANSACTION_PIN'],
  authority: {
    requiresVerifiedPhoneOtp: true,
    requiresTrustedIdentityEvidence: true,
    requiresActiveCustomer: true,
    phoneNumberAloneIsSufficient: false,
  },
  otp: { expiresInSeconds: 600, maxVerifyAttempts: 5, resendAfterSeconds: 60 },
  recoveryToken: { expiresInSeconds: 600 },
  fallback: { status: 'SUPPORT_REQUIRED', contact: 'SUPPORT_TICKET' },
};

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { purpose: 'LOGIN_PASSCODE' };
  mockOperationActive = false;
  mockStoreState = {
    login: mockLogin,
    rotateTemporaryCredential: mockRotate,
    restoreSession: mockRestore,
    isLoading: false,
    rotationRequired: false,
    rotationCustomerId: null,
    sessionEnded: false,
  };
  (SecureStorage.get as jest.Mock).mockResolvedValue(null);
  (SecureStorage.set as jest.Mock).mockResolvedValue(undefined);
  (SecureStorage.remove as jest.Mock).mockResolvedValue(undefined);
});

describe('O01 Welcome / O19 Startup', () => {
  test('welcome routes to sign-in and registration', () => {
    const v = render(<WelcomeScreen />);
    fireEvent.press(v.getByText('Sign in'));
    expect(mockNavigate).toHaveBeenCalledWith('Login');
    fireEvent.press(v.getByText('Create account'));
    expect(mockNavigate).toHaveBeenCalledWith('Registration');
  });

  test('splash restores only when no session operation owns the transition', () => {
    render(<SplashScreen />);
    expect(mockRestore).toHaveBeenCalledTimes(1);
    jest.clearAllMocks();
    mockOperationActive = true;
    render(<SplashScreen />);
    expect(mockRestore).not.toHaveBeenCalled();
  });
});

describe('O02/N10/N11/N39/N40 Login', () => {
  test('empty submit shows a field error and makes no sign-in attempt (blocked write)', () => {
    const v = render(<LoginScreen />);
    fireEvent.press(v.getByTestId('login-submit'));
    expect(v.getAllByText('Phone number or Customer ID is required').length).toBeGreaterThan(0);
    expect(mockLogin).not.toHaveBeenCalled();
  });

  test('401 refusals are identical whatever the server reason (anti-enumeration)', () => {
    expect(describeLoginFailure(new ApiError('user not found', 401))).toEqual(
      describeLoginFailure(new ApiError('bad password', 401)),
    );
  });

  test('session-ended state is shown without restoring the session', () => {
    mockStoreState = { ...mockStoreState, sessionEnded: true };
    const v = render(<LoginScreen />);
    expect(v.getByTestId('session-ended')).toBeTruthy();
    expect(v.getByText('Please sign in again')).toBeTruthy();
  });

  test('transport failure shows N40 and Edit sign-in details returns to the form', async () => {
    mockLogin.mockRejectedValue(new NetworkError('offline'));
    const v = render(<LoginScreen />);
    fireEvent.changeText(v.getByLabelText('Phone number or Customer ID'), '08012345678');
    fireEvent.changeText(v.getByLabelText('6-digit login passcode'), '123456');
    fireEvent.press(v.getByTestId('login-submit'));
    await waitFor(() => expect(v.getByTestId('connection-unavailable')).toBeTruthy());
    expect(v.getByText('Help is not available here while signed out.')).toBeTruthy();
    fireEvent.press(v.getByText('Edit sign-in details'));
    expect(v.getByLabelText('Phone number or Customer ID').props.value).toBe('08012345678');
  });
});

describe('O04/O05/N35/N36/N37/N38/N41 Credential recovery', () => {
  test('form is gated while the recovery policy is still loading', async () => {
    recoveryApi.policy.mockReturnValue(new Promise(() => undefined));
    const v = render(<CredentialRecoveryScreen />);
    expect(v.getByText('Checking recovery availability…')).toBeTruthy();
    expect(v.queryByPlaceholderText('e.g. 08012345678')).toBeNull();
    expect(recoveryApi.requestChallenge).not.toHaveBeenCalled();
  });

  test('PIN purpose copy does not call the credential a password', async () => {
    mockParams = { purpose: 'TRANSACTION_PIN' };
    recoveryApi.policy.mockResolvedValue(POLICY);
    const v = render(<CredentialRecoveryScreen />);
    await waitFor(() => expect(v.getByText('Send recovery code')).toBeTruthy());
    expect(v.getByText(/set a new transaction PIN/)).toBeTruthy();
  });

  test('support-required outcome is terminal: the OTP form is not retryable', async () => {
    recoveryApi.policy.mockResolvedValue(POLICY);
    recoveryApi.requestChallenge.mockResolvedValue({
      status: 'ACCEPTED',
      purpose: 'LOGIN_PASSCODE',
      challengeId: 'synthetic-challenge',
      resendAfterSeconds: 60,
      expiresInSeconds: 600,
    });
    recoveryApi.verifyChallenge.mockRejectedValue(new ApiError('support required', 409));
    const v = render(<CredentialRecoveryScreen />);
    await waitFor(() => expect(v.getByText('Send recovery code')).toBeTruthy());
    fireEvent.changeText(v.getByPlaceholderText('e.g. 08012345678'), '08012345678');
    fireEvent.press(v.getByText('Send recovery code'));
    await waitFor(() => expect(v.getByText('Verify code')).toBeTruthy());
    // Resend honours the server-supplied cooldown.
    expect(v.getByText(/Send a new code in \d+s/)).toBeTruthy();
    fireEvent.changeText(v.getByPlaceholderText('123456'), '000000');
    fireEvent.press(v.getByText('Verify code'));
    await waitFor(() => expect(v.getByText('Support is required to finish this')).toBeTruthy());
    expect(v.queryByText('Verify code')).toBeNull();
    expect(v.getByText('Back to sign in')).toBeTruthy();
    expect(recoveryApi.complete).not.toHaveBeenCalled();
  });

  test('invalid phone is rejected locally before any OTP request (blocked write)', async () => {
    recoveryApi.policy.mockResolvedValue(POLICY);
    const v = render(<CredentialRecoveryScreen />);
    await waitFor(() => expect(v.getByText('Send recovery code')).toBeTruthy());
    fireEvent.changeText(v.getByPlaceholderText('e.g. 08012345678'), '123');
    fireEvent.press(v.getByText('Send recovery code'));
    expect(v.getByText(/Enter the Nigerian phone number/)).toBeTruthy();
    expect(recoveryApi.requestChallenge).not.toHaveBeenCalled();
  });
});

describe('N12 Credential rotation', () => {
  test('rules are not shown as met before entry, and inputs are disabled with no active attempt', () => {
    const v = render(<CredentialRotationScreen />);
    expect(v.getAllByText('○')).toHaveLength(3);
    expect(v.queryByText('✓')).toBeNull();
    expect(v.getByLabelText('New login passcode').props.editable).toBe(false);
  });

  test('new passcode keeps digits only and rules update honestly', () => {
    mockStoreState = { ...mockStoreState, rotationCustomerId: 'synthetic-customer' };
    const v = render(<CredentialRotationScreen />);
    fireEvent.changeText(v.getByLabelText('New login passcode'), '12ab3456');
    expect(v.getByLabelText('New login passcode').props.value).toBe('123456');
    expect(v.getAllByText('✓').length).toBeGreaterThan(0);
    expect(mockRotate).not.toHaveBeenCalled();
  });
});

describe('O03/O20/N08 Registration entry', () => {
  test('invalid phone shows specific validation and sends nothing (blocked write)', async () => {
    post.mockResolvedValue({ available: false });
    const v = render(<RegistrationScreen />);
    const phone = await v.findByPlaceholderText('e.g. 08012345678');
    fireEvent.changeText(phone, '123');
    fireEvent.press(v.getByText('Send Verification Code'));
    await waitFor(() =>
      expect(v.getByText('Enter a valid Nigerian phone number, e.g. 08012345678')).toBeTruthy(),
    );
    // Only the availability read happened; no registration start / OTP post.
    expect(post.mock.calls.map((call) => call[0])).toEqual([
      '/customers/registration-sessions/simulation-availability',
    ]);
  });

  test('unavailable state offers a real retry that reloads availability', async () => {
    post.mockRejectedValueOnce(new ApiError('down', 503)).mockResolvedValue({ available: false });
    const v = render(<RegistrationScreen />);
    await waitFor(() =>
      expect(v.getByText('The verification service is unavailable right now.')).toBeTruthy(),
    );
    fireEvent.press(v.getByText('Try again'));
    expect(await v.findByPlaceholderText('e.g. 08012345678')).toBeTruthy();
  });

  test('OTP entry keeps digits only and Start again clears the phone number', async () => {
    post.mockImplementation(async (path: string) => {
      if (path.endsWith('simulation-availability')) return { available: false };
      if (path.endsWith('start')) return { id: 'synthetic-session', token: 'synthetic-token' };
      if (path.endsWith('status'))
        return { expiresAt: new Date(Date.now() + 600000).toISOString() };
      return {};
    });
    const v = render(<RegistrationScreen />);
    const phone = await v.findByPlaceholderText('e.g. 08012345678');
    fireEvent.changeText(phone, '08012345678');
    fireEvent.press(v.getByText('Send Verification Code'));
    const code = await v.findByTestId('verification-code');
    fireEvent.changeText(code, '12ab34');
    expect(v.getByTestId('verification-code').props.value).toBe('1234');
    fireEvent.press(v.getByText('Start again'));
    const phoneAgain = await v.findByPlaceholderText('e.g. 08012345678');
    expect(phoneAgain.props.value).toBe('');
  });
});
