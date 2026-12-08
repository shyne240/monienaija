import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { BrandLoader } from '../../components/BrandLoader';
import { BrandWordmark } from '../../components/BrandWordmark';
import { brand, theme } from '../../theme';

/**
 * Startup screen — approved design board 01 "Startup".
 *
 * Shown by `AppNavigator` while `isLoading` is true, i.e. while the startup session restore is in
 * flight. The restore itself is unchanged (#102): `useSessionRestore()` in App.tsx still runs it
 * exactly once, and this screen purely presents that state.
 *
 * Layout follows the board: wordmark centred, the approved loading mark beneath it, then the status
 * line "Opening MonieNaija Agent". The previous version used a bare `ActivityIndicator`; the
 * approved design uses the supplied GIF, so the mark is now the real brand animation (with a static
 * frame under Reduce Motion).
 */
export const SplashScreen: React.FC = () => {
  return (
    <View style={styles.container} testID="startup-screen">
      <View style={styles.stack}>
        <BrandWordmark width={240} testID="startup-wordmark" />

        <View style={styles.loaderBlock}>
          <BrandLoader size={120} testID="startup-loader" />
        </View>

        <Text style={styles.status} testID="startup-status">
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
  loaderBlock: {
    marginTop: theme.spacing.huge,
  },
  status: {
    marginTop: theme.spacing.xl,
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.regular,
    color: brand.ink.body,
    textAlign: 'center',
  },
});
