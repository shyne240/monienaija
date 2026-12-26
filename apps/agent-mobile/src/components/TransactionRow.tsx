import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { theme } from '../theme';
import type { AgentHistoryItem } from '../services/agent-api';
import { formatNairaFromMinor } from '../utils/format';
import { maskPhoneLikeDigits } from '../utils/presentation';
import { statusWord } from './Kit';
import { focusRingStyle } from './focus-ring';
import type { FocusablePressableState } from './focus-ring';

/**
 * Reusable transaction presentation (V1-AGENT-MOBILE-06).
 * Renders ONLY the backend's safe history projection:
 *  - type/direction per contract semantics (never inferred from strings)
 *  - status badge (server truth, board pill tones)
 *  - amount in NGN display (pure unit conversion, no client math)
 *  - safe reference + safe counterparty label (phone-length identifiers masked)
 * Never renders internal ids (row `id`, ledger/journal/workforce identifiers).
 *
 * DESIGN — board 07 history rows: direction icon circle (mint ↓ in / peach ↑ out),
 * amount with Successful-mint / Pending-cream status pill underneath.
 */
const { brand } = theme;

/** The plain name of a transaction type, as shown on each row. */
export const historyTypeLabel = (type: string): string => TYPE_LABEL[type] ?? type;

const TYPE_LABEL: Record<string, string> = {
  WALLET_TRANSFER: 'Send money',
  CASH_IN: 'Cash-in',
  CASH_OUT: 'Cash-out',
  CASH_TO_CASH: 'Send cash',
  AGENT_FUNDING: 'Float added',
  // Defunding returns float to the MonieNaija funding pool (governed,
  // workforce-executed); it is not a transfer to the agent's bank account.
  AGENT_DEFUNDING: 'Float returned',
  EXTERNAL_BANK_TRANSFER: 'Transfer to bank',
};

function counterpartyLabel(item: AgentHistoryItem): string | null {
  const cp = item.counterparty;
  if (!cp) return null;
  if (cp.type === 'CUSTOMER') {
    if (cp.name) return cp.name;
    return cp.beneficiaryPhone
      ? `Customer ${maskPhoneLikeDigits(cp.beneficiaryPhone)}`
      : 'Customer wallet';
  }
  if (cp.type === 'AGENT') return 'Agent wallet';
  if (cp.type === 'AGGREGATOR') return 'Your group head';
  if (cp.type === 'WORKFORCE') return 'MonieNaija';
  return null;
}

export function historyDirectionSign(direction: string): '+' | '−' | '' {
  if (direction === 'CREDIT') return '+';
  if (direction === 'DEBIT') return '−';
  return '';
}

export function formatHistoryTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-NG');
}

/** Board pill tones by server status; unknown statuses stay neutral, never invented. */
function statusTone(status: string): { pill: object; text: object } {
  switch (status) {
    case 'COMPLETED':
    case 'CLAIMED':
    case 'SUCCESSFUL':
    case 'SUCCESS':
      return { pill: styles.statusSuccess, text: styles.statusSuccessText };
    case 'PENDING':
    case 'UNCLAIMED':
    case 'PROCESSING':
    case 'IN_PROGRESS':
      return { pill: styles.statusPending, text: styles.statusPendingText };
    case 'FAILED':
    case 'EXPIRED':
    case 'REVERSED':
    case 'CANCELLED':
    case 'CANCELED':
      return { pill: styles.statusFailed, text: styles.statusFailedText };
    default:
      return { pill: styles.statusNeutral, text: styles.statusNeutralText };
  }
}

function receiptWord(status: string): string {
  const words: Record<string, string> = {
    UNCLAIMED: 'Waiting to be collected',
    CLAIMED: 'Collected',
    REVERSED: 'Returned',
  };
  return words[status] ?? statusWord(status);
}

interface TransactionRowProps {
  item: AgentHistoryItem;
  onPress?: () => void;
  testID?: string;
}

export const TransactionRow: React.FC<TransactionRowProps> = ({ item, onPress, testID }) => {
  const typeLabel =
    item.type === 'CASH_TO_CASH_CLAIM'
      ? item.direction === 'CREDIT'
        ? 'Cash paid out'
        : 'Paid into wallet'
      : (TYPE_LABEL[item.type] ?? item.type);
  const sign = historyDirectionSign(item.direction);
  const amountText = `${sign}${formatNairaFromMinor(item.amountMinor)}`;
  const hasFee = item.feeMinor !== undefined && item.feeMinor !== null && item.feeMinor !== '0';
  const counterpartyText = counterpartyLabel(item);
  const tone = statusTone(item.status);
  const isCredit = item.direction === 'CREDIT';
  const isDebit = item.direction === 'DEBIT';

  const body = (
    <View style={styles.row} testID={testID ?? `transaction-row-${item.id}`}>
      <View
        style={[
          styles.directionCircle,
          isCredit ? styles.directionIn : isDebit ? styles.directionOut : styles.directionNeutral,
        ]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        testID="tx-direction-icon"
      >
        <Text
          style={[
            styles.directionGlyph,
            isCredit
              ? styles.directionInGlyph
              : isDebit
                ? styles.directionOutGlyph
                : styles.directionNeutralGlyph,
          ]}
        >
          {isCredit ? '↓' : isDebit ? '↑' : '•'}
        </Text>
      </View>
      <View style={styles.left}>
        <Text style={styles.type} testID="tx-type">
          {typeLabel}
        </Text>
        <Text style={styles.meta} testID="tx-time">
          {formatHistoryTimestamp(item.createdAt)}
        </Text>
        {counterpartyText && (
          <Text style={styles.meta} testID="tx-counterparty">
            {counterpartyText}
          </Text>
        )}
        {item.reference && (
          <Text style={styles.meta} testID="tx-reference">
            No. {item.reference}
          </Text>
        )}
      </View>
      <View style={styles.right}>
        <Text
          style={[
            styles.amount,
            isDebit ? styles.amountDebit : isCredit ? styles.amountCredit : styles.amountNeutral,
          ]}
          testID="tx-amount"
        >
          {amountText}
        </Text>
        <View style={[styles.statusPill, tone.pill]} testID="tx-status">
          <Text style={[styles.statusText, tone.text]}>{receiptWord(item.status)}</Text>
        </View>
        {hasFee && (
          <Text style={styles.fee} testID="tx-fee">
            Fee {formatNairaFromMinor(item.feeMinor)}
          </Text>
        )}
        {item.commission && (
          <Text style={styles.fee} testID="tx-commission">
            Commission {formatNairaFromMinor(item.commission.commissionMinor)}
          </Text>
        )}
      </View>
    </View>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${typeLabel}, ${receiptWord(item.status)}`}
        style={(state: FocusablePressableState) => [
          styles.pressable,
          state.pressed && styles.pressed,
          state.focused && focusRingStyle,
        ]}
      >
        {body}
      </Pressable>
    );
  }
  return body;
};

const styles = StyleSheet.create({
  pressable: {
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: theme.radius.md,
  },
  pressed: { opacity: 0.7 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: theme.spacing.md,
    paddingVertical: theme.spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: brand.surface.tileBorder,
  },
  directionCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  directionIn: { backgroundColor: brand.wash.mint },
  directionOut: { backgroundColor: brand.wash.peach },
  directionNeutral: { backgroundColor: brand.surface.tile },
  directionGlyph: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
  },
  directionInGlyph: { color: brand.green.dark },
  directionOutGlyph: { color: brand.alert.peachInk },
  directionNeutralGlyph: { color: brand.ink.muted },
  left: { flex: 1 },
  right: { alignItems: 'flex-end', flexShrink: 0 },
  type: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
  },
  meta: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    marginTop: 2,
  },
  amount: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    fontVariant: ['tabular-nums'],
  },
  amountDebit: { color: brand.alert.peachInk },
  amountCredit: { color: brand.green.dark },
  amountNeutral: { color: brand.ink.strong },
  statusPill: {
    marginTop: 4,
    borderRadius: theme.radius.pill,
    paddingVertical: 2,
    paddingHorizontal: theme.spacing.sm,
  },
  statusSuccess: { backgroundColor: brand.wash.mint },
  statusPending: { backgroundColor: brand.wash.cream },
  statusFailed: { backgroundColor: brand.wash.peach },
  statusNeutral: { backgroundColor: brand.surface.tile },
  statusText: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
  },
  statusSuccessText: { color: brand.green.dark },
  statusPendingText: { color: brand.alert.amberInk },
  statusFailedText: { color: brand.alert.peachInk },
  statusNeutralText: { color: brand.ink.muted },
  fee: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    marginTop: 2,
  },
});
