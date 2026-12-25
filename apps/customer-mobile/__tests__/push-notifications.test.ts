import { Platform } from 'react-native';

import { ApiClient, ApiError, NetworkError } from '../src/services/api-client';
import { SecureStorage } from '../src/services/secure-storage';
import {
  PUSH_INSTALLATION_ID_KEY,
  PUSH_INSTALLATION_BINDING_KEY,
  PUSH_REGISTERED_FOR_CUSTOMER_KEY,
  PUSH_REGISTERED_TOKEN_SUFFIX_KEY,
  PushNotificationClient,
  type PushPlatformGateway,
} from '../src/services/push-notifications';

/**
 * ARENA 22 — client-side device-token lifecycle.
 *
 * These tests exercise the behaviour the Arena 22 safeguards actually depend on:
 * platform scoping, permission handling, one-stable-installation-id, account-switch revocation,
 * logout cleanup, token rotation, and honest failure reporting. They do NOT prove delivery: no
 * test here can show that an FCM message reached a handset, and none claims to.
 */

jest.mock('../src/services/secure-storage', () => {
  const store = new Map<string, string>();
  return {
    SecureStorage: {
      get: jest.fn(async (key: string) => store.get(key) ?? null),
      set: jest.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
      remove: jest.fn(async (key: string) => {
        store.delete(key);
      }),
      // The binding secret uses the DURABLE seam on purpose: it must never silently degrade to
      // process memory. Kept separate so a test can make a genuine storage failure observable.
      getDurable: jest.fn(async (key: string) => store.get(key) ?? null),
      setDurable: jest.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
      removeDurable: jest.fn(async (key: string) => {
        store.delete(key);
      }),
      __store: store,
    },
  };
});

const storage = SecureStorage as unknown as {
  get: jest.Mock;
  set: jest.Mock;
  remove: jest.Mock;
  getDurable: jest.Mock;
  setDurable: jest.Mock;
  removeDurable: jest.Mock;
  __store: Map<string, string>;
};

const INSTALLATION_ID = '11111111-1111-4111-8111-111111111111';
const CUSTOMER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TOKEN_V1 = 'fcm-token-value-000000000001';
const TOKEN_V2 = 'fcm-token-value-000000000002';
const TOKEN_V3 = 'fcm-token-value-000000000003';

function gateway(overrides: Partial<PushPlatformGateway> = {}): PushPlatformGateway {
  return {
    isSupportedPlatform: () => true,
    getPermissions: async () => ({ granted: true, canAskAgain: true }),
    requestPermissions: async () => ({ granted: true, canAskAgain: true }),
    getDeviceToken: async () => TOKEN_V1,
    getDeviceModel: () => 'Pixel 7',
    getAppVersion: () => '1.0.0',
    isPhysicalDevice: () => true,
    ...overrides,
  };
}

function client(overrides: Partial<PushPlatformGateway> = {}) {
  return new PushNotificationClient({
    gateway: gateway(overrides),
    mintInstallationId: () => INSTALLATION_ID,
  });
}

describe('ARENA 22 push client — device token lifecycle', () => {
  beforeEach(() => {
    storage.__store.clear();
    jest.clearAllMocks();
    (Platform as { OS: string }).OS = 'android';
    jest.spyOn(ApiClient, 'get').mockResolvedValue({ notifications: { push: true } } as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.failing(
    'KNOWN GAP: a late secure write must not overwrite a new account binding',
    async () => {
      const originalSetDurable = storage.setDurable.getMockImplementation()!;
      let finish!: () => void;
      const gate = new Promise<void>((resolve) => {
        finish = resolve;
      });
      let writing = false;
      storage.setDurable.mockImplementationOnce(async (key: string, value: string) => {
        writing = true;
        await gate;
        return originalSetDurable(key, value);
      });
      jest
        .spyOn(ApiClient, 'post')
        .mockResolvedValue({ bindingSecretIssued: 'old-account-binding' } as never);
      let current = true;
      const pending = client().register(CUSTOMER_A, { isCurrent: () => current });
      while (!writing) await Promise.resolve();
      current = false;
      storage.__store.set(PUSH_INSTALLATION_BINDING_KEY, 'new-account-binding');
      finish();
      await pending;
      expect(storage.__store.get(PUSH_INSTALLATION_BINDING_KEY)).toBe('new-account-binding');
    },
  );

  it.each(['logout', 'account switch', 'opt-out'])(
    'does not persist a late binding response after %s',
    async (transition) => {
      let finish!: (value: { bindingSecretIssued: string }) => void;
      const response = new Promise<{ bindingSecretIssued: string }>((resolve) => {
        finish = resolve;
      });
      const post = jest.spyOn(ApiClient, 'post').mockReturnValue(response as never);
      const push = client();
      let current = true;
      const pending = push.register(CUSTOMER_A, { isCurrent: () => current });
      while (!post.mock.calls.length) await Promise.resolve();
      if (transition === 'opt-out') push.notifyConsentChanged(CUSTOMER_A, false);
      else current = false;
      storage.__store.set(PUSH_INSTALLATION_BINDING_KEY, 'new-account-binding');
      storage.__store.set(PUSH_REGISTERED_FOR_CUSTOMER_KEY, 'new-account');
      finish({ bindingSecretIssued: 'old-account-binding' });
      await pending;
      expect(storage.__store.get(PUSH_INSTALLATION_BINDING_KEY)).toBe('new-account-binding');
      expect(storage.__store.get(PUSH_REGISTERED_FOR_CUSTOMER_KEY)).toBe('new-account');
    },
  );

  it('cancels registration before token access if the account changes during permission', async () => {
    let finish!: (value: { granted: boolean; canAskAgain: boolean }) => void;
    let current = true;
    const pending = new Promise<{ granted: boolean; canAskAgain: boolean }>((resolve) => {
      finish = resolve;
    });
    const getPermissions = jest.fn(() => pending);
    const getDeviceToken = jest.fn(async () => TOKEN_V1);
    const post = jest.spyOn(ApiClient, 'post');
    const result = client({ getPermissions, getDeviceToken }).register(CUSTOMER_A, {
      isCurrent: () => current,
    });
    while (!getPermissions.mock.calls.length) await Promise.resolve();
    current = false;
    finish({ granted: true, canAskAgain: true });
    expect((await result).outcome).toBe('NOT_AUTHENTICATED');
    expect(getDeviceToken).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('cancels registration when opt-out is notified during token acquisition', async () => {
    let finish!: (value: string) => void;
    const pending = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const getDeviceToken = jest.fn(() => pending);
    const push = client({ getDeviceToken });
    const post = jest.spyOn(ApiClient, 'post');
    const result = push.register(CUSTOMER_A);
    while (!getDeviceToken.mock.calls.length) await Promise.resolve();
    push.notifyConsentChanged(CUSTOMER_A, false);
    finish(TOKEN_V1);
    expect((await result).outcome).toBe('NOT_AUTHENTICATED');
    expect(post).not.toHaveBeenCalled();
  });

  it('does not load permission or a device token until server-saved push consent is true', async () => {
    jest.spyOn(ApiClient, 'get').mockResolvedValue({ notifications: { push: false } } as never);
    const getPermissions = jest.fn(async () => ({ granted: true, canAskAgain: true }));
    const getDeviceToken = jest.fn(async () => TOKEN_V1);
    const post = jest.spyOn(ApiClient, 'post').mockResolvedValue({} as never);
    const result = await client({ getPermissions, getDeviceToken }).register(CUSTOMER_A, {
      requestPermission: true,
    });

    expect(result.outcome).toBe('CONSENT_REQUIRED');
    expect(getPermissions).not.toHaveBeenCalled();
    expect(getDeviceToken).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('fails closed when the saved-consent read is unavailable', async () => {
    jest.spyOn(ApiClient, 'get').mockRejectedValue(new NetworkError('offline'));
    const getPermissions = jest.fn(async () => ({ granted: true, canAskAgain: true }));
    const result = await client({ getPermissions }).register(CUSTOMER_A);

    expect(result).toMatchObject({ outcome: 'CONSENT_UNAVAILABLE', retryable: true });
    expect(getPermissions).not.toHaveBeenCalled();
  });

  it('does not re-register a refreshed token after saved consent is withdrawn', async () => {
    jest
      .spyOn(ApiClient, 'post')
      .mockResolvedValue({ id: 'row-1', bindingSecretIssued: null } as never);
    const instance = client();
    await instance.register(CUSTOMER_A);
    const post = jest.spyOn(ApiClient, 'post').mockClear();
    jest.spyOn(ApiClient, 'get').mockResolvedValue({ notifications: { push: false } } as never);

    const refreshed = await instance.handleTokenRefresh(CUSTOMER_A, TOKEN_V2);
    expect(refreshed.outcome).toBe('CONSENT_REQUIRED');
    expect(post).not.toHaveBeenCalled();
  });

  it('registers a stable installation id and the device token for the signed-in customer', async () => {
    // A FIRST registration always returns a freshly issued secret. Returning null here would make
    // the client perform a recovery reset, which is correct behaviour but not what this test is
    // about — the binding contract has its own suite (push-binding-contract.test.ts).
    const post = jest.spyOn(ApiClient, 'post').mockResolvedValue({
      id: 'row-1',
      bindingSecretIssued: 'secret-on-first-issue-0001',
    } as never);
    const result = await client().register(CUSTOMER_A);

    expect(result.outcome).toBe('REGISTERED');
    expect(result.tokenSuffix).toBe('0001');
    expect(post).toHaveBeenCalledTimes(1);
    const [path, body] = post.mock.calls[0]!;
    expect(path).toBe('/customers/me/push-tokens');
    expect(body).toMatchObject({
      installationId: INSTALLATION_ID,
      token: TOKEN_V1,
      deviceModel: 'Pixel 7',
      appVersion: '1.0.0',
      locale: 'en-NG',
    });
    // The customer is never taken from a request body — it is the authenticated principal.
    expect(body).not.toHaveProperty('customerId');
    expect(storage.__store.get(PUSH_REGISTERED_FOR_CUSTOMER_KEY)).toBe(CUSTOMER_A);
    // Only a four-character suffix is persisted locally, never the token.
    expect(storage.__store.get(PUSH_REGISTERED_TOKEN_SUFFIX_KEY)).toBe('0001');
    expect(Array.from(storage.__store.values())).not.toContain(TOKEN_V1);
  });

  it('is idempotent: a repeat registration of the same token reports ALREADY_REGISTERED', async () => {
    const post = jest
      .spyOn(ApiClient, 'post')
      // Issued on first call; the second call finds the same verifier and discloses nothing,
      // which is exactly one request because the app already holds that secret.
      .mockResolvedValueOnce({
        id: 'row-1',
        bindingSecretIssued: 'secret-on-first-issue-0001',
      } as never)
      .mockResolvedValueOnce({ id: 'row-1', bindingSecretIssued: null } as never);
    const instance = client();
    expect((await instance.register(CUSTOMER_A)).outcome).toBe('REGISTERED');
    const second = await instance.register(CUSTOMER_A);
    expect(second.outcome).toBe('ALREADY_REGISTERED');
    // Re-registering still goes to the server: it refreshes last_seen_at for this installation.
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('never asks for permission when the customer is on iOS (out of scope), and touches nothing native', async () => {
    (Platform as { OS: string }).OS = 'ios';
    const getPermissions = jest.fn(async () => ({ granted: false, canAskAgain: true }));
    const requestPermissions = jest.fn(async () => ({ granted: true, canAskAgain: true }));
    const getDeviceToken = jest.fn(async () => TOKEN_V1);
    const post = jest.spyOn(ApiClient, 'post').mockResolvedValue({} as never);

    const result = await new PushNotificationClient({
      gateway: gateway({ getPermissions, requestPermissions, getDeviceToken }),
      mintInstallationId: () => INSTALLATION_ID,
    }).register(CUSTOMER_A);

    expect(result.outcome).toBe('NOT_SUPPORTED_ON_PLATFORM');
    expect(getPermissions).not.toHaveBeenCalled();
    expect(requestPermissions).not.toHaveBeenCalled();
    expect(getDeviceToken).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('reports PERMISSION_DENIED and registers nothing when the customer declines', async () => {
    const post = jest.spyOn(ApiClient, 'post').mockResolvedValue({} as never);
    const result = await client({
      getPermissions: async () => ({ granted: false, canAskAgain: true }),
      requestPermissions: async () => ({ granted: false, canAskAgain: false }),
    }).register(CUSTOMER_A, { requestPermission: true });

    expect(result.outcome).toBe('PERMISSION_DENIED');
    expect(post).not.toHaveBeenCalled();
    expect(storage.__store.get(PUSH_REGISTERED_FOR_CUSTOMER_KEY)).toBeUndefined();
  });

  it('does not prompt again when the OS no longer allows asking', async () => {
    const requestPermissions = jest.fn(async () => ({ granted: true, canAskAgain: true }));
    const post = jest.spyOn(ApiClient, 'post').mockResolvedValue({} as never);
    const result = await client({
      getPermissions: async () => ({ granted: false, canAskAgain: false }),
      requestPermissions,
    }).register(CUSTOMER_A, { requestPermission: true });

    expect(result.outcome).toBe('PERMISSION_DENIED');
    expect(requestPermissions).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('refuses an emulator/CI device instead of creating an unprovable destination', async () => {
    const post = jest.spyOn(ApiClient, 'post').mockResolvedValue({} as never);
    const result = await client({ isPhysicalDevice: () => false }).register(CUSTOMER_A);
    expect(result.outcome).toBe('TOKEN_UNAVAILABLE');
    expect(result.detail).toContain('physical Android device');
    expect(post).not.toHaveBeenCalled();
  });

  it('reports TOKEN_UNAVAILABLE when Firebase returns no token, and stays retryable', async () => {
    const post = jest.spyOn(ApiClient, 'post').mockResolvedValue({} as never);
    const result = await client({ getDeviceToken: async () => null }).register(CUSTOMER_A);
    expect(result).toMatchObject({ outcome: 'TOKEN_UNAVAILABLE', retryable: true });
    expect(post).not.toHaveBeenCalled();
  });

  it('distinguishes a network failure from a backend rejection and from an expired session', async () => {
    const network = jest
      .spyOn(ApiClient, 'post')
      .mockRejectedValueOnce(new NetworkError('Network request failed'));
    expect(await client().register(CUSTOMER_A)).toMatchObject({
      outcome: 'NETWORK_FAILED',
      retryable: true,
    });

    network.mockRejectedValueOnce(new ApiError('Bad request', 400, 'BAD_REQUEST'));
    expect(await client().register(CUSTOMER_A)).toMatchObject({
      outcome: 'BACKEND_REJECTED',
    });

    network.mockRejectedValueOnce(new ApiError('Unauthorized', 401, 'UNAUTHORIZED'));
    expect(await client().register(CUSTOMER_A)).toMatchObject({
      outcome: 'NOT_AUTHENTICATED',
    });
    // A failed registration must not leave a local marker claiming this customer is registered.
    expect(storage.__store.get(PUSH_REGISTERED_FOR_CUSTOMER_KEY)).toBeUndefined();
  });

  it('revokes this installation on logout, using the outgoing session, then clears local markers', async () => {
    jest
      .spyOn(ApiClient, 'post')
      .mockResolvedValue({ id: 'row-1', bindingSecretIssued: null } as never);
    const request = jest.spyOn(ApiClient, 'request').mockResolvedValue({ revoked: 1 } as never);
    const instance = client();
    await instance.register(CUSTOMER_A);

    const result = await instance.beforeCustomerSignOut(CUSTOMER_A);

    expect(result.revoked).toBe(true);
    const [path, options] = request.mock.calls[0]!;
    expect(path).toBe('/customers/me/push-tokens');
    expect(options).toMatchObject({
      method: 'DELETE',
      body: { installationId: INSTALLATION_ID, reason: 'USER_LOGOUT' },
    });
    expect(storage.__store.get(PUSH_REGISTERED_FOR_CUSTOMER_KEY)).toBeUndefined();
    expect(storage.__store.get(PUSH_REGISTERED_TOKEN_SUFFIX_KEY)).toBeUndefined();
    // The installation identity survives: the same device keeps its identity across sign-ins.
    expect(storage.__store.get(PUSH_INSTALLATION_ID_KEY)).toBe(INSTALLATION_ID);
  });

  it('does not call the server on logout when this device is not registered for that customer', async () => {
    const request = jest.spyOn(ApiClient, 'request').mockResolvedValue({} as never);
    const result = await client().beforeCustomerSignOut(CUSTOMER_A);
    expect(result.revoked).toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it('still clears local markers when the revocation call fails, so no stale claim survives', async () => {
    jest.spyOn(ApiClient, 'post').mockResolvedValue({} as never);
    jest.spyOn(ApiClient, 'request').mockRejectedValue(new NetworkError('offline'));
    const instance = client();
    await instance.register(CUSTOMER_A);

    const result = await instance.beforeCustomerSignOut(CUSTOMER_A);
    expect(result.revoked).toBe(false);
    expect(storage.__store.get(PUSH_REGISTERED_FOR_CUSTOMER_KEY)).toBeUndefined();
  });

  it('re-registers a rotated FCM token for the same customer', async () => {
    jest
      .spyOn(ApiClient, 'post')
      .mockResolvedValue({ id: 'row-1', bindingSecretIssued: null } as never);
    const instance = client();
    await instance.register(CUSTOMER_A);

    const refreshed = await instance.handleTokenRefresh(CUSTOMER_A, TOKEN_V2);
    expect(refreshed).toMatchObject({ outcome: 'REGISTERED', tokenSuffix: '0002' });
    expect(storage.__store.get(PUSH_REGISTERED_TOKEN_SUFFIX_KEY)).toBe('0002');
    expect(storage.__store.get(PUSH_REGISTERED_FOR_CUSTOMER_KEY)).toBe(CUSTOMER_A);
  });

  it('ignores a token refresh while signed out, and reports it as retryable', async () => {
    const post = jest.spyOn(ApiClient, 'post').mockResolvedValue({} as never);
    const instance = client();
    await instance.register(CUSTOMER_A);
    post.mockClear();

    const refreshed = await instance.handleTokenRefresh(null, TOKEN_V3);
    expect(refreshed.outcome).toBe('NOT_AUTHENTICATED');
    expect(post).not.toHaveBeenCalled();
  });

  it('mints the installation id once and reuses it across app restarts', async () => {
    jest.spyOn(ApiClient, 'post').mockResolvedValue({} as never);
    const mint = jest.fn(() => INSTALLATION_ID);
    const first = new PushNotificationClient({ gateway: gateway(), mintInstallationId: mint });
    await first.register(CUSTOMER_A);
    expect(mint).toHaveBeenCalledTimes(1);

    // A fresh client instance = a fresh app process reading the same keystore.
    const second = new PushNotificationClient({ gateway: gateway(), mintInstallationId: mint });
    await second.register(CUSTOMER_A);
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('refuses to register a non-UUID installation id rather than sending an unusable identity', async () => {
    const post = jest.spyOn(ApiClient, 'post').mockResolvedValue({} as never);
    const result = await new PushNotificationClient({
      gateway: gateway(),
      mintInstallationId: () => 'not-a-uuid',
    }).register(CUSTOMER_A);
    expect(result.outcome).toBe('TOKEN_UNAVAILABLE');
    expect(post).not.toHaveBeenCalled();
  });

  it('reports its diagnostic state without ever returning the token', async () => {
    jest.spyOn(ApiClient, 'post').mockResolvedValue({} as never);
    const instance = client();
    await instance.register(CUSTOMER_A);
    const state = await instance.describeState();
    expect(state.registeredForCustomer).toBe(CUSTOMER_A);
    expect(state.tokenSuffix).toBe('0001');
    expect(JSON.stringify(state)).not.toContain(TOKEN_V1);
    const last = await instance.lastOutcome();
    expect(last?.outcome).toBe('REGISTERED');
  });
});

describe('ARENA 22 push client — offline logout and revocation failure', () => {
  beforeEach(() => {
    storage.__store.clear();
    jest.clearAllMocks();
    (Platform as { OS: string }).OS = 'android';
    jest.spyOn(ApiClient, 'get').mockResolvedValue({ notifications: { push: true } } as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('clears local markers when the device is offline, so no stale "registered" claim survives', async () => {
    jest.spyOn(ApiClient, 'post').mockResolvedValue({} as never);
    const instance = client();
    await instance.register(CUSTOMER_A);
    expect(storage.__store.get(PUSH_REGISTERED_FOR_CUSTOMER_KEY)).toBe(CUSTOMER_A);

    // Offline: the DELETE never reaches the API.
    jest.spyOn(ApiClient, 'request').mockRejectedValue(new NetworkError('Network request failed'));
    const result = await instance.beforeCustomerSignOut(CUSTOMER_A);

    expect(result.revoked).toBe(false);
    expect(storage.__store.get(PUSH_REGISTERED_FOR_CUSTOMER_KEY)).toBeUndefined();
    expect(storage.__store.get(PUSH_REGISTERED_TOKEN_SUFFIX_KEY)).toBeUndefined();
  });

  it('does not retry a failed revocation forever; the next sign-in re-registers cleanly', async () => {
    jest.spyOn(ApiClient, 'post').mockResolvedValue({} as never);
    const instance = client();
    await instance.register(CUSTOMER_A);
    const request = jest.spyOn(ApiClient, 'request').mockRejectedValue(new NetworkError('offline'));

    await instance.beforeCustomerSignOut(CUSTOMER_A);
    await instance.beforeCustomerSignOut(CUSTOMER_A); // a second sign-out must be a no-op
    // Only the first call had markers to act on: the failed attempt still cleared them, so the
    // client never spins on a revocation it could not deliver.
    expect(request).toHaveBeenCalledTimes(1);

    // A fresh sign-in registers again, which is what lets the server retire the stranded row.
    const again = await instance.register(CUSTOMER_A);
    expect(again.outcome).toBe('REGISTERED');
  });

  it('a different customer signing in never inherits the previous customer marker', async () => {
    const post = jest.spyOn(ApiClient, 'post').mockResolvedValue({} as never);
    const instance = client();
    await instance.register(CUSTOMER_A);
    jest.spyOn(ApiClient, 'request').mockRejectedValue(new NetworkError('offline'));
    await instance.beforeCustomerSignOut(CUSTOMER_A);

    const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const result = await instance.register(other);
    expect(result.outcome).toBe('REGISTERED');
    expect(post).toHaveBeenLastCalledWith(
      '/customers/me/push-tokens',
      expect.objectContaining({ installationId: INSTALLATION_ID }),
    );
    expect(storage.__store.get(PUSH_REGISTERED_FOR_CUSTOMER_KEY)).toBe(other);
  });
});
