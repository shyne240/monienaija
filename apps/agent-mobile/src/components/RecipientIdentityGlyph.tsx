import React from 'react';
import { View, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { theme } from '../theme';

/** Decorative identity icon; it conveys no verification or eligibility decision. */
export const RecipientIdentityGlyph: React.FC = () => (
  <View
    style={styles.container}
    accessible={false}
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
  >
    <MaterialCommunityIcons name="account-outline" size={32} color={theme.brand.green.dark} />
  </View>
);

const styles = StyleSheet.create({
  container: {
    width: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRightWidth: 1,
    borderRightColor: theme.brand.green.hairline,
    marginRight: theme.spacing.md,
  },
});
