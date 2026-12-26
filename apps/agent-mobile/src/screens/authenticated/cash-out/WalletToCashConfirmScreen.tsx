import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { theme } from '../../../theme';
import { AGENT_TRANSACTION_PIN_LENGTH } from '../../../config/credential-format';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { CashInProgress } from '../../../components/CashInProgress';
import { Notice, PersonCard, Rows } from '../../../components/Kit';
import { Button } from '../../../components/Button';
import { Input } from '../../../components/Input';
import { MfaChallengeCard } from '../../../components/MfaChallengeCard';
import { toPressHandler } from '../../../utils/press-handler';
import {
  agentCashOut,
  recoverAgentCashOut,
  cancelPendingAgentCashOut,
  requestAgentMfaChallenge,
  getCashOutReplacementStatus,
  handoffCashOutReconciliation,
  describeCashOutError,
  isAmbiguousOperationOutcome,
  type AgentCashOutResult,
  type AgentMfaChallenge,
} from '../../../services/agent-api';
import { isChallengeExpired } from '../../../services/mfa-challenge';
import { formatNairaFromMinor } from '../../../utils/format';
import {
  mustPreservePendingOperation,
  recordSessionExpiryRecovery,
} from '../../../utils/session-expiry';
import { useAuthStore } from '../../../store/auth-store';
import {
  clearPendingAgentOperation,
  loadPendingAgentOperation,
  matchesPendingAgentOperation,
  savePendingAgentOperation,
  type PendingAgentOperation,
} from '../../../services/pending-operation';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Wallet→Cash Method 1 — Step 3: Confirm & Authorize (V1-AGENT-MOBILE-08).
 *
 * Multi-party authorization:
 * 1. Customer OTP issued via backend challenge (POST /agents/me/mfa-challenges).
 * 2. Customer’s PIN entered on the device.
 * 3. Agent transaction PIN entered on the device.
 *
 * All credentials are sent directly in the POST body to /agents/cash-out.
 * Credentials are NEVER persisted, NEVER logged, NEVER put in navigation params,
 * and always wiped on success, error, or screen unmount.
 *
 * A pending operation is persisted before submission without credentials. Ambiguous
 * outcomes require read-only recovery before another authorization can be attempted.
 */
export const WalletToCashConfirmScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'WalletToCashConfirm'>>();
  const { customer, amountMinor, idempotencyKey } = route.params;
  const { agentId } = useAuthStore();
  const queryClient = useQueryClient();

  const [challenge, setChallenge] = useState<AgentMfaChallenge | null>(null);
  const [mfaInvalidatedRevision, setMfaInvalidatedRevision] = useState(0);
  const [otp, setOtp] = useState('');
  const [customerPin, setCustomerPin] = useState('');
  const [agentPin, setAgentPin] = useState('');
  const [clientError, setClientError] = useState('');
  const effectiveKeyRef = useRef<string>(idempotencyKey);
  const [operationKey, setOperationKey] = useState<string | null>(null);
  const [recoveryPending, setRecoveryPending] = useState(false);
  const [recoveryError, setRecoveryError] = useState('');
  const [pendingMismatch, setPendingMismatch] = useState(false);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [pending, setPending] = useState<PendingAgentOperation | null>(null);
  const [replacementChallenge, setReplacementChallenge] = useState(false);
  const [handoffMessage, setHandoffMessage] = useState('');

  useEffect(() => {
    let active = true;
    const load = async () => {
      const pending = agentId ? await loadPendingAgentOperation(agentId, 'CASH_OUT') : null;
      const params = { counterpartyId: customer.customerId, amountMinor, currency: 'NGN' };
      const key =
        pending && matchesPendingAgentOperation(pending, params)
          ? pending.idempotencyKey
          : idempotencyKey;
      if (active) {
        setPending(pending);
        setPendingKey(pending?.idempotencyKey ?? null);
        effectiveKeyRef.current = key;
        setOperationKey(key);
        setRecoveryPending(!!pending && matchesPendingAgentOperation(pending, params));
        setPendingMismatch(!!pending && !matchesPendingAgentOperation(pending, params));
      }
    };
    void load().catch(() => {
      if (active)
        setRecoveryError('This phone cannot start a cash-out safely. Contact support.');
    });
    return () => {
      active = false;
    };
  }, [agentId, customer.customerId, amountMinor, idempotencyKey]);
  const submitInFlightRef = useRef(false);

  const recoverReceipt = async () => {
    if (!agentId || !operationKey) return;
    setRecoveryError('');
    try {
      const result = await recoverAgentCashOut(operationKey);
      if (
        result.agentId !== agentId ||
        result.customerId !== customer.customerId ||
        result.amountMinor !== amountMinor ||
        result.currency !== 'NGN' ||
        result.idempotencyKey !== operationKey
      )
        throw new Error('Receipt does not match this transaction');
      await clearPendingAgentOperation(agentId, 'CASH_OUT');
      void queryClient.invalidateQueries({ queryKey: ['agent-financial-position', agentId] });
      void queryClient.invalidateQueries({ queryKey: ['agent-transactions', agentId] });
      void queryClient.invalidateQueries({ queryKey: ['agent-history', agentId] });
      navigation.reset({
        index: 0,
        routes: [
          {
            name: 'WalletToCashSuccess',
            params: {
              result,
              amountMinor,
              customerDisplay: customer.display,
              customerReceivingNumber: customer.receivingNumber,
            },
          },
        ],
      });
    } catch {
      setRecoveryError(
        'Receipt is not available yet. Retry recovery or contact support; do not submit a new cash-out.',
      );
    }
  };

  const cancelUncompleted = async () => {
    if (!agentId || !pendingKey || resolving) return;
    setResolving(true);
    setRecoveryError('');
    try {
      const outcome = await cancelPendingAgentCashOut(pendingKey);
      if (outcome.status !== 'CANCELLED') throw new Error('Unresolved');
      await clearPendingAgentOperation(agentId, 'CASH_OUT');
      navigation.reset({ index: 0, routes: [{ name: 'WalletToCash' }] });
    } catch {
      setRecoveryError(
        'Unable to cancel. If completed, recover the receipt; otherwise contact support for reconciliation.',
      );
    } finally {
      setResolving(false);
    }
  };

  const handoff = async () => {
    if (!pendingKey || resolving) return;
    setResolving(true);
    setHandoffMessage('');
    try {
      const reason = pending?.replacement ? 'REPLACEMENT_UNKNOWN' : 'UNKNOWN_OUTCOME';
      const first = await handoffCashOutReconciliation(pendingKey, reason);
      if (pending?.replacement)
        await handoffCashOutReconciliation(pending.replacement.idempotencyKey, reason);
      setHandoffMessage(`Sent to MonieNaija support to check. Do not start it again.`);
    } catch {
      setHandoffMessage(
        'We could not send this to support. Try again.',
      );
    } finally {
      setResolving(false);
    }
  };

  const checkReplacement = async () => {
    if (!agentId || !pending?.replacement || resolving) return;
    setResolving(true);
    setRecoveryError('');
    try {
      const result = await getCashOutReplacementStatus(
        pending.idempotencyKey,
        pending.replacement.idempotencyKey,
      );
      if (
        result.status !== 'REPLACED' ||
        result.customerId !== pending.replacement.counterpartyId ||
        result.amountMinor !== pending.replacement.amountMinor ||
        result.currency !== pending.replacement.currency
      )
        throw new Error('Unknown replacement');
      const replacement = {
        ...pending.replacement,
        agentId,
        operationType: 'CASH_OUT' as const,
        createdAt: new Date().toISOString(),
      };
      await savePendingAgentOperation(replacement);
      setPending(replacement);
      setPendingKey(replacement.idempotencyKey);
      const matches = matchesPendingAgentOperation(replacement, {
        counterpartyId: customer.customerId,
        amountMinor,
        currency: 'NGN',
      });
      effectiveKeyRef.current = matches ? replacement.idempotencyKey : idempotencyKey;
      setOperationKey(effectiveKeyRef.current);
      setPendingMismatch(!matches);
      setRecoveryPending(matches);
    } catch {
      setRecoveryError(
        'Replacement not confirmed. Retry later or contact support; do not submit another cash-out.',
      );
    } finally {
      setResolving(false);
    }
  };

  const replacePending = async () => {
    if (
      !agentId ||
      !pending ||
      pending.replacement ||
      resolving ||
      pending.counterpartyId !== customer.customerId ||
      pending.amountMinor === amountMinor ||
      pending.currency !== 'NGN' ||
      idempotencyKey === pending.idempotencyKey
    )
      return;
    setResolving(true);
    setRecoveryError('');
    const replacement = {
      idempotencyKey,
      counterpartyId: customer.customerId,
      amountMinor,
      currency: 'NGN',
    };
    try {
      // Persist both locators before the network request; never overwrite the original
      // identity on an ambiguous response or a process kill.
      const inFlight = { ...pending, replacement };
      await savePendingAgentOperation(inFlight);
      setPending(inFlight);
      const issued = await requestAgentMfaChallenge(
        customer.customerId,
        'WALLET_TO_CASH',
        undefined,
        {
          amountMinor,
          currency: 'NGN',
          operationKey: idempotencyKey,
          supersedesOperationKey: pending.idempotencyKey,
        },
      );
      await savePendingAgentOperation({
        agentId,
        operationType: 'CASH_OUT',
        ...replacement,
        createdAt: new Date().toISOString(),
      });
      setPending(null);
      setPendingKey(null);
      setPendingMismatch(false);
      setRecoveryPending(false);
      effectiveKeyRef.current = idempotencyKey;
      setOperationKey(idempotencyKey);
      setChallenge(issued);
      setReplacementChallenge(true);
    } catch {
      setRecoveryError(
        'Replacement outcome is uncertain. Do not retry or submit; contact support with both operation references.',
      );
    } finally {
      setResolving(false);
    }
  };

  const cashOutMutation = useMutation<AgentCashOutResult, unknown, void>({
    mutationFn: () => {
      if (!challenge) {
        throw new Error('Customer verification challenge missing');
      }
      return agentCashOut({
        customerId: customer.customerId,
        customerPin,
        mfaChallengeId: challenge.challengeId,
        otp: otp.trim(),
        amountMinor,
        currency: 'NGN',
        idempotencyKey: effectiveKeyRef.current,
        agentPin,
      });
    },
    onSuccess: async (result) => {
      setCustomerPin('');
      setAgentPin('');
      setOtp('');
      if (agentId) await clearPendingAgentOperation(agentId, 'CASH_OUT');
      // Server-authoritative query invalidation
      void queryClient.invalidateQueries({ queryKey: ['agent-financial-position', agentId] });
      void queryClient.invalidateQueries({ queryKey: ['agent-transactions', agentId] });
      void queryClient.invalidateQueries({ queryKey: ['agent-history', agentId] });
      navigation.reset({
        index: 0,
        routes: [
          {
            name: 'WalletToCashSuccess',
            params: {
              result,
              amountMinor,
              customerDisplay: customer.display,
              customerReceivingNumber: customer.receivingNumber,
            },
          },
        ],
      });
    },
    onError: async (err) => {
      setCustomerPin('');
      setAgentPin('');
      setOtp('');
      if (isOtpChallengeInvalidatedError(err)) {
        setChallenge(null);
        setMfaInvalidatedRevision((rev) => rev + 1);
      }
      await recordSessionExpiryRecovery(err, agentId, 'CASH_OUT');
      if (mustPreservePendingOperation(err, isAmbiguousOperationOutcome)) {
        setPendingKey(effectiveKeyRef.current);
        setRecoveryPending(true);
      } else if (agentId) {
        await clearPendingAgentOperation(agentId, 'CASH_OUT');
      }
      // A088: expiry blocks authorization; the key above is preserved for reconciliation.
    },
  });

  // Safety: shed sensitive credentials when screen unmounts.
  useEffect(
    () => () => {
      setCustomerPin('');
      setAgentPin('');
      setOtp('');
    },
    [],
  );

  const handleSubmit = async () => {
    if (recoveryPending || pendingMismatch) {
      setClientError('Recover the previous receipt before submitting another cash-out.');
      return;
    }
    if (!challenge) {
      setClientError('Send the customer approval code first');
      return;
    }
    if (isChallengeExpired(challenge)) {
      setClientError('Customer’s code has expired. Send a new code.');
      return;
    }
    if (!otp.trim()) {
      setClientError('Enter the customer approval code');
      return;
    }
    if (!customerPin.trim()) {
      setClientError('Ask the customer to enter their PIN');
      return;
    }
    if (!agentPin.trim()) {
      setClientError('Enter your PIN');
      return;
    }
    if (submitInFlightRef.current) return;
    submitInFlightRef.current = true;
    setClientError('');

    const candidateParams = {
      counterpartyId: customer.customerId,
      amountMinor,
      currency: 'NGN',
    };

    const effectiveKey = effectiveKeyRef.current;

    if (!agentId) {
      submitInFlightRef.current = false;
      setClientError('Sign in again');
      return;
    }
    try {
      if (agentId) {
        await savePendingAgentOperation({
          agentId,
          operationType: 'CASH_OUT',
          idempotencyKey: effectiveKey,
          ...candidateParams,
          createdAt: new Date().toISOString(),
        });
      }
    } catch {
      submitInFlightRef.current = false;
      setClientError(
        'This phone could not start the cash-out safely. Nothing was sent. Contact support.',
      );
      return;
    }

    cashOutMutation.mutate(undefined, {
      onSettled: () => {
        submitInFlightRef.current = false;
      },
    });
  };

  const failureText = clientError
    ? clientError
    : cashOutMutation.isError
      ? describeCashOutError(cashOutMutation.error)
      : '';

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <CashInProgress step="review" />
        <Text style={styles.title}>Review cash-out</Text>

        <View style={styles.block} testID="w2c-confirm-summary-card">
          <PersonCard name={customer.display} nameTestID="w2c-confirm-customer">
            <Text style={styles.helper} testID="w2c-confirm-number">
              {customer.receivingNumber}
            </Text>
          </PersonCard>
          <Rows
            rows={[
              {
                label: 'Leaves the customer’s wallet',
                value: formatNairaFromMinor(amountMinor),
                testID: 'w2c-confirm-amount',
              },
              { label: 'Added to your float', value: formatNairaFromMinor(amountMinor) },
            ]}
          />
          <Notice tone="cream" icon="shield" title="Do not give cash yet" testID="w2c-wait-warning">
            The customer must approve before you give any cash.
          </Notice>
        </View>

        {!!recoveryError && !recoveryPending && !pendingMismatch && (
          <View style={styles.storageBanner}>
            <Text
              style={styles.storageText}
              testID="w2c-storage-error"
              accessibilityLiveRegion="polite"
              accessibilityRole="alert"
            >
              {recoveryError} Do not give any cash.
            </Text>
          </View>
        )}
        {pendingMismatch && (
          <Card testID="w2c-pending-mismatch">
            <Text>
              Your last cash-out
              {pending
                ? ` of ${
                    pending.currency === 'NGN'
                      ? `${formatNairaFromMinor(pending.amountMinor)}`
                      : `${pending.amountMinor} minor units ${pending.currency}`
                  }`
                : ''}{' '}
              is not finished. Check or cancel it first. Do not give any cash for it.
            </Text>
            {pending &&
              !pending.replacement &&
              pending.counterpartyId === customer.customerId &&
              pending.amountMinor !== amountMinor && (
                <>
                  <Text>
                    This cancels the old one if it did not go through. The customer must approve
                    again.
                  </Text>
                  <Button
                    label="Cancel it and start this one"
                    testID="w2c-replace"
                    disabled={resolving}
                    onPress={() => {
                      void replacePending();
                    }}
                  />
                </>
              )}
          </Card>
        )}
        {pending?.replacement && (
          <Card testID="w2c-replacement-uncertain">
            <Text>
              We do not know yet which cash-out went through. Check before you give any cash.
            </Text>
            <Button
              label="Check now"
              testID="w2c-check-replacement"
              disabled={resolving}
              onPress={() => {
                void checkReplacement();
              }}
            />
          </Card>
        )}
        {(recoveryPending || pendingMismatch) && (
          <Card testID="w2c-resolution-card">
            <Text>Cancel only if you have not given the customer any cash.</Text>
            <Button
              label="Cancel it"
              disabled={resolving || !!pending?.replacement}
              onPress={() => {
                void cancelUncompleted();
              }}
              testID="w2c-cancel-pending"
            />
            <Button
              label="Ask support to check"
              testID="w2c-handoff"
              disabled={resolving}
              onPress={() => {
                void handoff();
              }}
            />
            {handoffMessage ? <Text testID="w2c-handoff-message">{handoffMessage}</Text> : null}
            <Button
              label="Contact support"
              onPress={() =>
                navigation.navigate('CreateSupportTicket', {
                  prefillCategory: 'CASH_OUT',
                  prefillDescription: `Please check cash-out ${pendingKey ?? ''}${pending?.replacement ? `; replacement ${pending.replacement.idempotencyKey}` : ''}.`,
                })
              }
              testID="w2c-support"
            />
            {pendingMismatch && recoveryError ? <Text>{recoveryError}</Text> : null}
          </Card>
        )}
        {/* Step 3A: Customer OTP Challenge */}
        {recoveryPending && (
          <Card testID="w2c-recovery-card">
            <Text>Check your last cash-out before you start another.</Text>
            <Button
              label="Check it now"
              onPress={() => {
                void recoverReceipt();
              }}
              testID="w2c-recover-button"
            />
            {recoveryError ? <Text testID="w2c-recovery-error">{recoveryError}</Text> : null}
          </Card>
        )}
        {replacementChallenge ? (
          <Text testID="w2c-replacement-ready">
            A new code was sent to the customer. Enter it below.
          </Text>
        ) : (
          <MfaChallengeCard
            customerId={customer.customerId}
            purpose="WALLET_TO_CASH"
            cashOutContext={
              operationKey
                ? { amountMinor: String(amountMinor), currency: 'NGN', operationKey }
                : undefined
            }
            invalidatedRevision={mfaInvalidatedRevision}
            disabled={
              cashOutMutation.isPending || !operationKey || recoveryPending || pendingMismatch
            }
            onChallengeReady={(issued) => {
              setChallenge(issued);
              setClientError('');
            }}
            onChallengeInvalidated={() => {
              setChallenge(null);
              setOtp('');
            }}
            testID="w2c-mfa-card"
          />
        )}

        {/* Step 3B: Credentials & PIN Authorization */}
        <View>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            icon="shield"
            label="Customer’s code"
            accessibilityLabel="Customer’s code"
            accessibilityHint="The code we sent to the customer’s phone"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            returnKeyType="next"
            placeholder="Enter code"
            value={otp}
            maxLength={10}
            testID="w2c-otp-input"
            onChangeText={(text) => {
              setOtp(text.replace(/\D/g, ''));
              setClientError('');
            }}
          />
          <Text style={styles.helper}>The code we sent to the customer’s phone.</Text>

          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            icon="lock"
            secureTextEntry
            label="Customer’s PIN"
            accessibilityLabel="Customer’s PIN"
            accessibilityHint="The customer types their own PIN here"
            returnKeyType="next"
            placeholder="••••"
            value={customerPin}
            maxLength={32}
            testID="w2c-customer-pin-input"
            onChangeText={(text) => {
              setCustomerPin(text.replace(/\D/g, ''));
              setClientError('');
            }}
          />
          <Text style={styles.helper}>Let the customer type this themselves.</Text>

          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            icon="lock"
            secureTextEntry
            label={`Your PIN (${AGENT_TRANSACTION_PIN_LENGTH} digits)`}
            accessibilityLabel={`Agent transaction PIN, ${AGENT_TRANSACTION_PIN_LENGTH} digits`}
            accessibilityHint="Confirms this cash-out"
            returnKeyType="done"
            onSubmitEditing={() => void handleSubmit()}
            placeholder="••••"
            value={agentPin}
            maxLength={32}
            testID="w2c-agent-pin-input"
            onChangeText={(text) => {
              setAgentPin(text.replace(/\D/g, ''));
              setClientError('');
            }}
          />

          {!!failureText && (
            <Notice tone="peach" title="Not done yet">
              <Text
                style={styles.errorText}
                testID="w2c-confirm-error"
                accessibilityLiveRegion="polite"
                accessibilityRole="alert"
              >
                {failureText}
              </Text>
            </Notice>
          )}
        </View>
        <Button
          size="large"
          loading={cashOutMutation.isPending}
          disabled={
            cashOutMutation.isPending || !operationKey || recoveryPending || pendingMismatch
          }
          label={cashOutMutation.isPending ? 'Processing…' : 'Confirm cash-out'}
          onPress={toPressHandler(handleSubmit)}
          testID="w2c-confirm-submit"
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

function isOtpChallengeInvalidatedError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.name === 'ApiError' &&
    (error as Error & { status?: number }).status === 400 &&
    /OTP already used|OTP expired|Invalid OTP challenge/i.test(error.message)
  );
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
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  storageBanner: {
    backgroundColor: brand.wash.peach,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
  },
  storageText: {
    color: brand.ink.strong,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    lineHeight: 20,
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
  block: { gap: theme.spacing.md },
});
