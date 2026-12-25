import { useEffect, useRef } from 'react';

import { listenForSms } from './sms-code-listener';

/**
 * Automatic verification-code detection on Android.
 *
 * Uses Google's SMS User Consent API: when a message containing a code arrives while this hook is
 * active, Android itself asks the customer whether MonieNaija may read that one message. The app
 * holds no SMS permission and sees nothing the customer has not approved. Declining, or a phone
 * without Google Play services, simply leaves the code to be typed.
 */
export function extractVerificationCode(message: string | null | undefined): string | null {
  return message?.match(/(?<!\d)\d{6}(?!\d)/)?.[0] ?? null;
}

export function useSmsVerificationCode(active: boolean, onCode: (code: string) => void): void {
  const latest = useRef(onCode);
  latest.current = onCode;

  useEffect(() => {
    if (!active) return undefined;
    let stop: (() => void) | undefined;
    try {
      stop = listenForSms((message) => {
        const code = extractVerificationCode(message);
        if (code) latest.current(code);
      });
    } catch {
      // Detection is a convenience; typing the code always works.
    }
    return () => stop?.();
  }, [active]);
}
