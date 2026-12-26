import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { theme } from '../theme';

/**
 * Navigation progress only. On amount/review the future Complete step never
 * represents a completed transaction; `complete` is for the success screen
 * after the server has confirmed (board 03 stepper, completed) — screens
 * should pass it there instead of hand-rolling a local stepper.
 */
export const CashInProgress: React.FC<{ step: 'amount' | 'review' | 'complete' }> = ({ step }) => {
  const current = step === 'amount' ? 0 : step === 'review' ? 1 : 2;
  return (
    <View style={styles.row} accessibilityLabel={`Cash-in ${step} step`}>
      <View style={styles.line} />
      <View style={[styles.line, styles.completedLine, current >= 1 && styles.firstLineComplete]} />
      <View style={[styles.line, styles.secondLine, current === 2 && styles.firstLineComplete]} />
      {(['Amount', 'Review', 'Complete'] as const).map((label, index) => {
        const active = index === current;
        const visited = index < current;
        return (
          <View style={styles.item} key={label}>
            <Text style={[styles.number, active && styles.active, visited && styles.visited]}>
              {visited ? '✓' : index + 1}
            </Text>
            <Text style={[styles.label, (active || visited) && styles.activeLabel]}>{label}</Text>
          </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginHorizontal: theme.spacing.md,
    marginBottom: theme.spacing.md,
    position: 'relative',
  },
  line: {
    position: 'absolute',
    top: 12,
    left: '16%',
    right: '16%',
    height: 1,
    backgroundColor: theme.brand.border.base,
  },
  completedLine: { right: '50%', backgroundColor: theme.brand.border.base },
  secondLine: { left: '50%', backgroundColor: theme.brand.border.base },
  firstLineComplete: { backgroundColor: theme.brand.green.main },
  item: { alignItems: 'center', width: '33%', gap: theme.spacing.xs },
  number: {
    overflow: 'hidden',
    textAlign: 'center',
    width: 24,
    height: 24,
    lineHeight: 22,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.brand.border.base,
    backgroundColor: theme.brand.surface.page,
    color: theme.brand.ink.muted,
  },
  active: {
    backgroundColor: theme.brand.green.main,
    borderColor: theme.brand.green.main,
    color: '#FFFFFF',
    fontWeight: theme.typography.weights.bold,
  },
  visited: {
    borderColor: theme.brand.green.main,
    backgroundColor: theme.brand.green.main,
    color: '#FFFFFF',
    fontWeight: theme.typography.weights.bold,
  },
  label: { fontSize: theme.typography.sizes.xs, color: theme.brand.ink.muted },
  activeLabel: { color: theme.brand.green.dark, fontWeight: theme.typography.weights.bold },
});
