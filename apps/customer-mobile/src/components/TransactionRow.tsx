import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';

import { theme } from '../theme';
import { StatusBadge, type BadgeStatus } from './StatusBadge';
import type { TransactionSign } from '../services/transfer-view';

function statusLabel(status: BadgeStatus): string {
  switch (status) {
    case 'SUCCESS':
      return 'Successful';
    case 'PENDING':
      return 'Pending';
    case 'FAILED':
      return 'Failed';
    case 'CANCELLED':
      return 'Cancelled';
    case 'EXPIRED':
      return 'Expired';
    case 'REVERSED':
      return 'Reversed';
    case 'SUSPENDED':
      return 'Suspended';
    case 'ACTIVE':
      return 'Active';
    default:
      return String(status);
  }
}

interface TransactionRowProps {
  id: string;
  narration: string;
  reference: string;
  amountMinor: number;
  currency: string;
  sign: TransactionSign;
  status: BadgeStatus;
  createdAt: string;
  /** V1-CUSTOMER-09 — optional "get help with this transaction" affordance. */
  onGetHelp?: () => void;
  /** ARENA 4 — opens the receipt/transaction detail. Renders the row as a button when present. */
  onPress?: () => void;
  /** Board 02: Home's compact recent-activity rows omit the status pill; history keeps it. */
  showStatus?: boolean;
  /** Compact Home layout leaves more room for the recipient and keeps long names readable. */
  compact?: boolean;
  /**
   * ARENA 20 review finding — definitive rejections never debited anything: the amount is
   * shown unsigned and this caption makes "Nothing debited" explicit on the row.
   */
  nothingDebited?: boolean;
}

/**
 * Board 02 row: circular mint tile with a directional icon, human title and date on the left,
 * amount and a human status pill on the right. The reference line from the old flat list is not
 * part of the approved row.
 */
export const TransactionRow: React.FC<TransactionRowProps> = ({
  narration,
  amountMinor,
  sign,
  status,
  createdAt,
  onGetHelp,
  onPress,
  showStatus = true,
  compact = false,
  nothingDebited = false,
}) => {
  const displayAmount = (amountMinor / 100).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const formattedDate = React.useMemo(() => {
    try {
      const date = new Date(createdAt);
      return date.toLocaleDateString('en-NG', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return createdAt;
    }
  }, [createdAt]);

  const amountStyle =
    sign === 'IN' ? styles.incoming : sign === 'OUT' ? styles.outgoing : styles.neutral;
  const amountPrefix = sign === 'IN' ? '+' : sign === 'OUT' ? '-' : '';
  const icon: keyof typeof Feather.glyphMap = sign === 'IN' ? 'plus-circle' : 'send';

  const Container: React.ElementType = onPress ? TouchableOpacity : View;

  return (
    <Container
      style={[styles.container, compact && styles.compactContainer]}
      {...(onPress
        ? {
            onPress,
            accessibilityRole: 'button' as const,
            accessibilityLabel: `${narration} · ${amountPrefix}₦${displayAmount} · ${statusLabel(status)}${nothingDebited ? ' · Nothing debited' : ''} · ${formattedDate}`,
            activeOpacity: 0.7,
          }
        : {})}
    >
      <View style={[styles.tile, compact && styles.compactTile]}>
        <Feather name={icon} size={compact ? 18 : 20} color={theme.colors.board.green} />
      </View>

      <View style={styles.leftContainer}>
        <Text numberOfLines={2} style={[styles.narration, compact && styles.compactNarration]}>
          {narration}
        </Text>
        <Text style={styles.date}>{formattedDate}</Text>
      </View>

      <View style={styles.rightContainer}>
        <Text style={[styles.amount, compact && styles.compactAmount, amountStyle]}>
          {amountPrefix}₦{displayAmount}
        </Text>
        {nothingDebited ? (
          <Text style={styles.nothingDebited} testID="transaction-nothing-debited">
            Nothing debited
          </Text>
        ) : null}
        {showStatus ? (
          <View style={styles.badgeWrapper}>
            <StatusBadge status={status} />
          </View>
        ) : null}
        {!!onGetHelp && (
          <TouchableOpacity
            onPress={onGetHelp}
            testID="transaction-row-get-help"
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Get help with this transaction"
            style={styles.helpButton}
          >
            <Text style={styles.helpLink}>Get help</Text>
          </TouchableOpacity>
        )}
      </View>
    </Container>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.lg,
    borderBottomWidth: 1,
    borderColor: theme.colors.board.hairline,
    backgroundColor: theme.colors.neutral.white,
    gap: theme.spacing.md,
  },
  compactContainer: { paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  compactTile: { width: 38, height: 38, borderRadius: 19 },
  compactNarration: { fontSize: 13 },
  compactAmount: { fontSize: 14, marginBottom: 0 },
  tile: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.colors.board.mintSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leftContainer: {
    flex: 1,
    flexShrink: 1,
  },
  rightContainer: {
    alignItems: 'flex-end',
    flexShrink: 1,
  },
  narration: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.ink,
    marginBottom: 3,
  },
  date: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.gray,
  },
  amount: {
    flexShrink: 1,
    textAlign: 'right',
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    marginBottom: theme.spacing.xs,
  },
  incoming: {
    color: theme.colors.board.moneyIn,
  },
  outgoing: {
    color: theme.colors.board.ink,
  },
  neutral: {
    color: theme.colors.neutral.slate,
  },
  nothingDebited: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.board.greenDeep,
    fontWeight: theme.typography.weights.medium,
    marginBottom: 2,
  },
  badgeWrapper: {
    marginBottom: 2,
  },
  helpButton: {
    minHeight: 44,
    justifyContent: 'center',
  },
  helpLink: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.board.green,
    fontWeight: theme.typography.weights.medium,
    textDecorationLine: 'underline',
  },
});
