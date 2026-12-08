import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { useReduceMotion } from '../hooks/use-reduce-motion';
import { brand } from '../theme';

/**
 * The approved MonieNaija loading mark.
 *
 * Uses the exact GIF supplied in the design pack, so the approved motion is what ships. A React
 * Native `Image` animates an animated GIF on both iOS and Android without extra dependencies,
 * which is why no library was added for this.
 *
 * Reduced motion: an indefinitely looping animation is precisely what the platform "Reduce Motion"
 * setting exists to suppress, so when that setting is on we render a **static frame** of the same
 * artwork instead. That frame is `monienaija-loading-logo-static.png`, extracted from frame 0 of the
 * supplied GIF with ImageMagick (`convert ...gif[0] -coalesce PNG32:...`) — the same pixels as the
 * animation's first frame, committed alongside it so the reduced-motion path needs no decoding at
 * runtime and cannot drift from the approved artwork.
 *
 * NOTE: React Native 0.76's `Image` has no `animated` prop, so freezing the GIF in place is not
 * possible; swapping the source is the supported way to stop the motion.
 *
 * Web limitation: the Expo web runtime does not honour the OS reduce-motion setting for GIF
 * playback, and `AccessibilityInfo.isReduceMotionEnabled()` is unreliable there. Reduced motion is
 * therefore a native-iOS/Android guarantee; it is listed as open for Android verification.
 */

const LOADER_ANIMATED = require('../../assets/brand/monienaija-loading-logo.gif');
const LOADER_STATIC = require('../../assets/brand/monienaija-loading-logo-static.png');

interface BrandLoaderProps {
  /** Rendered size in points. The artwork is square (440×440). */
  size?: number;
  /** Caption under the mark. Omit for a bare loader. */
  message?: string;
  testID?: string;
}

export const BrandLoader: React.FC<BrandLoaderProps> = ({ size = 120, message, testID }) => {
  const reduceMotion = useReduceMotion();

  return (
    <View style={styles.container} testID={testID}>
      <Image
        source={reduceMotion ? LOADER_STATIC : LOADER_ANIMATED}
        style={[styles.image, { width: size, height: size }]}
        resizeMode="contain"
        // Which artwork is on screen is asserted by tests, so the mode is observable.
        testID={testID ? `${testID}-${reduceMotion ? 'static' : 'animated'}` : undefined}
        accessibilityRole="image"
        accessibilityLabel="Loading"
      />
      {!!message && (
        <Text
          style={styles.caption}
          testID={testID ? `${testID}-caption` : undefined}
          accessibilityRole="text"
        >
          {message}
        </Text>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    // Square artwork; `contain` keeps it uncropped at any requested size.
  },
  caption: {
    marginTop: 16,
    fontSize: 15,
    fontWeight: '500',
    color: brand.ink.body,
    textAlign: 'center',
  },
});
