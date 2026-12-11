import React from 'react';
import { Image, StyleSheet } from 'react-native';

// React Native bundles local image assets through a static require.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const officialWordmark = require('../../assets/monienaija-official-wordmark.png');

/** Official wordmark supplied for the customer mobile design. */
export const BrandWordmark: React.FC = () => (
  <Image
    accessibilityLabel="MonieNaija"
    source={officialWordmark}
    resizeMode="contain"
    style={styles.wordmark}
  />
);

const styles = StyleSheet.create({ wordmark: { width: 200, maxWidth: '100%', height: 42 } });
