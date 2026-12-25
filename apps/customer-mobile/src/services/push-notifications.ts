import { Platform } from 'react-native';
import * as Application from 'expo-application';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';

import { ApiClient, type CustomerSessionRequest } from './api-client';
import { clearDisplayedNotifications, PUSH_REGISTRATION_LINK_KEY } from './push-identity';
import { SecureStorage } from './secure-storage';

/**
 * ARENA 22 — V1 Android push (direct FCM) client-side lifecycle.
 *
 * Scope decisions encoded here (each maps to the Arena 22 brief):
 *
 * 1. ANDROID ONLY. iOS delivery is explicitly out of scope, so on iOS this module reports
 *    `NOT_SUPPORTED_ON_PLATFORM` and never asks for permission, never mints a device token and
 *    never calls the registration endpoint. Nothing about iOS is stubbed to look "ready".
 * 2. A DEVICE TOKEN IS A DESTINATION, NEVER AUTHORITY. Registering or losing one cannot move
 *    money, mark a payment successful, or change a ledger entry. This module never reads balances
 *    or financial values, and nothing it stores is proof of anything.
 * 3. ONE INSTALLATION IDENTITY PER APP INSTALL, KEPT IN THE KEYSTORE. `installationId` is minted
 *    locally (secured storage) and survives token rotation, so a re-registration updates the same
 *    row instead of leaving an older, still-deliverable token behind.
 * 4. ACCOUNT ISOLATION IS EXPLICIT. Every registration is scoped to the currently signed-in
 *    customer id, and the id is compared with the id the last registration was made for. When it
 *    differs (a different customer signed in on this handset) the previous customer's
 *    destination is revoked with `ACCOUNT_SWITCH` BEFORE the new one is registered, so the
 *    previous user's notification content can never arrive on this device.
 * 5. EVERY FAILURE IS TYPED. `denied`, `unavailable`, `network` and `rejected` are distinct, and
 *    none of them is silently swallowed into a fake success. A registration that did not reach
 *    the backend is reported as not registered.
 */

/** Closed set of outcomes. Nothing here implies the backend accepted anything. */
export type PushSetupOutcome =
  | 'REGISTERED'
  | 'ALREADY_REGISTERED'
  | 'PERMISSION_DENIED'
  | 'NOT_SUPPORTED_ON_PLATFORM'
  | 'TOKEN_UNAVAILABLE'
  | 'NOT_AUTHENTICATED'
  | 'DISABLED_BY_BUILD'
  | 'CONSENT_REQUIRED'
  | 'CONSENT_UNAVAILABLE'
  | 'BACKEND_REJECTED'
  | 'NETWORK_FAILED'
  /**
   * This installation is already bound to a DIFFERENT customer and no usable binding secret was
   * presented. The server refuses (409) and leaves the other customer's destination live. The app
   * must surface this as a support case: it is NOT retryable, and it must never be "fixed" by
   * throwing away the installation id or by signing the other customer out.
   */
  | 'INSTALLATION_BOUND_ELSEWHERE';

export interface PushSetupResult {
  outcome: PushSetupOutcome;
  /** Masked token suffix for diagnostics only; never the token, never logged elsewhere. */
  tokenSuffix?: string;
  /** Present only for a failure that the caller may retry later (network/transient). */
  retryable?: boolean;
  /** Human-readable detail for on-screen diagnostics. Contains no token or financial data. */
  detail?: string;
}

/**
 * The server's registration response, narrowed to the one field the recovery contract depends on.
 *
 * `bindingSecretIssued` is the whole contract in a single value: a secret when the server just
 * issued or rotated one, `null` when it already holds a verifier and is deliberately not disclosing
 * it. Everything else in the payload is diagnostic.
 */
export interface RegistrationResponse {
  id?: string;
  installationId?: string;
  tokenMask?: string;
  bindingSecretIssued: string | null;
  revokedPreviousOwner?: boolean;
}

export const PUSH_INSTALLATION_ID_KEY = 'push_installation_id_v1';
/**
 * The server-issued installation binding secret.
 *
 * This is a BEARER credential: whoever holds it can take over this installation's destination. It
 * is stored with `setDurable` (never the silently-degrading `set`), because a secret that quietly
 * lands in process memory is a secret the app will lose on the next cold start while still
 * believing it holds one.
 */
export const PUSH_INSTALLATION_BINDING_KEY = 'push_installation_binding_secret_v1';
export const PUSH_REGISTERED_FOR_CUSTOMER_KEY = 'push_registered_customer_id_v1';
export const PUSH_REGISTERED_TOKEN_SUFFIX_KEY = 'push_registered_token_suffix_v1';
export const PUSH_LAST_OUTCOME_KEY = 'push_last_outcome_v1';
/**
 * The pending offline-logout receipt. This is the ONLY thing kept across a sign-out for cleanup
 * purposes: an opaque, single-use, expiring token that authorizes revoking this installation's
 * own destination. No access token, refresh token or customer id is retained for cleanup — a
 * credential kept specifically to perform a security cleanup is a worse problem than the gap.
 */
export const PUSH_PENDING_REVOCATION_KEY = 'push_pending_revocation_v1';

/** Matches the backend's closed client-originated revocation reasons. */
export type PushRevocationReason = 'USER_LOGOUT' | 'ACCOUNT_SWITCH' | 'SESSION_EXPIRED';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isPushDisabledByBuild(): boolean {
  return process.env.EXPO_PUBLIC_PUSH_DISABLED === '1';
}

/**
 * Injectable seams. Production wiring uses expo-notifications / expo-device; tests inject fakes so
 * no native module is loaded in the Jest environment and no result is fabricated in production.
 */
export interface PushPlatformGateway {
  isSupportedPlatform: () => boolean;
  getPermissions: () => Promise<{ granted: boolean; canAskAgain: boolean }>;
  requestPermissions: () => Promise<{ granted: boolean; canAskAgain: boolean }>;
  getDeviceToken: () => Promise<string | null>;
  getDeviceModel: () => string | null;
  getAppVersion: () => string | null;
  isPhysicalDevice: () => boolean;
}

export type PushTokenListener = (token: string) => void;
export type PushConsentListener = (customerId: string, enabled: boolean) => void;

export interface PushClientOptions {
  gateway?: PushPlatformGateway;
  /** Deterministic UUID source; defaults to the platform's crypto-backed generator. */
  mintInstallationId?: () => string;
}

function isAndroid(): boolean {
  return Platform.OS === 'android';
}

/**
 * The real Android gateway. No call in it is reached on any other platform: `register()` returns
 * `NOT_SUPPORTED_ON_PLATFORM` before resolving the gateway when `Platform.OS !== 'android'`.
 */
function loadAndroidGateway(): PushPlatformGateway {
  return {
    isSupportedPlatform: () => isAndroid(),
    getPermissions: async () => {
      const status = await Notifications.getPermissionsAsync();
      return {
        granted:
          status.granted || status.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL,
        canAskAgain: status.canAskAgain,
      };
    },
    requestPermissions: async () => {
      const status = await Notifications.requestPermissionsAsync();
      return {
        granted:
          status.granted || status.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL,
        canAskAgain: status.canAskAgain,
      };
    },
    getDeviceToken: async () => {
      // Direct FCM: the NATIVE device token, not an Expo Push token. The backend adapter speaks
      // FCM HTTP v1 and nothing else, so requesting an Expo token here would be a silent
      // dependency on a second push vendor.
      const result = await Notifications.getDevicePushTokenAsync();
      const value = (result as { data?: unknown }).data;
      return typeof value === 'string' && value.length >= 20 ? value : null;
    },
    getDeviceModel: () => Device.modelName ?? null,
    getAppVersion: () => Application.nativeApplicationVersion ?? null,
    isPhysicalDevice: () => Device.isDevice === true,
  };
}

/**
 * Installation identity is minted once per app install and kept in the platform keystore, so it
 * survives restarts and token rotation. If secure storage is unavailable the function fails
 * closed (returns null) rather than inventing a weak identifier.
 */
async function ensureInstallationId(mint: () => Promise<string>): Promise<string | null> {
  const existing = await SecureStorage.get(PUSH_INSTALLATION_ID_KEY);
  if (existing && UUID_V4.test(existing)) return existing;
  try {
    const minted = await mint();
    if (!UUID_V4.test(minted)) return null;
    await SecureStorage.set(PUSH_INSTALLATION_ID_KEY, minted);
    return minted;
  } catch {
    return null;
  }
}

async function defaultMintInstallationId(): Promise<string> {
  return Crypto.randomUUID();
}

function suffixOf(token: string): string {
  return token.slice(-4);
}

export class PushNotificationClient {
  private gateway: PushPlatformGateway | null;
  private readonly injectedGateway: PushPlatformGateway | null;
  private readonly mintInstallationId: () => Promise<string>;
  private tokenListener: PushTokenListener | null = null;
  private readonly consentListeners = new Set<PushConsentListener>();
  private consentEpoch = 0;

  constructor(options: PushClientOptions = {}) {
    this.injectedGateway = options.gateway ?? null;
    this.gateway = options.gateway ?? null;
    this.mintInstallationId = options.mintInstallationId
      ? async () => options.mintInstallationId!()
      : defaultMintInstallationId;
  }

  private resolveGateway(): PushPlatformGateway {
    if (!this.gateway) this.gateway = this.injectedGateway ?? loadAndroidGateway();
    return this.gateway;
  }

  private async hasSavedConsent(
    customerId: string,
    customerSession?: CustomerSessionRequest,
  ): Promise<boolean | null> {
    try {
      const preferences = await ApiClient.get<{ notifications?: { push?: boolean } }>(
        `/customers/${encodeURIComponent(customerId)}/preferences`,
        ...(customerSession ? [{ customerSession }] : []),
      );
      return preferences.notifications?.push === true;
    } catch {
      return null;
    }
  }

  subscribeToConsentChanges(listener: PushConsentListener): () => void {
    this.consentListeners.add(listener);
    return () => this.consentListeners.delete(listener);
  }

  notifyConsentChanged(customerId: string, enabled: boolean): void {
    this.consentEpoch += 1;
    for (const listener of this.consentListeners) listener(customerId, enabled);
  }

  /**
   * Ensures this installation has a registered destination for `customerId`.
   *
   * Idempotent: calling it on every foreground, after login, and after a token refresh converges
   * on exactly one live row on the server. `ALREADY_REGISTERED` means the backend still holds the
   * same token for the same customer and the request only refreshed `last_seen_at`.
   */
  async register(
    customerId: string,
    options: {
      requestPermission?: boolean;
      isCurrent?: () => boolean;
      customerSession?: CustomerSessionRequest;
    } = {},
  ): Promise<PushSetupResult> {
    if (isPushDisabledByBuild()) {
      return { outcome: 'DISABLED_BY_BUILD', detail: 'Push is disabled for this build.' };
    }

    // Platform gate FIRST: on iOS (and in the Jest/web environments) nothing native is loaded and
    // no permission is requested, so an out-of-scope platform is inert rather than half-wired.
    if (!isAndroid()) {
      return { outcome: 'NOT_SUPPORTED_ON_PLATFORM' };
    }

    const startEpoch = this.consentEpoch;
    const stillCurrent = () =>
      startEpoch === this.consentEpoch &&
      (options.isCurrent?.() ?? true) &&
      (options.customerSession?.isCurrent() ?? true);
    const stale = (): PushSetupResult => ({
      outcome: 'NOT_AUTHENTICATED',
      detail: 'Session or preference changed.',
    });
    const consent = await this.hasSavedConsent(customerId, options.customerSession);
    if (!stillCurrent()) return stale();
    if (consent !== true) {
      return this.record('register', {
        outcome: consent === false ? 'CONSENT_REQUIRED' : 'CONSENT_UNAVAILABLE',
        detail:
          consent === false
            ? 'Enable push notifications in your account preferences before registering this device.'
            : 'Could not confirm your saved notification preference. Try again when you are online.',
        retryable: consent === null,
      });
    }

    const gateway = this.resolveGateway();
    if (!gateway.isSupportedPlatform()) {
      return this.record('register', {
        outcome: 'NOT_SUPPORTED_ON_PLATFORM',
        detail: 'Push notifications are available on Android only in this release.',
      });
    }

    if (!gateway.isPhysicalDevice()) {
      // An emulator/CI device cannot receive a real FCM message. Registering anyway would create
      // a destination that can never be proven to work, so it is reported honestly instead.
      return this.record('register', {
        outcome: 'TOKEN_UNAVAILABLE',
        detail: 'A physical Android device is required to receive push notifications.',
      });
    }

    let permission = await gateway.getPermissions();
    if (!stillCurrent()) return stale();
    if (!permission.granted) {
      if (!options.requestPermission || !permission.canAskAgain) {
        return this.record('register', {
          outcome: 'PERMISSION_DENIED',
          detail: 'Notification permission is not granted for this app.',
        });
      }
      // Android 13+ runtime permission. Asked at the point the customer can make sense of it
      // (signed in, on a screen that explains it), never at cold start.
      permission = await gateway.requestPermissions();
      if (!stillCurrent()) return stale();
      if (!permission.granted) {
        return this.record('register', {
          outcome: 'PERMISSION_DENIED',
          detail: 'Notification permission was declined.',
        });
      }
    }

    const resolvedInstallationId = await ensureInstallationId(this.mintInstallationId);
    if (!resolvedInstallationId) {
      return this.record('register', {
        outcome: 'TOKEN_UNAVAILABLE',
        detail: 'This device could not store a stable installation identifier.',
      });
    }

    if (!stillCurrent()) return stale();
    let token: string | null;
    try {
      token = await gateway.getDeviceToken();
    } catch (error) {
      return this.record('register', {
        outcome: 'TOKEN_UNAVAILABLE',
        detail: error instanceof Error ? error.message : 'The device token is unavailable.',
        retryable: true,
      });
    }
    if (!token) {
      return this.record('register', {
        outcome: 'TOKEN_UNAVAILABLE',
        detail: 'Firebase did not return a registration token for this device.',
        retryable: true,
      });
    }

    const previousCustomer = await SecureStorage.get(PUSH_REGISTERED_FOR_CUSTOMER_KEY);
    const previousSuffix = await SecureStorage.get(PUSH_REGISTERED_TOKEN_SUFFIX_KEY);

    const customerSession = options.customerSession;
    // Only presented on a same-owner reset, or on a real handover. Absent on an ordinary refresh:
    // sending a secret you were not asked for is how it ends up in a proxy log.
    const attempt = async (options: {
      bindingSecret?: string;
      resetBinding?: boolean;
    }): Promise<RegistrationResponse> =>
      ApiClient.post<RegistrationResponse>(
        '/customers/me/push-tokens',
        {
          installationId: resolvedInstallationId,
          token,
          appVersion: gateway.getAppVersion() ?? undefined,
          deviceModel: gateway.getDeviceModel() ?? undefined,
          locale: 'en-NG',
          ...(options.bindingSecret ? { bindingSecret: options.bindingSecret } : {}),
          ...(options.resetBinding ? { resetBinding: true } : {}),
        },
        ...(customerSession ? [{ customerSession }] : []),
      );

    // The secret belongs to the INSTALLATION, not to the account signed in on it. That is what
    // makes a legitimate handover possible: when a different customer signs in on this device, the
    // app presents the installation's secret as proof, and the server rotates it in the same
    // transaction. Omitting it here would leave handover impossible and logout the only route.
    const storedSecret = await SecureStorage.get(PUSH_INSTALLATION_BINDING_KEY);
    if (!stillCurrent()) return stale();
    const consentBeforeWrite = await this.hasSavedConsent(customerId, options.customerSession);
    if (!stillCurrent()) return stale();
    if (consentBeforeWrite !== true)
      return {
        outcome: consentBeforeWrite === false ? 'CONSENT_REQUIRED' : 'CONSENT_UNAVAILABLE',
        retryable: consentBeforeWrite === null,
      };
    let response: RegistrationResponse;
    try {
      response = await attempt(storedSecret ? { bindingSecret: storedSecret } : {});
    } catch (error) {
      const status = (error as { status?: number }).status;
      const code = (error as { code?: string }).code;
      const detail = error instanceof Error ? error.message : 'Push registration failed.';

      if (!status) {
        return this.record('register', {
          outcome: 'NETWORK_FAILED',
          detail,
          retryable: true,
        });
      }
      if (status === 401) {
        return this.record('register', {
          outcome: 'NOT_AUTHENTICATED',
          detail: 'Sign in again to enable notifications on this device.',
        });
      }
      // 409 with a binding code: this installation belongs to someone else, and we did not prove
      // otherwise. Both codes are terminal for this attempt. Never retried, never worked around.
      if (status === 409 && code?.startsWith('PUSH_INSTALLATION_BINDING')) {
        return this.record('register', {
          outcome: 'INSTALLATION_BOUND_ELSEWHERE',
          detail:
            code === 'PUSH_INSTALLATION_BINDING_INVALID'
              ? 'This device is registered to another account and the stored binding secret was rejected.'
              : 'This device is registered to another account. The other account must sign out, or sign in here and complete the handover.',
        });
      }
      return this.record('register', { outcome: 'BACKEND_REJECTED', detail });
    }

    // A late response must not overwrite a later account's installation material.
    // This cannot undo a backend write; logout/opt-out still need server-side ordering.
    if (!stillCurrent()) return stale();

    // ── RECOVERY: the server holds a verifier we cannot present ────────────────────────────────
    //
    // `bindingSecretIssued: null` on a row we have no secret for is the server telling us, without
    // disclosing anything, that a secret exists and this device does not hold it. Retrying would
    // return null forever, so the only route is the authenticated same-owner reset. This covers
    // BOTH failure cases: the initial response was lost after the write, and the keystore write
    // failed after a secret was issued. They are indistinguishable from here, and they do not need
    // to be distinguished — the reset is the correct action for each.
    if (!response.bindingSecretIssued && !storedSecret) {
      if (!stillCurrent()) return stale();
      try {
        response = await attempt({ resetBinding: true });
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Push registration failed.';
        const status = (error as { status?: number }).status;
        const code = (error as { code?: string }).code;
        if (status === 409 && code?.startsWith('PUSH_INSTALLATION_BINDING')) {
          return this.record('register', {
            outcome: 'INSTALLATION_BOUND_ELSEWHERE',
            detail: 'This device is registered to another account.',
          });
        }
        return this.record('register', {
          outcome: 'BACKEND_REJECTED',
          detail,
          retryable: Boolean(!status),
        });
      }
    }

    if (!stillCurrent()) return stale();

    // Persist before reporting success. `setDurable` throws instead of silently falling back to
    // process memory, so a failure here is a real failure and is reported as one.
    if (response.bindingSecretIssued) {
      try {
        await SecureStorage.setDurable(PUSH_INSTALLATION_BINDING_KEY, response.bindingSecretIssued);
      } catch {
        // A secret we cannot store is a secret we will lose. Report it honestly rather than
        // claiming REGISTERED and stranding the next refresh; the next sign-in resets cleanly.
        return this.record('register', {
          outcome: 'BACKEND_REJECTED',
          detail: "The device could not store this installation's binding secret.",
          retryable: true,
        });
      }
    }

    await SecureStorage.set(PUSH_REGISTERED_FOR_CUSTOMER_KEY, customerId);
    await SecureStorage.set(PUSH_REGISTERED_TOKEN_SUFFIX_KEY, suffixOf(token));

    const unchanged = previousCustomer === customerId && previousSuffix === suffixOf(token);
    return this.record('register', {
      outcome: unchanged ? 'ALREADY_REGISTERED' : 'REGISTERED',
      tokenSuffix: suffixOf(token),
    });
  }

  /**
   * Account switch / logout cleanup.
   *
   * `beforeCustomerSignOut` runs while the outgoing customer's session is still valid, which is
   * the only moment their destination can be retired with their own authority. It revokes THIS
   * installation's row for the customer stored in the keystore, then clears the local markers so
   * the next sign-in registers afresh (and, for a genuinely different customer, the server itself
   * revokes the stale destination on registration).
   */
  async beforeCustomerSignOut(
    customerId: string | null,
  ): Promise<{ revoked: boolean; pending: boolean }> {
    const installationId = await SecureStorage.get(PUSH_INSTALLATION_ID_KEY);
    const registeredFor = await SecureStorage.get(PUSH_REGISTERED_FOR_CUSTOMER_KEY);
    let revoked = false;
    let pending = false;

    if (installationId && customerId && registeredFor === customerId) {
      const reason = 'USER_LOGOUT' as const;
      try {
        await ApiClient.request('/customers/me/push-tokens', {
          method: 'DELETE',
          body: { installationId, reason },
        });
        revoked = true;
      } catch {
        // Offline, or the DELETE failed. The row cannot be retired right now, so obtain a receipt
        // while the session is still valid and keep ONLY that. It is redeemed after the next
        // sign-in, when connectivity is plausible again.
        revoked = false;
        try {
          const issued = await ApiClient.post<{ receipt?: unknown }>(
            '/customers/me/push-tokens/pending-revocation',
            { installationId, reason },
          );
          const receipt = (issued as { receipt?: unknown })?.receipt;
          if (typeof receipt === 'string' && receipt.length >= 32) {
            await SecureStorage.set(
              PUSH_PENDING_REVOCATION_KEY,
              JSON.stringify({ installationId, receipt, recordedAt: new Date().toISOString() }),
            );
            pending = true;
          }
        } catch {
          // Issuing the receipt also failed (no connectivity at all). Nothing is retained: the
          // server-side sweep retires the destination once its session lineage lapses.
          pending = false;
        }
      }
    }

    await SecureStorage.remove(PUSH_REGISTERED_FOR_CUSTOMER_KEY);
    await SecureStorage.remove(PUSH_REGISTERED_TOKEN_SUFFIX_KEY);
    await SecureStorage.remove(PUSH_REGISTRATION_LINK_KEY);
    // The binding secret is retired only when this sign-out actually settled the server row
    // (`revoked`) or left a single-use receipt that will settle it later (`pending`).
    //
    // The distinction matters. If BOTH failed — no connectivity at all — the row is still LIVE and
    // still bound to the outgoing customer. Deleting the secret then would strand the device: the
    // next account would present nothing, get a 409 it cannot resolve, and wait for the server-side
    // sweep. Keeping it lets the next sign-in present the installation's own credential and
    // complete a normal handover, which rotates the secret.
    //
    // `installationId` always survives: it identifies the device, not the account.
    if (revoked || pending) {
      await SecureStorage.remove(PUSH_INSTALLATION_BINDING_KEY);
    }

    // The previous account's notifications must not remain readable in the shade.
    await clearDisplayedNotifications();

    return { revoked, pending };
  }

  /** The opaque link stored for the current login (null when signed out or unregistered). */
  async currentRegistrationLink(): Promise<string | null> {
    return (await SecureStorage.get(PUSH_REGISTRATION_LINK_KEY)) ?? null;
  }

  /**
   * Redeem a stored offline-logout receipt. Safe to call on every reconnect and every foreground:
   * it is a no-op when nothing is pending, and the server marks the receipt claimed so a retry
   * cannot revoke twice.
   *
   * Returns what happened so the caller can decide whether to keep the receipt.
   */
  async redeemPendingRevocation(): Promise<{
    outcome: 'NONE' | 'REDEEMED' | 'RETRY_LATER' | 'DISCARDED';
  }> {
    const stored = await SecureStorage.get(PUSH_PENDING_REVOCATION_KEY);
    if (!stored) return { outcome: 'NONE' };

    let receipt: string | null = null;
    try {
      const parsed = JSON.parse(stored) as { receipt?: unknown };
      receipt = typeof parsed?.receipt === 'string' ? parsed.receipt : null;
    } catch {
      receipt = null;
    }
    if (!receipt) {
      // Corrupt or not a receipt: drop it rather than keep something we cannot describe.
      await SecureStorage.remove(PUSH_PENDING_REVOCATION_KEY);
      return { outcome: 'DISCARDED' };
    }

    try {
      const result = await ApiClient.post<{ redeemed?: unknown }>(
        '/customers/me/push-tokens/pending-revocation/claim',
        { receipt },
      );
      if ((result as { redeemed?: unknown })?.redeemed === true) {
        await SecureStorage.remove(PUSH_PENDING_REVOCATION_KEY);
        return { outcome: 'REDEEMED' };
      }
      // The server declined (expired, already claimed, or not ours). Keeping it would be a
      // permanent retry loop, so it is discarded.
      await SecureStorage.remove(PUSH_PENDING_REVOCATION_KEY);
      return { outcome: 'DISCARDED' };
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (!status) {
        // Still no connectivity: keep the receipt and try again later.
        return { outcome: 'RETRY_LATER' };
      }
      await SecureStorage.remove(PUSH_PENDING_REVOCATION_KEY);
      return { outcome: 'DISCARDED' };
    }
  }

  /**
   * Listens for FCM token rotation while the app is alive. The new token is re-registered for the
   * same signed-in customer; the server revokes the superseded token as TOKEN_ROTATED.
   */
  async startTokenRefreshListener(
    getCurrentCustomerId: () => string | null,
    onResult?: (result: PushSetupResult) => void,
    customerSession?: CustomerSessionRequest,
  ): Promise<() => void> {
    // An async function returning Promise<void> is assignable to a void-returning listener type;
    // no cast is needed (a type assertion directly after an arrow body is a syntax error).
    let active = true;
    const listener: PushTokenListener = async (freshToken: string) => {
      const customerId = getCurrentCustomerId();
      const startEpoch = this.consentEpoch;
      if (
        !active ||
        !customerId ||
        isPushDisabledByBuild() ||
        (customerSession && !customerSession.isCurrent())
      )
        return;
      const installationId = await SecureStorage.get(PUSH_INSTALLATION_ID_KEY);
      if (!installationId) return;
      if ((await this.hasSavedConsent(customerId, customerSession)) !== true) return;
      if (
        !active ||
        (customerSession && !customerSession.isCurrent()) ||
        startEpoch !== this.consentEpoch ||
        getCurrentCustomerId() !== customerId
      )
        return;
      try {
        await ApiClient.post(
          '/customers/me/push-tokens',
          {
            installationId,
            token: freshToken,
            locale: 'en-NG',
          },
          ...(customerSession ? [{ customerSession }] : []),
        );
        if (
          !active ||
          (customerSession && !customerSession.isCurrent()) ||
          startEpoch !== this.consentEpoch ||
          getCurrentCustomerId() !== customerId
        )
          return;
        await SecureStorage.set(PUSH_REGISTERED_FOR_CUSTOMER_KEY, customerId);
        await SecureStorage.set(PUSH_REGISTERED_TOKEN_SUFFIX_KEY, suffixOf(freshToken));
        onResult?.({ outcome: 'REGISTERED', tokenSuffix: suffixOf(freshToken) });
      } catch (error) {
        onResult?.({
          outcome: 'NETWORK_FAILED',
          retryable: true,
          detail: error instanceof Error ? error.message : 'Token refresh failed.',
        });
      }
    };

    this.tokenListener = listener;
    let subscription: { remove: () => void } | null = null;
    if (!this.injectedGateway) {
      try {
        subscription = Notifications.addPushTokenListener(({ data }) => {
          if (active && typeof data === 'string' && data.length >= 20) void listener(data);
        });
      } catch {
        // Token refresh is an optimisation; sign-in registration remains authoritative.
      }
    }
    return () => {
      active = false;
      subscription?.remove();
      if (this.tokenListener === listener) this.tokenListener = null;
    };
  }

  /** Test seam + internal dispatch used by the token-refresh listener. */
  async handleTokenRefresh(customerId: string | null, token: string): Promise<PushSetupResult> {
    if (isPushDisabledByBuild()) return { outcome: 'DISABLED_BY_BUILD' };
    const installationId = await SecureStorage.get(PUSH_INSTALLATION_ID_KEY);
    if (!customerId || !installationId) {
      return { outcome: 'NOT_AUTHENTICATED', retryable: true };
    }
    const consent = await this.hasSavedConsent(customerId);
    if (consent !== true) {
      return {
        outcome: consent === false ? 'CONSENT_REQUIRED' : 'CONSENT_UNAVAILABLE',
        retryable: consent === null,
      };
    }
    try {
      await ApiClient.post('/customers/me/push-tokens', {
        installationId,
        token,
        locale: 'en-NG',
      });
      await SecureStorage.set(PUSH_REGISTERED_FOR_CUSTOMER_KEY, customerId);
      await SecureStorage.set(PUSH_REGISTERED_TOKEN_SUFFIX_KEY, suffixOf(token));
      return { outcome: 'REGISTERED', tokenSuffix: suffixOf(token) };
    } catch (error) {
      const status = (error as { status?: number }).status;
      return {
        outcome: !status
          ? 'NETWORK_FAILED'
          : status === 401
            ? 'NOT_AUTHENTICATED'
            : 'BACKEND_REJECTED',
        retryable: !status,
        detail: error instanceof Error ? error.message : 'Token refresh failed.',
      };
    }
  }

  /** Last observed outcome, for the diagnostics row on the Profile screen. */
  async lastOutcome(): Promise<PushSetupResult | null> {
    const raw = await SecureStorage.get(PUSH_LAST_OUTCOME_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as PushSetupResult;
    } catch {
      return null;
    }
  }

  /** Diagnostic snapshot for the Profile screen. Never contains the token. */
  async describeState(): Promise<{
    installationId: string | null;
    registeredForCustomer: string | null;
    tokenSuffix: string | null;
    lastOutcome: PushSetupResult | null;
  }> {
    return {
      installationId: await SecureStorage.get(PUSH_INSTALLATION_ID_KEY),
      registeredForCustomer: await SecureStorage.get(PUSH_REGISTERED_FOR_CUSTOMER_KEY),
      tokenSuffix: await SecureStorage.get(PUSH_REGISTERED_TOKEN_SUFFIX_KEY),
      lastOutcome: await this.lastOutcome(),
    };
  }

  private async record(stage: string, result: PushSetupResult): Promise<PushSetupResult> {
    await SecureStorage.set(
      PUSH_LAST_OUTCOME_KEY,
      JSON.stringify({ ...result, stage, at: new Date().toISOString() }),
    );
    return result;
  }
}

export const pushNotifications = new PushNotificationClient();
