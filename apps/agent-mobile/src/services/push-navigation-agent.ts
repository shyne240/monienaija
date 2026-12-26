import * as Notifications from 'expo-notifications';

/**
 * ARENA 3 — a push tap is navigation only.
 *
 * The server's push payload intentionally carries no amount, balance, account number or status
 * fact beyond the approved template text (`src/notification/push-payload.ts` masks amounts). This
 * module treats incoming data as an UNTRUSTED hint and re-derives the destination from a closed
 * allowlist.
 *
 * Three Agent-specific rules, none of which the Customer reference has:
 *
 * 1. MONEY-MOVEMENT ROUTES ARE UNREACHABLE. Six Agent routes (`CashToWalletRecipient`,
 *    `CashToWalletAmount`, `CashToWalletConfirm`, `CashToCashRecipient`, `CashToCashAmount`,
 *    `CashToCashClaimRecipient`, `CashToCashClaimConfirm`) carry `ResolvedRecipientView` objects in
 *    their navigation params. A notification cannot reconstruct one, and must never try: a screen
 *    that starts a claim needs a server-resolved recipient, not a payload-supplied one. Those
 *    screens are absent from this allowlist by construction.
 *
 * 2. A TAP CANNOT START A PENDING CLAIM. A088 already establishes that a pending claim has a
 *    durable record keyed by its idempotency key. If a notification says a claim is waiting, the
 *    destination is the record's own recovery path or `Home` — never a claim form built from the
 *    payload.
 *
 * 3. THE SERVER'S TARGET SET IS CUSTOMER-SHAPED. `PushNavigationTarget` is
 *    `TRANSACTIONS | TRANSACTION_DETAIL | SUPPORT | KYC_STATUS | INBOX`. The Agent app has no KYC
 *    screen, so `KYC_STATUS` is mapped to `Home`, not to a route that does not exist.
 */

/**
 * The destinations a tap may reach. A strict subset of the Agent's `RootStackParamList`, and
 * deliberately excluding every money-movement route.
 */
export type AgentPushRoute =
  | { screen: 'Home' }
  | { screen: 'Transactions' }
  | { screen: 'TransactionReceipt'; params: { transactionId: string } }
  | { screen: 'Support' }
  | { screen: 'SupportTicketDetail'; params: { ticketId: string } };

export type AgentPushDroppedReason =
  | 'UNAUTHENTICATED'
  /** A tap that arrived while a different Agent is signed in than the one it was addressed to. */
  | 'DIFFERENT_AGENT'
  /** The notification belongs to a registration this installation no longer holds. */
  | 'STALE_REGISTRATION'
  /** Payload named a destination outside the allowlist, or a money-movement style target. */
  | 'REFUSED_TARGET'
  /** A reference was required but missing or malformed. */
  | 'MISSING_REFERENCE';

export interface AgentPushDecision {
  navigate: boolean;
  route: AgentPushRoute | null;
  droppedReason?: AgentPushDroppedReason;
}

/** Same rule the backend applies before placing a reference in a payload. */
const REFERENCE_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;

/**
 * The server's target vocabulary. Kept as a literal list so an unrecognised value is a refusal and
 * not a guess.
 */
export type ServerPushTarget =
  | 'TRANSACTIONS'
  | 'TRANSACTION_DETAIL'
  | 'SUPPORT'
  | 'KYC_STATUS'
  | 'INBOX';

const SERVER_TARGETS: readonly ServerPushTarget[] = [
  'TRANSACTIONS',
  'TRANSACTION_DETAIL',
  'SUPPORT',
  'KYC_STATUS',
  'INBOX',
];

export interface AgentPushData {
  eventType?: unknown;
  target?: unknown;
  deliveryId?: unknown;
  reference?: unknown;
  /** Present on payloads built with a link key; this client cannot verify it (see push-binding). */
  registrationLink?: unknown;
}

export interface AgentPushContext {
  isAuthenticated: boolean;
  /** The Agent id the signed-in session belongs to. */
  currentAgentId: string | null;
  /**
   * The Agent id this installation last registered a destination for. When it differs from
   * `currentAgentId`, a notification addressed to the installation may have been produced for the
   * previous account and is dropped.
   *
   * This is a UX safeguard, not the security boundary: every destination screen re-reads
   * SELF-scoped data with the current session, so a forged or stale payload cannot surface another
   * Agent's record. Backend authorization remains the final safeguard.
   */
  registeredAgentId: string | null;
}

/**
 * Whether an incoming notification response represents a user tap. Only a user interaction may
 * navigate; a background delivery must not move the app on its own.
 */
export function isAgentNotificationTap(response: {
  actionIdentifier?: string;
  userInteraction?: unknown;
}): boolean {
  const identifier = response.actionIdentifier;
  if (
    typeof identifier === 'string' &&
    identifier !== 'expo.modules.notifications.actions.DEFAULT'
  ) {
    return false;
  }
  if (response.userInteraction === false) return false;
  return true;
}

/**
 * Decide where a tap may go.
 *
 * Fails closed at every branch: an unauthenticated tap navigates nowhere, an unknown target lands
 * on `Home` (the one always-safe destination) rather than an arbitrary route, and a missing
 * reference refuses rather than opening a receipt for a guessed id.
 */
export function decideAgentPushNavigation(
  data: AgentPushData | null | undefined,
  context: AgentPushContext,
): AgentPushDecision {
  if (!context.isAuthenticated || !context.currentAgentId) {
    return { navigate: false, route: null, droppedReason: 'UNAUTHENTICATED' };
  }

  // A destination registered for a different Agent must not drive this session's navigation.
  if (context.registeredAgentId && context.registeredAgentId !== context.currentAgentId) {
    return { navigate: false, route: null, droppedReason: 'DIFFERENT_AGENT' };
  }

  const rawTarget = typeof data?.target === 'string' ? data.target : '';
  const target = SERVER_TARGETS.includes(rawTarget as ServerPushTarget)
    ? (rawTarget as ServerPushTarget)
    : null;

  // No usable hint: Home is always safe, and it is the authoritative screen rather than a copy of
  // the payload.
  if (!target) {
    return { navigate: true, route: { screen: 'Home' }, droppedReason: 'REFUSED_TARGET' };
  }

  if (target === 'TRANSACTION_DETAIL') {
    const reference = typeof data?.reference === 'string' ? data.reference : '';
    if (!REFERENCE_PATTERN.test(reference)) {
      return { navigate: true, route: { screen: 'Home' }, droppedReason: 'MISSING_REFERENCE' };
    }
    // The receipt screen renders from a cached history row and re-reads with the current session;
    // a forged reference therefore yields "not found", never another Agent's transaction.
    return { navigate: true, route: { screen: 'TransactionReceipt', params: { transactionId: reference } } };
  }

  switch (target) {
    case 'TRANSACTIONS':
      return { navigate: true, route: { screen: 'Transactions' } };
    case 'SUPPORT': {
      // A support payload may carry the server's `SUP-<uuid>` reference. It is forwarded as a
      // ticket id only when well-formed; otherwise the list is opened.
      const reference = typeof data?.reference === 'string' ? data.reference : '';
      if (REFERENCE_PATTERN.test(reference) && reference.startsWith('SUP-')) {
        return {
          navigate: true,
          route: { screen: 'SupportTicketDetail', params: { ticketId: reference } },
        };
      }
      return { navigate: true, route: { screen: 'Support' } };
    }
    case 'KYC_STATUS':
      // The Agent app has no KYC screen. Mapping to Home is honest; inventing a route would 404.
      return { navigate: true, route: { screen: 'Home' } };
    case 'INBOX':
    default:
      // The Agent app has no separate notification inbox; Home is the equivalent landing surface.
      return { navigate: true, route: { screen: 'Home' } };
  }
}

/**
 * Whether a foreground notification may be drawn at all.
 *
 * Fail-closed: signed out, or addressed to an installation registered for a different Agent, is
 * suppressed. Note this does NOT verify `registrationLink` — the digest is HMAC'd with a
 * server-only key and never returned by any API, so a client cannot compute it. Pretending to
 * check it would either suppress everything or check nothing while looking like a check.
 */
export function decideAgentForegroundPresentation(context: AgentPushContext): {
  present: boolean;
  reason?: 'SIGNED_OUT' | 'DIFFERENT_AGENT';
} {
  if (!context.isAuthenticated || !context.currentAgentId) {
    return { present: false, reason: 'SIGNED_OUT' };
  }
  if (context.registeredAgentId && context.registeredAgentId !== context.currentAgentId) {
    return { present: false, reason: 'DIFFERENT_AGENT' };
  }
  return { present: true };
}

/**
 * Dismiss every notification this app posted, and clear the Android tray badge source.
 * Best effort by contract: a failure here must never block sign-out.
 *
 * What this CANNOT do, and does not pretend to: stop FCM delivering a message while the app is
 * killed, or remove something the OS already displayed. Only the server can stop addressing a
 * token, and only once it knows the token is unwanted.
 */
export async function clearAgentNotifications(
  moduleOverride?: {
    dismissAllNotificationsAsync: () => Promise<void>;
    setBadgeCountAsync: (count: number) => Promise<boolean>;
  } | null,
): Promise<void> {
  const module = moduleOverride ?? Notifications;
  try {
    await module.dismissAllNotificationsAsync();
  } catch {
    // Nothing to dismiss, or unavailable in this runtime.
  }
  try {
    await module.setBadgeCountAsync(0);
  } catch {
    // Badge support is device-dependent.
  }
}
