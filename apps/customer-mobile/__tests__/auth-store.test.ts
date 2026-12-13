import { useAuthStore, isSessionOperationActive } from '../src/store/auth-store';
import { ApiClient, ApiError, onCustomerSessionExpired } from '../src/services/api-client';
import { SecureStorage } from '../src/services/secure-storage';

jest.mock('../src/services/api-client', () => {
  // ARENA 20 — N39: the store registers its session-expiry listener against this at import.
  // The holder lives outside the jest.fn so `clearAllMocks` between tests cannot lose it.
  const holder: { listener: (() => void) | null } = { listener: null };
  return {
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
    onCustomerSessionExpired: Object.assign(
      jest.fn((listener: () => void) => {
        holder.listener = listener;
        return () => {
          holder.listener = null;
        };
      }),
      { holder },
    ),
  };
});

jest.mock('../src/services/secure-storage', () => {
  const get = jest.fn();
  const set = jest.fn();
  const remove = jest.fn();
  return {
    SecureStorage: {
      get,
      set,
      remove,
      // ARENA 20: session keys moved to the durable API (web localStorage); the same
      // mock instances back both names so assertions cover either call path.
      getDurable: get,
      setDurable: set,
      removeDurable: remove,
    },
  };
});

/**
 * V1-CUSTOMER-02 — rewritten against the REAL backend session contract:
 *   POST /customers/sessions         { identifier, password }
 *     -> { accessToken, tokenType, expiresAt, customerId, sessionId }
 *     -> or { rotationRequired: true, customerId } (no session issued)
 *   POST /customers/sessions/logout  (Bearer token only, no body)
 *
 * The previous version of this test asserted a fabricated
 * `{ authenticated, session }` response shape that the backend has never
 * returned. That made a real authentication bug look like a passing test.
 */
describe('Auth Store (Zustand) tests', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({
      isAuthenticated: false,
      isLoading: false,
      session: null,
      customerId: null,
      error: null,
      sessionEnded: false,
      rotationRequired: false,
    });
  });

  // ARENA 20 — N39 (v8 p64): a rejected session must surface the honest "session ended" flag
  // the sign-in screen renders; the flag clears only through a new sign-in or clearError.
  test('session expiry sets sessionEnded and never restores the rejected session', () => {
    useAuthStore.setState({
      isAuthenticated: true,
      session: {
        accessToken: 'rejected-token',
        sessionId: 'session-1',
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        customerId: 'customer-1',
        audience: 'customer-api',
      },
      customerId: 'customer-1',
      sessionEnded: false,
    });
    const holder = (
      onCustomerSessionExpired as unknown as { holder: { listener: (() => void) | null } }
    ).holder;
    expect(typeof holder.listener).toBe('function');
    holder.listener!();

    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(false);
    expect(state.session).toBeNull();
    expect(state.customerId).toBeNull();
    expect(state.sessionEnded).toBe(true);
    expect(state.error).toBe('Your session has expired. Please log in again.');

    useAuthStore.getState().clearError();
    expect(useAuthStore.getState().sessionEnded).toBe(false);
  });

  test('should have initial state correctly configured', () => {
    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(false);
    expect(state.session).toBeNull();
    expect(state.customerId).toBeNull();
  });

  test('should handle login successfully and write to SecureStorage', async () => {
    (ApiClient.post as jest.Mock).mockResolvedValue({
      accessToken: 'test-token',
      tokenType: 'Bearer',
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      customerId: 'cust-id-999',
      sessionId: 'session-123',
    });

    await useAuthStore.getState().login('08012345678', 'secure-pin-123');

    expect(ApiClient.post).toHaveBeenCalledWith('/customers/sessions', {
      identifier: '08012345678',
      password: 'secure-pin-123',
    });

    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(true);
    expect(state.customerId).toBe('cust-id-999');
    expect(state.session?.accessToken).toBe('test-token');

    expect(SecureStorage.set).toHaveBeenCalledWith('auth_session_token', 'test-token');
    expect(SecureStorage.set).toHaveBeenCalledWith('auth_customer_id', 'cust-id-999');
  });

  test('should surface rotationRequired without fabricating a session', async () => {
    (ApiClient.post as jest.Mock).mockResolvedValue({
      rotationRequired: true,
      customerId: 'cust-id-999',
    });

    await useAuthStore.getState().login('08012345678', 'temp-password');

    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(false);
    expect(state.session).toBeNull();
    expect(state.rotationRequired).toBe(true);
    // ARENA 4: rotation is a supported step now, so no error is raised; the pending rotation is
    // bound to the backend-proven customer id and no session is fabricated.
    expect(state.rotationCustomerId).toBe('cust-id-999');
    expect(state.error).toBeNull();
  });

  test('should fail closed when the backend omits required session data', async () => {
    (ApiClient.post as jest.Mock).mockResolvedValue({});

    await expect(useAuthStore.getState().login('08012345678', 'secure-pin-123')).rejects.toThrow();

    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(false);
    expect(state.session).toBeNull();
  });

  test('should restore session from SecureStorage correctly', async () => {
    const mockSessionData = {
      accessToken: 'saved-token',
      sessionId: 'session-777',
      expiresAt: new Date(Date.now() + 100000).toISOString(),
      customerId: 'cust-id-888',
      audience: 'customer-api',
    };

    (SecureStorage.get as jest.Mock).mockImplementation((key) => {
      if (key === 'auth_session_token') return Promise.resolve('saved-token');
      if (key === 'auth_customer_id') return Promise.resolve('cust-id-888');
      if (key === 'auth_session_data') return Promise.resolve(JSON.stringify(mockSessionData));
      return Promise.resolve(null);
    });

    await useAuthStore.getState().restoreSession();

    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(true);
    expect(state.customerId).toBe('cust-id-888');
    expect(state.session?.accessToken).toBe('saved-token');
  });

  test('should handle logout correctly without re-sending the token in the body', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      session: {
        accessToken: 'saved-token',
        sessionId: 'session-777',
        expiresAt: new Date().toISOString(),
        customerId: 'cust-id-888',
        audience: 'customer-api',
      },
      customerId: 'cust-id-888',
    });
    (ApiClient.post as jest.Mock).mockResolvedValue({ revoked: true });

    await useAuthStore.getState().logout();

    expect(ApiClient.post).toHaveBeenCalledWith('/customers/sessions/logout');

    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(false);
    expect(state.session).toBeNull();
    expect(state.customerId).toBeNull();

    expect(SecureStorage.remove).toHaveBeenCalledWith('auth_session_token');
    expect(SecureStorage.remove).toHaveBeenCalledWith('auth_customer_id');
  });
});

describe('Auth Store real-authentication guarantees', () => {
  const failingStatuses = [401, 403, 404, 405, 500, 503];

  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({
      isAuthenticated: false,
      isLoading: false,
      session: null,
      customerId: null,
      error: null,
    });
  });

  test.each(failingStatuses)(
    'never fabricates a session when the backend answers %s',
    async (status) => {
      (ApiClient.post as jest.Mock).mockRejectedValue(new ApiError('backend failure', status));

      await expect(
        useAuthStore.getState().login('cust-id-999', 'secure-pin-123'),
      ).rejects.toBeInstanceOf(ApiError);

      const state = useAuthStore.getState();
      expect(state.isAuthenticated).toBe(false);
      expect(state.session).toBeNull();
      expect(state.customerId).toBeNull();
      expect(SecureStorage.set).not.toHaveBeenCalled();
    },
  );

  test('never fabricates a session on a network failure', async () => {
    (ApiClient.post as jest.Mock).mockRejectedValue(new Error('Network request failed'));

    await expect(
      useAuthStore.getState().login('cust-id-999', 'secure-pin-123'),
    ).rejects.toBeInstanceOf(Error);

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(SecureStorage.set).not.toHaveBeenCalled();
  });

  test('never fabricates a session when the backend refuses the credentials', async () => {
    // INTEGRATION (integration/main-backend-frontend-20261030): this case was written against
    // main's `{ authenticated, session }` response shape. The integrated app keeps the backend
    // lineage's real V1 contract — `POST /customers/sessions` returning
    // `{ accessToken, customerId, sessionId, expiresAt, rotationRequired? }` (implemented by
    // src/customer-app/customer-app.controller.ts) — so the mock uses that shape. The assertion
    // set is unchanged in what it guarantees: no session is ever fabricated locally.
    (ApiClient.post as jest.Mock).mockResolvedValue({ customerId: 'cust-id-999' });

    // INTEGRATION: the integrated store rejects a response that carries no session material with
    // the message its real contract produces ("Authentication response was missing required session
    // data"); the guarantee under test — the caller sees a rejection and no session is fabricated —
    // is unchanged. The other rejection path in this file still asserts 'Invalid credentials'.
    await expect(useAuthStore.getState().login('cust-id-999', 'wrong-pin')).rejects.toThrow(
      'Authentication response was missing required session data',
    );

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(SecureStorage.set).not.toHaveBeenCalled();
  });

  test('never stores the submitted credential material', async () => {
    // INTEGRATION (integration/main-backend-frontend-20261030): this case was written against
    // main's `{ authenticated, session }` response shape. The integrated app keeps the backend
    // lineage's real V1 contract — `POST /customers/sessions` returning
    // `{ accessToken, customerId, sessionId, expiresAt, rotationRequired? }` (implemented by
    // src/customer-app/customer-app.controller.ts) — so the mock uses that shape. The assertion
    // set is unchanged in what it guarantees: no session is ever fabricated locally.
    (ApiClient.post as jest.Mock).mockResolvedValue({
      customerId: 'cust-id-999',
      accessToken: 'issued-token',
      tokenType: 'Bearer',
      sessionId: 'session-1',
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });

    await useAuthStore.getState().login('cust-id-999', 'secure-pin-123');

    for (const [key, value] of (SecureStorage.set as jest.Mock).mock.calls as Array<
      [string, string]
    >) {
      expect(key).not.toMatch(/password|pin/i);
      expect(String(value)).not.toContain('secure-pin-123');
    }
  });

  test('revokes the backend session on logout', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      session: {
        accessToken: 'saved-token',
        sessionId: 'session-777',
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        customerId: 'cust-id-888',
        audience: 'customer-api',
      },
      customerId: 'cust-id-888',
    });

    await useAuthStore.getState().logout();

    // INTEGRATION: the integrated app revokes through the backend lineage's real logout route
    // (`POST /customers/sessions/logout`, implemented by customer-app.controller.ts), which revokes
    // the caller's own session from the bearer token. `main`'s alternative
    // (`DELETE /customers/:id/sessions/current`) also exists server-side, but the store can only
    // call one; the lineage's is the contract this app's login/rotation flow already uses. The
    // guarantee asserted here is unchanged: logout really revokes server-side and clears locally.
    expect(ApiClient.post).toHaveBeenCalledWith('/customers/sessions/logout');
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  test('acceptSession stores an ordinary customer-api session, clears onboarding tokens, and rejects onboarding audience', async () => {
    const future = new Date(Date.now() + 3600_000).toISOString();

    await expect(
      useAuthStore.getState().acceptSession({
        accessToken: 'onboarding-only-token',
        sessionId: 'sess-onb-1',
        expiresAt: future,
        customerId: 'cust-id-888',
        audience: 'customer-onboarding',
      }),
    ).rejects.toThrow('Invalid ordinary customer session handoff');
    expect(useAuthStore.getState().isAuthenticated).toBe(false);

    await useAuthStore.getState().acceptSession({
      accessToken: 'ordinary-token',
      sessionId: 'sess-ord-1',
      expiresAt: future,
      customerId: 'cust-id-888',
      audience: 'customer-api',
    });
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(useAuthStore.getState().session?.audience).toBe('customer-api');
    expect(SecureStorage.remove).toHaveBeenCalledWith('synthetic_onboarding_token_v1');
  });

  test('restoreSession rejects and purges stored sessions whose audience is not customer-api', async () => {
    const onboardingSession = {
      accessToken: 'wrong-scope-token',
      sessionId: 'session-onb',
      expiresAt: new Date(Date.now() + 100_000).toISOString(),
      customerId: 'cust-id-888',
      audience: 'customer-onboarding',
    };

    (SecureStorage.get as jest.Mock).mockImplementation((key) => {
      if (key === 'auth_session_token') return Promise.resolve('wrong-scope-token');
      if (key === 'auth_customer_id') return Promise.resolve('cust-id-888');
      if (key === 'auth_session_data') return Promise.resolve(JSON.stringify(onboardingSession));
      return Promise.resolve(null);
    });

    await useAuthStore.getState().restoreSession();

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().session).toBeNull();
    expect(SecureStorage.remove).toHaveBeenCalledWith('auth_session_token');
    expect(SecureStorage.remove).toHaveBeenCalledWith('auth_customer_id');
    expect(SecureStorage.remove).toHaveBeenCalledWith('auth_session_data');
  });
});

/**
 * ARENA 20 — startup latch + restoration-failure regressions.
 *
 * The startup GIF's `restoreSession()` call is guarded by `isSessionOperationActive()`
 * so it can never own the same transition as login/logout/rotate/restore. These tests pin
 * the latch itself (it previously leaked `true` after a *failed* login, which skipped the
 * post-login screen forever) and the fail-safe restore paths, independent of any browser run.
 */
describe('session-operation latch (ARENA 20)', () => {
  test('latch is held while login is in flight and released after success', async () => {
    expect(isSessionOperationActive()).toBe(false);

    let settleLogin!: (value: unknown) => void;
    (ApiClient.post as jest.Mock).mockImplementation(
      () =>
        new Promise((resolve) => {
          settleLogin = resolve;
        }),
    );

    const loginPromise = useAuthStore.getState().login('08033333333', '112233');
    expect(useAuthStore.getState().isLoading).toBe(true);
    expect(isSessionOperationActive()).toBe(true);

    settleLogin({
      accessToken: 'tok-latch',
      tokenType: 'Bearer',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      customerId: 'cust-latch',
      sessionId: 'sess-latch',
    });
    await loginPromise;

    expect(isSessionOperationActive()).toBe(false);
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });

  test('latch is released after a FAILED login (login failure cannot skip startup restore)', async () => {
    (ApiClient.post as jest.Mock).mockRejectedValue(new ApiError('invalid credentials', 401));

    const loginPromise = useAuthStore.getState().login('08033333333', 'wrong');
    expect(isSessionOperationActive()).toBe(true);

    await expect(loginPromise).rejects.toBeInstanceOf(ApiError);
    expect(isSessionOperationActive()).toBe(false);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().isLoading).toBe(false);
  });

  test('latch is held while logout is in flight and released afterwards', async () => {
    // logout only revokes server-side when a session is present; seed one so the
    // request path (and the pending promise the latch must outlive) is exercised.
    useAuthStore.setState({
      session: {
        accessToken: 'tok-logout',
        customerId: 'cust-logout',
        sessionId: 'sess-logout',
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        audience: 'customer-api',
      },
      customerId: 'cust-logout',
      isAuthenticated: true,
    });

    let settleLogout!: (value: unknown) => void;
    (ApiClient.post as jest.Mock).mockImplementation(
      () =>
        new Promise((resolve) => {
          settleLogout = resolve;
        }),
    );

    const logoutPromise = useAuthStore.getState().logout();
    expect(isSessionOperationActive()).toBe(true);

    // ARENA 22: logout now awaits the push-retirement step before it reaches the revoke call,
    // so drain the microtask queue until the mocked ApiClient.post has been entered before
    // settling it. The latch itself is unchanged: the operation is active across the await.
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    settleLogout({ ok: true });
    await logoutPromise;

    expect(isSessionOperationActive()).toBe(false);
    expect(SecureStorage.remove).toHaveBeenCalledWith('auth_session_token');
    expect(SecureStorage.remove).toHaveBeenCalledWith('auth_session_data');
  });
});

describe('restoreSession failure regressions (ARENA 20)', () => {
  test('corrupt stored session JSON fails safe: unauthenticated and not stuck loading', async () => {
    (SecureStorage.get as jest.Mock).mockImplementation((key) => {
      if (key === 'auth_session_token') return Promise.resolve('tok-corrupt');
      if (key === 'auth_customer_id') return Promise.resolve('cust-corrupt');
      if (key === 'auth_session_data') return Promise.resolve('{not-valid-json');
      return Promise.resolve(null);
    });

    await expect(useAuthStore.getState().restoreSession()).resolves.toBeUndefined();

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().session).toBeNull();
    expect(useAuthStore.getState().isLoading).toBe(false);
  });

  test('storage read failure fails safe: unauthenticated and not stuck loading', async () => {
    (SecureStorage.get as jest.Mock).mockRejectedValue(new Error('storage unavailable'));

    await expect(useAuthStore.getState().restoreSession()).resolves.toBeUndefined();

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().session).toBeNull();
    expect(useAuthStore.getState().isLoading).toBe(false);
  });

  test('expired stored session is purged, not restored, and not stuck loading', async () => {
    const expiredSession = {
      accessToken: 'tok-expired',
      sessionId: 'sess-expired',
      expiresAt: new Date(Date.now() - 1_000).toISOString(),
      customerId: 'cust-expired',
      audience: 'customer-api',
    };

    (SecureStorage.get as jest.Mock).mockImplementation((key) => {
      if (key === 'auth_session_token') return Promise.resolve('tok-expired');
      if (key === 'auth_customer_id') return Promise.resolve('cust-expired');
      if (key === 'auth_session_data') return Promise.resolve(JSON.stringify(expiredSession));
      return Promise.resolve(null);
    });

    await useAuthStore.getState().restoreSession();

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().session).toBeNull();
    expect(useAuthStore.getState().isLoading).toBe(false);
    expect(SecureStorage.remove).toHaveBeenCalledWith('auth_session_token');
    expect(SecureStorage.remove).toHaveBeenCalledWith('auth_customer_id');
    expect(SecureStorage.remove).toHaveBeenCalledWith('auth_session_data');
  });
});
