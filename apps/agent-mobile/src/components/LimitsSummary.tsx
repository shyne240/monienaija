import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { theme } from '../theme';
import type { AgentLimitProductView } from '../services/agent-api';
import { formatNairaFromMinor } from '../utils/format';

const { brand } = theme;

/**
 * Backend-authoritative limits view, extracted from AccountScreen so the approved A082 "Services &
 * limits" sub-screen and the Account page render limits from ONE implementation.
 *
 * Extraction only — no presentation change, no new computation. `formatNairaFromMinor` renders
 * server-provided minor units; this component never derives, defaults or illustrates a limit. That
 * constraint comes from the A082 frame itself ("Never substitute illustrative limits for configured
 * values"), and it is why the not-configured branch is a sentence rather than a zero.
 */
const PERIOD_WORDS: Record<string, string> = {
  DAILY: 'Today',
  WEEKLY: 'This week',
  MONTHLY: 'This month',
  YEARLY: 'This year',
};
const LIMIT_BUCKET_LABELS: Record<string, string> = {
  'CASH_TO_WALLET|OUTGOING': 'Cash-in',
  'WALLET_TO_CASH|INCOMING': 'Cash-out',
  'CASH_TO_CASH|OUTGOING': 'Send cash',
  'CASH_TO_CASH|INCOMING': 'Claim cash',
  'WALLET_TRANSFER|OUTGOING': 'Send money',
  'WALLET_TRANSFER|INCOMING': 'Receive money',
  'AGENT_FUNDING|INCOMING': 'Add float',
  'AGENT_DEFUNDING|OUTGOING': 'Float returned',
  'EXTERNAL_BANK_TRANSFER|OUTGOING': 'Transfer to bank',
};

export const LimitsSummary: React.FC<{ products: AgentLimitProductView[] }> = ({ products }) => {
  const configured = products.filter((p) => p.configured);
  if (configured.length === 0) {
    return (
      <Text style={styles.muted} testID="account-limits-none">
        Your limits are not set yet, so you cannot start a transaction. Contact MonieNaija support.
      </Text>
    );
  }
  return <>{configured.map(renderProduct)}</>;
};

function renderProduct(product: AgentLimitProductView) {
  const label = LIMIT_BUCKET_LABELS[`${product.product}|${product.direction}`] ?? 'Other service';
  return (
    <View
      key={`${product.product}-${product.direction}`}
      style={styles.listRow}
      testID={`limit-bucket-${product.product.toLowerCase()}-${product.direction.toLowerCase()}`}
    >
      <View style={styles.listRowText}>
        <Text style={styles.listRowTitle}>{label}</Text>
        {product.perTransactionMaxMinor !== null && (
          <Text style={styles.listRowMeta}>
            Up to {formatNairaFromMinor(product.perTransactionMaxMinor)} at a time
            {product.perTransactionMinMinor !== null
              ? `, from ${formatNairaFromMinor(product.perTransactionMinMinor)}`
              : ''}
          </Text>
        )}
        {product.windows.map((window) => (
          <Text
            key={window.dimension}
            style={styles.listRowMeta}
            testID={`limit-window-${window.dimension.toLowerCase()}`}
          >
            {PERIOD_WORDS[window.period] ?? 'In all'}
            {window.kind === 'COUNT'
              ? `: ${window.remainingCount ?? '—'} of ${window.limitCount ?? '—'} transactions left`
              : `: ${window.remainingMinor === null ? '—' : formatNairaFromMinor(window.remainingMinor)} left of ${window.limitMinor === null ? '—' : formatNairaFromMinor(window.limitMinor)}`}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  muted: { color: brand.ink.muted, fontSize: 13, lineHeight: 19 },
  listRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: brand.border.base,
  },
  listRowText: { flex: 1, gap: 2 },
  listRowTitle: { color: brand.ink.body, fontSize: 14, fontWeight: '600' },
  listRowMeta: { color: brand.ink.muted, fontSize: 12, lineHeight: 17 },
});
