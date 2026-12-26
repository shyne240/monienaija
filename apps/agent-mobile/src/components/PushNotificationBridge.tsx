import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

import { useAuthStore } from '../store/auth-store';
import { agentPushClient } from '../services/push-binding';
import {
  clearAgentNotifications,
  decideAgentForegroundPresentation,
  decideAgentPushNavigation,
  isAgentNotificationTap,
  type AgentPushData,
} from '../services/push-navigation-agent';

/**
 * ARENA 3 — Android push bridge.
 *
 * Owns three things and nothing else:
 *
 * 1. The notification channel. Created before any notification can arrive, because a notification
 *    posted to a missing channel is dropped silently on Android 8+.
 *
 * 2. Foreground presentation. A notification is drawn only when it can be attributed to the
 *    currently signed-in Agent. See `decideAgentForegroundPresentation` — and note what it does
 *    NOT check: `registrationLink` is an HMAC over a server-only key that no API returns, so a
 *    client cannot verify it. Claiming otherwise would be a check that either suppresses
 *    everything or verifies nothing.
 *
 * 3. Taps. A tap is navigation only, re-derived from a closed allowlist that excludes every
 *    money-movement route. Nothing here initiates a payment or reconstructs privileged params.
 *
 * 4. Registration. A session becoming available is the only moment a destination can legitimately
 *    be created, because the server binds the row to that session. Registration is driven from
 *    here rather than from a screen so the binding follows the session, not a visit to a settings
 *    tab: an Agent who never opens such a tab would otherwise never be addressable.
 *
 * `register()` is idempotent on the server and returns a closed-set outcome locally, so a repeat
 * call for the same session is a no-op. The permission prompt is requested only on the first
 * registration attempt; afterwards a denied permission is reported as PERMISSION_DENIED rather
 * than re-prompted at every launch, which Android would ignore anyway.
 *
 * The whole component is inert off Android. `expo-notifications` is required lazily so that
 * importing this file on web or under Jest never loads a native module.
 */

const AGENT_CHANNEL_ID = 'agent-alerts';

/**
 * Whether this process has already asked for notification permission. Module-level rather than a
 * ref because the bridge can be unmounted and remounted (navigation remounts, Fast Refresh), and a
 * per-instance ref would re-prompt each time. It is deliberately not persisted: a fresh process is
 * entitled to ask once, and the OS decides whether the prompt is actually shown.
 */
const permissionRequestedRef = { value: false };

function loadNotifications(): typeof Notifications | null {
  // The module is imported statically, but every member call is gated on Android, so web and Jest
  // never reach a native call path.
  return Platform.OS === 'android' ? Notifications : null;
}

/** Create the channel once, before anything can post to it. */
export async function ensureAgentNotificationChannel(
  moduleOverride?: Pick<typeof Notifications, 'setNotificationChannelAsync'> | null,
): Promise<boolean> {
  const Notifications = moduleOverride ?? loadNotifications();
  if (!Notifications) return false;
  try {
    await Notifications.setNotificationChannelAsync(AGENT_CHANNEL_ID, {
      name: 'MonieNaija agent',
      description: 'Payments, support replies and account messages.',
      importance: 4, // HIGH: alerts are actionable, but never used to confirm a transaction.
      lockscreenVisibility: 0, // VISIBILITY_PRIVATE: body text is amount-masked server-side.
      sound: 'default',
      vibrationPattern: [0, 250, 250, 250],
      // No badge by default: an unread count on a financial app invites "I missed a payment".
      showBadge: false,
    });
    return true;
  } catch {
    return false;
  }
}

export function PushNotificationBridge() {
  const navigateRef = useRef<((target: AgentPushData) => void) | null>(null);

  useEffect(() => {
    const Notifications = loadNotifications();
    if (!Notifications) return;

    let disposed = false;
    const subscriptions: Array<{ remove: () => void }> = [];

    void ensureAgentNotificationChannel(Notifications);

    // ── Foreground presentation ──────────────────────────────────────────────────────────────
    Notifications.setNotificationHandler({
      handleNotification: async () => {
        const state = useAuthStore.getState();
        const decision = decideAgentForegroundPresentation({
          isAuthenticated: state.isAuthenticated && Boolean(state.session),
          currentAgentId: state.agentId,
          registeredAgentId: await agentPushClient.registeredAgentId(),
        });
        return {
          // `shouldShowAlert` is the pre-SDK-53 field and is still required by the type in
          // expo-notifications 0.29; the banner/list pair supersedes it at runtime.
          shouldShowAlert: decision.present,
          shouldShowBanner: decision.present,
          shouldShowList: decision.present,
          shouldPlaySound: decision.present,
          shouldSetBadge: false,
        };
      },
    });

    // ── Tap handling (cold and warm) ────────────────────────────────────────────────────────
    const handleResponse = async (response: {
      actionIdentifier?: string;
      userInteraction?: unknown;
      notification?: { request?: { content?: { data?: unknown } } };
    }) => {
      if (!isAgentNotificationTap(response)) return;
      const data = (response.notification?.request?.content?.data ?? null) as AgentPushData | null;
      const state = useAuthStore.getState();

      // A cold start can deliver a tap BEFORE the persisted session is restored. Routing then
      // would read a half-restored store — `isAuthenticated` false — and silently drop a
      // legitimate tap. Wait for restore to settle, bounded so a hung restore cannot block
      // navigation forever.
      if (state.isLoading) {
        await new Promise<void>((resolve) => {
          const started = Date.now();
          const timer = setInterval(() => {
            const current = useAuthStore.getState();
            if (!current.isLoading || Date.now() - started > 5_000) {
              clearInterval(timer);
              resolve();
            }
          }, 100);
        });
      }

      const settled = useAuthStore.getState();
      const decision = decideAgentPushNavigation(data, {
        isAuthenticated: settled.isAuthenticated && Boolean(settled.session),
        currentAgentId: settled.agentId,
        registeredAgentId: await agentPushClient.registeredAgentId(),
      });
      if (!decision.navigate || !decision.route) return;
      navigateRef.current?.(data ?? {});
    };

    const tapSub = Notifications.addNotificationResponseReceivedListener((response) => {
      void handleResponse(response as Parameters<typeof handleResponse>[0]);
    });
    subscriptions.push(tapSub);

    // The response that launched the app from a killed state is not replayed to the listener.
    void (async () => {
      try {
        const last = await Notifications.getLastNotificationResponseAsync();
        if (!disposed && last) {
          await handleResponse(last as Parameters<typeof handleResponse>[0]);
        }
      } catch {
        // No launch response, or unsupported on this platform.
      }
    })();

    return () => {
      disposed = true;
      subscriptions.forEach((s) => s.remove());
      Notifications.setNotificationHandler(null);
    };
  }, []);

  // Sign-out cleanup: dismiss what this app posted so the previous Agent's alerts do not remain
  // readable in the shade. The binding itself is retired by `logout` in the store.
  useEffect(() => {
    let wasAuthenticated = useAuthStore.getState().isAuthenticated;
    const unsubscribe = useAuthStore.subscribe((state) => {
      if (wasAuthenticated && !state.isAuthenticated) {
        void clearAgentNotifications();
      }
      wasAuthenticated = state.isAuthenticated;
    });
    return unsubscribe;
  }, []);

  // ── The authenticated push lifecycle ────────────────────────────────────────────────────────
  //
  // One effect owns BOTH halves of the lifecycle, because they are not independent: a token can
  // only be refreshed for an installation that has been registered, and the refresh must be torn
  // down at exactly the moment the session it belongs to ends. Splitting them is what left
  // `startTokenRefreshListener()` uncalled.
  //
  // Eligibility is (signed in) && (agentId) && (sessionId) && (Android). Keyed on
  // `agentId:sessionId`, not on `isAuthenticated`, because the server binds the destination to the
  // session: a re-login issues a new session id and must re-register, while an unrelated store
  // update must not. `register()` has no short-circuit of its own, so the dedupe lives here.
  //
  // Teardown runs on logout, account switch and unmount. Every path that ends eligibility stops
  // the listener; nothing keeps a subscription alive past the session that justified it.
  //
  // Inert without Firebase configuration: `getDevicePushTokenAsync` rejects, `register()` maps
  // that to TOKEN_UNAVAILABLE, nothing is written and the listener is never started. No send, no
  // capability, no provider activation.
  const attemptedRef = useRef<string | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    let activeKey: string | null = null;

    const stopRefresh = () => {
      if (activeKey === null) return;
      agentPushClient.stopTokenRefreshListener();
      activeKey = null;
    };

    const attempt = (state: ReturnType<typeof useAuthStore.getState>) => {
      const agentId = state.agentId;
      const sessionId = state.session?.sessionId;

      if (!state.isAuthenticated || !agentId || !sessionId) {
        // Signed out, or an expired session purged the store. Tear down before anything else so a
        // rotation arriving microseconds later cannot register against a dead session.
        stopRefresh();
        attemptedRef.current = null;
        return;
      }

      const key = `${agentId}:${sessionId}`;
      if (attemptedRef.current === key) return; // already handled for this session
      attemptedRef.current = key;

      void agentPushClient
        .register(agentId, sessionId, {
          // Asked once per process, not once per mount: repeated mounting must not re-prompt a
          // user who already answered. Android ignores a second prompt anyway.
          requestPermission: !permissionRequestedRef.value,
        })
        .then((result) => {
          if (result.outcome === 'PERMISSION_DENIED') permissionRequestedRef.value = true;

          if (result.retryable) {
            // Release the key so the next store update can retry, and leave no listener behind.
            if (attemptedRef.current === key) attemptedRef.current = null;
            stopRefresh();
            return;
          }

          // A terminal outcome other than success can never yield a usable destination, so a
          // refresh listener would only produce guaranteed-failing requests.
          const registered =
            result.outcome === 'REGISTERED' || result.outcome === 'ALREADY_REGISTERED';
          if (!registered) {
            stopRefresh();
            return;
          }

          // The session may have ended while registration was in flight. Starting a listener now
          // would attach it to a session that no longer exists.
          const settled = useAuthStore.getState();
          if (
            !settled.isAuthenticated ||
            settled.agentId !== agentId ||
            settled.session?.sessionId !== sessionId
          ) {
            return;
          }

          if (activeKey !== key) {
            const teardown = agentPushClient.startTokenRefreshListener(() => {
              // Read at delivery time: a rotation is registered only for whoever is signed in when
              // it arrives. `startTokenRefreshListener` also guards the generation, so a callback
              // queued before a sign-out is dropped rather than applied to the next login.
              const live = useAuthStore.getState();
              const id = live.session?.sessionId;
              if (!live.isAuthenticated || !live.agentId || !id) return null;
              return { agentId: live.agentId, sessionId: id };
            });

            if (teardown) {
              activeKey = key;
            } else {
              // Nothing was subscribed: the build lacks a usable token-refresh source (no native
              // module linked, or a platform that cannot deliver rotations). That is a capability
              // absence, not a transient failure — retrying on the next store update would re-POST
              // registration forever and never succeed. So the dedupe key is deliberately KEPT:
              // this session is registered but not refresh-aware. The next sign-in re-evaluates it.
              activeKey = null;
            }
          }
        })
        .catch(() => {
          if (attemptedRef.current === key) attemptedRef.current = null;
          stopRefresh();
        });
    };

    attempt(useAuthStore.getState());
    const unsubscribe = useAuthStore.subscribe((state) => {
      attempt(state);
    });

    return () => {
      unsubscribe();
      // Unmount is a teardown path in its own right. The generation guard inside the client also
      // invalidates anything still in flight, so a remount cannot be served by a stale callback.
      agentPushClient.stopTokenRefreshListener();
      activeKey = null;
    };
  }, []);

  return null;
}
