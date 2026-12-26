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
import { Notice, Rows } from '../../../components/Kit';
import { CashInProgress } from '../../../components/CashInProgress';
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
      // offering "Continue" — a progression the server has already refused. This is a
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
    if (!agentId)
      return () => {
        active = false;
      };
    void loadPendingAgentOperation(agentId, 'CASH_TO_CASH_SEND')
      .then((existing) => {
        if (active && existing) setHasUnresolvedPrior(true);
      })
      .catch(() => {
        if (active) setHasUnresolvedPrior(true);
      });
    return () => {
      active = false;
    };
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
        'This phone could not start the transfer safely. Do not try again. Contact support.',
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
        <CashInProgress step="review" />
        <Text style={styles.title} accessibilityRole="header">
          Review cash transfer
        </Text>

        {hasUnresolvedPrior && (
          <Notice tone="peach" title="Last transfer not finished" testID="c2c-storage-guard-notice">
            <Text style={styles.errorText} accessibilityRole="alert">
              Your last transfer is not finished. Confirming here checks that one first. It does not
              send twice. Do not take cash until it is clear.
            </Text>
          </Notice>
        )}

        <Rows
          testID="c2c-confirm-summary-card"
          rows={[
            {
              label: 'Sender',
              value: maskPhoneNumber(senderPhone),
              testID: 'c2c-confirm-sender-phone',
            },
            {
              label: 'Receiver’s phone',
              value: maskPhoneNumber(beneficiaryPhone),
              testID: 'c2c-confirm-phone',
            },
            resolvedBeneficiary?.phone === beneficiaryPhone &&
              !!resolvedBeneficiary.display && {
                label: 'Receiver',
                value: resolvedBeneficiary.display,
                testID: 'c2c-confirm-recipient-display',
              },
            {
              label: 'Receiver gets',
              value: formatNairaFromMinor(amountMinor),
              testID: 'c2c-confirm-amount',
            },
            { label: 'Fee', value: 'Shown after you confirm', testID: 'c2c-confirm-fee' },
            { label: 'VAT', value: 'Shown after you confirm', testID: 'c2c-confirm-vat' },
            {
              label: 'Total to collect',
              value: 'Shown after you confirm',
              testID: 'c2c-confirm-total',
            },
          ]}
        />
        <Notice
          tone="cream"
          icon="shield"
          title="Do not take the cash yet"
          testID="c2c-settlement-method-notice"
        >
          Take the cash only after this app says the transfer is ready. The phone numbers cannot be
          changed later.
        </Notice>

        <View>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            icon="lock"
            secureTextEntry
            autoComplete="off"
            textContentType="password"
            returnKeyType="done"
            onSubmitEditing={toPressHandler(handleSubmit)}
            accessibilityLabel={`Agent transaction PIN (${AGENT_TRANSACTION_PIN_LENGTH} digits)`}
            label={`Your PIN (${AGENT_TRANSACTION_PIN_LENGTH} digits)`}
            placeholder="••••"
            value={pin}
            maxLength={32}
            testID="c2c-pin-input"
            onChangeText={(text) => {
              setPin(text);
              setClientError('');
            }}
          />
          <Text style={styles.helper}>This is your 4-digit PIN, not your sign-in passcode.</Text>

          {!!failureText && (
            <Notice tone="peach" title="Not done yet">
              <Text
                style={styles.errorText}
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
                testID="c2c-confirm-error"
              >
                {failureText}
              </Text>
            </Notice>
          )}
        </View>

        <View style={styles.spacer} />
        <Button
          size="large"
          loading={cashToCashMutation.isPending}
          label={cashToCashMutation.isPending ? 'Processing…' : 'Confirm transfer'}
          onPress={toPressHandler(handleSubmit)}
          testID="c2c-confirm-submit"
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: brand.surface.page },
  container: {
    flexGrow: 1,
    padding: theme.spacing.lg,
    paddingBottom: theme.spacing.xxl,
    gap: theme.spacing.md,
  },
  title: {
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  helper: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    lineHeight: 17,
    marginBottom: theme.spacing.sm,
  },
  errorText: {
    marginTop: 3,
    fontSize: theme.typography.sizes.sm,
    lineHeight: 19,
    color: brand.ink.body,
  },
  spacer: { flex: 1, minHeight: theme.spacing.md },
});
