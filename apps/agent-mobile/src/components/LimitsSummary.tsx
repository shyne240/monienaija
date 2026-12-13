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
const LIMIT_BUCKET_LABELS: Record<string, string> = {
  'CASH_TO_WALLET|OUTGOING': 'Cash→Wallet — float spend',
  'WALLET_TO_CASH|INCOMING': 'Wallet→Cash — float payout received',
  'CASH_TO_CASH|OUTGOING': 'Cash→Cash sent',
  'CASH_TO_CASH|INCOMING': 'Cash→Cash claim payout',
  'WALLET_TRANSFER|OUTGOING': 'Wallet transfer out',
  'WALLET_TRANSFER|INCOMING': 'Wallet transfer in',
  'AGENT_FUNDING|INCOMING': 'Float funding',
  'AGENT_DEFUNDING|OUTGOING': 'Float defunding',
  'EXTERNAL_BANK_TRANSFER|OUTGOING': 'Bank transfer out',
};

export const LimitsSummary: React.FC<{ products: AgentLimitProductView[] }> = ({ products }) => {
  const configured = products.filter((p) => p.configured);
  if (configured.length === 0) {
    return (
      <Text style={styles.muted} testID="account-limits-none">
        No transaction limits are configured for your agent services yet. Cash→Wallet, Wallet→Cash
        and Cash→Cash stay blocked until your institution assigns your limits — contact your
        institution's operations team.
      </Text>
    );
  }
  return <>{configured.map(renderProduct)}</>;
};

function renderProduct(product: AgentLimitProductView) {
  const label =
    LIMIT_BUCKET_LABELS[`${product.product}|${product.direction}`] ??
    `${product.product} (${product.direction})`;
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
            Max per transaction {formatNairaFromMinor(product.perTransactionMaxMinor)}
            {product.perTransactionMinMinor !== null
              ? ` · min ${formatNairaFromMinor(product.perTransactionMinMinor)}`
              : ''}
          </Text>
        )}
        {product.windows.map((window) => (
          <Text
            key={window.dimension}
            style={styles.listRowMeta}
            testID={`limit-window-${window.dimension.toLowerCase()}`}
          >
            {window.period.charAt(0) + window.period.slice(1).toLowerCase()}
            {window.kind === 'COUNT'
              ? `: ${window.remainingCount ?? '—'} of ${window.limitCount ?? '—'} transactions left`
              : `: ${window.remainingMinor === null ? '—' : formatNairaFromMinor(window.remainingMinor)} left of ${window.limitMinor === null ? '—' : formatNairaFromMinor(window.limitMinor)}`}
            {window.usedMinor !== null && window.usedMinor !== '0'
              ? ` · used ${formatNairaFromMinor(window.usedMinor)}`
              : ''}
            {' · resets '}
            {new Date(window.windowResetsAt).toLocaleString('en-NG', {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })}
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
