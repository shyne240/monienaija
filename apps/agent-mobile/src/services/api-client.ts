import { SecureStorage } from './secure-storage';
import { DEFAULT_BASE_URL } from '../config';

/**
 * Agent Mobile API client (spec V1-AGENT-MOBILE-01 §4).
 *
 * - Bearer token loaded from secure storage per request (agent session audience).
 * - 401 → the stored agent session is purged and the app must return to login.
 * - `idempotency-key` header support for financial writes (later phases).
 * - No secrets/tokens are ever logged.
 */

export interface ApiClientOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
  signal?: AbortSignal;
  /**
   * Cash→Wallet returns 401 for transaction-PIN failures (not session
   * expiry). Endpoints like it opt out of automatic session purge; every
   * other caller keeps the default fail-closed purge behavior.
   */
  preserveSessionOn401?: boolean;
  /**
   * Per-request ceiling in milliseconds. Defaults to `DEFAULT_REQUEST_TIMEOUT_MS`.
   *
   * WHY THIS EXISTS: without it, a request to an endpoint that never answers (a wrong host, a
   * blackholed network, a proxy that accepts the connection and then stalls) leaves the promise
   * pending forever. In the Agent app that surfaces as the startup splash spinning indefinitely
   * with no error and no way forward — precisely the "indefinite loading" failure the design
   * brief forbids. A timeout converts that silent hang into an ordinary, visible network error
   * that the existing error states already handle.
   *
   * It is a ceiling on WAITING, never an inferred outcome: a timed-out request is reported as a
   * network failure, not as a declined payment.
   */
  timeoutMs?: number;
}

/** How long any single Agent API call may wait before it is treated as unreachable. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;

/**
 * Narrow an untrusted error body into the fields this client actually reads.
 *
 * Everything is optional and string-only: a server (or an intercepting proxy) that returns an
 * array, a number or a nested object for `message` must not be able to inject a non-string into
 * `ApiError`, because 401 handling classifies the session by matching that message.
 */
function asErrorEnvelope(data: unknown): {
  message?: string | string[];
  code?: string;
  validationErrors?: Record<string, string[]>;
} {
  if (typeof data !== 'object' || data === null) return {};
  const record = data as Record<string, unknown>;

  const rawMessage = record.message;
  const message = Array.isArray(rawMessage)
    ? rawMessage.filter((part): part is string => typeof part === 'string')
    : typeof rawMessage === 'string'
      ? rawMessage
      : undefined;

  const rawCode = record.code ?? record.error;
  const code = typeof rawCode === 'string' && rawCode.length > 0 ? rawCode : undefined;

  const rawValidation = record.validationErrors ?? record.errors;
  let validationErrors: Record<string, string[]> | undefined;
  if (typeof rawValidation === 'object' && rawValidation !== null && !Array.isArray(rawValidation)) {
    const collected: Record<string, string[]> = {};
    for (const [field, value] of Object.entries(rawValidation)) {
      if (Array.isArray(value)) {
        collected[field] = value.filter((part): part is string => typeof part === 'string');
      } else if (typeof value === 'string') {
        collected[field] = [value];
      }
    }
    validationErrors = collected;
  }

  return { message, code, validationErrors };
}

export class ApiError extends Error {
  constructor(
    public override readonly message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly validationErrors?: Record<string, string[]>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * Why a request ended without an HTTP response. This is the fact the financial copy keys off, so it
 * is modelled explicitly rather than inferred from a message string.
 *
 *  - `timeout`      we gave up waiting. The request was on the wire; the server may have acted.
 *  - `lost-response` the connection dropped after the request was sent. Classic commit-then-lost-reply.
 *  - `transport`    a generic fetch failure (DNS, TLS, reset, CORS preflight). Non-idempotent requests
 *                   are still retried by the platform, so we cannot prove the server never saw it.
 *  - `not-sent`     the request provably never left this device — e.g. the body could not be
 *                   serialised. Nothing can have happened, so retrying is genuinely safe.
 */
export type NetworkFailureReason = 'timeout' | 'lost-response' | 'transport' | 'not-sent';

export class NetworkError extends Error {
  /**
   * True when we CANNOT establish that the request did not reach the server.
   *
   * This is deliberately the default for anything that was already handed to `fetch`. Our earlier
   * version only marked our own timeout as unknown and treated every other transport failure as a
   * refusal — "No network connection. Check your connection and retry." That is wrong and it is
   * dangerous: a connection dropped AFTER the server committed produces exactly the same fetch
   * rejection as one that never connected. We cannot tell them apart from the client, so for money we
   * must assume the worse case and reconcile instead of inviting a second submission.
   *
   * Only two things justify `false`: a connection we never attempted, and a definitive server
   * rejection (which arrives as `ApiError`, not this class).
   */
  public readonly outcomeUnknown: boolean;

  public readonly reason: NetworkFailureReason;

  constructor(message: string, reason: NetworkFailureReason = 'transport') {
    super(message);
    this.name = 'NetworkError';
    this.reason = reason;
    // `not-sent` is the ONLY reason that proves nothing happened.
    this.outcomeUnknown = reason !== 'not-sent';
  }
}

export const AGENT_SESSION_KEYS = {
  token: 'agent_session_token',
  agentId: 'agent_id',
  sessionData: 'agent_session_data',
} as const;

const sessionPurgeListeners = new Set<() => void>();

export function onSessionPurged(listener: () => void): () => void {
  sessionPurgeListeners.add(listener);
  return () => {
    sessionPurgeListeners.delete(listener);
  };
}

export function isBearerSessionExpired401Message(message: string): boolean {
  return /^(Agent )?authentication required$|^Agent principal is required$|^Invalid or expired session$|^Session expired$|^A current Agent session is required( for this claim)?$|^Agent session expired or revoked( during claim)?$/i.test(
    message.trim(),
  );
}

export async function purgeAgentSessionFromStorage(notify = false): Promise<void> {
  await SecureStorage.remove(AGENT_SESSION_KEYS.token);
  await SecureStorage.remove(AGENT_SESSION_KEYS.agentId);
  await SecureStorage.remove(AGENT_SESSION_KEYS.sessionData);
  if (notify) {
    for (const listener of sessionPurgeListeners) {
      listener();
    }
  }
}

let currentBaseUrl = DEFAULT_BASE_URL;

export const setBaseUrl = (url: string) => {
  currentBaseUrl = url.replace(/\/$/, '');
};

export const getBaseUrl = () => currentBaseUrl;

/**
 * Normalizes agent API URLs against the NestJS `app.setGlobalPrefix('api/v1')`.
 *
 * Mirrors `resolveCustomerApiUrl` in `apps/customer-mobile/src/services/api-client.ts`:
 * supports both bare-origin `DEFAULT_BASE_URL` / `EXPO_PUBLIC_API_URL` values
 * (`http://10.0.2.2:3000`, `https://api.example.com`) and pre-prefixed base values
 * (`https://api.example.com/api/v1`) without double-prefixing `/api/v1`.
 *
 * Why this exists: most agent services spell their endpoints with the explicit
 * `api/v1/...` prefix, but the agent banking services ported from customer-mobile
 * (`bank-withdrawal.ts`, `bank-directory.ts`, `bank-transfer-pricing.ts` and the
 * inline BankWithdrawalScreen calls) pass bare `/agents/me/...` paths. Against a
 * real backend every bare call 404s, breaking the whole external-bank-transfer
 * journey. Normalizing here keeps both conventions working and never
 * double-prefixes either one.
 */
export function resolveAgentApiUrl(baseUrl: string, endpoint: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const cleanEndpoint = endpoint.replace(/^\/+/, '');
  const baseHasV1Prefix = /\/api\/v1$/i.test(cleanBase);
  const endpointHasV1Prefix = /^api\/v1(?:\/|$)/i.test(cleanEndpoint);

  if (baseHasV1Prefix && endpointHasV1Prefix) {
    const stripped = cleanEndpoint.replace(/^api\/v1\/?/i, '');
    return stripped ? `${cleanBase}/${stripped}` : cleanBase;
  }
  if (baseHasV1Prefix || endpointHasV1Prefix) {
    return `${cleanBase}/${cleanEndpoint}`;
  }
  return `${cleanBase}/api/v1/${cleanEndpoint}`;
}

export async function request<T>(endpoint: string, options: ApiClientOptions = {}): Promise<T> {
  const url = resolveAgentApiUrl(currentBaseUrl, endpoint);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  const token = await SecureStorage.get(AGENT_SESSION_KEYS.token);
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  if (options.idempotencyKey && ['POST', 'PATCH', 'PUT'].includes(options.method || '')) {
    headers['idempotency-key'] = options.idempotencyKey;
  }

  /**
   * Compose the caller's signal (when there is one) with a timeout signal, so a caller can still
   * cancel early while an unresponsive endpoint can never hang forever.
   */
  const timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), timeoutMs);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeoutController.signal])
    : timeoutController.signal;

  const config: RequestInit = {
    method: options.method || 'GET',
    headers,
    signal,
  };

  if (options.body !== undefined) {
    config.body = JSON.stringify(options.body);
  }

  try {
    const response = await fetch(url, config);

    // The response body is untrusted. It used to be read as `any`, which let an unexpected
    // payload reach `ApiError.message` unvalidated — and that message is what the 401 classifier
    // reads to decide whether a session expired. Keep it `unknown` and narrow before use.
    let data: unknown = null;
    const contentType = response.headers.get('content-type');
    if (contentType && contentType.includes('application/json')) {
      data = (await response.json()) as unknown;
    } else {
      const text = await response.text();
      if (text) {
        data = { message: text };
      }
    }

    if (!response.ok) {
      const status = response.status;
      const envelope = asErrorEnvelope(data);
      const message = envelope.message ?? `Request failed with status ${status}`;
      const code = envelope.code ?? 'UNKNOWN_ERROR';
      const validationErrors = envelope.validationErrors;

      const normalizedMessage = Array.isArray(message) ? message.join(', ') : String(message);

      if (
        status === 401 &&
        (!options.preserveSessionOn401 || isBearerSessionExpired401Message(normalizedMessage))
      ) {
        // Expired or revoked agent session — fail closed back to login.
        await purgeAgentSessionFromStorage(true);
      }

      throw new ApiError(normalizedMessage, status, code, validationErrors);
    }

    return data as T;
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    // The caller's own cancellation is re-thrown untouched; OUR timeout is reported as a network
    // failure so it lands in the ordinary retry/error paths instead of looking like a cancel.
    if (error instanceof Error && error.name === 'AbortError') {
      if (timeoutController.signal.aborted) {
        throw new NetworkError(
          'The server took too long to respond. Check your connection and try again.',
          // We gave up listening. Whether the request was carried out is unknown.
          'timeout',
        );
      }
      throw error;
    }
    /**
     * Everything that reaches here was already passed to `fetch`, so by default we CANNOT claim the
     * server never saw it. A connection reset after the request bytes went out is indistinguishable
     * from one that failed before the headers did, and browsers/proxies retry non-idempotent
     * requests on their own. So the default is `transport` — ambiguous — and only the explicitly
     * provable case is downgraded.
     *
     * What IS provable: the request body could not be serialised (a cycle, a BigInt), in which case
     * no transport was ever attempted. `JSON.stringify` throws before `fetch` is called, so honour
     * that signal when the message carries it.
     */
    const reason: NetworkFailureReason =
      error instanceof Error && /serializ|circular|BigInt/i.test(error.message)
        ? 'not-sent'
        : 'transport';
    throw new NetworkError(
      error instanceof Error ? error.message : 'Network request failed',
      reason,
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

export const ApiClient = {
  get: <T>(endpoint: string, options?: Omit<ApiClientOptions, 'method' | 'body'>) =>
    request<T>(endpoint, { ...options, method: 'GET' }),

  post: <T>(
    endpoint: string,
    body?: unknown,
    options?: Omit<ApiClientOptions, 'method' | 'body'>,
  ) => request<T>(endpoint, { ...options, method: 'POST', body }),

  patch: <T>(
    endpoint: string,
    body?: unknown,
    options?: Omit<ApiClientOptions, 'method' | 'body'>,
  ) => request<T>(endpoint, { ...options, method: 'PATCH', body }),

  delete: <T>(endpoint: string, options?: Omit<ApiClientOptions, 'method' | 'body'>) =>
    request<T>(endpoint, { ...options, method: 'DELETE' }),
};
