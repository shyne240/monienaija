import React from 'react';
import { Image, StyleSheet, View } from 'react-native';

/**
 * The official MonieNaija wordmark, used exactly as supplied.
 *
 * The asset (assets/brand/monienaija-official-wordmark.png) is the approved artwork copied
 * byte-for-byte from the design pack — it is never recreated in type or recoloured, so the brand
 * mark cannot drift from the approved design. Aspect ratio is preserved by passing only a width
 * and letting the intrinsic ratio (1168×206) drive the height.
 */
const WORDMARK = require('../../assets/brand/monienaija-official-wordmark.png');

interface BrandWordmarkProps {
  /** Rendered width in points. Height follows the artwork's aspect ratio. */
  width?: number;
  testID?: string;
}

export const BrandWordmark: React.FC<BrandWordmarkProps> = ({ width = 200, testID }) => {
  // 1168 × 206 → keep the artwork's own ratio instead of hard-coding a second number.
  const height = Math.round((width * 206) / 1168);

  return (
    <View testID={testID} style={styles.wrapper}>
      <Image
        source={WORDMARK}
        style={[styles.image, { width, height }]}
        resizeMode="contain"
        accessibilityRole="image"
        accessibilityLabel="MonieNaija"
      />
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    // `contain` plus an explicit ratio guarantees no letterboxing inside the wrapper.
    maxWidth: '100%',
  },
});
