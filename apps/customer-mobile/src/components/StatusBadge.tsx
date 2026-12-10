import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { theme } from '../theme';

export type BadgeStatus =
  'SUCCESS' | 'FAILED' | 'PENDING' | 'REVERSED' | 'CANCELLED' | 'EXPIRED' | 'ACTIVE' | 'SUSPENDED';

interface StatusBadgeProps {
  status: BadgeStatus;
}

/** Human, sentence-case chip copy — the boards never show raw enums. */
const STATUS_TEXT: Record<BadgeStatus, string> = {
  SUCCESS: 'Successful',
  FAILED: 'Failed',
  PENDING: 'Pending',
  REVERSED: 'Reversed',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status }) => {
  const normStatus = status.toUpperCase() as BadgeStatus;

  const getStyles = () => {
    switch (normStatus) {
      case 'SUCCESS':
      case 'ACTIVE':
        return {
          bg: theme.colors.board.pill,
          text: theme.colors.board.pillInk,
        };
      case 'FAILED':
      case 'CANCELLED':
      case 'SUSPENDED':
      case 'EXPIRED':
        return {
          bg: theme.colors.feedback.errorLight,
          text: theme.colors.feedback.error,
        };
      case 'PENDING':
        return {
          bg: theme.colors.feedback.warningLight,
          text: theme.colors.feedback.warning,
        };
      default:
        return {
          bg: theme.colors.neutral.lightGray,
          text: theme.colors.neutral.slate,
        };
    }
  };

  const colors = getStyles();
  const label = STATUS_TEXT[normStatus] ?? normStatus;

  return (
    <View style={[styles.badge, { backgroundColor: colors.bg }]}>
      <Text style={[styles.text, { color: colors.text }]}>{label}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  badge: {
    paddingVertical: theme.spacing.xxs + 1,
    paddingHorizontal: theme.spacing.sm + 2,
    borderRadius: 999,
    alignSelf: 'flex-start',
  },
  text: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.semibold,
  },
});
