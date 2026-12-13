import React from 'react';

import { usePushNotifications } from '../hooks/use-push-notifications';

/**
 * ARENA 22 — mounts the Android push lifecycle inside the navigation container.
 *
 * It renders nothing: it exists so `usePushNotifications` (which needs a navigation context to
 * route a tap) runs exactly once, above the stack, for the whole app lifetime.
 */
export const PushNotificationBridge: React.FC = () => {
  usePushNotifications();
  return null;
};

export default PushNotificationBridge;
