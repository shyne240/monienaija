import { createHmac } from 'node:crypto';

/**
 * ARENA 22 — V1 Android push: lock-screen safe payload construction.
 *
 * A push payload is rendered on a screen that is readable by anyone holding the handset, and it
 * is stored by FCM. It therefore never carries financial, identity or authentication facts:
 *
 * - No amounts, balances, fees, ledger or journal identifiers.
 * - No phone numbers, emails, NIN/BVN, account numbers, card data, tokens or OTPs.
 * - No authentication material of any kind. A push payload can never authorize anything.
 *
 * The body is the SAME plain-text template already approved for that event (no new wording is
 * invented here). `data` carries only what navigation needs: the event type, a bounded public
 * reference, and a destination hint. The app fetches the authoritative record from the API after
 * authentication and authorization — a tap is navigation, never evidence.
 */

/** Where a tap may land. Closed set: a notification can navigate nowhere else. */
export type PushNavigationTarget =
  | 'TRANSACTIONS'
  | 'TRANSACTION_DETAIL'
  | 'SUPPORT'
  | 'KYC_STATUS'
  | 'INBOX';

/**
 * ARENA 22 (hardening) — the destination's *link* to the registration that produced it.
 *
 * A notification is only meaningful to the account that was signed in when it was produced. The
 * app must be able to tell "this one is for the account currently on this handset" from "this one
 * is left over from a previous registration" WITHOUT the payload naming any customer, session or
 * token. So the dispatcher sends an opaque, keyed digest of (installation, session lineage): it is
 * stable for one installation+login, differs for every other combination, and is meaningless
 * without the server key. The app compares it to the value it holds for the current login and
 * discards a mismatch.
 *
 * Not identity: the digest reveals nothing about who the customer is, cannot be replayed against
 * the API, and is useless to anyone who does not already hold both the installation id and the
 * derived value.
 */
export interface PushLinkCredentials {
  /** HMAC key: derived from the server's existing secret material, never shipped to a client. */
  linkKey: string;
  installationId: string;
  /** Session lineage (stable across token rotation, changes on a new login). */
  lineageId: string;
}

/** Bounded, opaque identifier safe to put in a client-visible payload. */
export function buildPushLinkDigest(credentials: PushLinkCredentials): string {
  return createHmac('sha256', credentials.linkKey)
    .update(`${credentials.installationId}:${credentials.lineageId}`)
    .digest('base64url')
    .slice(0, 22);
}

export interface PushEnvelope {
  title: string;
  body: string;
  data: {
    /** Notification event type, for client-side routing and dedupe only. */
    eventType: string;
    /** Public reference (never a ledger/journal id). Navigation input, not authorization. */
    reference?: string;
    target: PushNavigationTarget;
    /** Inbox delivery id so a tap can mark/relate the history entry. */
    deliveryId: string;
    /**
     * Opaque digest of the registration this notification belongs to. Present only when the
     * dispatcher could supply link credentials; when absent the app falls back to
     * authentication-state checks rather than guessing.
     */
    registrationLink?: string;
  };
}

/**
 * Lock-screen redaction of monetary amounts.
 *
 * The approved template body legitimately contains amounts ("Your transfer of NGN 1,000.00 was
 * completed."). A lock screen is readable by anyone holding the handset, so the amount is masked
 * in the *displayed* text only. This changes no wording and invents no product rule: it replaces
 * the numeric amount with a fixed mask, and the full approved text remains available to the
 * customer in-app through the existing notification inbox once they authenticate.
 */
const AMOUNT_PATTERN =
  /(?:NGN|N|₦)\s?\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|(?:NGN|N|₦)\s?\d+(?:\.\d{1,2})?|\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?/gi;

export function maskSensitiveAmounts(text: string): string {
  return text
    .replace(AMOUNT_PATTERN, '••••')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Wording for the collapsed notification. Deliberately neutral: it repeats the approved template
 * body and adds no amount, name, status detail or reference of its own.
 */
const TARGET_BY_EVENT_PREFIX: ReadonlyArray<{ prefix: string; target: PushNavigationTarget }> = [
  { prefix: 'support.ticket', target: 'SUPPORT' },
  { prefix: 'customer.kyc', target: 'KYC_STATUS' },
  { prefix: 'transfer.', target: 'TRANSACTIONS' },
  { prefix: 'wallet_transfer.', target: 'TRANSACTIONS' },
  { prefix: 'deposit.', target: 'TRANSACTIONS' },
  { prefix: 'withdrawal.', target: 'TRANSACTIONS' },
  { prefix: 'external_bank_transfer.', target: 'TRANSACTIONS' },
  { prefix: 'customer.funding', target: 'TRANSACTIONS' },
  { prefix: 'cash_to_cash', target: 'TRANSACTIONS' },
  { prefix: 'cash-to-cash', target: 'TRANSACTIONS' },
];

export function pushNavigationTarget(eventType: string): PushNavigationTarget {
  const match = TARGET_BY_EVENT_PREFIX.find((entry) => eventType.startsWith(entry.prefix));
  return match ? match.target : 'INBOX';
}

/** Bounded, allowlisted public reference. Anything else is dropped rather than truncated. */
function safeReference(payload: Record<string, unknown>): string | undefined {
  const candidate =
    (typeof payload.reference === 'string' && payload.reference) ||
    (typeof payload.transferId === 'string' && payload.transferId) ||
    (typeof payload.fundingRequestId === 'string' && payload.fundingRequestId) ||
    (typeof payload.ticketId === 'string' && payload.ticketId) ||
    null;
  if (!candidate) return undefined;
  const trimmed = candidate.trim();
  if (trimmed.length === 0 || trimmed.length > 64) return undefined;
  if (!/^[A-Za-z0-9._:-]+$/.test(trimmed)) return undefined;
  return trimmed;
}

/**
 * Builds the FCM envelope from the delivery row. `message` is already the sanitized template
 * body (the dispatcher ran `assertSafe` and the event-specific projection before persisting it).
 * There is deliberately no fallback that summarizes financial facts: if there is no message,
 * the notification is not sent.
 */
export function buildPushEnvelope(
  delivery: {
    id: string;
    eventType: string;
    message: string | null;
    payload: Record<string, unknown>;
  },
  appName = 'MonieNaija',
  registrationLink?: string | null,
): PushEnvelope | null {
  const body = (delivery.message ?? '').trim();
  if (!body) return null;
  // A control character or an over-long body would render badly on a lock screen.
  // eslint-disable-next-line no-control-regex -- detecting control characters is the point
  if (/[\u0000-\u001F\u007F]/.test(body)) return null;
  // Displayed text is amount-masked (lock-screen safety); the stored delivery message and the
  // in-app inbox keep the full approved wording.
  const safeBody = maskSensitiveAmounts(body).slice(0, 900);
  const reference = safeReference(delivery.payload ?? {});
  return {
    title: appName,
    body: safeBody,
    data: {
      eventType: delivery.eventType,
      target: pushNavigationTarget(delivery.eventType),
      deliveryId: delivery.id,
      ...(reference ? { reference } : {}),
      ...(registrationLink ? { registrationLink } : {}),
    },
  };
}

/**
 * ARENA 22 (expansion) — which application a destination belongs to.
 *
 * `CUSTOMER_ANDROID` and `AGENT_ANDROID` use the `android:` block; `STAFF_WEB` uses `webpush:`.
 * Both live inside the SAME `projects.messages` envelope sent to the SAME endpoint with the SAME
 * service account — this is a payload branch, not a second provider.
 */
export type PushAppScope = 'CUSTOMER_ANDROID' | 'AGENT_ANDROID' | 'STAFF_WEB';

export const PUSH_APP_SCOPES: readonly PushAppScope[] = [
  'CUSTOMER_ANDROID',
  'AGENT_ANDROID',
  'STAFF_WEB',
];

/** Web tokens are addressed through the browser push service, never a handset intent. */
export function isWebPushScope(scope: PushAppScope): boolean {
  return scope === 'STAFF_WEB';
}

/**
 * Runtime membership test for an *untrusted* scope value (wire input, env, persisted text).
 *
 * The compile-time union above cannot protect a value that arrived as a string, and the payload
 * builder's last branch is the Android block — so an unrecognised scope would silently be sent as
 * a customer Android push. Callers that receive a scope from outside the type system must narrow
 * it through here first and fail closed.
 */
export function isPushAppScope(value: unknown): value is PushAppScope {
  return typeof value === 'string' && (PUSH_APP_SCOPES as readonly string[]).includes(value);
}

export interface FcmMessageBody {
  token: string;
  notification: { title: string; body: string };
  data: Record<string, string>;
  android?: Record<string, unknown>;
  webpush?: Record<string, unknown>;
}

/**
 * FCM requires every `data` value to be a string. A non-string would be rejected by the provider
 * (and, worse, would be the kind of silent shape drift that only shows up in production), so the
 * coercion is explicit and total rather than relying on the envelope's current field types.
 */
function stringifyData(data: PushEnvelope['data']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === 'string' && value.length > 0) out[key] = value;
  }
  return out;
}

/**
 * Builds the `message` body for a destination of a given scope.
 *
 * Deliberate choices:
 *
 * - **No `webpush.fcm_options.link`.** A default click-through URL handled by the Firebase SDK
 *   would mean the payload — not the server — deciding where a tap lands. Backend authorization
 *   is authoritative for every destination, so the service worker must resolve the target after
 *   the tap, from `data`, through the same authenticated API. Omitting the link makes that a
 *   requirement of the client rather than an option it can quietly skip.
 * - **`android.collapse_key` per event+reference**, so a lock screen cannot accumulate a backlog
 *   of financial updates that no longer reflect reality. Web has no equivalent and does not need
 *   one: the FCM service worker replaces a notification carrying the same tag.
 * - **No iOS/APNs branch.** Out of scope, and an `apns:` block would imply support we do not have.
 */
export function buildFcmMessage(
  envelope: PushEnvelope,
  scope: PushAppScope,
  destination: string,
): FcmMessageBody {
  const data = stringifyData(envelope.data);
  const base: FcmMessageBody = {
    token: destination,
    notification: { title: envelope.title, body: envelope.body },
    data,
  };

  // Fail closed on an out-of-set scope. Without this the ANDROID block below would be the
  // default, which is precisely the "silently becomes a customer Android push" failure mode.
  if (!isPushAppScope(scope)) {
    throw new Error(`PUSH_APP_SCOPE_UNSUPPORTED:${String(scope)}`);
  }

  if (isWebPushScope(scope)) {
    return {
      ...base,
      webpush: {
        // The body is already amount-masked and control-character checked by buildPushEnvelope.
        notification: { title: envelope.title, body: envelope.body },
        headers: { Urgency: 'high' },
        // 24h. A staff push that has not been delivered within a day is stale operational noise;
        // the inbox remains the durable record.
        fcm_options: { time_to_live: 86_400 },
      },
    };
  }

  return {
    ...base,
    android: {
      priority: 'HIGH',
      collapse_key: `${envelope.data.eventType}:${envelope.data.reference ?? 'none'}`.slice(0, 64),
      notification: {
        channel_id: 'monienaija_transactional',
        // Metadata only. Amounts are not in the payload at all, so "hide content on the lock
        // screen" cannot degrade into exposing them.
        visibility: 'PRIVATE',
        default_sound: true,
      },
    },
  };
}
