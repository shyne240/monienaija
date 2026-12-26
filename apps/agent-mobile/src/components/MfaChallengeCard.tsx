import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { useMutation } from '@tanstack/react-query';

import { theme } from '../theme';
import { Card } from './Card';
import { Button } from './Button';
import {
  describeApiError,
  requestAgentMfaChallenge,
  type AgentMfaChallenge,
  type MfaChallengePurpose,
} from '../services/agent-api';
import {
  formatChallengeCountdown,
  isChallengeExpired,
  remainingChallengeSeconds,
  type MfaChallengeState,
} from '../services/mfa-challenge';

/**
 * Reusable customer-MFA challenge card (V1-AGENT-MOBILE-03).
 *
 * - Requests a challenge from POST /agents/me/mfa-challenges ONLY (backend is
 *   the sole authority for issuance, delivery, ttl and masking).
 * - The OTP is for the CUSTOMER (customer-factor ownership): the code goes to
 *   the customer's verified phone; the app displays the server's masked
 *   destination and never resolves/holds any phone number or OTP.
 * - NO OTP input is rendered: the backend exposes no standalone Agent-facing
 *   verification endpoint (V1-AGENT-MFA-API-01 is issue-only). The OTP is
 *   supplied later to the transaction-execution endpoints; that UI belongs
 *   to the transaction phase. challengeId (server-issued identity) is
 *   surfaced to the caller via onChallengeReady for that later flow.
 * - Expiry uses the server's expiresAt/ttlSeconds only — never hard-coded,
 *   never polled over the network.
 */

export interface MfaChallengeCardProps {
  /** UUID of the customer involved in the transaction (from the future flow). */
  customerId: string;
  purpose: MfaChallengePurpose;
  /** Optional override — forwarded only because the caller supplied it. */
  ttlSeconds?: number;
  cashOutContext?: { amountMinor: string; currency: string; operationKey: string };
  claimContext?:
    | {
        senderPhone: string;
        transferNumber: string;
        redemptionMethod: 'AGENT_CASH' | 'CUSTOMER_WALLET';
      }
    | { transferId: string; redemptionMethod: 'AGENT_CASH' | 'CUSTOMER_WALLET' };
  /**
   * Called with the server-issued challenge once delivered. The future
   * transaction flow uses this (challengeId) for its execution request.
   */
  onChallengeReady?: (challenge: AgentMfaChallenge) => void;
  /**
   * Called when an existing challenge is superseded (re-requested) or expires
   * so parent confirmation forms never submit a stale challengeId.
   */
  onChallengeInvalidated?: () => void;
  /**
   * Incremented by parent when the backend rejects a submission because the
   * issued OTP challenge was already consumed or invalidated.
   */
  invalidatedRevision?: number;
  /** Disables requesting/resending a challenge while an earlier attempt outcome is unknown. */
  disabled?: boolean;
  testID?: string;
}

const PURPOSE_COPY: Record<MfaChallengePurpose, { title: string; summary: string }> = {
  WALLET_TO_CASH: {
    title: 'Customer’s approval',
    summary: 'Send the customer a code. They must read it to you before you can continue.',
  },
  CASH_TO_CASH_CLAIM: {
    title: 'Receiver’s approval',
    summary: 'The receiver must give you the code we send to their phone.',
  },
};

export const MfaChallengeCard: React.FC<MfaChallengeCardProps> = ({
  customerId,
  purpose,
  ttlSeconds,
  cashOutContext,
  claimContext,
  onChallengeReady,
  onChallengeInvalidated,
  invalidatedRevision = 0,
  disabled = false,
  testID,
}) => {
  const [challenge, setChallenge] = useState<AgentMfaChallenge | null>(null);
  const [consumedNotice, setConsumedNotice] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (invalidatedRevision > 0) {
      setChallenge(null);
      setConsumedNotice(true);
    }
  }, [invalidatedRevision]);

  const requestMutation = useMutation({
    mutationFn: () =>
      cashOutContext || claimContext
        ? requestAgentMfaChallenge(customerId, purpose, ttlSeconds, cashOutContext ?? claimContext)
        : requestAgentMfaChallenge(customerId, purpose, ttlSeconds),
    onSuccess: (issued) => {
      setConsumedNotice(false);
      setChallenge(issued);
      setNow(Date.now());
      onChallengeReady?.(issued);
    },
  });

  useEffect(() => {
    if (!challenge || isChallengeExpired(challenge, now)) return;
    const timeout = setTimeout(() => setNow(Date.now()), 1000);
    return () => clearTimeout(timeout);
  }, [challenge, now]);

  const state: MfaChallengeState = useMemo(() => {
    if (requestMutation.isPending) {
      return { status: 'requesting', challenge: null, failureMessage: null };
    }
    if (requestMutation.isError) {
      return {
        status: 'failed',
        challenge: null,
        failureMessage: describeApiError(requestMutation.error),
      };
    }
    if (!challenge) {
      return { status: 'idle', challenge: null, failureMessage: null };
    }
    if (isChallengeExpired(challenge, now)) {
      return { status: 'expired', challenge, failureMessage: null };
    }
    return { status: 'ready', challenge, failureMessage: null };
  }, [requestMutation.isPending, requestMutation.isError, requestMutation.error, challenge, now]);

  const request = useCallback(() => {
    // Duplicate-request guard: one in-flight request at a time, always.
    if (disabled || requestMutation.isPending) return;
    setConsumedNotice(false);
    setChallenge(null);
    onChallengeInvalidated?.();
    requestMutation.mutate();
  }, [disabled, requestMutation, onChallengeInvalidated]);

  const copy = PURPOSE_COPY[purpose];
  const challengeState = challenge ? state.status : null;

  return (
    <Card testID={testID ?? 'mfa-challenge-card'}>
      <Text style={styles.title}>{copy.title}</Text>

      {state.status === 'idle' && (
        <>
          <Text style={styles.body}>{copy.summary}</Text>
          {consumedNotice && (
            <Text style={styles.expiredText} testID="mfa-consumed-notice">
              The last code cannot be used again. Send a new one.
            </Text>
          )}
          <Button
            label="Send code"
            disabled={disabled}
            onPress={request}
            testID="mfa-request-button"
          />
        </>
      )}

      {state.status === 'requesting' && (
        <>
          <Text style={styles.body} testID="mfa-requesting">
            Sending the code…
          </Text>
          <Button
            loading
            label="Sending…"
            onPress={request}
            disabled
            testID="mfa-requesting-button"
          />
        </>
      )}

      {state.status === 'failed' && (
        <>
          <Text style={styles.errorText} testID="mfa-failure">
            {state.failureMessage}
          </Text>
          <Button label="Try again" variant="outline" onPress={request} testID="mfa-retry-button" />
        </>
      )}

      {state.status === 'ready' && state.challenge && (
        <>
          <Text style={styles.successTitle} testID="mfa-ready-title">
            Code sent
          </Text>
          <Text style={styles.body}>
            We sent a code to{' '}
            <Text style={styles.masked} testID="mfa-destination-masked">
              {state.challenge.destinationMasked}
            </Text>
          </Text>
          <Text style={styles.countdown} testID="mfa-countdown">
            Code expires in{' '}
            {formatChallengeCountdown(remainingChallengeSeconds(state.challenge, now))}
          </Text>
          <Text style={styles.bodySmall}>Ask the customer to read it to you.</Text>
          {challengeState === 'ready' && (
            <Button
              label="Send a new code"
              variant="outline"
              disabled={disabled}
              onPress={request}
              testID="mfa-resend-button"
            />
          )}
        </>
      )}

      {state.status === 'expired' && (
        <>
          <Text style={styles.expiredText} testID="mfa-expired">
            The code is too old now.
          </Text>
          <Button
            label="Send a new code"
            variant="outline"
            disabled={disabled}
            onPress={request}
            testID="mfa-expired-resend"
          />
        </>
      )}
    </Card>
  );
};

const styles = StyleSheet.create({
  title: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.semibold,
    color: theme.brand.ink.strong,
    marginBottom: theme.spacing.sm,
  },
  successTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: theme.brand.green.dark,
    marginBottom: theme.spacing.sm,
  },
  body: {
    fontSize: theme.typography.sizes.sm,
    color: theme.brand.ink.body,
    lineHeight: 20,
    marginBottom: theme.spacing.md,
  },
  bodySmall: {
    fontSize: theme.typography.sizes.xs,
    color: theme.brand.ink.muted,
    lineHeight: 17,
    marginBottom: theme.spacing.md,
  },
  masked: {
    fontWeight: theme.typography.weights.bold,
    color: theme.brand.ink.strong,
    letterSpacing: 1,
  },
  countdown: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.brand.alert.amberInk,
    marginBottom: theme.spacing.sm,
  },
  errorText: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.feedback.error,
    fontWeight: theme.typography.weights.medium,
    marginBottom: theme.spacing.sm,
  },
  expiredText: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.feedback.warning,
    fontWeight: theme.typography.weights.semibold,
    marginBottom: theme.spacing.sm,
  },
});
