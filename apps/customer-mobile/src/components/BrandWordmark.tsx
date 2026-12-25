import React from 'react';
import { Image, StyleSheet } from 'react-native';

// React Native bundles local image assets through a static require.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const officialWordmark = require('../../assets/monienaija-official-wordmark.png');

/** Official wordmark supplied for the customer mobile design. */
export const BrandWordmark: React.FC<{ large?: boolean }> = ({ large = false }) => (
  <Image
    accessibilityLabel="MonieNaija"
    source={officialWordmark}
    resizeMode="contain"
    style={[styles.wordmark, large && styles.large]}
  />
);

const styles = StyleSheet.create({
  wordmark: { width: 200, maxWidth: '100%', height: 42 },
  large: { width: 265, height: 55 },
});
