import { useEffect } from 'react';

import { ApiClient } from '../services/api-client';
import { useAuthStore } from '../store/auth-store';

const SEEN = 'admin_last_activity';
const EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
const remember = (at: number) => {
  try {
    localStorage.setItem(SEEN, String(at));
  } catch {
    // Without storage each tab simply counts for itself.
  }
};
const remembered = () => {
  try {
    return Number(localStorage.getItem(SEEN)) || 0;
  } catch {
    return 0;
  }
};

/**
 * Signs staff out after the minutes set in Security settings. Pages refresh by themselves, so the
 * server alone cannot tell a working person from an empty chair; this counts real use, in every tab.
 */
export function useIdleSignOut(): void {
  useEffect(() => {
    let last = Date.now();
    let minutes: number | null = null;
    let live = true;
    remember(last);
    const active = () => {
      const now = Date.now();
      if (now - last > 5_000) remember(now);
      last = now;
    };
    const read = async () => {
      try {
        const value = await ApiClient.get<{ staffIdleMinutes?: number | null }>(
          '/internal/security-settings',
        );
        if (live && typeof value?.staffIdleMinutes === 'number') minutes = value.staffIdleMinutes;
      } catch {
        // Without the setting the server still ends idle sessions by itself.
      }
    };
    void read();
    const check = setInterval(() => {
      if (minutes === null || Date.now() - Math.max(last, remembered()) < minutes * 60_000) return;
      minutes = null;
      void useAuthStore
        .getState()
        .logout()
        .finally(() => useAuthStore.setState({ sessionEnded: true }));
    }, 10_000);
    EVENTS.forEach((name) => window.addEventListener(name, active, { passive: true }));
    return () => {
      live = false;
      clearInterval(check);
      EVENTS.forEach((name) => window.removeEventListener(name, active));
    };
  }, []);
}
