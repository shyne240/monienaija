import { render, waitFor } from '@testing-library/react-native';

import { SplashScreen } from '../src/screens/unauthenticated/SplashScreen';
import { useAuthStore } from '../src/store/auth-store';
import { ApiClient } from '../src/services/api-client';
import { SecureStorage } from '../src/services/secure-storage';

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    post: jest.fn(),
    get: jest.fn(),
    delete: jest.fn(),
  },
  ApiError: class extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
}));

jest.mock('../src/services/secure-storage', () => {
  const get = jest.fn();
  const set = jest.fn();
  const remove = jest.fn();
  return {
    SecureStorage: {
      get,
      set,
      remove,
      // ARENA 20: session keys moved to the durable API; one mock instance backs both names.
      getDurable: get,
      setDurable: set,
      removeDurable: remove,
    },
  };
});

/**
 * ARENA 20 — the startup GIF must preserve `restoreSession()` while the session-operation
 * latch owns the transition. Browser capture proved the happy path; these regressions pin
 * the guard itself: no duplicate session load during login, and a restore when idle.
 */
describe('SplashScreen startup latch (ARENA 20)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({
      isAuthenticated: false,
      isLoading: false,
      session: null,
      customerId: null,
      error: null,
      rotationRequired: false,
    });
  });

  test('does not restore the session while a session operation owns the transition', async () => {
    let settleLogin!: (value: unknown) => void;
    (ApiClient.post as jest.Mock).mockImplementation(
      () =>
        new Promise((resolve) => {
          settleLogin = resolve;
        }),
    );

    const loginPromise = useAuthStore.getState().login('08033333333', '112233');

    const { unmount } = render(<SplashScreen />);
    await new Promise((resolve) => setImmediate(resolve));

    // A restore would read the session key from storage; it must not happen mid-login.
    expect(SecureStorage.getDurable).not.toHaveBeenCalled();
    expect(SecureStorage.setDurable).not.toHaveBeenCalled();

    settleLogin({
      accessToken: 'tok-splash',
      tokenType: 'Bearer',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      customerId: 'cust-splash',
      sessionId: 'sess-splash',
    });
    await loginPromise;
    unmount();
  });

  test('restores the stored session when no session operation is active', async () => {
    (SecureStorage.get as jest.Mock).mockImplementation((key) => {
      if (key === 'auth_session_token') return Promise.resolve('tok-idle');
      if (key === 'auth_customer_id') return Promise.resolve('cust-idle');
      if (key === 'auth_session_data') {
        return Promise.resolve(
          JSON.stringify({
            accessToken: 'tok-idle',
            sessionId: 'sess-idle',
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
            customerId: 'cust-idle',
            audience: 'customer-api',
          }),
        );
      }
      return Promise.resolve(null);
    });

    render(<SplashScreen />);

    await waitFor(() =>
      expect(SecureStorage.getDurable).toHaveBeenCalledWith('auth_session_token'),
    );
    await waitFor(() => expect(useAuthStore.getState().isAuthenticated).toBe(true));
    expect(useAuthStore.getState().isLoading).toBe(false);
  });
});
