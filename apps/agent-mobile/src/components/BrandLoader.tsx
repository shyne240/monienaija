import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { useReduceMotion } from '../hooks/use-reduce-motion';
import { brand } from '../theme';

/**
 * The approved MonieNaija loading mark.
 *
 * Uses the exact GIF supplied in the design pack, so the approved motion is what ships. A React
 * Native `Image` animates an animated GIF on iOS and Android without extra dependencies.
 *
 * ---------------------------------------------------------------------------------------------
 * WHY THERE IS A CROP FACTOR
 *
 * The supplied artwork is a 440×440 canvas whose actual mark occupies only the middle ~181×217px —
 * roughly 120px of transparent/white padding on every side. Drawn at its natural size it therefore
 * reads as a small logo floating in a large white box, which is exactly what it looked like next to
 * the approved board (the board's mark is much larger relative to the screen).
 *
 * Rather than resize the supplied asset (which would mean shipping a re-derived copy and drifting
 * from what was approved), the Image is rendered larger and clipped back to the caller's requested
 * box. The result: the SAME bytes, the same animation, but the artwork fills the space the design
 * intends. `nudge` lifts the crop centre slightly to account for the artwork sitting a little above
 * the canvas centre.
 * ---------------------------------------------------------------------------------------------
 *
 * Reduced motion: an indefinitely looping animation is precisely what the platform "Reduce Motion"
 * setting exists to suppress, so when that setting is on we render a **static frame** of the same
 * artwork instead — `monienaija-loading-logo-static.png`, extracted from frame 0 of the supplied GIF
 * with ImageMagick (`convert ...gif[0] -coalesce PNG32:`). Same pixels as the animation's first
 * frame, committed alongside it so the reduced-motion path needs no runtime decoding and cannot
 * drift from the approved artwork.
 *
 * NOTE: React Native 0.76's `Image` has no `animated` prop, so freezing the GIF in place is not
 * possible; swapping the source is the supported way to stop the motion.
 *
 * Web limitation: the Expo web runtime does not honour the OS reduce-motion setting for GIF
 * playback, and `AccessibilityInfo.isReduceMotionEnabled()` is unreliable there. Reduced motion is
 * therefore a native-iOS/Android guarantee and is listed as open for Android verification.
 */

const LOADER_ANIMATED = require('../../assets/brand/monienaija-loading-logo.gif');
const LOADER_STATIC = require('../../assets/brand/monienaija-loading-logo-static.png');

/**
 * How much larger to draw the image so the artwork fills the requested box.
 * Kept modest (1.55, not 1/0.41 = 2.4) because blowing the bitmap up on a large screen softens the
 * edges; the padding is trimmed, not eliminated, which still reads correctly at startup size.
 */
const CROP_FACTOR = 1.55;

/** The mark sits slightly above the canvas centre, so the crop centre is lifted by this fraction. */
const NUDGE_FRACTION = 0.02;

interface BrandLoaderProps {
  /** Size in points of the box the visible mark should occupy. */
  size?: number;
  /** Caption under the mark. Omit for a bare loader. */
  message?: string;
  testID?: string;
}

export const BrandLoader: React.FC<BrandLoaderProps> = ({ size = 120, message, testID }) => {
  const reduceMotion = useReduceMotion();
  const drawSize = Math.round(size * CROP_FACTOR);
  const overflow = Math.round((drawSize - size) / 2);
  const lift = Math.round(drawSize * NUDGE_FRACTION);

  return (
    <View style={styles.container} testID={testID}>
      <View
        style={[styles.cropBox, { width: size, height: size }]}
        // The crop box must not clip its own caption; only the oversized image is clipped.
        accessible={false}
      >
        <Image
          source={reduceMotion ? LOADER_STATIC : LOADER_ANIMATED}
          style={{
            width: drawSize,
            height: drawSize,
            position: 'absolute',
            left: -overflow,
            top: -overflow - lift,
          }}
          resizeMode="contain"
          // Which artwork is on screen is asserted by tests, so the mode is observable.
          testID={testID ? `${testID}-${reduceMotion ? 'static' : 'animated'}` : undefined}
          accessibilityRole="image"
          accessibilityLabel="Loading"
        />
      </View>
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
  cropBox: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  caption: {
    marginTop: 16,
    fontSize: 15,
    fontWeight: '500',
    color: brand.ink.body,
    textAlign: 'center',
  },
});
