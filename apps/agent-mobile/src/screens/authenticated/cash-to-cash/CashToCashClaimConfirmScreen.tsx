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
import {
  AGENT_TRANSACTION_PIN_LENGTH,
  isAcceptableTransactionPinEntry,
} from '../../../config/credential-format';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { Notice, PersonCard, Rows } from '../../../components/Kit';
import { Button } from '../../../components/Button';
import { Input } from '../../../components/Input';
import { MfaChallengeCard } from '../../../components/MfaChallengeCard';
import {
  agentCashToCashClaim,
  agentCashToCashClaimByNumber,
  describeApiError,
  describeCashToCashClaimError,
  getAgentCashToCashClaim,
  recoverAgentCashToCashClaimByNumber,
  type AgentCashToCashClaimResult,
  type AgentMfaChallenge,
} from '../../../services/agent-api';
import { isChallengeExpired } from '../../../services/mfa-challenge';
import {
  clearPendingCashToCashLocatorClaim,
  loadPendingCashToCashLocatorClaim,
  matchesPendingCashToCashLocatorClaim,
  savePendingCashToCashLocatorClaim,
} from '../../../services/pending-operation';
import { newIdempotencyKey } from '../../../utils/format';
import { isSessionExpiryError } from '../../../utils/session-expiry';
import { useAuthStore } from '../../../store/auth-store';
import type { RootStackParamList } from '../../../navigation/types';
import { maskPhoneNumber } from './CashToCashRecipientScreen';

/**
 * Cash→Cash Claim Assist — Step 2: Confirm & Multi-party Verification
 * (V1-AGENT-MOBILE-09 + ARENA 1 Approved Six-Digit Redemption Contract).
 *
 * Primary flow (`senderPhone` + exact 6-digit `transferNumber`):
 * - Submits to `POST /api/v1/agents/cash-to-cash/claim-by-number` (NEVER sending `transferId`).
 * - Recovers uncertain outcomes via `POST /api/v1/agents/cash-to-cash/claims/recover-by-number`
 *   with `{ senderPhone, transferNumber, idempotencyKey }` using the ORIGINAL idempotencyKey.
 * - Never speculatively calls `recover-by-number` on fresh mounts when no persisted attempt exists,
 *   preserving the shared 60-second locator rate budget.
 * - Never rotates `idempotencyKey` after an ambiguous/potentially committed outcome.
 *
 * Compatibility flow (`transferId` UUID):
 * - Preserves internal compatibility with `POST /api/v1/agents/cash-to-cash/claim` and
 *   `GET /api/v1/agents/cash-to-cash/claims/:transferId` without ever passing a 6-digit
 *   `transferNumber` into `transferId`.
 */
export const CashToCashClaimConfirmScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'CashToCashClaimConfirm'>>();
  const params = route.params;
  const { customer, beneficiaryPhone } = params;
  const isLocatorMode =
    'senderPhone' in params &&
    typeof params.senderPhone === 'string' &&
    'transferNumber' in params &&
    typeof params.transferNumber === 'string';
  const senderPhone = isLocatorMode ? params.senderPhone : undefined;
  const transferNumber = isLocatorMode ? params.transferNumber : undefined;
  const legacyTransferId = !isLocatorMode && 'transferId' in params ? params.transferId : undefined;

  const { agentId } = useAuthStore();
  const queryClient = useQueryClient();

  const [challenge, setChallenge] = useState<AgentMfaChallenge | null>(null);
  const [mfaInvalidatedRevision, setMfaInvalidatedRevision] = useState(0);
  const [transferCode, setTransferCode] = useState('');
  const [otp, setOtp] = useState('');
  const [redemptionMethod, setRedemptionMethod] = useState<'CUSTOMER_WALLET' | 'AGENT_CASH'>(
    'CUSTOMER_WALLET',
  );
  const [lockedRedemptionMethod, setLockedRedemptionMethod] = useState<
    'CUSTOMER_WALLET' | 'AGENT_CASH' | null
  >(null);
  const [hasAmbiguousHistory, setHasAmbiguousHistory] = useState(false);
  const [rollbackRetryReady, setRollbackRetryReady] = useState(false);
  const [agentPin, setAgentPin] = useState('');
  const [clientError, setClientError] = useState('');
  const [recoveryStatus, setRecoveryStatus] = useState<'CHECKING' | 'READY' | 'ERROR'>('CHECKING');
  const [recoveryError, setRecoveryError] = useState('');
  const [recoveryAttempt, setRecoveryAttempt] = useState(0);
  const [postSubmitRecoveryUnknown, setPostSubmitRecoveryUnknown] = useState(false);
  const [postSubmitRecoveryNoticeError, setPostSubmitRecoveryNoticeError] = useState('');
  const [postSubmitChecking, setPostSubmitChecking] = useState(false);
  const submitInFlightRef = useRef(false);

  // Exactly ONE idempotency key per attempt (survives navigation + retries).
  const idempotencyKeyRef = useRef<string>(newIdempotencyKey('c2c-claim'));

  const completeClaimSuccess = (result: AgentCashToCashClaimResult, justClaimed = false) => {
    setTransferCode('');
    setOtp('');
    setAgentPin('');
    setPostSubmitRecoveryUnknown(false);
    setPostSubmitRecoveryNoticeError('');
    void queryClient.invalidateQueries({ queryKey: ['agent-financial-position', agentId] });
    void queryClient.invalidateQueries({ queryKey: ['agent-transactions', agentId] });
    void queryClient.invalidateQueries({ queryKey: ['agent-history', agentId] });
    navigation.reset({
      index: 0,
      routes: [
        {
          name: 'CashToCashClaimSuccess',
          params: {
            result,
            customerDisplay: customer.display,
            customerReceivingNumber: customer.receivingNumber,
            ...(isLocatorMode ? { pendingLocatorClaim: true } : {}),
            // Only a claim approved just now may tell the agent to hand over cash.
            ...(justClaimed && isLocatorMode ? { justClaimed: true } : {}),
          },
        },
      ],
    });
  };

  const checkPostSubmitClaimRecovery = async () => {
    if (!agentId) return;
    setPostSubmitChecking(true);
    setPostSubmitRecoveryNoticeError('');
    try {
      const recovered = isLocatorMode
        ? await recoverAgentCashToCashClaimByNumber({
            senderPhone: senderPhone!,
            transferNumber: transferNumber!,
            idempotencyKey: idempotencyKeyRef.current,
          })
        : await getAgentCashToCashClaim(legacyTransferId!);
      setRollbackRetryReady(false);
      completeClaimSuccess(recovered);
    } catch (lookupError: unknown) {
      if (isApiNotFound(lookupError)) {
        // A missing receipt is not proof that a submitted claim cannot still commit.
        setPostSubmitRecoveryUnknown(true);
        setRollbackRetryReady(false);
      } else {
        setPostSubmitRecoveryUnknown(true);
        setRollbackRetryReady(false);
        setPostSubmitRecoveryNoticeError(describeCashToCashClaimError(lookupError));
      }
    } finally {
      setPostSubmitChecking(false);
    }
  };

  const claimMutation = useMutation<AgentCashToCashClaimResult, unknown, void>({
    mutationFn: async () => {
      if (!challenge) {
        throw new Error('Send the receiver a code first');
      }
      if (isLocatorMode) {
        if (agentId) {
          await savePendingCashToCashLocatorClaim({
            agentId,
            senderPhone: senderPhone!,
            transferNumber: transferNumber!,
            beneficiaryPhone,
            customerId: customer.customerId,
            redemptionMethod,
            idempotencyKey: idempotencyKeyRef.current,
            createdAt: new Date().toISOString(),
          });
        }
        return agentCashToCashClaimByNumber({
          senderPhone: senderPhone!,
          transferNumber: transferNumber!,
          beneficiaryPhone,
          transferCode: transferCode.trim(),
          customerId: customer.customerId,
          mfaChallengeId: challenge.challengeId,
          otp: otp.trim(),
          idempotencyKey: idempotencyKeyRef.current,
          redemptionMethod,
          ...(redemptionMethod === 'AGENT_CASH' ? { agentPin } : {}),
        });
      }
      return agentCashToCashClaim({
        transferId: legacyTransferId!,
        beneficiaryPhone,
        transferCode: transferCode.trim(),
        customerId: customer.customerId,
        mfaChallengeId: challenge.challengeId,
        otp: otp.trim(),
        idempotencyKey: idempotencyKeyRef.current,
        redemptionMethod,
        ...(redemptionMethod === 'AGENT_CASH' ? { agentPin } : {}),
      });
    },
    onSuccess: (result) => {
      completeClaimSuccess(result, true);
    },
    onError: async (err) => {
      setTransferCode('');
      setOtp('');
      setAgentPin('');

      if (isLocatorMode) {
        if (isLocatorRateLimitedError(err)) {
          // Rejected by LocatorRateLimiter before transaction execution — do not burn extra
          // locator budget or force OTP resends.
          if (agentId && !hasAmbiguousHistory) {
            await clearPendingCashToCashLocatorClaim(agentId);
          }
          return;
        }
        if (isAmbiguousLocatorClaimError(err)) {
          setHasAmbiguousHistory(true);
          setLockedRedemptionMethod(redemptionMethod);
          await checkPostSubmitClaimRecovery();
          return;
        }
        // A088: session expiry must NOT destroy recovery state. Returning here keeps the locked
        // payout method and the persisted idempotency key; the client has already purged the
        // session, so the operator is on Sign In and cannot authorize anything further.
        if (isSessionExpiryError(err)) {
          setLockedRedemptionMethod(redemptionMethod);
          return;
        }
        // Definitive < 500 failure (including uniform 404 C2C_CLAIM_NOT_AVAILABLE, 400, 403).
        // 401 is handled above and never reaches the pending-record clear below.
        // Retain same idempotencyKey + locked method per ARENA 1 §3 ("retry unchanged financial parameters/key"),
        // and invalidate MFA challenge when 404 C2C_CLAIM_NOT_AVAILABLE or consumed/expired OTP occurred.
        if (isLocatorNotAvailableError(err) || isOtpChallengeInvalidatedError(err)) {
          setLockedRedemptionMethod(redemptionMethod);
          setRollbackRetryReady(true);
          setChallenge(null);
          setMfaInvalidatedRevision((rev) => rev + 1);
        }
        if (agentId && !hasAmbiguousHistory) {
          await clearPendingCashToCashLocatorClaim(agentId);
        }
        return;
      }

      if (isOtpChallengeInvalidatedError(err)) {
        setChallenge(null);
        setMfaInvalidatedRevision((rev) => rev + 1);
      }
      // A088: expiry applies to both claim modes. Nothing was authorized, so there is nothing to
      // reconcile yet — but the method stays locked so a retry cannot fork the key.
      if (shouldRecoverAfterLegacyClaimError(err)) {
        if (isAmbiguousLegacyClaimError(err)) {
          setHasAmbiguousHistory(true);
        }
        setLockedRedemptionMethod(redemptionMethod);
        await checkPostSubmitClaimRecovery();
      }
    },
  });

  // Mount recovery check:
  // - Locator mode: recover ONLY when a matching persisted pending attempt exists for this Agent,
  //   avoiding speculative rate-budget consumption on fresh claim attempts.
  // - Legacy UUID mode: check `GET /agents/cash-to-cash/claims/:transferId` as before.
  useEffect(() => {
    let active = true;
    setRecoveryStatus('CHECKING');
    setRecoveryError('');

    if (!agentId) {
      setRecoveryStatus('ERROR');
      setRecoveryError('Agent session is unavailable. Sign in again before processing a claim.');
      return () => {
        active = false;
      };
    }

    if (isLocatorMode) {
      void (async () => {
        let existing;
        try {
          existing = await loadPendingCashToCashLocatorClaim(agentId);
        } catch {
          if (active) {
            setRecoveryStatus('ERROR');
            setRecoveryError(
              'Claim recovery storage is unavailable. Do not submit another claim; contact support.',
            );
          }
          return;
        }
        if (!active) return;
        const matches =
          existing &&
          matchesPendingCashToCashLocatorClaim(existing, {
            senderPhone: senderPhone!,
            transferNumber: transferNumber!,
            beneficiaryPhone,
            customerId: customer.customerId,
          });
        if (!existing) {
          setRecoveryStatus('READY');
          return;
        }
        if (!matches) {
          setRecoveryStatus('ERROR');
          setRecoveryError(
            'A previous claim is unresolved. Recover it before starting another claim.',
          );
          return;
        }

        // Restore exact persisted idempotency key and payout method before recovering.
        idempotencyKeyRef.current = existing.idempotencyKey;
        setRedemptionMethod(existing.redemptionMethod);
        setLockedRedemptionMethod(existing.redemptionMethod);
        setHasAmbiguousHistory(true);

        try {
          const recovered = await recoverAgentCashToCashClaimByNumber({
            senderPhone: existing.senderPhone,
            transferNumber: existing.transferNumber,
            idempotencyKey: existing.idempotencyKey,
          });
          if (!active) return;
          completeClaimSuccess(recovered);
        } catch (error: unknown) {
          if (!active) return;
          if (isApiNotFound(error)) {
            setRecoveryStatus('ERROR');
            setRecoveryError(
              'The previous claim is unresolved. Check again or contact support; do not submit another claim.',
            );
            return;
          }
          setRecoveryStatus('ERROR');
          setRecoveryError(
            `${describeCashToCashClaimError(error)} Confirm the previous claim status before submitting; do not start a replacement while the outcome is unknown.`,
          );
        }
      })();

      return () => {
        active = false;
      };
    }

    void getAgentCashToCashClaim(legacyTransferId!)
      .then((result) => {
        if (!active) return;
        completeClaimSuccess(result);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isApiNotFound(error)) {
          setRecoveryStatus('READY');
          return;
        }
        setRecoveryStatus('ERROR');
        setRecoveryError(
          `${describeApiError(error)} Confirm the previous claim status before submitting; do not start a replacement while the outcome is unknown.`,
        );
      });

    return () => {
      active = false;
    };
  }, [
    agentId,
    beneficiaryPhone,
    customer,
    isLocatorMode,
    legacyTransferId,
    navigation,
    queryClient,
    recoveryAttempt,
    senderPhone,
    transferNumber,
  ]);

  // Safety: shed sensitive credentials when screen unmounts.
  useEffect(
    () => () => {
      setTransferCode('');
      setOtp('');
      setAgentPin('');
    },
    [],
  );

  const handleSubmit = () => {
    if (postSubmitRecoveryUnknown) {
      setClientError(
        'Confirm whether the previous claim attempt completed before submitting again.',
      );
      return;
    }
    if (!challenge) {
      setClientError('Send the receiver a code first');
      return;
    }
    if (isChallengeExpired(challenge)) {
      setClientError('The code is too old. Send a new one.');
      return;
    }
    if (!transferCode.trim()) {
      setClientError('Enter the secret code');
      return;
    }
    if (!/^\d{8,20}$/.test(transferCode.trim())) {
      setClientError('The secret code has 8 to 20 digits');
      return;
    }
    if (!otp.trim()) {
      setClientError('Enter the code sent to the receiver');
      return;
    }
    if (redemptionMethod === 'AGENT_CASH') {
      if (!agentPin.trim()) {
        setClientError('Enter your PIN');
        return;
      }
      // Entry stays permissive: a PIN issued before the four-digit contract must still be able
      // to authorize, otherwise an un-migrated Agent cannot claim. The server is authoritative.
      if (!isAcceptableTransactionPinEntry(agentPin)) {
        setClientError('Enter your PIN');
        return;
      }
    }
    if (submitInFlightRef.current) return;
    submitInFlightRef.current = true;
    setClientError('');
    claimMutation.mutate(undefined, {
      onSettled: () => {
        submitInFlightRef.current = false;
      },
    });
  };

  type RedemptionMethod = 'CUSTOMER_WALLET' | 'AGENT_CASH';
  const methodOptions: Array<{
    method: RedemptionMethod;
    title: string;
    text: string;
    testID: string;
  }> = [
    {
      method: 'CUSTOMER_WALLET',
      title: 'Customer wallet',
      text: 'Paid into their MonieNaija wallet. Do not give cash.',
      testID: 'c2c-claim-method-wallet',
    },
    {
      method: 'AGENT_CASH',
      title: 'Cash',
      text: 'Added to your float. Then you give the receiver the cash.',
      testID: 'c2c-claim-method-cash',
    },
  ];
  const methodDisabled = (method: RedemptionMethod) =>
    claimMutation.isPending ||
    postSubmitChecking ||
    postSubmitRecoveryUnknown ||
    (lockedRedemptionMethod !== null && lockedRedemptionMethod !== method);
  const selectMethod = (method: RedemptionMethod) => {
    if (methodDisabled(method)) return;
    if (challenge && redemptionMethod !== method) {
      setChallenge(null);
      setOtp('');
      setMfaInvalidatedRevision((rev) => rev + 1);
    }
    setRedemptionMethod(method);
    if (method === 'CUSTOMER_WALLET') setAgentPin('');
    setClientError('');
  };
  const methodRefs = useRef<Array<{ focus?: () => void } | null>>([]);
  /**
   * WAI-ARIA radio keyboard pattern (web), mirroring Support: Tab lands on the checked
   * option (roving tabIndex), arrows move focus AND selection together (wrapping),
   * Home/End jump, Space selects. A locked/disabled target is never focused or selected.
   * Inert on native, where there is no keyDown event.
   */
  const methodKeyDown = (index: number) => (event: unknown) => {
    const e = event as {
      key?: string;
      nativeEvent?: { key?: string };
      preventDefault?: () => void;
    };
    const key = e.key ?? e.nativeEvent?.key;
    if (!key) return;
    const count = methodOptions.length;
    let nextIndex: number | null = null;
    if (key === ' ' || key === 'Spacebar') nextIndex = index;
    else if (key === 'ArrowRight' || key === 'ArrowDown') nextIndex = (index + 1) % count;
    else if (key === 'ArrowLeft' || key === 'ArrowUp') nextIndex = (index - 1 + count) % count;
    else if (key === 'Home') nextIndex = 0;
    else if (key === 'End') nextIndex = count - 1;
    if (nextIndex === null) return;
    e.preventDefault?.();
    if (methodDisabled(methodOptions[nextIndex].method)) return;
    selectMethod(methodOptions[nextIndex].method);
    if (nextIndex !== index) methodRefs.current[nextIndex]?.focus?.();
  };

  const failureText = clientError
    ? clientError
    : claimMutation.isError
      ? describeCashToCashClaimError(claimMutation.error)
      : '';

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.title} accessibilityRole="header">
          Review cash claim
        </Text>
        <Text style={styles.reviewHelper} testID="c2c-redemption-method-intro">
          Choose how the receiver wants the money.
        </Text>

        <View style={styles.block} testID="c2c-claim-summary-card">
          <PersonCard name={customer.display} nameTestID="c2c-claim-summary-customer">
            <Text style={styles.helper} testID="c2c-claim-summary-phone">
              {maskPhoneNumber(customer.receivingNumber)}
            </Text>
          </PersonCard>
          <Rows
            rows={
              isLocatorMode
                ? [
                    {
                      label: 'Transfer number',
                      value: transferNumber!,
                      testID: 'c2c-claim-summary-transfer-number',
                    },
                    {
                      label: 'Sender’s phone',
                      value: maskPhoneNumber(senderPhone!),
                      testID: 'c2c-claim-summary-sender-phone',
                    },
                  ]
                : [
                    {
                      label: 'Transfer',
                      value: 'Saved',
                      testID: 'c2c-claim-summary-transfer-id',
                    },
                  ]
            }
          />
        </View>

        <Card style={styles.card} testID="c2c-claim-redemption-method-card">
          <Text style={styles.methodTitle}>How the receiver gets the money</Text>
          <View
            style={styles.methodOptions}
            accessibilityRole="radiogroup"
            accessibilityLabel="How the receiver gets the money"
            testID="c2c-claim-method-group"
          >
            {methodOptions.map((option, index) => {
              const selected = redemptionMethod === option.method;
              const disabled = methodDisabled(option.method);
              return (
                <Pressable
                  key={option.method}
                  ref={(node) => {
                    methodRefs.current[index] = node as { focus?: () => void } | null;
                  }}
                  accessibilityRole="radio"
                  accessibilityLabel={`${option.title}. ${option.text}`}
                  accessibilityState={{ checked: selected, disabled }}
                  aria-checked={selected}
                  tabIndex={Platform.OS === 'web' ? (selected ? 0 : -1) : undefined}
                  {...({ onKeyDown: methodKeyDown(index) } as Record<string, unknown>)}
                  style={[
                    styles.methodOption,
                    selected &&
                      (option.method === 'AGENT_CASH'
                        ? styles.methodOptionCashSelected
                        : styles.methodOptionSelected),
                    disabled && styles.methodOptionDisabled,
                  ]}
                  onPress={() => selectMethod(option.method)}
                  testID={option.testID}
                >
                  <Text style={styles.methodOptionTitle}>{option.title}</Text>
                  <Text style={styles.methodOptionText}>{option.text}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.handoverWarning} testID="c2c-claim-handover-warning">
            <Text style={styles.handoverWarningText}>
              {redemptionMethod === 'AGENT_CASH'
                ? 'Do not give any cash until this app says the claim is approved.'
                : 'The money goes into the wallet. Do not give any cash.'}
            </Text>
          </View>
          <Text style={styles.methodNotice} testID="c2c-claim-method-notice">
            {redemptionMethod === 'AGENT_CASH'
              ? 'The receiver’s ID must be approved by MonieNaija before you can pay cash.'
              : 'The money goes into the receiver’s wallet.'}
          </Text>
          {lockedRedemptionMethod !== null && (
            <View style={{ marginTop: theme.spacing.sm, gap: theme.spacing.xs }}>
              <Text style={styles.methodNotice} testID="c2c-claim-method-locked-notice">
                Payout method (
                {lockedRedemptionMethod === 'AGENT_CASH' ? 'Cash' : 'Customer wallet'}) cannot be
                changed now, because the last try did not finish.
              </Text>
              {rollbackRetryReady &&
                !postSubmitRecoveryUnknown &&
                !postSubmitChecking &&
                !claimMutation.isPending && (
                  <>
                    <Text style={styles.helper} testID="c2c-claim-rollback-retry-notice">
                      If the code was already used, send a new one and try again.
                    </Text>
                    {!hasAmbiguousHistory && (
                      <Button
                        label="Choose again"
                        variant="outline"
                        onPress={() => {
                          setLockedRedemptionMethod(null);
                          setRollbackRetryReady(false);
                          idempotencyKeyRef.current = newIdempotencyKey('c2c-claim');
                          setClientError('');
                        }}
                        testID="c2c-claim-unlock-method-button"
                      />
                    )}
                  </>
                )}
            </View>
          )}
        </Card>

        {recoveryStatus === 'CHECKING' && (
          <Text
            style={styles.helper}
            accessibilityLiveRegion="polite"
            testID="c2c-claim-recovery-checking"
          >
            Checking whether you already did this claim…
          </Text>
        )}
        {recoveryStatus === 'ERROR' && (
          <Card style={styles.card} testID="c2c-claim-recovery-error-card">
            <Text
              style={styles.errorText}
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
              testID="c2c-claim-recovery-error"
            >
              {recoveryError}
            </Text>
            <Button
              label="Check again"
              variant="outline"
              onPress={() => setRecoveryAttempt((attempt) => attempt + 1)}
              testID="c2c-claim-recovery-retry"
            />
          </Card>
        )}

        {recoveryStatus === 'READY' && (
          <>
            <Text style={styles.helper} testID="c2c-claim-method-note">
              {redemptionMethod === 'AGENT_CASH'
                ? 'You need your PIN and the receiver’s two codes.'
                : 'You need the receiver’s two codes.'}
            </Text>

            {/* Step 2A: Customer OTP Challenge */}
            <MfaChallengeCard
              customerId={customer.customerId}
              purpose="CASH_TO_CASH_CLAIM"
              claimContext={
                isLocatorMode
                  ? { senderPhone: senderPhone!, transferNumber: transferNumber!, redemptionMethod }
                  : { transferId: legacyTransferId!, redemptionMethod }
              }
              invalidatedRevision={mfaInvalidatedRevision}
              disabled={postSubmitRecoveryUnknown || postSubmitChecking || claimMutation.isPending}
              onChallengeReady={(issued) => {
                setChallenge(issued);
                setClientError('');
              }}
              onChallengeInvalidated={() => {
                setChallenge(null);
                setOtp('');
              }}
              testID="c2c-claim-mfa-card"
            />

            <View>
              <Input
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="number-pad"
                secureTextEntry
                icon="lock"
                accessibilityLabel="Secret code"
                autoComplete="off"
                textContentType="password"
                returnKeyType="next"
                label="Secret code"
                placeholder="••••••••"
                value={transferCode}
                maxLength={20}
                testID="c2c-claim-code-input"
                onChangeText={(text) => {
                  setTransferCode(text);
                  setClientError('');
                }}
              />
              <Text style={styles.helper}>
                Ask the receiver for the secret code the sender gave them. It is not the 6-digit
                transfer number.
              </Text>

              {redemptionMethod === 'AGENT_CASH' && (
                <>
                  <Input
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="number-pad"
                    secureTextEntry
                    icon="lock"
                    accessibilityLabel={`Agent transaction PIN (${AGENT_TRANSACTION_PIN_LENGTH} digits)`}
                    autoComplete="off"
                    textContentType="password"
                    returnKeyType="next"
                    label={`Your PIN (${AGENT_TRANSACTION_PIN_LENGTH} digits)`}
                    placeholder="••••"
                    value={agentPin}
                    maxLength={12}
                    testID="c2c-claim-agent-pin-input"
                    onChangeText={(text) => {
                      setAgentPin(text);
                      setClientError('');
                    }}
                  />
                  <Text style={styles.helper} testID="c2c-claim-agent-pin-note">
                    Your 4-digit PIN.
                  </Text>
                </>
              )}

              <Input
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="number-pad"
                icon="shield"
                accessibilityLabel="Code sent to the receiver"
                autoComplete="sms-otp"
                textContentType="oneTimeCode"
                returnKeyType="done"
                onSubmitEditing={handleSubmit}
                label="Code sent to the receiver"
                placeholder="6 digits"
                value={otp}
                maxLength={10}
                testID="c2c-claim-otp-input"
                onChangeText={(text) => {
                  setOtp(text);
                  setClientError('');
                }}
              />
              <Text style={styles.helper}>
                Ask the receiver for the code we sent to their phone.
              </Text>

              {!!failureText && (
                <Notice tone="peach" title="Not done yet">
                  <Text
                    style={styles.errorText}
                    accessibilityRole="alert"
                    accessibilityLiveRegion="assertive"
                    testID="c2c-claim-confirm-error"
                  >
                    {failureText}
                  </Text>
                </Notice>
              )}

              {postSubmitRecoveryUnknown && (
                <View style={styles.recoveryNoticeBox} testID="c2c-claim-post-submit-recovery-card">
                  <Text
                    style={styles.recoveryNoticeText}
                    testID="c2c-claim-post-submit-recovery-text"
                  >
                    We do not know yet whether the last try went through. Check it before you try again.
                  </Text>
                  {!!postSubmitRecoveryNoticeError && (
                    <Text style={styles.errorText} testID="c2c-claim-post-submit-recovery-error">
                      {postSubmitRecoveryNoticeError}
                    </Text>
                  )}
                  <Button
                    label={postSubmitChecking ? 'Checking…' : 'Check it now'}
                    loading={postSubmitChecking}
                    variant="outline"
                    onPress={() => void checkPostSubmitClaimRecovery()}
                    testID="c2c-claim-post-submit-recovery-button"
                  />
                </View>
              )}

              <Button
                loading={claimMutation.isPending}
                disabled={postSubmitRecoveryUnknown || postSubmitChecking}
                label={claimMutation.isPending ? 'Working…' : 'Confirm claim'}
                onPress={handleSubmit}
                testID="c2c-claim-submit"
                size="large"
                style={styles.button}
              />
            </View>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

function isApiNotFound(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.name === 'ApiError' &&
    (error as Error & { status?: number }).status === 404
  );
}

function isLocatorNotAvailableError(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== 'ApiError') return false;
  const { status, code } = error as Error & { status?: number; code?: string };
  return code === 'C2C_CLAIM_NOT_AVAILABLE' || status === 404;
}

function isLocatorRateLimitedError(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== 'ApiError') return false;
  const { status, code } = error as Error & { status?: number; code?: string };
  return code === 'C2C_LOCATOR_RATE_LIMITED' || status === 429;
}

function isAmbiguousLocatorClaimError(error: unknown): boolean {
  if (!(error instanceof Error)) return true;
  if (error.name === 'NetworkError') return true;
  if (error.name === 'ApiError') {
    const { status = 0, code } = error as Error & { status?: number; code?: string };
    return code === 'C2C_RETRY_REQUIRED' || status >= 500 || status === 408;
  }
  return true;
}

function isAmbiguousLegacyClaimError(error: unknown): boolean {
  if (!(error instanceof Error)) return true;
  if (error.name === 'NetworkError') return true;
  if (error.name === 'ApiError') {
    const status = (error as Error & { status?: number }).status ?? 0;
    return status >= 500 || status === 408 || status === 429;
  }
  return true;
}

function isOtpChallengeInvalidatedError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.name === 'ApiError' &&
    (error as Error & { status?: number }).status === 400 &&
    /OTP already used|OTP expired|Invalid OTP challenge/i.test(error.message)
  );
}

function shouldRecoverAfterLegacyClaimError(error: unknown): boolean {
  if (isAmbiguousLegacyClaimError(error)) return true;
  if (error instanceof Error && error.name === 'ApiError') {
    const status = (error as Error & { status?: number }).status;
    if (
      status === 409 &&
      /already claimed|concurrent retries|TRANSACTION_CONTENTION_RETRY_EXHAUSTED/i.test(
        error.message,
      )
    ) {
      return true;
    }
    if (status === 400 && /OTP already used|REPLAYED/i.test(error.message)) {
      return true;
    }
  }
  return false;
}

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
  card: { gap: theme.spacing.xs },
  reviewHelper: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
  },
  handoverWarning: {
    backgroundColor: brand.wash.peach,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
    marginTop: theme.spacing.xs,
  },
  handoverWarningText: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
    fontWeight: theme.typography.weights.semibold,
    lineHeight: 20,
  },
  methodTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.body,
    marginBottom: theme.spacing.sm,
  },
  // Stacked full-width options: side-by-side halves cramp at 320px.
  methodOptions: {
    flexDirection: 'column',
    gap: theme.spacing.sm,
  },
  methodOption: {
    borderWidth: 1,
    borderColor: brand.border.base,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
    gap: theme.spacing.xs,
    minHeight: 56,
    justifyContent: 'center',
  },
  // Mint = wallet credit; cream = cash hand-over (board washes), both green-outlined.
  methodOptionSelected: {
    borderColor: brand.green.main,
    borderWidth: 1.5,
    backgroundColor: brand.wash.mint,
  },
  methodOptionCashSelected: {
    borderColor: brand.green.main,
    borderWidth: 1.5,
    backgroundColor: brand.wash.cream,
  },
  methodOptionDisabled: { opacity: 0.55 },
  methodOptionTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.body,
  },
  methodOptionText: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    lineHeight: 16,
  },
  methodNotice: {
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
  recoveryNoticeBox: {
    backgroundColor: brand.wash.cream,
    borderRadius: theme.radius.md,
    padding: theme.spacing.sm,
    gap: theme.spacing.xs,
    marginBottom: theme.spacing.sm,
  },
  recoveryNoticeText: {
    color: brand.ink.body,
    fontSize: theme.typography.sizes.xs,
    lineHeight: 17,
  },
  button: { marginTop: theme.spacing.xs },
  errorText: {
    marginTop: 3,
    fontSize: theme.typography.sizes.sm,
    lineHeight: 19,
    color: brand.ink.body,
  },
  block: { gap: theme.spacing.md },
});
