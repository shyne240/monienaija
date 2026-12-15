import React from 'react';

import { usePushNotifications } from '../hooks/use-push-notifications';

/**
 * ARENA 22 — mounts the Android push lifecycle inside the navigation container.
 *
 * It renders nothing: it exists so `usePushNotifications` (which needs a navigation context to
 * route a tap) runs exactly once, above the stack, for the whole app lifetime.
 */
const EnabledPushNotificationBridge: React.FC = () => {
  usePushNotifications();
  return null;
};

export const PushNotificationBridge: React.FC = () => {
  // Test APKs explicitly opt out of registration, permission prompts and native token access.
  // The normal build retains the existing lifecycle and sign-out cleanup remains untouched.
  if (process.env.EXPO_PUBLIC_PUSH_DISABLED === '1') return null;
  return <EnabledPushNotificationBridge />;
};

export default PushNotificationBridge;
