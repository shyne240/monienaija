import type { PressableStateCallbackType, ViewStyle } from 'react-native';

import { theme } from '../theme';

const { brand } = theme;

/**
 * Keyboard focus ring for Pressable-based controls.
 *
 * React Native Web's Pressable style state carries `focused`/`hovered` in
 * addition to the native `pressed`; the RN types only declare `pressed`, so
 * the extra fields are read through this widened type. On native the fields
 * are simply absent and the ring never applies — touch feedback is unchanged.
 * The ring is a 2px brand-green border (controls using it already carry a 1px
 * border, so focus adds at most 1px of layout shift on web).
 */
export type FocusablePressableState = PressableStateCallbackType & {
  focused?: boolean;
  hovered?: boolean;
};

export const focusRingStyle: ViewStyle = {
  borderWidth: 2,
  borderColor: brand.green.dark,
};
