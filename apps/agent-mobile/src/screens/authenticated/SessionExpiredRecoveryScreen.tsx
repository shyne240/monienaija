import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { theme } from '../../theme';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { useAuthStore } from '../../store/auth-store';
import {
  loadPendingAgentOperation,
  type PendingAgentOperation,
} from '../../services/pending-operation';
import { loadExpiryRecovery } from '../../services/expiry-recovery';
import { resolveRecoveryDestination } from '../../services/recovery-destination';
import { recoverAgentCashOut, recoverCashToCashFunding } from '../../services/agent-api';
import { formatNairaFromMinor } from '../../utils/format';

/**
 * A088 — Session expired: reconcile the interrupted operation.
 *
 * THIS SCREEN TAKES NO NAVIGATION PARAMETERS, ON PURPOSE.
 * Everything it renders is read from durable storage, keyed by the Agent who is currently
 * authenticated. That is the entire security model: a route parameter would let a caller assert
 * "show me this operation", whereas reading by the authenticated Agent's own key means the screen
 * can only ever show that Agent's own record. The `operationType` decides which READ to perform, and
 * it comes from the allowlist in `recovery-destination.ts`, never from the route.
 *
 * WHAT IT WILL DO
 *  - Say plainly that the last operation was not authorized, because an expired session cannot
 *    authorize anything.
 *  - Reconcile against the server for operation types that have a recovery endpoint
 *    (Cash-Out → `cash-out/recover`, Cash-to-Cash → `recover-funding`), and show the real outcome.
 *  - If the outcome is still unsettled, say so and offer a re-check. It does NOT offer a submit.
 *
 * WHAT IT WILL NOT DO
 *  - Never submits money movement. There is no mutation and no POST that creates anything; the only
 *    server calls are the read-only recovery endpoints.
 *  - Never replays with a new Idempotency-Key. The key is read from the preserved record and passed
 *    through unchanged, so the server sees the same attempt it already has.
 *  - Never clears the pending record on the Agent's behalf. Clearing is what would let a later
 *    screen mint a fresh key for work that may have committed, so it stays behind the definitive
 *    outcome paths elsewhere.
 *  - Never shows another Agent's operation: the store read is keyed by the live `agentId` and the
 *    record is additionally checked against it.
 */

type Reconciled =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'completed'; detail: string }
  | { state: 'pending'; detail: string }
  | { state: 'unsupported_contract'; detail: string }
  | { state: 'error'; detail: string };

export function SessionExpiredRecoveryScreen() {
  const { agentId } = useAuthStore();
  const [pending, setPending] = useState<PendingAgentOperation | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reconciled, setReconciled] = useState<Reconciled>({ state: 'idle' });

  useEffect(() => {
    let live = true;
    void (async () => {
      if (!agentId) return;
      // Which operation was interrupted decides which record to read. Both reads are Agent-scoped.
      const hint = await loadExpiryRecovery(agentId);
      if (!live) return;
      if (!hint) {
        // No hint means no recovery is owed — the Agent is offered nothing rather than a guess.
        setPending(null);
        return;
      }
      try {
        const record = await loadPendingAgentOperation(agentId, hint.operationType);
        if (!live) return;
        // Belt and braces: the loader already filtered, but a record for a different Agent must
        // never be rendered even if a future refactor loosens that filter.
        if (record && record.agentId !== agentId) {
          setPending(null);
          return;
        }
        setPending(record);
      } catch (e) {
        if (!live) return;
        setLoadError(
          e instanceof Error ? e.message : 'The saved recovery details could not be read.',
        );
      }
    })();
    return () => {
      live = false;
    };
  }, [agentId]);

  const destination = pending ? resolveRecoveryDestination(pending.operationType) : null;

  const reconcile = useCallback(async () => {
    if (!pending) return;
    setReconciled({ state: 'checking' });
    try {
      if (pending.operationType === 'CASH_OUT') {
        // Read-only. The server derives all details from the receipt; the key is passed unchanged.
        const result = await recoverAgentCashOut(pending.idempotencyKey);
        setReconciled({
          state: 'completed',
          detail: `Cash-out of ${formatNairaFromMinor(pending.amountMinor)} was completed. Reference and receipt are available in History.`,
        });
        void result;
        return;
      }
      if (pending.operationType === 'CASH_TO_CASH_SEND') {
        const recovery = await recoverCashToCashFunding(pending.idempotencyKey);
        // `FOUND` is the only status that proves a commitment record exists. UNKNOWN and
        // EVIDENCE_REVIEW both mean the server cannot yet say — and neither is permission to
        // resubmit, so both are reported as pending rather than as a failure or a success.
        if (recovery.status === 'FOUND') {
          const exhausted =
            recovery.lifecycleStatus === 'EXPIRED' || recovery.lifecycleStatus === 'CANCELLED';
          setReconciled(
            exhausted
              ? {
                  state: 'pending',
                  detail: `Funding of ${formatNairaFromMinor(pending.amountMinor)} was recorded but is now ${recovery.lifecycleStatus.toLowerCase()}. Contact support before sending anything else.`,
                }
              : {
                  state: 'completed',
                  detail: `Funding of ${formatNairaFromMinor(pending.amountMinor)} was recorded. Reference ${recovery.transferNumber ?? recovery.transferId} is in History.`,
                },
          );
          return;
        }
        setReconciled({
          state: 'pending',
          detail:
            recovery.status === 'EVIDENCE_REVIEW'
              ? 'This transfer is under evidence review, so its outcome is not settled yet. Nothing new has been sent.'
              : 'The server cannot confirm this transfer yet. Nothing new has been sent; check again shortly.',
        });
        return;
      }
      // CASH_IN: no reconciliation endpoint exists. This is the honest boundary — see
      // recovery-destination.ts and A088-RECOVERY.md. We do not invent an endpoint, and we do not
      // retry to find out, which would risk a second money movement.
      setReconciled({
        state: 'unsupported_contract',
        detail:
          destination?.blockedReason ??
          'This operation has no status check, so the app cannot confirm its outcome.',
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'The status check failed.';
      setReconciled({ state: 'error', detail: msg });
    }
  }, [pending, destination]);

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.content}
      testID="session-recovery-screen"
    >
      <Card>
        <Text style={styles.title} testID="session-recovery-title">
          Your session expired
        </Text>
        <Text style={styles.body} testID="session-recovery-explanation">
          An expired session cannot authorize anything, so your last operation was not authorized.
          Signing in again does not resubmit it.
        </Text>
      </Card>

      {loadError && (
        <Card testID="session-recovery-load-error">
          <Text style={styles.body}>{loadError}</Text>
        </Card>
      )}

      {!pending && !loadError && (
        <Card testID="session-recovery-nothing-pending">
          <Text style={styles.body}>
            There is no interrupted operation saved on this device for your account.
          </Text>
        </Card>
      )}

      {pending && (
        <>
          <Card testID="session-recovery-summary">
            <Text style={styles.label}>Interrupted operation</Text>
            <Text style={styles.value} testID="session-recovery-operation">
              {pending.operationType === 'CASH_IN'
                ? 'Cash-in (Cash → Wallet)'
                : pending.operationType === 'CASH_OUT'
                  ? 'Cash-out (Wallet → Cash)'
                  : 'Cash-to-cash send'}
            </Text>
            <Text style={styles.label}>Amount</Text>
            <Text style={styles.value} testID="session-recovery-amount">
              {formatNairaFromMinor(pending.amountMinor)}
            </Text>
            <Text style={styles.note} testID="session-recovery-key-note">
              The original reference for this attempt has been kept, so checking its status cannot
              create a second operation.
            </Text>
          </Card>

          <Card testID="session-recovery-outcome">
            {reconciled.state === 'idle' && (
              <Text style={styles.body} testID="session-recovery-idle-copy">
                Check the status of this operation before doing anything else.
              </Text>
            )}
            {reconciled.state === 'checking' && (
              <Text style={styles.body} testID="session-recovery-checking">
                Checking with the server…
              </Text>
            )}
            {reconciled.state === 'completed' && (
              <Text style={styles.value} testID="session-recovery-completed">
                {reconciled.detail}
              </Text>
            )}
            {reconciled.state === 'pending' && (
              <Text style={styles.value} testID="session-recovery-pending">
                {reconciled.detail}
              </Text>
            )}
            {reconciled.state === 'unsupported_contract' && (
              <Text style={styles.value} testID="session-recovery-unsupported">
                {reconciled.detail}
              </Text>
            )}
            {reconciled.state === 'error' && (
              <Text style={styles.errorText} testID="session-recovery-error">
                {reconciled.detail}
              </Text>
            )}
          </Card>

          <View style={styles.actions}>
            {/*
              The only action is a read. There is deliberately no "submit" or "retry" control here:
              resuming an editable step is only safe where the server contract establishes it, and
              for these operations it does not. Re-checking is always safe because it creates nothing.
            */}
            <Button
              label={
                reconciled.state === 'checking' ? 'Checking…' : 'Check status'
              }
              onPress={() => void reconcile()}
              testID="session-recovery-check-button"
            />
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: theme.brand.surface.page },
  content: { padding: 16, gap: 12 },
  title: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: theme.brand.ink.strong,
    marginBottom: 8,
  },
  body: {
    fontSize: theme.typography.sizes.sm,
    color: theme.brand.ink.muted,
    lineHeight: 20,
  },
  label: {
    fontSize: theme.typography.sizes.xs,
    color: theme.brand.ink.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: 8,
  },
  value: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.semibold,
    color: theme.brand.ink.strong,
  },
  note: {
    fontSize: theme.typography.sizes.xs,
    color: theme.brand.ink.muted,
    marginTop: 12,
    lineHeight: 18,
  },
  errorText: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.feedback.error,
  },
  actions: { marginTop: 4 },
});
