import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { theme } from '../theme';

/** Informational progress only: completion is never asserted by this component. */
export const CashInProgress: React.FC<{ step: 'amount' | 'review' }> = ({ step }) => (
  <View style={styles.row} accessibilityLabel={`Cash-in ${step} step`}>
    {(['Amount', 'Review', 'Complete'] as const).map((label, index) => {
      const active = index === (step === 'amount' ? 0 : 1);
      return (
        <View style={styles.item} key={label}>
          <Text style={[styles.number, active && styles.active]}>{index + 1}</Text>
          <Text style={[styles.label, active && styles.activeLabel]}>{label}</Text>
        </View>
      );
    })}
  </View>
);

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-around', marginBottom: theme.spacing.sm },
  item: { alignItems: 'center', gap: theme.spacing.xs },
  number: {
    overflow: 'hidden',
    textAlign: 'center',
    width: 24,
    height: 24,
    lineHeight: 24,
    borderRadius: 12,
    backgroundColor: theme.brand.surface.tile,
    color: theme.brand.ink.muted,
  },
  active: {
    backgroundColor: theme.brand.green.main,
    color: '#FFFFFF',
    fontWeight: theme.typography.weights.bold,
  },
  label: { fontSize: theme.typography.sizes.xs, color: theme.brand.ink.muted },
  activeLabel: { color: theme.brand.green.dark, fontWeight: theme.typography.weights.bold },
});
