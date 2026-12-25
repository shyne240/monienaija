import { useCallback, useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import type { RootStackParamList } from '../navigation/types';
import { pushNotifications, type PushSetupResult } from '../services/push-notifications';
import { registrationLinkOf, decideForegroundPresentation } from '../services/push-identity';
import {
  decidePushNavigation,
  isNotificationTap,
  type PushDataPayload,
} from '../services/push-navigation';
import { useAuthStore } from '../store/auth-store';

/**
 * ARENA 22 — foreground, background and cold-start push handling for Android.
 *
 * Responsibilities, all of them narrow on purpose:
 *
 * 1. Ask for the Android 13+ notification permission only AFTER the customer is signed in (a
 *    permission prompt at cold start, before any context, is a dark pattern and gets denied).
 * 2. Register the device token for the signed-in customer, re-running on each sign-in so an
 *    account switch is always accompanied by a fresh registration.
 * 3. Keep the FCM token-refresh subscription alive while signed in, so a rotated token replaces
 *    the old one instead of silently stopping delivery.
 * 4. Render a notification that arrives with the app in the FOREGROUND (Android does not show a
 *    system banner for those by default).
 * 5. Turn a tap into navigation via `decidePushNavigation`, which is navigation only: the target
 *    screen re-reads authoritative data from the API. A tap never authorizes anything and never
 *    asserts that a payment or transfer succeeded.
 *
 * Everything native is loaded lazily inside effect bodies, so the app still runs (and Jest can
 * still render it) where expo-notifications is unavailable — for example on iOS, which is out of
 * scope for this release.
 */

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

export interface PushBootstrapState {
  result: PushSetupResult | null;
}

/**
 * Push handling is Android-only in this release. Returning null keeps the whole effect body inert
 * (no handler, no permission prompt, no registration) on every other platform.
 */
function loadNotifications(): typeof Notifications | null {
  return Platform.OS === 'android' ? Notifications : null;
}

export function usePushNotifications(): PushBootstrapState {
  const navigation = useNavigation<NavigationProp>();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const customerId = useAuthStore((state) => state.customerId);
  const sessionId = useAuthStore((state) => state.session?.sessionId);
  const accessToken = useAuthStore((state) => state.session?.accessToken);
  const lastResult = useRef<PushSetupResult | null>(null);
  const handledResponseIds = useRef<Set<string>>(new Set());

  const handleResponse = useCallback(
    async (
      response: {
        notification?: { request?: { content?: { data?: unknown }; identifier?: string } };
        actionIdentifier?: string;
      } | null,
    ): Promise<void> => {
      if (!response) return;
      const identifier = response.notification?.request?.identifier ?? '';
      // The same tap can be replayed when the app cold-starts; navigating twice would push two
      // identical screens.
      if (identifier) {
        if (handledResponseIds.current.has(identifier)) return;
        handledResponseIds.current.add(identifier);
      }
      if (!isNotificationTap(response)) return;

      const data = (response.notification?.request?.content?.data ??
        null) as PushDataPayload | null;
      const decision = decidePushNavigation(data, {
        isAuthenticated: useAuthStore.getState().isAuthenticated,
        currentRegistrationLink: await pushNotifications.currentRegistrationLink(),
      });
      if (!decision.navigate || !decision.route) return;

      const route = decision.route;
      switch (route.screen) {
        case 'TransactionDetail':
          navigation.navigate('TransactionDetail', route.params);
          break;
        case 'Transactions':
          navigation.navigate('Transactions');
          break;
        case 'Support':
          navigation.navigate('Support');
          break;
        case 'KycStatus':
          navigation.navigate('KycStatus');
          break;
        case 'Notifications':
        default:
          navigation.navigate('Notifications');
          break;
      }
    },
    [navigation],
  );

  // Foreground presentation + tap handling. Registered once, independent of auth state, because a
  // tap must be able to route the customer to the sign-in flow that already exists.
  useEffect(() => {
    const Notifications = loadNotifications();
    if (!Notifications) return;

    // Presentation is GATED, not unconditional. A notification is drawn only when it belongs to
    // the registration the app currently holds — i.e. the account signed in right now. Signed
    // out, or a link that does not match the current login, is suppressed. This is an application
    // decision, not a platform constraint: Android hands us the handler and we choose the answer.
    Notifications.setNotificationHandler({
      handleNotification: async (notification) => {
        const data = notification?.request?.content?.data as unknown;
        const decision = decideForegroundPresentation(registrationLinkOf(data), {
          isAuthenticated: useAuthStore.getState().isAuthenticated,
          currentLink: await pushNotifications.currentRegistrationLink(),
        });
        return {
          shouldShowAlert: decision.present,
          shouldPlaySound: false,
          shouldSetBadge: false,
        };
      },
    });

    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      handleResponse(response as Parameters<typeof handleResponse>[0]);
    });

    // Cold start: a tap that launched the app.
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) handleResponse(response as Parameters<typeof handleResponse>[0]);
      })
      .catch(() => undefined);

    return () => {
      subscription.remove();
    };
  }, [handleResponse]);

  /**
   * Redeem an offline-logout receipt once a session exists again. Runs on mount and on every
   * sign-in; harmless when nothing is pending, and the server marks a receipt claimed so a retry
   * cannot revoke twice.
   */
  useEffect(() => {
    if (!isAuthenticated) return;
    void pushNotifications.redeemPendingRevocation().catch(() => undefined);
  }, [isAuthenticated, customerId]);

  // Every registration and token refresh is gated by the server-saved account preference.
  // Never request OS permission or inspect a device token merely because a session was restored.
  useEffect(() => {
    let cancelled = false;
    let stopRefresh: (() => void) | null = null;
    let generation = 0;
    const stopTokenRefresh = () => {
      stopRefresh?.();
      stopRefresh = null;
    };
    const registerIfConsented = async (id: string) => {
      const currentGeneration = ++generation;
      const session = useAuthStore.getState().session;
      if (!session?.accessToken || !session.sessionId) return;
      const isCurrent = () =>
        !cancelled &&
        currentGeneration === generation &&
        useAuthStore.getState().isAuthenticated &&
        !useAuthStore.getState().isLoading &&
        useAuthStore.getState().customerId === id &&
        useAuthStore.getState().session?.sessionId === session?.sessionId &&
        useAuthStore.getState().session?.accessToken === session?.accessToken;
      const result = await pushNotifications.register(id, {
        requestPermission: false,
        isCurrent,
        ...(session?.accessToken
          ? { customerSession: { accessToken: session.accessToken, isCurrent } }
          : {}),
      });
      if (!isCurrent()) return;
      lastResult.current = result;
      if (result.outcome === 'REGISTERED' || result.outcome === 'ALREADY_REGISTERED') {
        stopTokenRefresh();
        const stop = await pushNotifications.startTokenRefreshListener(
          () =>
            useAuthStore.getState().isAuthenticated && !useAuthStore.getState().isLoading
              ? useAuthStore.getState().customerId
              : null,
          undefined,
          { accessToken: session.accessToken, isCurrent },
        );
        if (!isCurrent()) stop();
        else stopRefresh = stop;
      }
    };

    if (!isAuthenticated || !customerId) {
      stopTokenRefresh();
      return () => {
        cancelled = true;
      };
    }

    const unsubscribeConsent = pushNotifications.subscribeToConsentChanges((changedId, enabled) => {
      if (changedId !== customerId) return;
      if (!enabled) {
        generation += 1;
        stopTokenRefresh();
        return;
      }
      void registerIfConsented(customerId);
    });
    void registerIfConsented(customerId);

    return () => {
      cancelled = true;
      unsubscribeConsent();
      stopTokenRefresh();
    };
  }, [isAuthenticated, customerId, sessionId, accessToken]);

  return { result: lastResult.current };
}

export default usePushNotifications;
