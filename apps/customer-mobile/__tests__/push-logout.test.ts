import { useAuthStore, ORDINARY_CUSTOMER_AUDIENCE } from '../src/store/auth-store';
import { ApiClient } from '../src/services/api-client';
import { pushNotifications } from '../src/services/push-notifications';
import { SecureStorage } from '../src/services/secure-storage';

/**
 * ARENA 22 — logout and session expiry must retire this device's push destination.
 *
 * The ordering is the security property: the revocation is issued while the outgoing customer's
 * bearer session is still present, so the server can attribute it to that customer. A push
 * destination that outlived its session would keep delivering that customer's notifications to a
 * handset someone else may now be holding.
 */

jest.mock('../src/services/secure-storage', () => {
  // This tree's auth store clears session keys through the durable API (the credential-scope
  // contract); alias the durable verbs onto the same spies so the logout assertions observe
  // both surfaces with one call record.
  const remove = jest.fn();
  return {
    SecureStorage: {
      get: jest.fn(),
      set: jest.fn(),
      remove,
      getDurable: jest.fn(),
      setDurable: jest.fn(),
      removeDurable: remove,
    },
  };
});

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
  onCustomerSessionExpired: jest.fn(),
}));

jest.mock('../src/services/push-notifications', () => ({
  pushNotifications: {
    beforeCustomerSignOut: jest.fn(async () => ({ revoked: true })),
    register: jest.fn(async () => ({ outcome: 'REGISTERED' })),
  },
}));

const storage = SecureStorage as unknown as { get: jest.Mock; set: jest.Mock; remove: jest.Mock };
const api = ApiClient as unknown as { post: jest.Mock };
const push = pushNotifications as unknown as { beforeCustomerSignOut: jest.Mock };

const CUSTOMER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('ARENA 22 auth store — push lifecycle on sign-out', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      session: {
        accessToken: 'token-a',
        sessionId: 'session-a',
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        customerId: CUSTOMER_A,
        audience: ORDINARY_CUSTOMER_AUDIENCE,
      },
      customerId: CUSTOMER_A,
      error: null,
    });
  });

  it('retires the push destination for the outgoing customer before clearing the session', async () => {
    const order: string[] = [];
    push.beforeCustomerSignOut.mockImplementationOnce(async () => {
      order.push('revoke-push');
      return { revoked: true };
    });
    api.post.mockImplementationOnce(async () => {
      order.push('logout-session');
      return {};
    });

    await useAuthStore.getState().logout();

    expect(push.beforeCustomerSignOut).toHaveBeenCalledWith(CUSTOMER_A);
    expect(order).toEqual(['revoke-push', 'logout-session']);
    expect(api.post).toHaveBeenCalledWith('/customers/sessions/logout');
    expect(storage.remove).toHaveBeenCalledWith('auth_session_token');
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().customerId).toBeNull();
  });

  it('still completes logout when push cleanup throws', async () => {
    push.beforeCustomerSignOut.mockRejectedValueOnce(new Error('offline'));
    api.post.mockResolvedValueOnce({});

    await expect(useAuthStore.getState().logout()).resolves.toBeUndefined();

    expect(storage.remove).toHaveBeenCalledWith('auth_session_token');
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('does not call the push surface when there was no session to sign out of', async () => {
    useAuthStore.setState({ session: null, customerId: null, isAuthenticated: false });
    await useAuthStore.getState().logout();
    expect(push.beforeCustomerSignOut).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });
});
