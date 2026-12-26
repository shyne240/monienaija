import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { BrandLoader } from '../../components/BrandLoader';
import { brand, theme } from '../../theme';

/**
 * Startup screen — approved design board 01 "Startup".
 *
 * Shown by `AppNavigator` while `isLoading` is true, i.e. while the startup session restore is in
 * flight. The restore itself is unchanged (#102): `useSessionRestore()` in App.tsx still runs it
 * exactly once, and this screen purely presents that state.
 *
 * CORRECTION (Arena 3): the supplied loading animation already *is* the brand mark — it is the
 * monie/monienaija monogram with the wordmark baked into the same artwork. Rendering a separate
 * `BrandWordmark` above it therefore drew the brand twice and made the screen noisier than the
 * board. The board shows exactly one centred mark, so that is what this renders: the supplied GIF,
 * once, centred, with a static frame under Reduce Motion. The wordmark now appears on Sign In only.
 */
export const SplashScreen: React.FC = () => {
  return (
    <View style={styles.container} testID="startup-screen">
      <View style={styles.stack}>
        <BrandLoader size={180} testID="startup-loader" />

        <Text style={styles.status} testID="startup-status" accessibilityLiveRegion="polite">
          Opening MonieNaija Agent
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: brand.surface.page,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.xxl,
  },
  stack: {
    alignItems: 'center',
    width: '100%',
  },
  status: {
    marginTop: theme.spacing.lg,
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.regular,
    color: brand.ink.body,
    textAlign: 'center',
  },
});
