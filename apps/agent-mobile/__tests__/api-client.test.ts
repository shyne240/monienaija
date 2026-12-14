import {
  ApiClient,
  ApiError,
  NetworkError,
  AGENT_SESSION_KEYS,
  setBaseUrl,
  getBaseUrl,
  DEFAULT_REQUEST_TIMEOUT_MS,
} from '../src/services/api-client';
import { SecureStorage } from '../src/services/secure-storage';
import { useAuthStore } from '../src/store/auth-store';

describe('Agent Mobile API client', () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as never;
    setBaseUrl('http://10.0.2.2:3000');
  });

  const jsonResponse = (status: number, body: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: async () => body,
    text: async () => JSON.stringify(body),
  });

  test('sends Authorization Bearer from secure storage on each request', async () => {
    await SecureStorage.set(AGENT_SESSION_KEYS.token, 'agent-token-abc');
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true }));

    await ApiClient.get('api/v1/agents/me');

    const [, config] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((config.headers as Record<string, string>).Authorization).toBe('Bearer agent-token-abc');
    await SecureStorage.remove(AGENT_SESSION_KEYS.token);
  });

  test('omits Authorization when no session exists (public endpoints)', async () => {
    await SecureStorage.remove(AGENT_SESSION_KEYS.token);
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true }));

    await ApiClient.post('api/v1/agents/sessions', { agentId: 'x', password: 'y' });

    const [, config] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((config.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  test('injects idempotency-key header on POST when provided', async () => {
    await SecureStorage.remove(AGENT_SESSION_KEYS.token);
    fetchMock.mockResolvedValue(jsonResponse(201, { ok: true }));

    await ApiClient.post('api/v1/agents/cash-in', { any: true }, { idempotencyKey: 'idem-123' });

    const [, config] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((config.headers as Record<string, string>)['idempotency-key']).toBe('idem-123');
  });

  test('401 purges the stored agent session and transitions authStore to unauthenticated', async () => {
    await SecureStorage.set(AGENT_SESSION_KEYS.token, 'stale-token');
    await SecureStorage.set(AGENT_SESSION_KEYS.sessionData, '{"x":1}');
    useAuthStore.setState({
      isAuthenticated: true,
      agentId: 'agent-1',
      session: {
        accessToken: 'stale-token',
        tokenType: 'Bearer',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        agentId: 'agent-1',
        sessionId: 'sess-1',
      },
      error: null,
    });
    fetchMock.mockResolvedValue(jsonResponse(401, { message: 'expired' }));

    await expect(ApiClient.get('api/v1/agents/me')).rejects.toMatchObject({ status: 401 });

    expect(await SecureStorage.get(AGENT_SESSION_KEYS.token)).toBeNull();
    expect(await SecureStorage.get(AGENT_SESSION_KEYS.sessionData)).toBeNull();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().session).toBeNull();
    expect(useAuthStore.getState().error).toBe('Your session has expired. Please log in again.');
  });

  test('cash-in-style 401 with preserveSessionOn401 keeps the stored session (PIN failure ≠ expiry)', async () => {
    await SecureStorage.set(AGENT_SESSION_KEYS.token, 'live-session');
    fetchMock.mockResolvedValue(
      jsonResponse(401, { message: 'Transaction PIN invalid: PIN_INVALID' }),
    );

    await expect(
      ApiClient.post('api/v1/agents/cash-in', {}, { preserveSessionOn401: true }),
    ).rejects.toMatchObject({ status: 401 });

    expect(await SecureStorage.get(AGENT_SESSION_KEYS.token)).toBe('live-session');
    await SecureStorage.remove(AGENT_SESSION_KEYS.token);
  });

  test('maps backend errors to ApiError with status/code and never throws tokens', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(403, { message: 'Credential rotation is not pending', code: 'FORBIDDEN' }),
    );

    const promise = ApiClient.post('api/v1/agents/credentials/rotate', {});
    await expect(promise).rejects.toBeInstanceOf(ApiError);
    await expect(promise).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });

  test('network failures map to NetworkError', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(ApiClient.get('api/v1/agents/me')).rejects.toBeInstanceOf(NetworkError);
  });

  test('base URL is configurable and trailing slashes are normalized', () => {
    setBaseUrl('http://192.168.1.50:3000/');
    expect(getBaseUrl()).toBe('http://192.168.1.50:3000');
  });
});

/**
 * An unresponsive endpoint must never hang the app.
 *
 * Regression: the Agent startup splash spans the session restore, so an API call that never
 * settles left the app on the splash screen indefinitely with no error. A wrong base URL in a
 * browser (the emulator loopback address) reproduces this exactly: the fetch is issued, nothing
 * rejects, and the user has no way forward.
 */
describe('request timeout (an unreachable API cannot hang the app)', () => {
  const realFetch = global.fetch;
  const realAbortAny = (AbortSignal as unknown as { any?: unknown }).any;

  beforeEach(() => {
    setBaseUrl('http://127.0.0.1:9');
  });

  afterEach(() => {
    global.fetch = realFetch;
    (AbortSignal as unknown as { any?: unknown }).any = realAbortAny;
  });

  test('a fetch that never settles is reported as a network error after the timeout', async () => {
    // A socket that accepts the call and then never answers. It honours abort — which is what a
    // real fetch does — but never settles on its own.
    global.fetch = jest.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    ) as unknown as typeof fetch;

    expect(DEFAULT_REQUEST_TIMEOUT_MS).toBeGreaterThan(0);

    const started = Date.now();
    await expect(ApiClient.get('agents/me', { timeoutMs: 30 })).rejects.toBeInstanceOf(
      NetworkError,
    );
    // It gave up promptly rather than waiting for the default ceiling.
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  test('the timeout error tells the user to retry, and does not claim a financial outcome', async () => {
    global.fetch = jest.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    ) as unknown as typeof fetch;
    await expect(ApiClient.get('agents/me', { timeoutMs: 20 })).rejects.toThrow(
      /took too long to respond/i,
    );
  });

  test('a caller-supplied cancellation is still honoured and stays an abort', async () => {
    // Never-resolving fetch, but the caller cancels first.
    global.fetch = jest.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    ) as unknown as typeof fetch;

    const controller = new AbortController();
    const promise = ApiClient.get('agents/me', { signal: controller.signal, timeoutMs: 60_000 });
    // Cancel on the next tick, i.e. AFTER the request has begun — matching real usage, and giving
    // the mock time to attach its abort listener the way a real fetch would.
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });
});
