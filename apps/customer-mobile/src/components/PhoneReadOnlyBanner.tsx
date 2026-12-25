import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { theme } from '../theme';
import { isPhoneReadOnly, PHONE_READ_ONLY_MESSAGE } from '../services/phone-read-only';

/**
 * Persistent banner for phone read-only preview builds
 * (`EXPO_PUBLIC_PHONE_READ_ONLY=1`, set by the EAS preview profile).
 *
 * It tells the person holding the phone up front that this build can sign in
 * and view the account but cannot change anything, so a blocked action is
 * expected rather than a mystery failure. Enforcement itself lives in
 * `src/services/phone-read-only.ts` + the API client; this banner is only
 * the visible explanation, and a blocked attempt also surfaces
 * PHONE_READ_ONLY_MESSAGE through the screen's normal error state.
 *
 * Renders nothing in normal builds.
 */
export const PhoneReadOnlyBanner: React.FC = () => {
  if (!isPhoneReadOnly()) return null;

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      <View
        accessibilityRole="alert"
        accessibilityLabel={`Read-only preview. ${PHONE_READ_ONLY_MESSAGE}`}
        testID="phone-read-only-banner"
        style={styles.container}
      >
        <Text style={styles.title}>
          {process.env.EXPO_PUBLIC_PHONE_REGISTRATION_TEST === '1'
            ? 'Test account preview'
            : 'Read-only preview'}
        </Text>
        <Text style={styles.body}>{PHONE_READ_ONLY_MESSAGE}</Text>
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    backgroundColor: theme.colors.feedback.warningLight,
  },
  container: {
    borderLeftWidth: 3,
    borderColor: theme.colors.feedback.warning,
    backgroundColor: theme.colors.feedback.warningLight,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.xxs,
  },
  title: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.neutral.charcoal,
  },
  body: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.charcoal,
    lineHeight: 18,
  },
});

export default PhoneReadOnlyBanner;
