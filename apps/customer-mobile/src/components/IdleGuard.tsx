import React, { useEffect, useRef } from 'react';
import { AppState, View, type StyleProp, type ViewStyle } from 'react-native';

import { useAuthStore } from '../store/auth-store';

/** Used until the server has said how long; the number itself is set in Admin Web. */
export const DEFAULT_IDLE_MINUTES = 5;

/**
 * Signs the customer out when the app is left alone, on screen or behind other apps. The server
 * applies the same time, but the open app keeps asking for news, so only the phone can tell that
 * nobody is touching it.
 */
export const IdleGuard: React.FC<{ style?: StyleProp<ViewStyle>; children: React.ReactNode }> = ({
  style,
  children,
}) => {
  const signedIn = useAuthStore((state) => state.isAuthenticated);
  const minutes = useAuthStore((state) => state.session?.idleTimeoutMinutes);
  const last = useRef(Date.now());
  useEffect(() => {
    if (!signedIn) return undefined;
    last.current = Date.now();
    const limit = (minutes ?? DEFAULT_IDLE_MINUTES) * 60_000;
    let leaving = false;
    const check = () => {
      if (leaving || Date.now() - last.current < limit) return;
      leaving = true;
      // Hide the balance at once; telling the server comes after.
      const { logout } = useAuthStore.getState();
      const ended = logout();
      useAuthStore.setState({ isAuthenticated: false });
      void ended.finally(() =>
        useAuthStore.setState({
          sessionEnded: true,
          error: 'You were signed out because the app was not used for a while.',
        }),
      );
    };
    const timer = setInterval(check, 5_000);
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => {
      clearInterval(timer);
      listener.remove();
    };
  }, [signedIn, minutes]);

  return (
    <View
      style={style}
      onStartShouldSetResponderCapture={() => {
        last.current = Date.now();
        return false;
      }}
      onMoveShouldSetResponderCapture={() => {
        last.current = Date.now();
        return false;
      }}
    >
      {children}
    </View>
  );
};
