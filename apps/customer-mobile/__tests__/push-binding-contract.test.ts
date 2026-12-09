import { Platform } from 'react-native';

import { ApiClient, ApiError } from '../src/services/api-client';
import { SecureStorage } from '../src/services/secure-storage';
import {
  PUSH_INSTALLATION_BINDING_KEY,
  PUSH_INSTALLATION_ID_KEY,
  PUSH_REGISTERED_FOR_CUSTOMER_KEY,
  PushNotificationClient,
  type PushPlatformGateway,
} from '../src/services/push-notifications';

/**
 * ARENA 22 — the Customer Android installation-binding CONTRACT tests.
 *
 * These are the named tests the native handoff refers to. They drive the real client against a
 * mocked HTTP boundary and assert the exact request body and the exact handling of each server
 * state, so the client cannot drift from the contract in
 * `docs/ARENA22-NATIVE-BINDING-CONTRACT.md` without a test failing.
 *
 * What they do NOT prove: that a real FCM message is delivered, that a real device's keystore
 * behaves as `expo-secure-store` promises, or that any capability is granted. Nothing here enables
 * sending.
 *
 * The four recovery cases are labelled (a)–(d) to match the contract exactly.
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
const CUSTOMER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const TOKEN = 'fcm-token-value-000000000001';
const SECRET_V1 = 'secret-issued-once-AAAAAAAAAAAAAAAAAAAAAAAA';
const SECRET_V2 = 'secret-issued-again-BBBBBBBBBBBBBBBBBBBBBB';

function gateway(overrides: Partial<PushPlatformGateway> = {}): PushPlatformGateway {
  return {
    isSupportedPlatform: () => true,
    getPermissions: async () => ({ granted: true, canAskAgain: true }),
    requestPermissions: async () => ({ granted: true, canAskAgain: true }),
    getDeviceToken: async () => TOKEN,
    getDeviceModel: () => 'Pixel 7',
    getAppVersion: () => '1.0.0',
    isPhysicalDevice: () => true,
    ...overrides,
  };
}

function client() {
  return new PushNotificationClient({
    gateway: gateway(),
    mintInstallationId: () => INSTALLATION_ID,
  });
}

function bindingConflict(code: string): ApiError {
  return new ApiError('conflict', 409, code);
}

describe('ARENA 22 Customer Android — installation binding contract', () => {
  beforeEach(() => {
    storage.__store.clear();
    jest.clearAllMocks();
    (Platform as { OS: string }).OS = 'android';
    jest.spyOn(ApiClient, 'get').mockResolvedValue({ notifications: { push: true } } as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ── Required fields ──────────────────────────────────────────────────────────────────────

  it('sends exactly the contract fields, and never an owner or a scope', async () => {
    const post = jest
      .spyOn(ApiClient, 'post')
      .mockResolvedValue({ bindingSecretIssued: SECRET_V1 } as never);

    await client().register(CUSTOMER_A);

    const [path, body] = post.mock.calls[0]!;
    expect(path).toBe('/customers/me/push-tokens');
    expect(body).toMatchObject({
      installationId: INSTALLATION_ID,
      token: TOKEN,
      deviceModel: 'Pixel 7',
      appVersion: '1.0.0',
      locale: 'en-NG',
    });
    // The owner is the authenticated principal. A body that names one is refused by the server,
    // so the client must never send one.
    expect(body).not.toHaveProperty('customerId');
    expect(body).not.toHaveProperty('owner');
    expect(body).not.toHaveProperty('appScope');
    // No secret on the very first registration: there is none to present yet.
    expect(body).not.toHaveProperty('bindingSecret');
    expect(body).not.toHaveProperty('resetBinding');
  });

  it('mints a UUID v4 installation id and reuses it, so the installation is stable', async () => {
    const post = jest
      .spyOn(ApiClient, 'post')
      .mockResolvedValueOnce({ bindingSecretIssued: SECRET_V1 } as never)
      // Second call: the app now presents its secret, the server holds the same verifier and
      // discloses nothing — so exactly one request per registration.
      .mockResolvedValueOnce({ bindingSecretIssued: null } as never);
    const instance = client();
    await instance.register(CUSTOMER_A);
    await instance.register(CUSTOMER_A);

    expect(storage.__store.get(PUSH_INSTALLATION_ID_KEY)).toBe(INSTALLATION_ID);
    expect(post).toHaveBeenCalledTimes(2);
    // The id sent is identical both times: it is minted once, not per call.
    expect(post.mock.calls[0]![1]).toMatchObject({ installationId: INSTALLATION_ID });
    expect(post.mock.calls[1]![1]).toMatchObject({ installationId: INSTALLATION_ID });
  });

  // ── Response handling ───────────────────────────────────────────────────────────────────

  it('persists a newly issued secret in DURABLE storage, not the degrading one', async () => {
    jest.spyOn(ApiClient, 'post').mockResolvedValue({ bindingSecretIssued: SECRET_V1 } as never);

    const result = await client().register(CUSTOMER_A);

    expect(result.outcome).toBe('REGISTERED');
    expect(storage.setDurable).toHaveBeenCalledWith(PUSH_INSTALLATION_BINDING_KEY, SECRET_V1);
    // The generic setter can silently swallow a keystore failure into process memory; a bearer
    // secret must never take that path.
    expect(storage.set).not.toHaveBeenCalledWith(PUSH_INSTALLATION_BINDING_KEY, expect.anything());
    expect(storage.__store.get(PUSH_INSTALLATION_BINDING_KEY)).toBe(SECRET_V1);
  });

  it('treats an unchanged repeat registration as ALREADY_REGISTERED while keeping the secret', async () => {
    const post = jest
      .spyOn(ApiClient, 'post')
      .mockResolvedValue({ bindingSecretIssued: SECRET_V1 } as never);
    const instance = client();
    await instance.register(CUSTOMER_A);
    post.mockResolvedValue({ bindingSecretIssued: null } as never);
    const second = await instance.register(CUSTOMER_A);

    expect(second.outcome).toBe('ALREADY_REGISTERED');
    expect(storage.__store.get(PUSH_INSTALLATION_BINDING_KEY)).toBe(SECRET_V1);
  });

  // ── The four recovery cases ─────────────────────────────────────────────────────────────

  it('(a) lost initial response: retry after a null issuance recovers by authenticated reset', async () => {
    // The row exists with a verifier this device never received. The first call returns null
    // because the client has no secret to present and the server discloses nothing.
    const post = jest
      .spyOn(ApiClient, 'post')
      .mockResolvedValueOnce({ bindingSecretIssued: null } as never)
      .mockResolvedValueOnce({ bindingSecretIssued: SECRET_V2 } as never);

    const result = await client().register(CUSTOMER_A);

    expect(result.outcome).toBe('REGISTERED');
    expect(post).toHaveBeenCalledTimes(2);
    const [, resetBody] = post.mock.calls[1]!;
    expect(resetBody).toMatchObject({ resetBinding: true });
    expect(resetBody).not.toHaveProperty('bindingSecret');
    expect(storage.__store.get(PUSH_INSTALLATION_BINDING_KEY)).toBe(SECRET_V2);
  });

  it('(b) SecureStore write failure: reports failure rather than claiming REGISTERED', async () => {
    jest.spyOn(ApiClient, 'post').mockResolvedValue({ bindingSecretIssued: SECRET_V1 } as never);
    storage.setDurable.mockRejectedValueOnce(new Error('keystore unavailable'));

    const result = await client().register(CUSTOMER_A);

    expect(result.outcome).toBe('BACKEND_REJECTED');
    expect(result.retryable).toBe(true);
    expect(result.detail).toMatch(/could not store/i);
    // The client must not pretend it holds a secret it could not store.
    expect(storage.__store.has(PUSH_INSTALLATION_BINDING_KEY)).toBe(false);
    expect(storage.__store.has(PUSH_REGISTERED_FOR_CUSTOMER_KEY)).toBe(false);
  });

  it('(c) handover succeeded server-side but the new secret was lost: reset replaces it', async () => {
    // A different customer's row was taken over; the response carrying the rotated secret was
    // lost. The app has no secret, so the server returns null and the app resets.
    const post = jest
      .spyOn(ApiClient, 'post')
      .mockResolvedValueOnce({ bindingSecretIssued: null, revokedPreviousOwner: true } as never)
      .mockResolvedValueOnce({ bindingSecretIssued: SECRET_V2 } as never);

    const result = await client().register(CUSTOMER_B);

    expect(result.outcome).toBe('REGISTERED');
    expect(post.mock.calls[1]![1]).toMatchObject({ resetBinding: true });
    expect(storage.__store.get(PUSH_INSTALLATION_BINDING_KEY)).toBe(SECRET_V2);
  });

  it('(d) lost reset response: repeating the reset is safe and does not strand the device', async () => {
    const post = jest
      .spyOn(ApiClient, 'post')
      // 1st: null → triggers a reset; 2nd: the reset itself is lost, so it yields to a null again
      .mockResolvedValueOnce({ bindingSecretIssued: null } as never)
      .mockResolvedValueOnce({ bindingSecretIssued: null } as never)
      // the retry of the reset succeeds
      .mockResolvedValueOnce({ bindingSecretIssued: SECRET_V2 } as never);

    const first = await client().register(CUSTOMER_A);
    // First attempt ends having performed one reset that returned nothing: no secret held.
    expect(storage.__store.has(PUSH_INSTALLATION_BINDING_KEY)).toBe(false);
    expect(first.outcome).toBe('REGISTERED');

    // The next sign-in/foreground retries and converges on a stored secret, not a permanent 409.
    // The row is unchanged from this device's point of view (same owner, same token), so the
    // outcome is ALREADY_REGISTERED — the point is that a secret is held again, not the label.
    const second = await client().register(CUSTOMER_A);
    expect(second.outcome).toBe('ALREADY_REGISTERED');
    expect(storage.__store.get(PUSH_INSTALLATION_BINDING_KEY)).toBe(SECRET_V2);
    expect(post).toHaveBeenCalledTimes(3);
  });

  // ── Replay / handover proof ─────────────────────────────────────────────────────────────

  it('presents the stored secret on a later registration so a handover can be authorized', async () => {
    storage.__store.set(PUSH_INSTALLATION_BINDING_KEY, SECRET_V1);
    const post = jest
      .spyOn(ApiClient, 'post')
      .mockResolvedValue({ bindingSecretIssued: SECRET_V2 } as never);

    await client().register(CUSTOMER_B);

    const [, body] = post.mock.calls[0]!;
    expect(body).toMatchObject({ bindingSecret: SECRET_V1 });
    // A handover rotates: the presented secret is spent and the new one replaces it.
    expect(storage.__store.get(PUSH_INSTALLATION_BINDING_KEY)).toBe(SECRET_V2);
  });

  // ── A 409 is terminal, and never worked around ──────────────────────────────────────────

  it('reports INSTALLATION_BOUND_ELSEWHERE on an unproven 409 and does not retry or reset', async () => {
    const post = jest
      .spyOn(ApiClient, 'post')
      .mockRejectedValue(bindingConflict('PUSH_INSTALLATION_BINDING_UNPROVEN'));

    const result = await client().register(CUSTOMER_A);

    expect(result.outcome).toBe('INSTALLATION_BOUND_ELSEWHERE');
    // Exactly one attempt: no reset, no loop, no second guess.
    expect(post).toHaveBeenCalledTimes(1);
    // Crucially, the client must NOT discard the installation id to "start clean" — that is the
    // workaround that would leave the victim's row live and orphan this device.
    expect(storage.__store.get(PUSH_INSTALLATION_ID_KEY)).toBe(INSTALLATION_ID);
  });

  it('reports INSTALLATION_BOUND_ELSEWHERE when the presented secret is rejected', async () => {
    storage.__store.set(PUSH_INSTALLATION_BINDING_KEY, 'stale-secret-CCCCCCCCCCCCCCCCCCCCCCCCC');
    jest
      .spyOn(ApiClient, 'post')
      .mockRejectedValue(bindingConflict('PUSH_INSTALLATION_BINDING_INVALID'));

    const result = await client().register(CUSTOMER_B);

    expect(result.outcome).toBe('INSTALLATION_BOUND_ELSEWHERE');
    expect(result.detail).toMatch(/rejected/i);
  });

  // ── Logout / account switch ─────────────────────────────────────────────────────────────

  it('retires the binding secret on sign-out once the server row is settled', async () => {
    storage.__store.set(PUSH_INSTALLATION_ID_KEY, INSTALLATION_ID);
    storage.__store.set(PUSH_REGISTERED_FOR_CUSTOMER_KEY, CUSTOMER_A);
    storage.__store.set(PUSH_INSTALLATION_BINDING_KEY, SECRET_V1);
    jest.spyOn(ApiClient, 'request').mockResolvedValue({} as never);

    const result = await client().beforeCustomerSignOut(CUSTOMER_A);

    expect(result.revoked).toBe(true);
    expect(storage.__store.has(PUSH_INSTALLATION_BINDING_KEY)).toBe(false);
    // The installation id identifies the device, not the account, so it survives on purpose.
    expect(storage.__store.get(PUSH_INSTALLATION_ID_KEY)).toBe(INSTALLATION_ID);
  });

  it('KEEPS the binding secret when sign-out could settle nothing at all', async () => {
    // Offline: the DELETE fails and the receipt cannot be issued either. The row is still live and
    // still bound, so discarding the secret would strand this device behind a 409 it cannot clear.
    storage.__store.set(PUSH_INSTALLATION_ID_KEY, INSTALLATION_ID);
    storage.__store.set(PUSH_REGISTERED_FOR_CUSTOMER_KEY, CUSTOMER_A);
    storage.__store.set(PUSH_INSTALLATION_BINDING_KEY, SECRET_V1);
    jest.spyOn(ApiClient, 'request').mockRejectedValue(new Error('offline'));
    jest.spyOn(ApiClient, 'post').mockRejectedValue(new Error('offline'));

    const result = await client().beforeCustomerSignOut(CUSTOMER_A);

    expect(result).toEqual({ revoked: false, pending: false });
    expect(storage.__store.get(PUSH_INSTALLATION_BINDING_KEY)).toBe(SECRET_V1);
  });
});
