import React, { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { theme } from '../../../theme';
import { AGENT_TRANSACTION_PIN_LENGTH } from '../../../config/credential-format';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { ReviewAmountTile } from '../../../components/ReviewAmountTile';
import { Button } from '../../../components/Button';
import { Input } from '../../../components/Input';
import { toPressHandler } from '../../../utils/press-handler';
import { recordSessionExpiryRecovery } from '../../../utils/session-expiry';
import {
  agentCashToCash,
  describeCashToCashError,
  isCashToCashAuthorizationRefused,
  markCashToCashFundingUnavailable,
  recoverCashToCashFunding,
  handoffCashToCashOperation,
  setPendingTransferCode,
  type AgentCashToCashResult,
  type SafeCashToCashResult,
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
import { maskPhoneNumber } from './CashToCashRecipientScreen';

/**
 * Cash→Cash — Step 3: Confirm & Authorize (V1-AGENT-MOBILE-07 / C2C-4).
 *
 * Summary card displays only input/backend-authoritative values (beneficiary phone
 * and amount). No client-side fee/commission calculations.
 *
 * Transaction PIN is delivered in the POST body to the server and nowhere else:
 * never persisted, never logged, never in navigation params, cleared on all outcomes.
 *
 * On success:
 * - Query invalidation triggers server-authoritative balance & history refresh.
 * - transferCode is handed over ephemerally via in-memory single-use storage
 *   (NEVER in navigation params).
 * - Navigation resets to CashToCashSuccess with the safe result.
 *
 * A durable agent-scoped operation is recorded before submission. Once an outcome is
 * ambiguous, subsequent attempts perform read-only recovery and never submit a second
 * funding request. Missing evidence remains unresolved; no secrets are persisted.
 */
export const CashToCashConfirmScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'CashToCashConfirm'>>();
  const { senderPhone, beneficiaryPhone, amountMinor, idempotencyKey, resolvedBeneficiary } =
    route.params;
  const { agentId } = useAuthStore();
  const queryClient = useQueryClient();

  const [pin, setPin] = useState('');
  const [clientError, setClientError] = useState('');
  const [hasUnresolvedPrior, setHasUnresolvedPrior] = useState(false);
  const effectiveKeyRef = useRef<string>(idempotencyKey);
  const submitInFlightRef = useRef(false);

  const cashToCashMutation = useMutation<AgentCashToCashResult, unknown, void>({
    mutationFn: () =>
      agentCashToCash({
        senderPhone,
        beneficiaryPhone,
        amountMinor,
        currency: 'NGN',
        idempotencyKey: effectiveKeyRef.current,
        agentPin: pin,
      }),
    onSuccess: async (result) => {
      setPin('');
      if (agentId) await clearPendingAgentOperation(agentId, 'CASH_TO_CASH_SEND');
      // Invalidate authoritative server queries (balance + history)
      void queryClient.invalidateQueries({ queryKey: ['agent-financial-position', agentId] });
      void queryClient.invalidateQueries({ queryKey: ['agent-transactions', agentId] });
      void queryClient.invalidateQueries({ queryKey: ['agent-history', agentId] });

      // Ephemeral single-read handover for the display-once transfer code.
      // NEVER pass transferCode in navigation parameters (SEC-1 / C2C-5 / C2C-6).
      setPendingTransferCode(result.transferCode);

      // The server-issued transfer code is deliberately not carried into the success screen, so it
      // cannot be re-read or shared from a receipt. Naming it and explicitly dropping it keeps the
      // intent visible, and keeps the remaining payload exactly as the server sent it — narrowing
      // by hand would silently lose fields whenever the result shape grows.
      const { transferCode: droppedTransferCode, ...safeResult } = result;
      void droppedTransferCode;
      const safeParams: SafeCashToCashResult = safeResult;

      navigation.reset({
        index: 0,
        routes: [{ name: 'CashToCashSuccess', params: { result: safeParams, amountMinor } }],
      });
    },
    onError: async (error) => {
      // A response alone cannot establish that a previous ambiguous attempt did not commit.
      // Keep the key until authoritative recovery or reconciliation can resolve it.
      setPin('');
      // A088: if the session lapsed, leave a durable hint so the Agent is offered reconciliation
      // after signing back in. Covers the funds-commitment (send) path.
      await recordSessionExpiryRecovery(error, agentId, 'CASH_TO_CASH_SEND');
      // If the server refused authorization (fail-closed 503), record it so the entry screen stops
      // offering "Continue to Amount" — a progression the server has already refused. This is a
      // presentation flag only; the refusal itself is unchanged.
      if (isCashToCashAuthorizationRefused(error)) markCashToCashFundingUnavailable();
    },
  });

  // Shed sensitive state on unmount
  useEffect(() => () => setPin(''), []);

  /**
   * Storage-guard pre-flight (G11): if a previous send is still unresolved, say so before the
   * Agent enters a PIN. Display only — submission still runs the authoritative recovery/
   * handoff path below and never submits a second funding request.
   */
  useEffect(() => {
    let active = true;
    if (!agentId) return () => { active = false; };
    void loadPendingAgentOperation(agentId, 'CASH_TO_CASH_SEND')
      .then((existing) => { if (active && existing) setHasUnresolvedPrior(true); })
      .catch(() => { if (active) setHasUnresolvedPrior(true); });
    return () => { active = false; };
  }, [agentId]);

  const handleSubmit = async () => {
    if (!pin.trim()) {
      setClientError('Enter your transaction PIN');
      return;
    }
    if (submitInFlightRef.current) return;
    submitInFlightRef.current = true;
    setClientError('');

    const candidateParams = {
      counterpartyId: `${senderPhone}->${beneficiaryPhone}`,
      amountMinor,
      currency: 'NGN',
    };

    if (!agentId) {
      setPin('');
      setClientError('Sign in again to continue.');
      submitInFlightRef.current = false;
      return;
    }
    let submitted = false;
    try {
      const existing = await loadPendingAgentOperation(agentId, 'CASH_TO_CASH_SEND');
      if (existing) {
        setPin('');
        if (!matchesPendingAgentOperation(existing, candidateParams)) {
          setClientError(
            'A previous transfer is unresolved. Recover it before starting another transfer.',
          );
          return;
        }
        const recovery = await recoverCashToCashFunding(existing.idempotencyKey);
        const reason =
          recovery.status === 'UNKNOWN'
            ? 'UNKNOWN_OUTCOME'
            : recovery.status === 'FOUND' && recovery.lifecycleStatus === 'UNCLAIMED'
              ? 'LOST_TRANSFER_CODE'
              : 'EVIDENCE_REVIEW';
        const handoff = await handoffCashToCashOperation(existing.idempotencyKey, reason);
        if (recovery.status === 'FOUND') {
          setClientError(
            `Transfer ${recovery.transferId}: ${recovery.lifecycleStatus}. ${recovery.disposition === 'PENDING' ? 'Funds remain an outstanding obligation; this is not a refund.' : recovery.lifecycleStatus === 'UNCLAIMED' ? 'Funding is recorded, but the one-time code cannot be recovered. Recipient redemption remains unavailable until support resolves this.' : 'Contact support for receipt recovery.'} Support reference: ${handoff.id}.`,
          );
        } else {
          setClientError(
            `The previous transfer is unresolved. Do not submit a new transfer. Support reference: ${handoff.id}.`,
          );
        }
        return;
      }
      effectiveKeyRef.current = idempotencyKey;
      await savePendingAgentOperation({
        agentId,
        operationType: 'CASH_TO_CASH_SEND',
        idempotencyKey,
        ...candidateParams,
        createdAt: new Date().toISOString(),
      });
      submitted = true;
      cashToCashMutation.mutate(undefined, {
        onSettled: () => {
          submitInFlightRef.current = false;
        },
      });
      return;
    } catch {
      setPin('');
      setClientError(
        'Recovery or secure storage is unavailable. Do not submit another transfer; contact support.',
      );
    } finally {
      // mutate's in-flight guard remains set until its callback.
      if (!submitted) submitInFlightRef.current = false;
    }
  };

  const failureText = clientError
    ? clientError
    : cashToCashMutation.isError
      ? describeCashToCashError(cashToCashMutation.error)
      : '';

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        {/* The navigator hides the header back button on this route; an explicit Back keeps
            the review correctable without relying on gesture/hardware back alone. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to amount"
          hitSlop={8}
          onPress={() => navigation.goBack()}
          style={styles.backButton}
          testID="c2c-confirm-back"
        >
          <Text style={styles.backButtonText}>‹ Back</Text>
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">
          Review cash transfer
        </Text>
        <Text style={styles.reviewHelper}>
          Check the details before authorizing. Creating this transfer is not a claim — the
          beneficiary claims the cash separately, later.
        </Text>

        {hasUnresolvedPrior && (
          <View style={styles.guardNotice} testID="c2c-storage-guard-notice">
            <Text style={styles.guardNoticeText} accessibilityRole="alert">
              A previous transfer is unresolved. Authorizing here will check its recovery status
              first — it will not submit a second transfer. Do not collect cash from the sender
              until this is resolved.
            </Text>
          </View>
        )}

        <Card style={styles.summaryCard} testID="c2c-confirm-summary-card">
          <ReviewAmountTile
            label="Beneficiary gets cash"
            tone="mint"
            value={`${formatNairaFromMinor(amountMinor)} NGN`}
            testID="c2c-confirm-amount"
          />
          <SummaryRow
            label="Sender gives cash — sender phone"
            value={maskPhoneNumber(senderPhone)}
            testID="c2c-confirm-sender-phone"
            tone="cream"
          />
          <SummaryRow
            label="Beneficiary gets cash — phone"
            value={maskPhoneNumber(beneficiaryPhone)}
            testID="c2c-confirm-phone"
            tone="mint"
          />
          {resolvedBeneficiary?.phone === beneficiaryPhone && !!resolvedBeneficiary.display && (
            <SummaryRow
              label="Recipient from lookup"
              value={resolvedBeneficiary.display}
              testID="c2c-confirm-recipient-display"
              tone="mint"
            />
          )}
          <View style={styles.pricing} testID="c2c-pricing-unavailable">
            <Text style={styles.pricingHeading}>Pricing</Text>
            <Text style={styles.pricingHelp}>
              Fee, VAT and total are unavailable before authorization. Do not assume they are zero.
            </Text>
            <PricingUnavailableRow label="Fee" testID="c2c-confirm-fee" tone="cream" />
            <PricingUnavailableRow label="VAT" testID="c2c-confirm-vat" tone="cream" />
            <PricingUnavailableRow
              label="Total to collect from sender"
              testID="c2c-confirm-total"
              tone="peach"
            />
          </View>
          <Text style={styles.note} testID="c2c-settlement-method-notice">
            Directions: do not collect cash from the sender until authorization succeeds. The
            issued sender phone and 6-digit transfer number cannot be edited after sending, so
            check them against the numbers you entered. At claim, settlement can credit the
            beneficiary Customer wallet or the claiming Agent's NGN float for cash payout;
            physical cash handover is separate from that ledger settlement.
          </Text>
        </Card>

        <Card style={styles.card}>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            secureTextEntry
            autoComplete="off"
            textContentType="password"
            returnKeyType="done"
            onSubmitEditing={toPressHandler(handleSubmit)}
            accessibilityLabel={`Agent transaction PIN (${AGENT_TRANSACTION_PIN_LENGTH} digits)`}
            label={`Agent transaction PIN (${AGENT_TRANSACTION_PIN_LENGTH} digits)`}
            placeholder="••••"
            value={pin}
            maxLength={32}
            testID="c2c-pin-input"
            onChangeText={(text) => {
              setPin(text);
              setClientError('');
            }}
          />
          <Text style={styles.helper}>
            Your transaction PIN authorizes this transfer. It is sent to the server and never
            stored.
          </Text>

          {!!failureText && (
            <Text
              style={styles.errorText}
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
              testID="c2c-confirm-error"
            >
              {failureText}
            </Text>
          )}

          <Button
            loading={cashToCashMutation.isPending}
            label={cashToCashMutation.isPending ? 'Processing…' : 'Authorize & Reserve Transfer'}
            onPress={toPressHandler(handleSubmit)}
            testID="c2c-confirm-submit"
            style={styles.button}
          />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const PricingUnavailableRow: React.FC<{
  label: string;
  testID: string;
  tone: 'cream' | 'peach';
}> = ({ label, testID, tone }) => (
  <View
    style={[styles.pricingRow, tone === 'peach' ? styles.rowPeach : styles.rowCream]}
  >
    <Text style={styles.rowLabel}>{label}</Text>
    <Text style={styles.rowValue} testID={testID}>
      Unavailable
    </Text>
  </View>
);

interface SummaryRowProps {
  label: string;
  value: string;
  testID?: string;
  tone: 'cream' | 'mint';
}

const SummaryRow: React.FC<SummaryRowProps> = ({ label, value, testID, tone }) => (
  <View style={[styles.row, tone === 'mint' ? styles.rowMint : styles.rowCream]}>
    <Text style={styles.rowLabel}>{label}</Text>
    <Text style={styles.rowValue} testID={testID}>
      {value}
    </Text>
  </View>
);

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: brand.surface.page },
  container: {
    flexGrow: 1,
    padding: theme.spacing.lg,
    paddingBottom: theme.spacing.xxl,
    gap: theme.spacing.md,
  },
  backButton: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  backButtonText: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.semibold,
    color: brand.green.dark,
  },
  title: {
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  reviewHelper: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
  },
  card: {},
  guardNotice: {
    backgroundColor: brand.wash.peach,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
  },
  guardNoticeText: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
    fontWeight: theme.typography.weights.semibold,
    lineHeight: 20,
  },
  summaryCard: { gap: theme.spacing.xs },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radius.md,
    gap: theme.spacing.sm,
  },
  pricing: { gap: theme.spacing.xs, marginTop: theme.spacing.sm },
  pricingHeading: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
  },
  pricingHelp: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    lineHeight: 17,
  },
  pricingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
    borderRadius: theme.radius.md,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
  },
  rowCream: { backgroundColor: brand.wash.cream },
  rowPeach: { backgroundColor: brand.wash.peach },
  rowMint: { backgroundColor: brand.green.wash },
  rowLabel: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    flexShrink: 1,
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
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
    marginBottom: theme.spacing.sm,
  },
  button: { marginTop: theme.spacing.xs },
});
