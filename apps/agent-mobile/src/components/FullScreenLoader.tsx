import React from 'react';
import { StyleSheet, View } from 'react-native';

import { BrandLoader } from './BrandLoader';
import { brand } from '../theme';

/**
 * Full-screen loading state using the approved loading mark.
 *
 * This is the replacement for the previous `ActivityIndicator` treatment wherever the app blocks
 * the whole screen on the server. It renders the same `BrandLoader` as Startup, so the startup
 * screen and any full-screen wait are guaranteed to look identical and to honour Reduce Motion in
 * exactly the same way — there is one loader implementation, not two that can drift.
 *
 * `LoadingState` (the older component) remains in place for inline/section loads that existing
 * screens still use; this is additive and changes no existing screen.
 */
interface FullScreenLoaderProps {
  message?: string;
  testID?: string;
}

export const FullScreenLoader: React.FC<FullScreenLoaderProps> = ({
  message = 'Loading MonieNaija Agent...',
  testID = 'full-screen-loader',
}) => (
  <View style={styles.container} testID={testID}>
    <BrandLoader size={120} message={message} testID={`${testID}-brand`} />
  </View>
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: brand.surface.page,
    padding: 24,
  },
});
