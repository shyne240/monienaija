import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Tracks the platform "Reduce Motion" accessibility setting.
 *
 * The approved design uses an animated loading GIF. Motion that loops indefinitely is exactly the
 * class of animation the setting exists to suppress, so when it is on we render a single static
 * frame instead of the animation. Both the startup screen and full-screen loading use this, so the
 * decision is made in one place and cannot drift between them.
 *
 * Defaults to `false` (motion allowed) and resolves the real value asynchronously, which is how
 * `AccessibilityInfo` behaves on both platforms. Subscribing to changes means toggling the setting
 * in device settings takes effect without restarting the app.
 */
export function useReduceMotion(): boolean {
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let active = true;

    void AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduceMotion(enabled);
      })
      .catch(() => {
        // If the platform cannot answer, keep motion enabled: failing to *read* the setting must
        // not strand the user on a static frame they did not ask for.
      });

    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      (enabled: boolean) => {
        if (active) setReduceMotion(enabled);
      },
    );

    return () => {
      active = false;
      subscription?.remove?.();
    };
  }, []);

  return reduceMotion;
}
