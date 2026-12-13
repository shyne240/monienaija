import { Platform } from 'react-native';
import * as Application from 'expo-application';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';

import { ApiClient, request } from './api-client';
import { SecureStorage } from './secure-storage';

/**
 * ARENA 3 — Agent Android push registration and installation binding.
 *
 * Implements `docs/ARENA22-NATIVE-BINDING-CONTRACT.md` v-FINAL on the Agent surface
 * (`POST|GET|DELETE /agents/me/push-tokens`). The four-case recovery procedure in §4 of that
 * contract is implemented as a decision procedure, not as "retry and hope".
 *
 * Deliberate adaptations from the Customer reference (`apps/customer-mobile/src/services/
 * push-notifications.ts`), each recorded because copying it would have been wrong:
 *
 * 1. SECRET STORAGE USES `setDurable`, NOT `set`. `SecureStorage.set` silently falls back to
 *    in-process memory when the platform keystore is unavailable. A binding secret in JS memory
 *    survives nothing, so the app would believe it holds a verifier it lost at the next cold
 *    start — contract §5 says that must be treated as case (b), a lost secret.
 *
 * 2. THERE IS NO OFFLINE PENDING-REVOCATION RECEIPT ON THIS SURFACE. The Customer app issues and
 *    claims a receipt over `/customers/me/push-tokens/pending-revocation{,/claim}`. Those two
 *    routes exist only on the customer controller; `agent-push-token.controller.ts` exposes POST,
 *    GET and DELETE and nothing else. The service methods exist server-side but are unreachable
 *    for an Agent. Rather than call a route that does not exist, logout uses the one mechanism the
 *    Agent contract does provide: the destination is bound to `session_id`, so an un-revoked row
 *    becomes ineligible the moment the session is revoked or expires (TTL is 3600s by default).
 *    That is a bounded window, and it is stated rather than papered over.
 *
 * 3. NO `registrationLink` GATING. The server attaches an HMAC digest of (installationId,
 *    lineageId) to each payload using a server-only key (`pushLinkKey`), and no API response ever
 *    returns it. A client therefore cannot compute or obtain the digest, and
 *    `decideForegroundPresentation`'s `UNKNOWN_REGISTRATION` branch would suppress every
 *    notification forever. Foreground presentation is instead gated on this app's own knowledge of
 *    which Agent it registered for — see `push-identity.ts`.
 *
 * A device token is a DESTINATION, never authority. Nothing here reads a balance or a financial
 * value, and nothing it stores proves anything. Registering or losing a destination cannot move
 * money.
 */

/** UUID v4, exactly as the server's `@IsUUID('4')` accepts. */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Mirrors the server's FCM token bounds and character class. */
const FCM_TOKEN = /^[A-Za-z0-9_:.-]{20,4096}$/;
/** Mirrors the server's binding-secret bounds. */
const BINDING_SECRET = /^[A-Za-z0-9_-]{32,256}$/;

export const PUSH_INSTALLATION_ID_KEY = 'agent_push_installation_id_v1';
/**
 * The server-issued installation binding secret: a BEARER credential. Whoever holds it can take
 * over this installation's destination. Stored only via `setDurable`.
 */
export const PUSH_BINDING_SECRET_KEY = 'agent_push_binding_secret_v1';
export const PUSH_REGISTERED_FOR_AGENT_KEY = 'agent_push_registered_agent_id_v1';
export const PUSH_REGISTERED_SESSION_KEY = 'agent_push_registered_session_id_v1';
export const PUSH_REGISTERED_TOKEN_SUFFIX_KEY = 'agent_push_registered_token_suffix_v1';

/**
 * Reasons the server accepts from a client. Provider- and admin-derived reasons cannot be claimed
 * by an app, so the closed set is exactly these three.
 */
export type PushRevocationReason = 'USER_LOGOUT' | 'ACCOUNT_SWITCH' | 'SESSION_EXPIRED';

/**
 * Closed set of outcomes. Nothing here implies the server accepted anything, and no outcome
 * pretends a destination is reachable when it is not.
 */
export type PushRegistrationOutcome =
  | 'REGISTERED'
  | 'ALREADY_REGISTERED'
  | 'PERMISSION_DENIED'
  | 'NOT_SUPPORTED_ON_PLATFORM'
  | 'TOKEN_UNAVAILABLE'
  | 'NOT_AUTHENTICATED'
  /** 409: the installation belongs to another Agent and no usable secret was presented. */
  | 'INSTALLATION_BOUND_ELSEWHERE'
  /** A secret exists on the server that this device cannot present, and the reset also failed. */
  | 'BINDING_UNRECOVERABLE'
  | 'BACKEND_REJECTED'
  | 'NETWORK_FAILED';

export interface PushRegistrationResult {
  outcome: PushRegistrationOutcome;
  /** Diagnostic only: last four characters of the token. Never the token, never logged. */
  tokenSuffix?: string;
  /** True only when a later attempt could plausibly succeed. */
  retryable?: boolean;
  /** On-screen diagnostic text. Contains no token, secret or financial value. */
  detail?: string;
  /** Which recovery branch ran, for acceptance evidence. Never contains secret material. */
  recovery?: 'NONE' | 'RESET_AFTER_NULL' | 'RESET_AFTER_STORE_FAILURE';
}

/** The server's registration response, narrowed to the fields the contract depends on. */
export interface AgentRegistrationResponse {
  id?: string;
  installationId?: string;
  tokenMask?: string;
  /** The whole recovery contract in one value. `null` = a verifier exists, undisclosed. */
  bindingSecretIssued: string | null;
  revokedPreviousOwner?: boolean;
}

/**
 * Injectable platform seam. Production wiring uses expo-* modules; tests inject fakes so no native
 * module is loaded under Jest and no result is fabricated in production.
 */
export interface PushPlatformGateway {
  isSupportedPlatform: () => boolean;
  isPhysicalDevice: () => boolean;
  getPermissions: () => Promise<{ granted: boolean; canAskAgain: boolean }>;
  requestPermissions: () => Promise<{ granted: boolean; canAskAgain: boolean }>;
  /** Native FCM registration token — not an Expo push token. */
  getDeviceToken: () => Promise<string | null>;
  getDeviceModel: () => string | null;
  getAppVersion: () => string | null;
  /** Registers for token-rotation callbacks; returns an unsubscribe function. */
  onTokenRefresh: (handler: (token: string) => void) => () => void;
}

export interface PushGateways {
  /** Persist/read the binding secret. Real wiring must be SecureStorage's DUrable methods. */
  setSecret: (value: string) => Promise<void>;
  getSecret: () => Promise<string | null>;
  removeSecret: () => Promise<void>;
}

export interface PushClientOptions {
  gateway?: PushPlatformGateway;
  /** Deterministic installation-id source; defaults to `expo-crypto` randomUUID. */
  mintInstallationId?: () => Promise<string>;
  secrets?: PushGateways;
}

function isAndroid(): boolean {
  return Platform.OS === 'android';
}

/**
 * Real Android gateway. No member of it runs on any other platform: `register()` returns
 * `NOT_SUPPORTED_ON_PLATFORM` before resolving a gateway when `Platform.OS !== 'android'`, so an
 * out-of-scope platform is inert rather than half-wired.
 */
function loadAndroidGateway(): PushPlatformGateway {
  // Module references only. No member of this gateway is CALLED unless `Platform.OS` is android
  // and a real registration runs, so an out-of-scope platform stays inert rather than half-wired.

  return {
    isSupportedPlatform: () => isAndroid(),
    isPhysicalDevice: () => Device.isDevice === true,
    getPermissions: async () => {
      const status = await Notifications.getPermissionsAsync();
      return { granted: status.granted, canAskAgain: status.canAskAgain };
    },
    requestPermissions: async () => {
      const status = await Notifications.requestPermissionsAsync();
      return { granted: status.granted, canAskAgain: status.canAskAgain };
    },
    getDeviceToken: async () => {
      // Direct FCM: the NATIVE device token, not an Expo push token. The backend adapter speaks
      // FCM HTTP v1 only, so requesting an Expo token would add a second push vendor silently.
      const result = await Notifications.getDevicePushTokenAsync();
      const value = (result as { data?: unknown }).data;
      return typeof value === 'string' && FCM_TOKEN.test(value) ? value : null;
    },
    getDeviceModel: () => Device.modelName ?? null,
    getAppVersion: () => Application.nativeApplicationVersion ?? null,
    onTokenRefresh: (handler) => {
      const subscription = Notifications.addPushTokenListener((event) => {
        const value = (event as { data?: unknown }).data;
        if (typeof value === 'string' && FCM_TOKEN.test(value)) handler(value);
      });
      return () => subscription.remove();
    },
  };
}

function defaultMintInstallationId(): Promise<string> {
  return Promise.resolve(Crypto.randomUUID());
}

function suffixOf(token: string): string {
  return token.slice(-4);
}

function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : undefined;
}

function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

export class AgentPushClient {
  private gateway: PushPlatformGateway | null;
  private readonly injectedGateway: PushPlatformGateway | null;
  private readonly mintInstallationId: () => Promise<string>;
  private readonly secrets: PushGateways;
  private unsubscribeTokenRefresh: (() => void) | null = null;
  /** Bumped on every start/stop; a callback from an older generation is ignored on arrival. */
  private refreshGeneration = 0;
  /** Serialises rotations so an older token's request cannot land after a newer one. */
  private refreshChain: Promise<void> = Promise.resolve();

  constructor(options: PushClientOptions = {}) {
    this.injectedGateway = options.gateway ?? null;
    this.gateway = options.gateway ?? null;
    this.mintInstallationId = options.mintInstallationId ?? defaultMintInstallationId;
    this.secrets = options.secrets ?? {
      // `setDurable` throws instead of degrading to memory — the whole point of case (b).
      setSecret: (value) => SecureStorage.setDurable(PUSH_BINDING_SECRET_KEY, value),
      getSecret: () => SecureStorage.getDurable(PUSH_BINDING_SECRET_KEY),
      removeSecret: () => SecureStorage.removeDurable(PUSH_BINDING_SECRET_KEY),
    };
  }

  private resolveGateway(): PushPlatformGateway {
    if (!this.gateway) this.gateway = this.injectedGateway ?? loadAndroidGateway();
    return this.gateway;
  }

  /**
   * Mint-once installation identity, held in the platform keystore. Survives token rotation, so a
   * re-registration updates one row instead of leaving an older deliverable token behind. Never
   * regenerated to "start clean" — contract §4 forbids exactly that as a route around a 409.
   */
  async ensureInstallationId(): Promise<string | null> {
    const existing = await SecureStorage.getDurable(PUSH_INSTALLATION_ID_KEY).catch(() => null);
    if (existing && UUID_V4.test(existing)) return existing;
    try {
      const minted = await this.mintInstallationId();
      if (!UUID_V4.test(minted)) return null;
      await SecureStorage.setDurable(PUSH_INSTALLATION_ID_KEY, minted);
      return minted;
    } catch {
      return null;
    }
  }

  /**
   * Ensure this installation has a live destination bound to the CURRENT Agent session.
   *
   * `sessionId` is required by the caller because the server binds the destination to the session
   * that authorized it. Without it the row could never be invalidated by logout or expiry, and the
   * server refuses the registration outright.
   *
   * Idempotent: safe on every foreground, after login and after a token refresh.
   */
  async register(
    agentId: string,
    sessionId: string,
    options: { requestPermission?: boolean } = {},
  ): Promise<PushRegistrationResult> {
    if (!isAndroid()) return { outcome: 'NOT_SUPPORTED_ON_PLATFORM' };

    const gateway = this.resolveGateway();
    if (!gateway.isSupportedPlatform()) {
      return { outcome: 'NOT_SUPPORTED_ON_PLATFORM', detail: 'Push is Android-only in this release.' };
    }
    // An emulator cannot receive a real FCM message; registering one would create a destination
    // that can never be shown to work.
    if (!gateway.isPhysicalDevice()) {
      return {
        outcome: 'TOKEN_UNAVAILABLE',
        detail: 'A physical Android device is required to receive push notifications.',
      };
    }

    let permission = await gateway.getPermissions();
    if (!permission.granted) {
      if (!options.requestPermission || !permission.canAskAgain) {
        return {
          outcome: 'PERMISSION_DENIED',
          detail: 'Notification permission is not granted for this app.',
        };
      }
      permission = await gateway.requestPermissions();
      if (!permission.granted) {
        return { outcome: 'PERMISSION_DENIED', detail: 'Notification permission was declined.' };
      }
    }

    const installationId = await this.ensureInstallationId();
    if (!installationId) {
      return {
        outcome: 'TOKEN_UNAVAILABLE',
        detail: 'This device could not store a stable installation identifier.',
      };
    }

    let token: string | null;
    try {
      token = await gateway.getDeviceToken();
    } catch (error) {
      return {
        outcome: 'TOKEN_UNAVAILABLE',
        detail: error instanceof Error ? error.message : 'The device token is unavailable.',
        retryable: true,
      };
    }
    if (!token) {
      return {
        outcome: 'TOKEN_UNAVAILABLE',
        detail: 'Firebase did not return a registration token for this device.',
        retryable: true,
      };
    }

    const previousAgent = await SecureStorage.get(PUSH_REGISTERED_FOR_AGENT_KEY);
    const previousSuffix = await SecureStorage.get(PUSH_REGISTERED_TOKEN_SUFFIX_KEY);
    // A stored secret that fails the server's own pattern is unusable and must be treated as
    // absent, not presented and rejected.
    const rawSecret = await this.secrets.getSecret().catch(() => null);
    const storedSecret = rawSecret && BINDING_SECRET.test(rawSecret) ? rawSecret : null;

    const attempt = async (extra: {
      bindingSecret?: string;
      resetBinding?: boolean;
    }): Promise<AgentRegistrationResponse> =>
      ApiClient.post<AgentRegistrationResponse>('/agents/me/push-tokens', {
        installationId,
        token,
        appVersion: gateway.getAppVersion() ?? undefined,
        deviceModel: gateway.getDeviceModel() ?? undefined,
        locale: 'en-NG',
        ...(extra.bindingSecret ? { bindingSecret: extra.bindingSecret } : {}),
        ...(extra.resetBinding ? { resetBinding: true } : {}),
      });

    let response: AgentRegistrationResponse;
    try {
      response = await attempt(storedSecret ? { bindingSecret: storedSecret } : {});
    } catch (error) {
      const status = statusOf(error);
      const code = codeOf(error);
      const detail = error instanceof Error ? error.message : 'Push registration failed.';
      if (!status) return { outcome: 'NETWORK_FAILED', detail, retryable: true };
      if (status === 401) {
        return {
          outcome: 'NOT_AUTHENTICATED',
          detail: 'Sign in again to enable notifications on this device.',
        };
      }
      // A 409 means the installation belongs to someone else. Terminal: never retried, never
      // worked around by regenerating the installation id or signing the other Agent out.
      if (status === 409 && code?.startsWith('PUSH_INSTALLATION_BINDING')) {
        return {
          outcome: 'INSTALLATION_BOUND_ELSEWHERE',
          detail:
            'This device is registered to another Agent. The other Agent must sign out, or sign in here to complete handover with their session.',
        };
      }
      return { outcome: 'BACKEND_REJECTED', detail };
    }

    // ── RECOVERY, contract §4(c)/(d) ────────────────────────────────────────────────────────
    // A null secret while holding none means the server has a verifier this device cannot
    // present — either the issuance response was lost after the write, or the keystore write
    // failed. The two are indistinguishable from here and do not need distinguishing: the
    // authenticated same-owner reset is correct for both. Retrying without reset returns null
    // forever, so looping there is the documented trap.
    let recovery: PushRegistrationResult['recovery'] = 'NONE';
    if (!response.bindingSecretIssued && !storedSecret) {
      recovery = 'RESET_AFTER_NULL';
      try {
        response = await attempt({ resetBinding: true });
      } catch (error) {
        const status = statusOf(error);
        const code = codeOf(error);
        const detail = error instanceof Error ? error.message : 'Push re-registration failed.';
        if (status === 409 && code?.startsWith('PUSH_INSTALLATION_BINDING')) {
          return { outcome: 'INSTALLATION_BOUND_ELSEWHERE', detail };
        }
        return {
          outcome: status ? 'BACKEND_REJECTED' : 'NETWORK_FAILED',
          detail,
          retryable: !status,
          recovery,
        };
      }
      if (!response.bindingSecretIssued) {
        // The reset returned nothing. That should not happen for a same-owner row; report it
        // rather than claiming success with no verifier.
        return {
          outcome: 'BINDING_UNRECOVERABLE',
          detail: 'The server did not issue a replacement binding secret.',
          recovery,
        };
      }
    }

    if (response.bindingSecretIssued) {
      if (!BINDING_SECRET.test(response.bindingSecretIssued)) {
        return {
          outcome: 'BACKEND_REJECTED',
          detail: 'The server returned a binding secret in an unexpected format.',
          recovery,
        };
      }
      try {
        await this.secrets.setSecret(response.bindingSecretIssued);
      } catch {
        // A secret we cannot store is a secret we will lose. Report it; the next sign-in takes the
        // reset path and recovers cleanly rather than pretending this registration settled.
        return {
          outcome: 'BINDING_UNRECOVERABLE',
          detail: "The device could not store this installation's binding secret.",
          retryable: true,
          recovery: 'RESET_AFTER_STORE_FAILURE',
        };
      }
    }

    await SecureStorage.set(PUSH_REGISTERED_FOR_AGENT_KEY, agentId);
    await SecureStorage.set(PUSH_REGISTERED_SESSION_KEY, sessionId);
    await SecureStorage.set(PUSH_REGISTERED_TOKEN_SUFFIX_KEY, suffixOf(token));

    const unchanged = previousAgent === agentId && previousSuffix === suffixOf(token);
    return {
      outcome: unchanged ? 'ALREADY_REGISTERED' : 'REGISTERED',
      tokenSuffix: suffixOf(token),
      recovery,
    };
  }

  /**
   * Retire this installation's destination while the current session is still valid.
   *
   * Must run BEFORE the session is discarded, because the DELETE is scoped to the authenticated
   * Agent and becomes impossible afterwards. Failure is not fatal: the row is bound to a session
   * with a bounded TTL, so an unreachable server is handled by expiry rather than by keeping a
   * credential on the device purely for cleanup.
   *
   * Deliberately does NOT clear the pending-operation record. `auth-store.ts` keeps
   * `pending_agent_operation:<agentId>:<type>` across logout so a second Agent on this handset
   * cannot re-submit the first Agent's idempotency key; clearing it here would re-open a
   * duplicate-payment hole. This method touches only push keys.
   */
  async revokeBeforeSignOut(
    agentId: string,
    reason: PushRevocationReason = 'USER_LOGOUT',
    options: { handover?: boolean } = {},
  ): Promise<{ revoked: boolean; detail?: string }> {
    const installationId = await SecureStorage.getDurable(PUSH_INSTALLATION_ID_KEY).catch(
      () => null,
    );
    const registeredFor = await SecureStorage.get(PUSH_REGISTERED_FOR_AGENT_KEY);
    let revoked = false;
    let detail: string | undefined;

    if (installationId && registeredFor === agentId) {
      try {
        // `ApiClient.delete` cannot carry a body and the contract requires `installationId`
        // there, so the exported `request` is used with an explicit method.
        await request('/agents/me/push-tokens', {
          method: 'DELETE',
          body: { installationId, reason },
        });
        revoked = true;
      } catch (error) {
        detail =
          error instanceof Error
            ? error.message
            : 'The destination could not be retired before sign-out.';
      }
    }

    await this.clearRegistrationMarkers();
    // The binding secret is retired only when this sign-out actually settled the server row, or
    // when the installation is being handed to a different Agent and is expected to re-bind.
    //
    // If the DELETE failed the row is still LIVE and still bound to the outgoing Agent. Deleting
    // the secret then would leave the next Agent presenting nothing, receiving a 409 they cannot
    // resolve. Keeping it lets the next sign-in present the installation's own credential and
    // complete a normal handover, which rotates it. `installationId` always survives: it
    // identifies the device, not the account.
    if (revoked || options.handover) {
      await this.secrets.removeSecret().catch(() => undefined);
    }
    return { revoked, detail };
  }

  /** Clears the account-scoped markers. Never touches the installation id or a pending operation. */
  async clearRegistrationMarkers(): Promise<void> {
    await SecureStorage.remove(PUSH_REGISTERED_FOR_AGENT_KEY);
    await SecureStorage.remove(PUSH_REGISTERED_SESSION_KEY);
    await SecureStorage.remove(PUSH_REGISTERED_TOKEN_SUFFIX_KEY);
  }

  /** Which Agent this installation last registered for, or null. Used to gate presentation. */
  async registeredAgentId(): Promise<string | null> {
    return (await SecureStorage.get(PUSH_REGISTERED_FOR_AGENT_KEY)) ?? null;
  }

  /** Which session this installation last registered under, or null. */
  async registeredSessionId(): Promise<string | null> {
    return (await SecureStorage.get(PUSH_REGISTERED_SESSION_KEY)) ?? null;
  }

  /**
   * FCM rotates a device token periodically. The new token is re-registered for the Agent and
   * session that are signed in *at the moment the rotation arrives*.
   *
   * Three hazards are handled here rather than left to the caller, because a caller gets all three
   * wrong by default:
   *
   * 1. **Stale callbacks.** A rotation that was already queued when the user signed out, or when a
   *    different Agent signed in, must not register under the new login. Every start bumps
   *    `refreshGeneration`; a callback captured under an older generation is dropped on arrival.
   *    Checking `getCurrent()` alone is NOT enough — it returns whoever is signed in *now*, so a
   *    late callback would happily bind the new Agent's session to a token rotation that belonged
   *    to the previous one.
   *
   * 2. **Concurrent rotations.** FCM can deliver two rotations close together. Registering them in
   *    parallel lets the older token's request land last and re-bind the superseded token. Calls
   *    are therefore serialised through `refreshChain`, oldest first.
   *
   * 3. **Unhandled rejection.** `reRegisterToken` returns a typed result instead of throwing, but
   *    an unexpected throw (or a throwing `onResult`) would otherwise surface as an unhandled
   *    promise rejection and, on some React Native builds, take the process down. Both the work and
   *    the callback are guarded.
   *
   * A rotation that arrives while no session is live is dropped, not queued: the token it carries
   * would be re-registered by the next successful `register()` anyway.
   */
  startTokenRefreshListener(
    getCurrent: () => { agentId: string; sessionId: string } | null,
    onResult?: (result: PushRegistrationResult) => void,
  ): (() => void) | null {
    // Resolved BEFORE stopping the previous listener, because `stopTokenRefreshListener()` bumps
    // the generation counter that the rest of this method depends on.
    const gateway = (() => {
      try {
        return this.resolveGateway();
      } catch {
        // No usable platform (web, or a native module that failed to load). Not an error: push is
        // simply inert, and callers must not have to special-case this platform.
        return null;
      }
    })();
    if (!gateway || typeof gateway.onTokenRefresh !== 'function') {
      this.stopTokenRefreshListener();
      return null;
    }

    this.stopTokenRefreshListener();
    const generation = ++this.refreshGeneration;

    let subscription: (() => void) | undefined;
    try {
      subscription = gateway.onTokenRefresh((freshToken) => {
      // Captured synchronously, at delivery time, so the registration can only ever use the owner
      // that was signed in when this rotation arrived.
      if (generation !== this.refreshGeneration) return;
      const current = getCurrent();
      if (!current) return;

      this.refreshChain = this.refreshChain
        .then(async () => {
          // Re-checked inside the queue: this callback may have waited behind an earlier rotation
          // while the user signed out.
          if (generation !== this.refreshGeneration) return;
          try {
            const result = await this.reRegisterToken(freshToken, current.agentId, current.sessionId);
            if (generation !== this.refreshGeneration) return;
            try {
              onResult?.(result);
            } catch {
              // A throwing observer must never break the refresh chain.
            }
          } catch {
            // reRegisterToken is typed not to throw; if it somehow does, swallow it here so the
            // chain stays resolvable and no unhandled rejection escapes.
          }
        })
        .catch(() => undefined);
      });
    } catch {
      // `onTokenRefresh` reaches a native module. A build without expo-notifications linked, or a
      // platform that cannot deliver rotations, must degrade to "no rotation handling" — not throw
      // during component mount. The next start() attempt can retry once the module is present.
      subscription = undefined;
    }

    this.unsubscribeTokenRefresh =
      typeof subscription === 'function' ? subscription : null;

    // `null` means nothing was actually subscribed, so the caller knows not to consider the
    // refresh lifecycle live. Returning a no-op teardown instead would let the caller record
    // "listener started" for a subscription that never existed — which is precisely how the
    // original defect stayed invisible.
    if (!this.unsubscribeTokenRefresh) return null;
    return () => this.stopTokenRefreshListener();
  }

  stopTokenRefreshListener(): void {
    // Bumping the generation invalidates any callback already in flight, so a rotation that lands
    // after sign-out cannot register under the next login.
    this.refreshGeneration += 1;
    try {
      this.unsubscribeTokenRefresh?.();
    } catch {
      // Unsubscribing is best-effort; the generation guard above is the actual protection.
    }
    this.unsubscribeTokenRefresh = null;
    // The queue itself is deliberately NOT cleared: a pending re-registration may still be in
    // flight, and abandoning it would leave the server holding a superseded token.
  }

  private async reRegisterToken(
    token: string,
    agentId: string,
    sessionId: string,
  ): Promise<PushRegistrationResult> {
    const installationId = await SecureStorage.getDurable(PUSH_INSTALLATION_ID_KEY).catch(
      () => null,
    );
    if (!installationId) {
      return { outcome: 'TOKEN_UNAVAILABLE', detail: 'This installation has no identifier.' };
    }
    try {
      await ApiClient.post('/agents/me/push-tokens', {
        installationId,
        token,
        locale: 'en-NG',
      });
      await SecureStorage.set(PUSH_REGISTERED_FOR_AGENT_KEY, agentId);
      await SecureStorage.set(PUSH_REGISTERED_SESSION_KEY, sessionId);
      await SecureStorage.set(PUSH_REGISTERED_TOKEN_SUFFIX_KEY, suffixOf(token));
      return { outcome: 'REGISTERED', tokenSuffix: suffixOf(token) };
    } catch (error) {
      return {
        outcome: statusOf(error) ? 'BACKEND_REJECTED' : 'NETWORK_FAILED',
        detail: error instanceof Error ? error.message : 'Token refresh registration failed.',
        retryable: !statusOf(error),
      };
    }
  }
}

/** Shared instance for app wiring; tests construct their own with injected seams. */
export const agentPushClient = new AgentPushClient();
