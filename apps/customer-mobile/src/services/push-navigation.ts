/**
 * ARENA 22 — V1 Android push: a tap is navigation only.
 *
 * The lock-screen payload intentionally carries no amount, balance, account number, token or
 * status fact beyond the approved template text (see `src/notification/push-payload.ts` on the
 * backend). This module therefore treats incoming data as an UNTRUSTED hint:
 *
 * - The destination is re-derived from a closed allowlist; an unknown or missing hint lands on
 *   the notification inbox, never on an arbitrary route.
 * - Only a bounded, character-checked public reference is forwarded, and only as a route
 *   parameter. The destination screen re-reads the authoritative record from the API after the
 *   customer is authenticated and authorized, so nothing here can establish that a payment
 *   succeeded or authorize a transaction.
 * - Nothing is executed when the customer is not signed in: the tap is dropped and the inbox is
 *   reachable the normal way after login.
 */

/**
 * Closed set of destinations a push tap may reach. This must stay a subset of the backend's
 * `PushNavigationTarget` union (`src/notification/push-payload.ts`) — the server can only emit
 * these values, and anything else falls back to the inbox.
 */
export type PushNavigationTarget =
  'TRANSACTIONS' | 'TRANSACTION_DETAIL' | 'SUPPORT' | 'KYC_STATUS' | 'INBOX';

const ALLOWED_TARGETS: readonly PushNavigationTarget[] = [
  'TRANSACTIONS',
  'TRANSACTION_DETAIL',
  'SUPPORT',
  'KYC_STATUS',
  'INBOX',
];

/** Same rule the backend applies before putting a reference into the payload. */
const REFERENCE_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

export interface PushDataPayload {
  eventType?: unknown;
  target?: unknown;
  deliveryId?: unknown;
  reference?: unknown;
  /** Opaque digest of the registration that produced this notification (see push-identity). */
  registrationLink?: unknown;
}

export type PushRoute =
  | { screen: 'Transactions' }
  | { screen: 'TransactionDetail'; params: { transactionId: string } }
  | { screen: 'Support' }
  | { screen: 'KycStatus' }
  | { screen: 'Notifications' };

export interface PushNavigationDecision {
  /** True when a tap may move the customer somewhere. False for a dropped tap. */
  navigate: boolean;
  route: PushRoute | null;
  /** Why a tap was dropped, for diagnostics. Never rendered as financial information. */
  droppedReason?:
    | 'UNAUTHENTICATED'
    | 'UNKNOWN_TARGET'
    | 'MISSING_REFERENCE'
    /** Produced for a different registration than the one signed in now — a stale account. */
    | 'STALE_REGISTRATION';
}

/**
 * Whether the app should treat this response as a notification tap. Only a user interaction opens
 * the app; a background delivery must not navigate anywhere on its own.
 */
export function isNotificationTap(response: {
  actionIdentifier?: string;
  userInteraction?: unknown;
}): boolean {
  // expo-notifications delivers taps with a default action identifier; anything else is a
  // dismissal or a custom action, which this release does not implement.
  const identifier = response.actionIdentifier;
  if (
    typeof identifier === 'string' &&
    identifier !== 'expo.modules.notifications.actions.DEFAULT'
  ) {
    return false;
  }
  return true;
}

export function decidePushNavigation(
  data: PushDataPayload | null | undefined,
  context: {
    isAuthenticated: boolean;
    /**
     * The registration link held for the CURRENT login. When supplied, a tap whose payload link
     * does not match is rejected before any navigation happens, so a notification left over from
     * an earlier account never pushes a route onto the stack. Optional so existing callers that
     * cannot supply it keep the authentication-only behaviour rather than breaking.
     */
    currentRegistrationLink?: string | null;
  },
): PushNavigationDecision {
  if (!context.isAuthenticated) {
    return { navigate: false, route: null, droppedReason: 'UNAUTHENTICATED' };
  }

  // Reject a known-stale tap up front. This is a convenience and a UX safeguard, NOT a security
  // boundary: the destination screen re-reads SELF-scoped data with the current session, so a
  // stale (or forged) payload can never surface another account's record. Backend authorization
  // remains the final safeguard.
  if (context.currentRegistrationLink) {
    const link = typeof data?.registrationLink === 'string' ? data.registrationLink : null;
    if (!link || link !== context.currentRegistrationLink) {
      return { navigate: false, route: null, droppedReason: 'STALE_REGISTRATION' };
    }
  }

  const rawTarget = typeof data?.target === 'string' ? data.target : '';
  const target = ALLOWED_TARGETS.includes(rawTarget as PushNavigationTarget)
    ? (rawTarget as PushNavigationTarget)
    : null;

  // No usable hint: the inbox is the one place that is always safe to open, and it is the
  // authoritative history view rather than a copy of the payload.
  if (!target) {
    return { navigate: true, route: { screen: 'Notifications' }, droppedReason: 'UNKNOWN_TARGET' };
  }

  if (target === 'TRANSACTION_DETAIL') {
    const reference = typeof data?.reference === 'string' ? data.reference : '';
    if (!REFERENCE_PATTERN.test(reference)) {
      return {
        navigate: true,
        route: { screen: 'Notifications' },
        droppedReason: 'MISSING_REFERENCE',
      };
    }
    return {
      navigate: true,
      route: { screen: 'TransactionDetail', params: { transactionId: reference } },
    };
  }

  switch (target) {
    case 'TRANSACTIONS':
      return { navigate: true, route: { screen: 'Transactions' } };
    case 'SUPPORT':
      return { navigate: true, route: { screen: 'Support' } };
    case 'KYC_STATUS':
      return { navigate: true, route: { screen: 'KycStatus' } };
    case 'INBOX':
    default:
      return { navigate: true, route: { screen: 'Notifications' } };
  }
}
