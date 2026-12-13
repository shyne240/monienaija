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
      name: 'Agent alerts',
      description: 'Transaction, support and account alerts for this Agent.',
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

  // Registration: bind this installation to the CURRENT session.
  //
  // Keyed on (agentId, sessionId), not on `isAuthenticated`, because the server binds the
  // destination to the session. A re-login issues a new session id, so the row must be
  // re-established; a mere re-render or an unrelated store update must not re-POST. `register()`
  // itself has no short-circuit, so the dedupe has to live here — without it, every store update
  // would fire another registration request.
  //
  // This is inert without Firebase configuration: `getDevicePushTokenAsync` rejects, `register()`
  // maps that to TOKEN_UNAVAILABLE, and nothing is written. It performs no send and grants no
  // capability.
  const attemptedRef = useRef<string | null>(null);

  useEffect(() => {
    const attempt = (state: ReturnType<typeof useAuthStore.getState>) => {
      const agentId = state.agentId;
      const sessionId = state.session?.sessionId;
      if (!state.isAuthenticated || !agentId || !sessionId) return;
      if (Platform.OS !== 'android') return;

      const key = `${agentId}:${sessionId}`;
      if (attemptedRef.current === key) return;
      attemptedRef.current = key;

      void agentPushClient
        .register(agentId, sessionId, { requestPermission: true })
        .then((result) => {
          // Terminal outcomes are recorded as done: re-asking a denied permission or retrying a
          // 409 on every store update achieves nothing. Retryable failures release the key so the
          // next session change or store update can try again.
          if (result.retryable && attemptedRef.current === key) {
            attemptedRef.current = null;
          }
        })
        .catch(() => {
          // A failed registration must never block sign-in, and must not be remembered as done.
          if (attemptedRef.current === key) attemptedRef.current = null;
        });
    };

    attempt(useAuthStore.getState());
    return useAuthStore.subscribe((state) => {
      attempt(state);
    });
  }, []);

  return null;
}
