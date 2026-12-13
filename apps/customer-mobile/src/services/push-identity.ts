import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

import { SecureStorage } from './secure-storage';

/**
 * ARENA 22 (hardening) — presentation gating and local cleanup for push on Android.
 *
 * Two separate problems, both previously unhandled:
 *
 * 1. PRESENTATION. A notification arriving while nobody is signed in, or while a *different*
 *    account is signed in, must not be drawn. The backend decorates each push with an opaque
 *    `registrationLink` digest of (installation, session lineage); the app holds the digest for
 *    the current login and compares. A mismatch is dropped silently. Nothing in the payload names
 *    the customer, so the check costs no identity disclosure.
 *
 * 2. LOCAL HISTORY. Signing out or switching accounts must not leave the previous account's
 *    notifications sitting in the shade or the notification centre, where a later holder of the
 *    handset can read them. `clearDisplayedNotifications()` dismisses everything this app posted.
 *
 * What this CANNOT do, and does not pretend to do:
 *
 * - It cannot stop FCM from DELIVERING a message to a device token while the app is not running.
 *   Delivery is decided by Google's infrastructure against a token the server already holds. Only
 *   the server can stop addressing that token, and only once it learns the token is no longer
 *   wanted (see the pending-revocation receipt). While the app is backgrounded or killed, a
 *   data-less system-tray notification may still be shown by the OS in the window between an
 *   offline logout and the server learning about it. That window is bounded by the pending
 *   revocation, not eliminated.
 * - It cannot retroactively remove a notification the OS already displayed while the app was
 *   killed. It removes what the app can see and address once it runs.
 */

export const PUSH_REGISTRATION_LINK_KEY = 'push_registration_link_v1';

/** Loads expo-notifications only where it exists (Android). */
function loadNotifications(): typeof Notifications | null {
  try {
    return Platform.OS === 'android' ? Notifications : null;
  } catch {
    return null;
  }
}

export type PresentationDecision =
  | { present: true }
  | { present: false; reason: 'SIGNED_OUT' | 'DIFFERENT_REGISTRATION' | 'UNKNOWN_REGISTRATION' };

/**
 * Decide whether a foreground notification may be drawn.
 *
 * Fail-closed: a notification with no link when we hold one, or a link that does not match the
 * current login, is suppressed rather than shown. A user who is signed out is never shown one.
 */
export function decideForegroundPresentation(
  notificationLink: string | null | undefined,
  context: { isAuthenticated: boolean; currentLink: string | null },
): PresentationDecision {
  if (!context.isAuthenticated) return { present: false, reason: 'SIGNED_OUT' };
  if (!context.currentLink) {
    // We hold no link for the current login (e.g. registration has not completed yet). The
    // notification cannot be attributed to this account, so it is not presented.
    return { present: false, reason: 'UNKNOWN_REGISTRATION' };
  }
  if (!notificationLink || notificationLink !== context.currentLink) {
    return { present: false, reason: 'DIFFERENT_REGISTRATION' };
  }
  return { present: true };
}

/** Extract the opaque link from a notification's data payload, if present and well-formed. */
export function registrationLinkOf(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const value = (data as { registrationLink?: unknown }).registrationLink;
  return typeof value === 'string' && value.length >= 8 && value.length <= 64 ? value : null;
}

/**
 * Dismiss every notification this app posted, and clear the Android tray badge source.
 * Best effort by contract: a failure here must never block sign-out.
 */
export async function clearDisplayedNotifications(
  /**
   * Test seam. The real module's namespace object is read-only under Babel's ESM interop, so it
   * cannot be stubbed in place; a caller-supplied module keeps the production path unchanged and
   * the cleanup behaviour assertable.
   */
  moduleOverride?: Pick<
    typeof Notifications,
    'dismissAllNotificationsAsync' | 'setBadgeCountAsync'
  >,
): Promise<void> {
  const NotificationsModule = moduleOverride ?? loadNotifications();
  if (!NotificationsModule) return;
  try {
    await NotificationsModule.dismissAllNotificationsAsync();
  } catch {
    // Nothing to dismiss, or the module is unavailable in this runtime.
  }
  try {
    await NotificationsModule.setBadgeCountAsync(0);
  } catch {
    // Badge support is device-dependent.
  }
}

/** Persist the link for the current login so the next presentation check has a reference. */
export async function rememberRegistrationLink(link: string | null): Promise<void> {
  if (!link) {
    await SecureStorage.remove(PUSH_REGISTRATION_LINK_KEY);
    return;
  }
  await SecureStorage.set(PUSH_REGISTRATION_LINK_KEY, link);
}

/** Read the link stored for the current login (null when signed out or not yet registered). */
export async function currentRegistrationLink(): Promise<string | null> {
  return (await SecureStorage.get(PUSH_REGISTRATION_LINK_KEY)) ?? null;
}
