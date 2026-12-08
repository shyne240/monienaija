import { useEffect, useRef } from 'react';

import { useAuthStore } from '../store/auth-store';

/**
 * Runs the session-restore bootstrap exactly once, the first time the app is mounted.
 *
 * `auth-store` initialises `isLoading: true` so the navigator can hold the Splash route while a
 * persisted session is read back, and `AppNavigator` keys off that flag. Nothing was invoking
 * `restoreSession()`, so `isLoading` never cleared and the app never left the splash screen — a
 * signed-out launch never reached Sign In, and a valid stored session never reached the workspace.
 *
 * Kept in a hook (rather than inline in `App`) because it is the app's one bootstrap side effect
 * and belongs with the store that owns the state it drives. It is deliberately mounted *above*
 * `AppNavigator` so restoration starts on the first render pass and continues while the Splash
 * route is already on screen.
 *
 * The effect is guard-safe under React StrictMode double-invocation: `restoreSession()` is
 * idempotent (it only reads storage and sets state), and the ref keeps a development double-mount
 * from issuing a redundant read. The ref is reset in the cleanup so a genuine remount (Fast
 * Refresh, navigator remount) can restore again instead of being left permanently on Splash.
 */
export function useSessionRestore(): void {
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    // Failures are already contained inside restoreSession: it catches, fails closed to
    // "logged out", and always clears isLoading in `finally`. Nothing to handle here.
    void useAuthStore.getState().restoreSession();
    return () => {
      startedRef.current = false;
    };
  }, []);
}
