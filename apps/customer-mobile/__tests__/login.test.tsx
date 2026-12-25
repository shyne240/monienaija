import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { LoginScreen, describeLoginFailure } from '../src/screens/unauthenticated/LoginScreen';
import { ApiError, NetworkError } from '../src/services/api-client';

const mockLogin = jest.fn();
let mockStoreState: Record<string, unknown> = {};

jest.mock('../src/store/auth-store', () => ({
  useAuthStore: () => mockStoreState,
}));

const mockNavigate = jest.fn();

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

describe('describeLoginFailure', () => {
  test('reports an eligibility refusal as a real account state, not a credential error', () => {
    const feedback = describeLoginFailure(new ApiError('Customer is not eligible', 409));
    expect(feedback.title).toBe('Financial access not yet available');
    expect(feedback.body).toContain('not yet eligible for financial services');
  });

  test('reports an unavailable policy service without implying a session exists', () => {
    const feedback = describeLoginFailure(new ApiError('policy unavailable', 503));
    expect(feedback.title).toBe('Service unavailable');
    expect(feedback.body).toContain('no session was created');
  });

  test('handles lockout, rate limiting and offline states distinctly', () => {
    expect(describeLoginFailure(new ApiError('locked', 423)).title).toBe(
      'Account temporarily locked',
    );
    expect(describeLoginFailure(new ApiError('slow down', 429)).title).toBe('Too many attempts');
    expect(describeLoginFailure(new NetworkError('offline')).title).toBe('No connection');
    expect(describeLoginFailure(new ApiError('bad', 401)).title).toBe('Sign-in failed');
  });

  // N11 · Sign-in restricted (v8 p38): the server signals the restriction with a 403 and
  // any restriction type or retry time must come from that server response — the client
  // mapping itself must never invent an unlock/retry time.
  test('maps a server-signalled sign-in restriction to the restricted state without inventing a retry time', () => {
    const feedback = describeLoginFailure(new ApiError('sign-in restricted', 403));
    expect(feedback.title).toBe('Account cannot sign in');
    expect(feedback.body).toContain('not permitted to sign in');
    expect(feedback.body).toContain('Contact support');
    expect(feedback.body).not.toMatch(/\b\d+\s*(second|minute|hour)s?\b/i);
    expect(feedback.body).not.toMatch(/unlock|try again in/i);
  });

  // N11 · anti-enumeration: every unauthenticated 401 renders the same generic refusal,
  // whatever the server's internal reason was — the client never distinguishes an unknown
  // identifier from a wrong passcode, and adds no restriction/retry disclosure of its own.
  test('renders every unauthenticated 401 refusal identically, without client-side restriction detail', () => {
    const unknownIdentifier = describeLoginFailure(new ApiError('user not found', 401));
    const wrongPasscode = describeLoginFailure(new ApiError('bad password', 401));
    expect(unknownIdentifier).toEqual(wrongPasscode);
    expect(unknownIdentifier.title).toBe('Sign-in failed');
    expect(unknownIdentifier.body).toBe(
      'That phone number, Customer ID or passcode is not correct. Check it and try again. After 5 wrong tries sign-in locks; use Forgot passcode to open it. If you blocked your account, contact support.',
    );
    expect(JSON.stringify(unknownIdentifier)).not.toMatch(
      /restriction|retry|unlock|expires|lockout/i,
    );
  });
});

describe('LoginScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStoreState = { login: mockLogin, isLoading: false, rotationRequired: false };
  });

  test('validates locally before contacting the backend', async () => {
    const { getByText, getByTestId } = render(<LoginScreen />);

    fireEvent.press(getByTestId('login-submit'));

    await waitFor(() => expect(getByText('Check your details')).toBeTruthy());
    expect(getByText('Phone number or Customer ID is required')).toBeTruthy();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  test('submits credentials and surfaces a real backend refusal', async () => {
    mockLogin.mockRejectedValueOnce(new ApiError('Customer is not eligible', 409));
    const { getByText, getByPlaceholderText, getByTestId } = render(<LoginScreen />);

    fireEvent.changeText(getByPlaceholderText('Phone or Customer ID'), '08031234567');
    fireEvent.changeText(getByPlaceholderText('••••••'), 'secret-password');
    fireEvent.press(getByTestId('login-submit'));

    await waitFor(() => expect(getByText('Financial access not yet available')).toBeTruthy());
    expect(mockLogin).toHaveBeenCalledWith('08031234567', 'secret-password');
    expect(getByText(/not yet eligible for financial services/)).toBeTruthy();
  });

  test('can reveal and hide the password without changing it', () => {
    const screen = render(<LoginScreen />);
    const input = screen.getByPlaceholderText('••••••');
    fireEvent.changeText(input, 'example-secret');
    expect(input.props.secureTextEntry).toBe(true);
    fireEvent.press(screen.getByLabelText('Show password'));
    expect(screen.getByPlaceholderText('••••••').props.secureTextEntry).toBe(false);
    expect(screen.getByPlaceholderText('••••••').props.value).toBe('example-secret');
    fireEvent.press(screen.getByLabelText('Hide password'));
    expect(screen.getByPlaceholderText('••••••').props.secureTextEntry).toBe(true);
  });

  test('explains a temporary password that must be rotated before a session exists', () => {
    mockStoreState = { login: mockLogin, isLoading: false, rotationRequired: true };
    const { getByText } = render(<LoginScreen />);

    expect(getByText('Password change required')).toBeTruthy();
    expect(getByText(/must be changed before any session can be issued/)).toBeTruthy();
    // ARENA 4: rotation is implemented, so the screen routes to the real contract instead of
    // telling the customer to contact Support.
    fireEvent.press(getByText('Change my temporary password'));
    expect(mockNavigate).toHaveBeenCalledWith('CredentialRotation');
  });

  test('keeps both recovery routes accessible without lengthy inline onboarding', () => {
    const { getByText, queryByText } = render(<LoginScreen />);
    fireEvent.press(getByText('Forgot passcode?'));
    expect(mockNavigate).toHaveBeenCalledWith('CredentialRecovery', { purpose: 'LOGIN_PASSCODE' });
    fireEvent.press(getByText('Recover transaction PIN'));
    expect(mockNavigate).toHaveBeenCalledWith('CredentialRecovery', { purpose: 'TRANSACTION_PIN' });
    expect(queryByText('Start or resume onboarding')).toBeNull();
  });

  // ARENA 20 — N39 (v8 p64): a backend-rejected session surfaces the honest
  // "Please sign in again" state with the payment-status guidance; the rejected
  // session is never restored.
  test('shows the session-ended sign-in state when the backend rejected the session', () => {
    mockStoreState = {
      login: mockLogin,
      isLoading: false,
      rotationRequired: false,
      sessionEnded: true,
    };
    const { getByText, getByTestId } = render(<LoginScreen />);

    expect(getByTestId('session-ended')).toBeTruthy();
    expect(getByText('Please sign in again')).toBeTruthy();
    expect(getByText('Your session has ended.')).toBeTruthy();
    expect(
      getByText(
        /Payment still being checked\? After signing in, check its status before starting another transfer\./,
      ),
    ).toBeTruthy();
    // The sign-in action remains available immediately below the state.
    expect(getByTestId('login-submit')).toBeTruthy();
    expect(mockLogin).not.toHaveBeenCalled();
  });

  // ARENA 20 — N40 (v8 p65): a transport failure shows the dedicated reconnect state —
  // never a fabricated server outcome — and "Try again" retries the same credentials.
  test('shows the dedicated reconnect state on a transport failure and retries the same sign-in', async () => {
    mockLogin.mockRejectedValueOnce(new NetworkError('offline'));
    mockLogin.mockRejectedValueOnce(new NetworkError('offline'));
    const { getByText, getByTestId, getByPlaceholderText, queryByText } = render(<LoginScreen />);

    fireEvent.changeText(getByPlaceholderText('Phone or Customer ID'), '08031234567');
    fireEvent.changeText(getByPlaceholderText('••••••'), 'secret-password');
    fireEvent.press(getByTestId('login-submit'));

    await waitFor(() => expect(getByTestId('connection-unavailable')).toBeTruthy());
    expect(getByText("Let's reconnect")).toBeTruthy();
    expect(getByText('Check your internet connection and try again.')).toBeTruthy();
    expect(getByText('Already submitted a payment?')).toBeTruthy();
    expect(getByText('Check its status before trying to send again.')).toBeTruthy();
    // No server outcome is invented for a transport failure.
    expect(queryByText('Sign-in failed')).toBeNull();
    expect(queryByText('Financial access not yet available')).toBeNull();

    fireEvent.press(getByText('Try again'));
    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(2));
    expect(mockLogin).toHaveBeenNthCalledWith(2, '08031234567', 'secret-password');

    expect(getByText('Help is not available here while signed out.')).toBeTruthy();
    fireEvent.press(getByText('Get help'));
    expect(mockNavigate).not.toHaveBeenCalledWith('Support');
  });
});
