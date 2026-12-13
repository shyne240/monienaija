import { createSign } from 'node:crypto';

import {
  classifyTransportErrorName,
  deriveSafeVendorProviderRef,
  formatSafeHttpStatus,
  normalizeProviderErrorCode,
} from './provider-security';
import type {
  NotificationProvider,
  NotificationSendRequest,
  NotificationSendResult,
} from './notification.types';
import { buildFcmMessage, buildPushEnvelope, isPushAppScope } from './push-payload';

/**
 * ARENA 22 — direct Firebase Cloud Messaging (HTTP v1) adapter for push, all app scopes.
 *
 * Implemented here rather than with the Firebase Admin SDK on purpose:
 *
 * - The existing notification boundary already enforces pinned-origin egress, closed error-code
 *   allowlists and opaque provider references (`provider-security.ts`). Pulling a general SDK in
 *   would bypass that boundary and add a second credential path.
 * - Credential custody is the governed AES-256-GCM envelope in
 *   `notification_provider_configurations`; the service-account JSON is decrypted at send time
 *   and never written to disk, logged or embedded in a request.
 *
 * OAuth: an RS256 JWT assertion is signed locally and exchanged at `oauth2.googleapis.com/token`
 * for a short-lived access token, cached in memory until just before expiry.
 *
 * Outcome mapping (mandatory safeguard: distinguish transient, permanent and uncertain):
 * - 2xx                      -> ACCEPTED. Accepted is NOT handset receipt; the delivery row records
 *                               SENT and `simulated_delivery=false`. Receipt evidence is separate.
 * - 404 UNREGISTERED         -> PERMANENT (token dead; the caller revokes the device token)
 * - 400 INVALID_ARGUMENT     -> PERMANENT only when the message names the token; client bugs are
 *                               mapped to PERMANENT as well because retrying them cannot succeed.
 * - 401 / 403                -> RETRYABLE (credential/service-account problem, not the device)
 * - 429 / 5xx / timeout      -> RETRYABLE, except a request that may have been accepted.
 * - socket reset / abort     -> UNKNOWN: the request may have been accepted upstream.
 */
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const MAX_CACHED_TOKEN_LIFETIME_MS = 55 * 60 * 1000;

export interface FcmServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

export interface FcmProviderOptions {
  serviceAccount: FcmServiceAccount;
  requestTimeoutMs?: number;
  /** Injected clock for deterministic token-cache tests. */
  now?: () => number;
}

type FetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/** Closed set of FCM error statuses we are willing to act on. Anything else is UNKNOWN. */
const PERMANENT_FCM_STATUSES = new Set([
  'UNREGISTERED',
  'INVALID_ARGUMENT',
  'SENDER_ID_MISMATCH',
  'THIRD_PARTY_AUTH_ERROR',
]);

function base64url(value: Buffer | string): string {
  return Buffer.from(value)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function parseServiceAccount(raw: string): FcmServiceAccount | null {
  try {
    const parsed = JSON.parse(raw) as Partial<FcmServiceAccount>;
    if (
      typeof parsed.project_id !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{2,62}$/.test(parsed.project_id) ||
      typeof parsed.client_email !== 'string' ||
      !/^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/.test(parsed.client_email) ||
      typeof parsed.private_key !== 'string' ||
      !parsed.private_key.includes('BEGIN PRIVATE KEY')
    ) {
      return null;
    }
    return {
      project_id: parsed.project_id,
      client_email: parsed.client_email,
      private_key: parsed.private_key,
    };
  } catch {
    return null;
  }
}

export class FcmNotificationProvider implements NotificationProvider {
  readonly name = 'fcm';
  private readonly serviceAccount: FcmServiceAccount;
  private readonly requestTimeoutMs: number;
  private readonly now: () => number;
  private accessToken: { value: string; expiresAt: number } | null = null;

  constructor(
    options: FcmProviderOptions,
    private readonly fetchImpl: FetchFn,
  ) {
    const account = parseServiceAccount(JSON.stringify(options.serviceAccount));
    if (!account) throw new Error('FCM_SERVICE_ACCOUNT_INVALID');
    this.serviceAccount = account;
    this.requestTimeoutMs = Math.max(1000, Math.min(60000, options.requestTimeoutMs ?? 10000));
    this.now = options.now ?? Date.now;
  }

  static fromJson(
    raw: string,
    fetchImpl: FetchFn,
    requestTimeoutMs?: number,
  ): FcmNotificationProvider {
    const account = parseServiceAccount(raw);
    if (!account) throw new Error('FCM_SERVICE_ACCOUNT_INVALID');
    return new FcmNotificationProvider({ serviceAccount: account, requestTimeoutMs }, fetchImpl);
  }

  async send(request: NotificationSendRequest): Promise<NotificationSendResult> {
    // The application scope decides the platform block, so it is validated FIRST — before the
    // credential exchange — and is never defaulted. A send whose scope is missing or unknown fails
    // closed: falling back to CUSTOMER_ANDROID would quietly deliver an audience's message as a
    // customer push, which is worse than not delivering it. Checking first also means an invalid
    // request never causes an OAuth exchange against the governed service account.
    if (request.pushAppScope === undefined || request.pushAppScope === null) {
      return { success: false, error: 'FCM_APP_SCOPE_REQUIRED', failureDisposition: 'PERMANENT' };
    }
    if (!isPushAppScope(request.pushAppScope)) {
      return {
        success: false,
        error: 'FCM_APP_SCOPE_UNSUPPORTED',
        failureDisposition: 'PERMANENT',
      };
    }
    const appScope = request.pushAppScope;

    // A push adapter must never be reachable through the SMS path, and must never carry a phone
    // number as its destination.
    if (request.channel !== 'PUSH') {
      return { success: false, error: 'FCM_CHANNEL_MISMATCH', failureDisposition: 'PERMANENT' };
    }
    const envelope = buildPushEnvelope(
      {
        id: request.eventKey,
        eventType: request.eventType,
        message: request.message,
        payload: request.payload ?? {},
      },
      undefined,
      request.registrationLink ?? null,
    );
    if (!envelope) {
      return { success: false, error: 'FCM_PAYLOAD_UNSAFE', failureDisposition: 'PERMANENT' };
    }

    let accessToken: string;
    try {
      accessToken = await this.authorize();
    } catch {
      return {
        success: false,
        error: 'FCM_CREDENTIAL_EXCHANGE_FAILED',
        failureDisposition: 'RETRYABLE',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    timer.unref?.();
    // ARENA 22 (expansion) — one envelope. The transport above (endpoint, OAuth scope, service
    // account, credential custody, outcome mapping) is identical for every scope; only the
    // platform block differs. A separate adapter per platform would duplicate that transport and
    // its failure taxonomy for no capability we lack.
    const body = JSON.stringify({
      message: buildFcmMessage(envelope, appScope, request.destination),
    });

    try {
      const response = await this.fetchImpl(
        `https://fcm.googleapis.com/v1/projects/${this.serviceAccount.project_id}/messages:send`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${accessToken}`,
            'content-type': 'application/json',
          },
          body,
          signal: controller.signal,
        },
      );
      if (response.ok) {
        const parsed = (await response.json().catch(() => null)) as { name?: unknown } | null;
        return {
          success: true,
          providerRef: deriveSafeVendorProviderRef(
            'fcm',
            parsed?.name,
            this.serviceAccount.private_key,
          ),
          simulated: false,
        };
      }
      return this.failureFromHttp(response.status, await response.json().catch(() => null));
    } catch (error) {
      const name = (error as { name?: unknown } | null)?.name;
      if (name === 'AbortError') {
        // We gave up on the socket; FCM may still have accepted the message.
        return {
          success: false,
          error: `${formatSafeHttpStatus(0)}_TIMEOUT`,
          failureDisposition: 'UNKNOWN',
        };
      }
      return {
        success: false,
        error: `FCM_NETWORK:${classifyTransportErrorName(error)}`,
        failureDisposition: 'UNKNOWN',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Exchange the local RS256 assertion for an access token. Only a closed set of failure
   * classifications leaves this method, and nothing from the IdP response is echoed.
   */
  private async authorize(): Promise<string> {
    const nowMs = this.now();
    if (this.accessToken && this.accessToken.expiresAt > nowMs + 60_000)
      return this.accessToken.value;

    const issuedAt = Math.floor(nowMs / 1000);
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64url(
      JSON.stringify({
        iss: this.serviceAccount.client_email,
        scope: FCM_SCOPE,
        aud: TOKEN_URL,
        iat: issuedAt,
        exp: issuedAt + 3600,
      }),
    );
    const signingInput = `${header}.${claims}`;
    const signature = base64url(
      createSign('RSA-SHA256').update(signingInput).sign(this.serviceAccount.private_key),
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    timer.unref?.();
    try {
      const response = await this.fetchImpl(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${encodeURIComponent(`${signingInput}.${signature}`)}`,
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('FCM_OAUTH_REJECTED');
      const parsed = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
      if (typeof parsed.access_token !== 'string' || parsed.access_token.length < 20)
        throw new Error('FCM_OAUTH_INVALID');
      const lifetimeSeconds =
        typeof parsed.expires_in === 'number' && parsed.expires_in > 0 ? parsed.expires_in : 3600;
      this.accessToken = {
        value: parsed.access_token,
        expiresAt: nowMs + Math.min(lifetimeSeconds * 1000, MAX_CACHED_TOKEN_LIFETIME_MS),
      };
      return this.accessToken.value;
    } finally {
      clearTimeout(timer);
    }
  }

  private failureFromHttp(status: number, body: unknown): NotificationSendResult {
    const status_ = formatSafeHttpStatus(status);
    const rawFcmStatus = (body as { error?: { status?: unknown } } | null)?.error?.status;
    const fcmStatus = typeof rawFcmStatus === 'string' ? rawFcmStatus : null;
    // Only allowlisted FCM statuses are ever returned; unknown values become a generic code.
    const safeFcmStatus = fcmStatus && PERMANENT_FCM_STATUSES.has(fcmStatus) ? fcmStatus : null;

    if (status === 401 || status === 403) {
      // Credential/authorization problem at Google, not a dead device: safe to retry.
      return { success: false, error: `FCM_HTTP_${status}_AUTH`, failureDisposition: 'RETRYABLE' };
    }
    if (status === 404 && safeFcmStatus === 'UNREGISTERED') {
      return { success: false, error: 'FCM_UNREGISTERED', failureDisposition: 'PERMANENT' };
    }
    if (status === 400 && safeFcmStatus) {
      return {
        success: false,
        error: normalizeProviderErrorCode(`FCM_${safeFcmStatus}`) ?? 'FCM_INVALID_ARGUMENT',
        failureDisposition: 'PERMANENT',
      };
    }
    if (status === 429 || status >= 500) {
      return {
        success: false,
        error: `FCM_HTTP_${status}_RETRYABLE`,
        failureDisposition: 'RETRYABLE',
      };
    }
    if (status >= 400 && status <= 499) {
      return {
        success: false,
        error: `FCM_HTTP_${status}_REJECTED`,
        failureDisposition: 'PERMANENT',
      };
    }
    return { success: false, error: `${status_}_UNCERTAIN`, failureDisposition: 'UNKNOWN' };
  }
}
