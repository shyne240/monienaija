/**
 * ARENA 3 — Agent push binding contract tests.
 *
 * Every case maps to a numbered clause of `docs/ARENA22-NATIVE-BINDING-CONTRACT.md`. No native
 * module is loaded: the platform gateway and the secret store are injected, so what is asserted is
 * this client's decision procedure, not a mock's ability to return a fixture.
 */

import { AgentPushClient, type PushPlatformGateway } from '../src/services/push-binding';

const AGENT = '11111111-1111-4111-8111-111111111111';
const OTHER_AGENT = '22222222-2222-4222-8222-222222222222';
const SESSION = '33333333-3333-4333-8333-333333333333';
const INSTALLATION = '44444444-4444-4444-8444-444444444444';
const TOKEN = 'fMcHq7pXk2L9nR4tYbV8sWzA3dG6jK1mN0oP5qR2sT4u';
const SECRET = 'a'.repeat(40);
const NEW_SECRET = 'b'.repeat(40);

// Platform must report android, but react-native itself stays real: replacing it wholesale breaks
// expo-modules-core's native proxy and turns every failure into a confusing import error.
// Only the Platform value is overridden. Casting through `unknown` keeps react-native's own
// module surface intact — replacing it wholesale breaks expo-modules-core's native proxy.
jest.mock('react-native/Libraries/Utilities/Platform', () => ({
  OS: 'android',
  Version: 34,
  isPad: false,
  isTV: false,
  isTesting: true,
  select: (options: Record<string, unknown>) => options.android,
  constants: { reactNativeVersion: { major: 0, minor: 76, patch: 2 } },
}));

// Native modules are never loaded in this suite: the gateway is injected by every test, so these
// stubs exist only to keep the module graph importable.
jest.mock('expo-application', () => ({ nativeApplicationVersion: '1.0.0' }));
jest.mock('expo-crypto', () => ({ randomUUID: () => '44444444-4444-4444-8444-444444444444' }));
jest.mock('expo-device', () => ({ isDevice: true, modelName: 'Pixel 7' }));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getDevicePushTokenAsync: jest.fn(),
  addPushTokenListener: jest.fn(() => ({ remove: jest.fn() })),
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn(async () => null),
  dismissAllNotificationsAsync: jest.fn(),
  setBadgeCountAsync: jest.fn(),
}));

jest.mock('../src/services/api-client', () => ({
  ApiClient: { post: jest.fn() },
  request: jest.fn(),
}));

// The store keys live in SecureStorage; the secret uses the DUrable methods. Both are stubbed so a
// test can assert WHICH method was used — that is the difference between a real keystore write and
// a silently-degrading memory fallback.
const mockMemory = new Map<string, string>();
jest.mock('../src/services/secure-storage', () => ({
  SecureStorage: {
    get: jest.fn(async (k: string) => mockMemory.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => {
      mockMemory.set(k, v);
    }),
    remove: jest.fn(async (k: string) => {
      mockMemory.delete(k);
    }),
    getDurable: jest.fn(async (k: string) => mockMemory.get(k) ?? null),
    setDurable: jest.fn(async (k: string, v: string) => {
      mockMemory.set(k, v);
    }),
    removeDurable: jest.fn(async (k: string) => {
      mockMemory.delete(k);
    }),
  },
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ApiClient, request } = require('../src/services/api-client');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { SecureStorage } = require('../src/services/secure-storage');

function gateway(overrides: Partial<PushPlatformGateway> = {}): PushPlatformGateway {
  return {
    isSupportedPlatform: () => true,
    isPhysicalDevice: () => true,
    getPermissions: async () => ({ granted: true, canAskAgain: true }),
    requestPermissions: async () => ({ granted: true, canAskAgain: true }),
    getDeviceToken: async () => TOKEN,
    getDeviceModel: () => 'Pixel 7',
    getAppVersion: () => '1.0.0',
    onTokenRefresh: () => () => undefined,
    ...overrides,
  };
}

function client(overrides: Partial<PushPlatformGateway> = {}, secrets?: any): AgentPushClient {
  return new AgentPushClient({
    gateway: gateway(overrides),
    mintInstallationId: async () => INSTALLATION,
    ...(secrets ? { secrets } : {}),
  });
}

function httpError(status: number, code?: string): Error {
  return Object.assign(new Error(`HTTP ${status}`), { status, code });
}

beforeEach(() => {
  mockMemory.clear();
  jest.clearAllMocks();
  // Installation id present by default so tests focus on the binding path.
  mockMemory.set('agent_push_installation_id_v1', INSTALLATION);
});

describe('ARENA 3 — registration', () => {
  it('§2/§3 registers with the server-issued secret and persists it durably', async () => {
    ApiClient.post.mockResolvedValue({ bindingSecretIssued: SECRET });

    const result = await client().register(AGENT, SESSION);

    expect(result.outcome).toBe('REGISTERED');
    expect(ApiClient.post).toHaveBeenCalledWith(
      '/agents/me/push-tokens',
      expect.objectContaining({ installationId: INSTALLATION, token: TOKEN }),
    );
    // DURABLE, not the degrading fallback (§5).
    expect(SecureStorage.setDurable).toHaveBeenCalledWith(
      'agent_push_binding_secret_v1',
      SECRET,
    );
    expect(SecureStorage.set).not.toHaveBeenCalledWith(
      'agent_push_binding_secret_v1',
      expect.anything(),
    );
  });

  it('§3 a same-owner retry with a verifier present returns null and is not treated as failure', async () => {
    mockMemory.set('agent_push_binding_secret_v1', SECRET);
    ApiClient.post.mockResolvedValue({ bindingSecretIssued: null });

    const result = await client().register(AGENT, SESSION, {});

    expect(result.outcome).toBe('REGISTERED');
    expect(result.recovery).toBe('NONE');
    // Exactly one call: presentation of the stored secret, no reset.
    expect(ApiClient.post).toHaveBeenCalledTimes(1);
    expect(ApiClient.post.mock.calls[0][1].resetBinding).toBeUndefined();
    expect(ApiClient.post.mock.calls[0][1].bindingSecret).toBe(SECRET);
  });

  it('§3 a null response never overwrites the secret already stored', async () => {
    // The precise claim item 3 asks about. A null `bindingSecretIssued` means "a verifier exists,
    // undisclosed", NOT "no verifier". If the client wrote null over its stored secret it would
    // destroy the only credential it can present, and the next registration would 409.
    mockMemory.set('agent_push_binding_secret_v1', SECRET);
    SecureStorage.setDurable.mockClear();
    ApiClient.post.mockResolvedValue({ bindingSecretIssued: null });

    const result = await client().register(AGENT, SESSION);

    expect(result.outcome).toBe('REGISTERED');
    // The stored value is untouched...
    expect(mockMemory.get('agent_push_binding_secret_v1')).toBe(SECRET);
    // ...and nothing wrote to the secret key at all, with null or otherwise.
    expect(SecureStorage.setDurable).not.toHaveBeenCalledWith(
      'agent_push_binding_secret_v1',
      expect.anything(),
    );
  });

  it('§4(a) a lost initial response recovers by reset, and the secret is stored', async () => {
    // No stored secret; server reports it already holds one.
    ApiClient.post
      .mockResolvedValueOnce({ bindingSecretIssued: null })
      .mockResolvedValueOnce({ bindingSecretIssued: NEW_SECRET });

    const result = await client().register(AGENT, SESSION);

    expect(result.outcome).toBe('REGISTERED');
    expect(result.recovery).toBe('RESET_AFTER_NULL');
    expect(ApiClient.post).toHaveBeenCalledTimes(2);
    expect(ApiClient.post.mock.calls[1][1].resetBinding).toBe(true);
    expect(mockMemory.get('agent_push_binding_secret_v1')).toBe(NEW_SECRET);
  });

  it('§4(b) a keystore write failure is reported, never claimed as success', async () => {
    const failing = {
      setSecret: jest.fn(async () => {
        throw new Error('Durable storage unavailable');
      }),
      getSecret: jest.fn(async () => null),
      removeSecret: jest.fn(async () => undefined),
    };
    ApiClient.post.mockResolvedValue({ bindingSecretIssued: SECRET });

    const result = await client({}, failing).register(AGENT, SESSION);

    expect(result.outcome).toBe('BINDING_UNRECOVERABLE');
    expect(result.recovery).toBe('RESET_AFTER_STORE_FAILURE');
    expect(result.retryable).toBe(true);
  });

  it('§4(c) a stored secret that fails the server pattern is treated as absent', async () => {
    mockMemory.set('agent_push_binding_secret_v1', 'too-short');
    ApiClient.post
      .mockResolvedValueOnce({ bindingSecretIssued: null })
      .mockResolvedValueOnce({ bindingSecretIssued: NEW_SECRET });

    const result = await client().register(AGENT, SESSION);

    expect(result.recovery).toBe('RESET_AFTER_NULL');
    // An unusable secret must never be presented as proof.
    expect(ApiClient.post.mock.calls[0][1].bindingSecret).toBeUndefined();
  });

  it('§4 a 409 is terminal: never retried, never worked around', async () => {
    ApiClient.post.mockRejectedValue(httpError(409, 'PUSH_INSTALLATION_BINDING_INVALID'));

    const result = await client().register(OTHER_AGENT, SESSION);

    expect(result.outcome).toBe('INSTALLATION_BOUND_ELSEWHERE');
    expect(result.retryable).toBeFalsy();
    expect(ApiClient.post).toHaveBeenCalledTimes(1);
    // The installation id must survive: regenerating it is the forbidden workaround.
    expect(mockMemory.get('agent_push_installation_id_v1')).toBe(INSTALLATION);
  });

  it('§4 a 401 is NOT_AUTHENTICATED, not a retryable network failure', async () => {
    ApiClient.post.mockRejectedValue(httpError(401));
    const result = await client().register(AGENT, SESSION);
    expect(result.outcome).toBe('NOT_AUTHENTICATED');
  });

  it('a transport failure is retryable and typed as NETWORK_FAILED', async () => {
    ApiClient.post.mockRejectedValue(new Error('Network request failed'));
    const result = await client().register(AGENT, SESSION);
    expect(result.outcome).toBe('NETWORK_FAILED');
    expect(result.retryable).toBe(true);
  });
});

describe('ARENA 3 — platform and permission gates', () => {
  it('denies without asking when permission is absent and prompting was not requested', async () => {
    const requestPermissions = jest.fn();
    ApiClient.post.mockResolvedValue({ bindingSecretIssued: SECRET });

    const result = await client({
      getPermissions: async () => ({ granted: false, canAskAgain: true }),
      requestPermissions,
    }).register(AGENT, SESSION);

    expect(result.outcome).toBe('PERMISSION_DENIED');
    expect(requestPermissions).not.toHaveBeenCalled();
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  it('asks once when prompted, and proceeds when granted', async () => {
    const requestPermissions = jest.fn(async () => ({ granted: true, canAskAgain: false }));
    ApiClient.post.mockResolvedValue({ bindingSecretIssued: SECRET });

    const result = await client({
      getPermissions: async () => ({ granted: false, canAskAgain: true }),
      requestPermissions,
    }).register(AGENT, SESSION, { requestPermission: true });

    expect(requestPermissions).toHaveBeenCalledTimes(1);
    expect(result.outcome).toBe('REGISTERED');
  });

  it('refuses to register an emulator, because delivery could never be proven', async () => {
    ApiClient.post.mockResolvedValue({ bindingSecretIssued: SECRET });
    const result = await client({ isPhysicalDevice: () => false }).register(AGENT, SESSION);
    expect(result.outcome).toBe('TOKEN_UNAVAILABLE');
    expect(ApiClient.post).not.toHaveBeenCalled();
  });
});

describe('ARENA 3 — logout preserves pending operations', () => {
  it('revokes the destination and leaves the pending-operation record intact', async () => {
    mockMemory.set('agent_push_registered_agent_id_v1', AGENT);
    mockMemory.set('agent_push_binding_secret_v1', SECRET);
    // A financial record that must survive push teardown.
    const pendingKey = `pending_agent_operation:${AGENT}:CASH_IN`;
    mockMemory.set(pendingKey, '{"idempotencyKey":"abc","type":"CASH_IN"}');
    request.mockResolvedValue({ revoked: true });

    const result = await client().revokeBeforeSignOut(AGENT, 'USER_LOGOUT');

    expect(result.revoked).toBe(true);
    expect(request).toHaveBeenCalledWith(
      '/agents/me/push-tokens',
      expect.objectContaining({
        method: 'DELETE',
        body: { installationId: INSTALLATION, reason: 'USER_LOGOUT' },
      }),
    );
    // THE CRITICAL ASSERTION: push teardown must not touch financial recovery state.
    expect(mockMemory.get(pendingKey)).toBe('{"idempotencyKey":"abc","type":"CASH_IN"}');
    expect(mockMemory.get('agent_push_binding_secret_v1')).toBeUndefined();
    expect(mockMemory.get('agent_push_registered_agent_id_v1')).toBeUndefined();
  });

  it('keeps the binding secret when the DELETE failed, so the next Agent can hand over', async () => {
    mockMemory.set('agent_push_registered_agent_id_v1', AGENT);
    mockMemory.set('agent_push_binding_secret_v1', SECRET);
    request.mockRejectedValue(new Error('Network request failed'));

    const result = await client().revokeBeforeSignOut(AGENT, 'USER_LOGOUT');

    expect(result.revoked).toBe(false);
    // The row is still live and still bound to the outgoing Agent. Dropping the secret here would
    // strand the device: the next Agent would present nothing and get an unresolvable 409.
    expect(mockMemory.get('agent_push_binding_secret_v1')).toBe(SECRET);
    expect(mockMemory.get('agent_push_installation_id_v1')).toBe(INSTALLATION);
  });

  it('a network failure on logout still clears the account-scoped markers', async () => {
    mockMemory.set('agent_push_registered_agent_id_v1', AGENT);
    request.mockRejectedValue(new Error('offline'));

    await client().revokeBeforeSignOut(AGENT, 'USER_LOGOUT');

    expect(mockMemory.get('agent_push_registered_agent_id_v1')).toBeUndefined();
  });
});

describe('ARENA 3 — account switching', () => {
  it('a different Agent signing in presents the installation secret and rotates it', async () => {
    mockMemory.set('agent_push_binding_secret_v1', SECRET);
    mockMemory.set('agent_push_registered_agent_id_v1', AGENT);
    ApiClient.post.mockResolvedValue({ bindingSecretIssued: NEW_SECRET, revokedPreviousOwner: true });

    const result = await client().register(OTHER_AGENT, SESSION);

    expect(result.outcome).toBe('REGISTERED');
    // The secret proves the handover; the FCM token alone would not.
    expect(ApiClient.post.mock.calls[0][1].bindingSecret).toBe(SECRET);
    expect(mockMemory.get('agent_push_binding_secret_v1')).toBe(NEW_SECRET);
    expect(mockMemory.get('agent_push_registered_agent_id_v1')).toBe(OTHER_AGENT);
  });
});

describe('ARENA 3 — token rotation', () => {
  it('re-registers a rotated token for the current Agent and session', async () => {
    let handler: (token: string) => void = () => undefined;
    const rotated = 'zYxWv9uTs8rQp7oNm6lKj5iHg4fEd3cB2aA1';

    const instance = client({
      onTokenRefresh: (h) => {
        handler = h;
        return () => undefined;
      },
    });
    ApiClient.post.mockResolvedValue({ bindingSecretIssued: null });

    instance.startTokenRefreshListener(() => ({ agentId: AGENT, sessionId: SESSION }));
    handler(rotated);
    await new Promise((r) => setTimeout(r, 10));

    expect(ApiClient.post).toHaveBeenCalledWith(
      '/agents/me/push-tokens',
      expect.objectContaining({ installationId: INSTALLATION, token: rotated }),
    );
    expect(mockMemory.get('agent_push_registered_token_suffix_v1')).toBe(rotated.slice(-4));
  });

  it('drops a rotation that arrives with no signed-in session', async () => {
    let handler: (token: string) => void = () => undefined;
    const instance = client({
      onTokenRefresh: (h) => {
        handler = h;
        return () => undefined;
      },
    });

    instance.startTokenRefreshListener(() => null);
    handler('zYxWv9uTs8rQp7oNm6lKj5iHg4fEd3cB2aA1');
    await new Promise((r) => setTimeout(r, 10));

    expect(ApiClient.post).not.toHaveBeenCalled();
  });
});

describe('ARENA 3 — installation identity', () => {
  it('mints exactly once and reuses the stored id', async () => {
    mockMemory.delete('agent_push_installation_id_v1');
    const mint = jest.fn(async () => INSTALLATION);
    const instance = new AgentPushClient({ gateway: gateway(), mintInstallationId: mint });

    expect(await instance.ensureInstallationId()).toBe(INSTALLATION);
    expect(await instance.ensureInstallationId()).toBe(INSTALLATION);
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('refuses a malformed minted id rather than inventing a weak identifier', async () => {
    mockMemory.delete('agent_push_installation_id_v1');
    const instance = new AgentPushClient({
      gateway: gateway(),
      mintInstallationId: async () => 'not-a-uuid',
    });
    expect(await instance.ensureInstallationId()).toBeNull();
  });
});

/**
 * The refresh listener's own guards. These are the failure modes a caller gets wrong by default,
 * so they are asserted here rather than left to the component that happens to use them.
 */
describe('ARENA 3 — token-refresh listener guards', () => {
  /** Captures the handler so a test can deliver a "rotation" at a chosen moment. */
  function listenerGateway() {
    let deliver: ((token: string) => void) | null = null;
    const remove = jest.fn();
    const gw = gateway({
      onTokenRefresh: (handler) => {
        deliver = handler;
        return remove;
      },
    });
    return { gw, remove, deliver: (t: string) => deliver?.(t) };
  }

  const flush = () => new Promise((r) => setTimeout(r, 0));

  beforeEach(() => {
    mockMemory.set('agent_push_installation_id_v1', INSTALLATION);
    ApiClient.post.mockReset();
  });

  it('registers a refreshed token for the current owner', async () => {
    const { gw, deliver } = listenerGateway();
    const instance = new AgentPushClient({ gateway: gw, mintInstallationId: async () => INSTALLATION });
    const results: any[] = [];
    ApiClient.post.mockResolvedValue({ bindingSecretIssued: null });

    instance.startTokenRefreshListener(() => ({ agentId: AGENT, sessionId: SESSION }), (r) =>
      results.push(r),
    );
    deliver(TOKEN);
    await flush();

    expect(ApiClient.post).toHaveBeenCalledTimes(1);
    expect(ApiClient.post.mock.calls[0][1]).toMatchObject({ installationId: INSTALLATION, token: TOKEN });
    expect(results[0].outcome).toBe('REGISTERED');
  });

  it('drops a callback from a listener that was stopped (stale generation)', async () => {
    const { gw, deliver } = listenerGateway();
    const instance = new AgentPushClient({ gateway: gw, mintInstallationId: async () => INSTALLATION });
    ApiClient.post.mockResolvedValue({ bindingSecretIssued: null });

    instance.startTokenRefreshListener(() => ({ agentId: AGENT, sessionId: SESSION }));
    instance.stopTokenRefreshListener();

    deliver(TOKEN);
    await flush();

    // No request: a rotation queued before sign-out must not register under a later login.
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  it('drops a callback delivered after a RESTART of the listener', async () => {
    const { gw } = listenerGateway();
    const instance = new AgentPushClient({ gateway: gw, mintInstallationId: async () => INSTALLATION });
    ApiClient.post.mockResolvedValue({ bindingSecretIssued: null });

    // Capture EVERY handler, keyed by subscription order, so "the old one" cannot be confused
    // with the current one. (A single slot was silently overwritten by the second subscription,
    // which made an earlier version of this test deliver the live handler and pass for the wrong
    // reason.)
    const handlers: Array<(t: string) => void> = [];
    const gw2 = gateway({
      onTokenRefresh: (handler) => {
        handlers.push(handler);
        return jest.fn();
      },
    });
    const inst2 = new AgentPushClient({ gateway: gw2, mintInstallationId: async () => INSTALLATION });
    inst2.startTokenRefreshListener(() => ({ agentId: AGENT, sessionId: SESSION }));
    // Account switch: restart with a different owner.
    inst2.startTokenRefreshListener(() => ({ agentId: OTHER_AGENT, sessionId: SESSION }));

    expect(handlers).toHaveLength(2);
    handlers[0](TOKEN); // the FIRST subscription's callback, arriving after the restart
    await flush();

    // Dropped: it was captured under a superseded generation, so it cannot register anything.
    expect(ApiClient.post).not.toHaveBeenCalled();

    // The live subscription still works, which proves the drop was the generation guard and not
    // the listener being dead.
    handlers[1](TOKEN);
    await flush();
    expect(ApiClient.post).toHaveBeenCalledTimes(1);
    expect(ApiClient.post.mock.calls[0][1]).toMatchObject({ installationId: INSTALLATION });
    expect(instance).toBeDefined();
  });

  it('serialises two rotations so an older token cannot land last', async () => {
    const { gw, deliver } = listenerGateway();
    const instance = new AgentPushClient({ gateway: gw, mintInstallationId: async () => INSTALLATION });
    const order: string[] = [];
    let releaseFirst: (() => void) | null = null;
    ApiClient.post.mockImplementation((_p: string, body: any) => {
      order.push(body.token);
      if (order.length === 1) {
        return new Promise<void>((resolve) => {
          releaseFirst = resolve;
        }).then(() => undefined);
      }
      return Promise.resolve(undefined);
    });

    instance.startTokenRefreshListener(() => ({ agentId: AGENT, sessionId: SESSION }));
    deliver('fMcHqOLDtoken000000000000000000000000000000000000');
    deliver('fMcHqNEWtoken000000000000000000000000000000000000');
    await flush();

    // The second request must not have started while the first is in flight.
    expect(order).toHaveLength(1);
    releaseFirst!();
    await flush();
    await flush();
    expect(order).toHaveLength(2);
    expect(order[1]).toContain('NEW');
  });

  it('never leaves an unhandled rejection when registration throws', async () => {
    const { gw, deliver } = listenerGateway();
    const instance = new AgentPushClient({ gateway: gw, mintInstallationId: async () => INSTALLATION });
    ApiClient.post.mockRejectedValue(new Error('network exploded'));
    const results: any[] = [];

    instance.startTokenRefreshListener(() => ({ agentId: AGENT, sessionId: SESSION }), (r) =>
      results.push(r),
    );
    deliver(TOKEN);
    await flush();

    expect(results[0].outcome).toBe('NETWORK_FAILED');
  });

  it('survives a throwing observer callback', async () => {
    const { gw, deliver } = listenerGateway();
    const instance = new AgentPushClient({ gateway: gw, mintInstallationId: async () => INSTALLATION });
    ApiClient.post.mockResolvedValue({ bindingSecretIssued: null });

    instance.startTokenRefreshListener(
      () => ({ agentId: AGENT, sessionId: SESSION }),
      () => {
        throw new Error('observer blew up');
      },
    );
    deliver(TOKEN);
    await flush();
    // A second rotation still works: the chain was not poisoned.
    deliver(TOKEN);
    await flush();
    expect(ApiClient.post).toHaveBeenCalledTimes(2);
  });

  it('returns null and subscribes nothing when the platform cannot deliver rotations', () => {
    const instance = new AgentPushClient({
      gateway: gateway({ onTokenRefresh: undefined as never }),
      mintInstallationId: async () => INSTALLATION,
    });
    const teardown = instance.startTokenRefreshListener(() => null);
    expect(teardown).toBeNull();
  });

  it('reports null rather than a no-op when subscribing throws', () => {
    const instance = new AgentPushClient({
      gateway: gateway({
        onTokenRefresh: () => {
          throw new Error('native module missing');
        },
      }),
      mintInstallationId: async () => INSTALLATION,
    });
    expect(instance.startTokenRefreshListener(() => null)).toBeNull();
  });
});
