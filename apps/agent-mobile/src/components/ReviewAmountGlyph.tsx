import React from 'react';
import { View, StyleSheet } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { theme } from '../theme';

/** Decorative only; the accompanying text provides the actual amount and meaning. */
export const ReviewAmountGlyph: React.FC = () => (
  <View
    style={styles.icon}
    accessible={false}
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
  >
    <MaterialCommunityIcons name="cash-multiple" size={22} color={theme.brand.green.dark} />
  </View>
);
const styles = StyleSheet.create({
  icon: { marginRight: theme.spacing.sm },
});
