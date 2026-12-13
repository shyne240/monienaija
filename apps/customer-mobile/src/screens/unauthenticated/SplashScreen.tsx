import React, { useEffect } from 'react';

import { LoadingState } from '../../components/LoadingState';
import { isSessionOperationActive, useAuthStore } from '../../store/auth-store';

/**
 * ARENA 20 — in-app animated startup loader.
 *
 * The approved brand GIF (monienaija-loading-logo.gif) renders here while the stored
 * session is restored. There is NO artificial startup delay: `restoreSession()` runs as
 * soon as this screen mounts, so a cold launch routes to Welcome (no/invalid session) or
 * the authenticated stack as soon as storage is readable. This screen mounts only while
 * `isHydrating` — a session operation (login / credential rotation / logout) owns the
 * `isLoading` spinner in place and settles the routing itself; remounting the navigator
 * mid-operation would race a concurrent restore and unmount the sign-in screen before its
 * failure state could render.
 *
 * This is the animated in-app surface; the native launch splash (app.json) is a separate,
 * static PNG shown by the OS before React Native starts.
 */
export const SplashScreen: React.FC = () => {
  const restoreSession = useAuthStore((state) => state.restoreSession);

  useEffect(() => {
    if (isSessionOperationActive()) {
      // Login / rotation / logout owns the transition — do not race it with a restore.
      return;
    }
    restoreSession();
  }, [restoreSession]);

  return <LoadingState message="Loading MonieNaija..." />;
};
