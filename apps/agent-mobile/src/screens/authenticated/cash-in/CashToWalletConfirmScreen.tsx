import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { theme } from '../../../theme';
import { toPressHandler } from '../../../utils/press-handler';
import {
  AGENT_TRANSACTION_PIN_LENGTH,
  LEGACY_TRANSACTION_PIN_MAX_LENGTH,
} from '../../../config/credential-format';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { ReviewAmountGlyph } from '../../../components/ReviewAmountGlyph';
import { RecipientIdentityGlyph } from '../../../components/RecipientIdentityGlyph';
import { CashInProgress } from '../../../components/CashInProgress';
import { Button } from '../../../components/Button';
import { Input } from '../../../components/Input';
import { isBearerSessionExpired401Message } from '../../../services/api-client';
import {
  mustPreservePendingOperation,
  recordSessionExpiryRecovery,
} from '../../../utils/session-expiry';
import {
  agentCashIn,
  describeApiError,
  isAmbiguousOperationOutcome,
  type AgentCashInResult,
} from '../../../services/agent-api';
import { formatNairaFromMinor } from '../../../utils/format';
import { useAuthStore } from '../../../store/auth-store';
import {
  clearPendingAgentOperation,
  loadPendingAgentOperation,
  matchesPendingAgentOperation,
  savePendingAgentOperation,
} from '../../../services/pending-operation';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Cash→Wallet — Step 3: confirm & authorize (V1-AGENT-MOBILE-04).
 *
 * The summary card shows ONLY input/backend-authoritative values (recipient
 * identity returned by the resolver + agent-entered amount). No fee/commission
 * math anywhere on the client (the backend computes none for preview, so none
 * is shown). Transaction PIN is delivered to the backend in the POST body and
 * nowhere else: never persisted, never logged, never in navigation params,
 * state-cleared on every outcome.
 *
 * After success: authoritative transaction queries are invalidated so the
 * transaction surfaces from server (history + financial position) — the
 * client never mutates balances locally.
 *
 * V1-AGENT-MOBILE-IDEMPOTENCY-PERSISTENCE-01: the Idempotency-Key minted on the Amount
 * screen is durably persisted (SecureStorage, Agent-scoped) immediately before the request
 * is sent. If the app process is killed before a response arrives and the Agent restarts the
 * flow for what they believe is the same Cash→Wallet credit, the persisted key is recognized
 * (same recipient + amount) and reused instead of a fresh key being minted — so a resumed
 * attempt safely replays against the backend's idempotency boundary rather than creating a
 * second, independent credit. On a definitive rejection (4xx) or success the pending record is
 * cleared; on an ambiguous outcome (network error / 5xx) it is deliberately left in place.
 */
export const CashToWalletConfirmScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'CashToWalletConfirm'>>();
  const { recipient, amountMinor, idempotencyKey } = route.params;
  const { agentId } = useAuthStore();
  const queryClient = useQueryClient();

  const [pin, setPin] = useState('');
  const [clientError, setClientError] = useState('');
  // The key actually sent on the wire — may be overridden from a persisted pending
  // operation inside handleSubmit before the mutation fires (see V1-AGENT-MOBILE-
  // IDEMPOTENCY-PERSISTENCE-01).
  const effectiveKeyRef = useRef<string>(idempotencyKey);
  // Synchronous same-tick double-tap guard (the isPending-disabled button only takes
  // effect on the next render); the backend's own idempotency guarantee would still
  // collapse a true race to one effect, this just avoids the redundant call.
  const submitInFlightRef = useRef(false);

  const cashInMutation = useMutation<AgentCashInResult, unknown, void>({
    mutationFn: () =>
      agentCashIn({
        recipientIdentifier: recipient.receivingNumber,
        amountMinor,
        currency: 'NGN',
        idempotencyKey: effectiveKeyRef.current,
        pin,
      }),
    onSuccess: async (result) => {
      setPin('');
      if (agentId) await clearPendingAgentOperation(agentId, 'CASH_IN');
      // Server-authoritative refresh: balance and future transaction history.
      void queryClient.invalidateQueries({ queryKey: ['agent-financial-position', agentId] });
      void queryClient.invalidateQueries({ queryKey: ['agent-transactions', agentId] });
      void queryClient.invalidateQueries({ queryKey: ['agent-history', agentId] });
      navigation.reset({
        index: 0,
        routes: [{ name: 'CashToWalletSuccess', params: { result, amountMinor } }],
      });
    },
    onError: async (err) => {
      setPin('');
      // A088: if the session lapsed, leave a durable hint so the Agent is offered reconciliation
      // after signing back in, rather than being silently dropped on Home.
      await recordSessionExpiryRecovery(err, agentId, 'CASH_IN');
      if (agentId && !mustPreservePendingOperation(err, isAmbiguousOperationOutcome)) {
        // Definitive business rejection: nothing was committed, safe to retire the record.
        await clearPendingAgentOperation(agentId, 'CASH_IN');
      }
      // Ambiguous outcome (may have committed) and session expiry (never evaluated) both leave
      // the pending record saved before the request was sent, so a later retry — this session,
      // after reauthentication, or after a restart — reuses the same idempotency key.
    },
  });

  // Safety: if the screen unmounts for any reason, shed sensitive state.
  useEffect(() => () => setPin(''), []);

  const handleSubmit = async () => {
    if (!pin.trim()) {
      setClientError('Enter your transaction PIN');
      return;
    }
    if (submitInFlightRef.current) return;
    submitInFlightRef.current = true;
    setClientError('');

    const candidateParams = {
      counterpartyId: recipient.receivingNumber,
      amountMinor,
      currency: 'NGN',
    };

    // If a still-pending, same-Agent, same-logical-operation intent already exists (the
    // previous attempt for this exact recipient+amount ended ambiguously), reuse its
    // Idempotency-Key instead of the freshly-minted one.
    let effectiveKey = idempotencyKey;
    if (agentId) {
      const existing = await loadPendingAgentOperation(agentId, 'CASH_IN');
      if (existing && matchesPendingAgentOperation(existing, candidateParams)) {
        effectiveKey = existing.idempotencyKey;
      }
    }
    effectiveKeyRef.current = effectiveKey;

    // Persisted BEFORE the network call so an app kill immediately after send is covered.
    if (agentId) {
      await savePendingAgentOperation({
        agentId,
        operationType: 'CASH_IN',
        idempotencyKey: effectiveKey,
        ...candidateParams,
        createdAt: new Date().toISOString(),
      });
    }

    cashInMutation.mutate(undefined, {
      onSettled: () => {
        submitInFlightRef.current = false;
      },
    });
  };

  const failureText = clientError
    ? clientError
    : cashInMutation.isError
      ? describeCashInError(cashInMutation.error)
      : '';

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.container}>
        <CashInProgress step="review" />
        <Text style={styles.title}>Review cash-in</Text>
        <Text style={styles.reviewHelper}>Check the details before authorizing.</Text>

        <Card style={styles.card} testID="confirm-summary-card">
          <View style={styles.identityRow}>
            <RecipientIdentityGlyph />
            <View style={styles.identityContent}>
              <SummaryRow
                label="You credit wallet of"
                value={recipient.display}
                testID="confirm-recipient"
              />
              <SummaryRow
                label="Receiving number"
                value={recipient.receivingNumber}
                testID="confirm-number"
              />
            </View>
          </View>
          <SummaryRow
            label="Amount"
            highlighted
            value={`${formatNairaFromMinor(amountMinor)} NGN`}
            testID="confirm-amount"
          />
          <Text style={styles.note}>
            The server settles this against your Agent float. No fee preview is provided by the
            server for this flow, so none is shown.
          </Text>
        </Card>

        <Card style={styles.card}>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            secureTextEntry
            label={`Agent transaction PIN (${AGENT_TRANSACTION_PIN_LENGTH} digits)`}
            placeholder="••••"
            value={pin}
            maxLength={LEGACY_TRANSACTION_PIN_MAX_LENGTH}
            testID="pin-input"
            onChangeText={(text) => {
              setPin(text);
              setClientError('');
            }}
          />
          <Text style={styles.helper}>
            Your 4-digit transaction PIN authorizes this credit. It is separate from your sign-in
            passcode, is sent to the server and is never stored on this device.
          </Text>

          {!!failureText && (
            <Text style={styles.errorText} testID="confirm-error">
              {failureText}
            </Text>
          )}

          {/* A088: expiry is handled centrally — the session purge returns the operator to Sign
              In before this banner could ever render. See session-expiry.ts. */}
          <Button
            loading={cashInMutation.isPending}
            label={cashInMutation.isPending ? 'Processing…' : 'Credit wallet'}
            onPress={toPressHandler(handleSubmit)}
            testID="confirm-submit"
            style={styles.button}
          />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

interface SummaryRowProps {
  label: string;
  value: string;
  testID?: string;
  highlighted?: boolean;
}

const SummaryRow: React.FC<SummaryRowProps> = ({ label, value, testID, highlighted }) => (
  <View style={[styles.row, highlighted && styles.highlightedRow]}>
    {highlighted && <ReviewAmountGlyph />}
    <Text style={[styles.rowLabel, highlighted && styles.highlightedLabel]}>{label}</Text>
    <Text style={styles.rowValue} testID={testID}>
      {value}
    </Text>
  </View>
);

/**
 * Cash→Wallet-specific error presentation. The backend answers 401 for
 * PIN failures (NOT session expiry) and 403 for authorization/capability
 * failures — both translated to agent-facing meaning without raw reasons.
 */
function describeCashInError(error: unknown): string {
  if (error instanceof Error && error.name === 'ApiError') {
    const status = (error as Error & { status?: number }).status;
    if (status === 401) {
      if (isBearerSessionExpired401Message(error.message)) {
        return 'Your session has expired. Please log in again.';
      }
      if (/locked/i.test(error.message)) return 'Your transaction PIN is locked. Contact support.';
      if (/PIN_NOT_FOUND/i.test(error.message)) {
        return 'No transaction PIN is set for your account. Set your Transaction PIN in Account settings first.';
      }
      return 'Incorrect transaction PIN. Try again.';
    }
    if (status === 403) {
      return 'You are not permitted to perform Cash→Wallet for this account.';
    }
  }
  // Safe 4xx messages (validation, recipient, limit surfaces) pass through;
  // 5xx/network are sanitized by the shared mapper.
  return describeApiError(error);
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: brand.surface.page },
  container: {
    flexGrow: 1,
    padding: theme.spacing.xl,
    paddingBottom: theme.spacing.xxl,
    gap: theme.spacing.md,
  },
  title: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  reviewHelper: { fontSize: theme.typography.sizes.sm, color: brand.ink.muted, lineHeight: 20 },
  card: {},
  identityRow: { flexDirection: 'row', alignItems: 'stretch', marginBottom: theme.spacing.md },
  identityContent: { flex: 1, minWidth: 0 },
  highlightedRow: {
    backgroundColor: brand.green.wash,
    borderRadius: theme.radius.md,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.md,
    marginTop: theme.spacing.xs,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: theme.spacing.xs,
  },
  highlightedLabel: {
    flex: 1,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
  },
  rowLabel: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
  },
  rowValue: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.body,
    flexShrink: 1,
    textAlign: 'right',
  },
  note: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    lineHeight: 17,
    marginTop: theme.spacing.sm,
  },
  helper: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    lineHeight: 17,
    marginBottom: theme.spacing.sm,
  },
  expiredBanner: {
    backgroundColor: brand.alert.amberWash,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
    marginTop: theme.spacing.sm,
  },
  expiredTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: brand.alert.amberInk,
  },
  expiredBody: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
    lineHeight: 20,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
    marginBottom: theme.spacing.sm,
  },
  button: { marginTop: theme.spacing.xs },
});
