import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { theme } from '../theme';
import { ReviewAmountGlyph } from './ReviewAmountGlyph';

/** Present only an existing amount; this component does not derive fees or totals. */
export const ReviewAmountTile: React.FC<{
  label: string;
  value: string;
  testID: string;
  tone: 'mint' | 'cream';
}> = ({ label, value, testID, tone }) => (
  <View style={[styles.tile, tone === 'mint' ? styles.mint : styles.cream]}>
    <View style={styles.icon}>
      <ReviewAmountGlyph />
    </View>
    <View style={styles.content}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value} testID={testID}>
        {value}
      </Text>
    </View>
  </View>
);

const styles = StyleSheet.create({
  tile: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
  },
  mint: { backgroundColor: theme.brand.green.wash },
  cream: { backgroundColor: theme.brand.wash.cream },
  icon: {
    width: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRightWidth: 1,
    borderRightColor: theme.brand.green.hairline,
    marginRight: theme.spacing.md,
  },
  content: { flex: 1, minWidth: 0 },
  label: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.brand.ink.strong,
  },
  value: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: theme.brand.ink.strong,
    flexShrink: 1,
  },
});
