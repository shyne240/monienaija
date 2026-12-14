import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQueryClient } from '@tanstack/react-query';

import { theme } from '../../theme';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { useAuthStore } from '../../store/auth-store';
import type { RootStackParamList } from '../../navigation/types';
import {
  clearPendingAgentOperation,
  clearPendingCashToCashLocatorClaim,
  loadPendingAgentOperation,
  loadPendingCashToCashLocatorClaim,
  type AgentOperationType,
  type PendingAgentOperation,
  type PendingCashToCashLocatorClaim,
} from '../../services/pending-operation';
import {
  cancelPendingAgentCashOut,
  getAgentTransactions,
  recoverAgentCashOut,
  recoverAgentCashToCashClaimByNumber,
  recoverCashToCashFunding,
  type AgentCashOutResult,
  type AgentCashToCashClaimResult,
  type CashToCashFundingRecovery,
} from '../../services/agent-api';
import { ApiError } from '../../services/api-client';
import { formatNairaFromMinor } from '../../utils/format';

/**
 * ARENA 3 — A088: the allowlisted session-expired recovery destination.
 *
 * Reached ONLY as the landing screen after a sign-in that found an interrupted
 * operation owned by the freshly-signed-in Agent (auth-store
 * `pendingRecoveryLanding`). The route takes no parameters — nothing can be
 * smuggled in through navigation state.
 *
 * What this screen guarantees (approved A088 decision):
 *  1. Same-Agent only: records are read from Agent-scoped storage and every
 *     record's own `agentId` is re-verified against the live session identity.
 *     A different Agent never sees, resumes or clears another Agent's operation.
 *  2. Reconcile BEFORE any further action: on mount it asks the server what
 *     happened, read-only, with the FRESH post-sign-in bearer (the expired
 *     credential was purged with the session and is never retained).
 *  3. Completed → the server-established result is shown and the record retires.
 *  4. Pending / uncertain → honest status; the record and its original
 *     Idempotency-Key are kept; NOTHING is submitted, replayed or cleared.
 *  5. No automatic submission, ever: this screen contains no control that posts
 *     a financial operation. The only mutation offered is the explicit,
 *     server-verified "executed nothing" cancel for Cash→Cash-out — and only
 *     because the server's cancel contract refuses completed operations, which
 *     is what makes resuming an editable step safe afterwards.
 *  6. Where the API cannot establish an outcome, the exact missing contract is
 *     named on screen (honest status boundary) — no contract is invented.
 *  7. PIN / MFA / recipient-resolution checks are untouched: resume re-enters
 *     the ordinary flow entry, whose own screens keep every authorization
 *     check; this screen asks for no credential.
 */

type Nav = NativeStackNavigationProp<RootStackParamList>;

type ReconcilePhase =
  | 'loading'
  | 'completed'
  | 'uncertain'
  | 'check-failed'
  | 'unreadable';

interface OperationSection {
  key: string;
  operationType: AgentOperationType;
  record: PendingAgentOperation;
  phase: ReconcilePhase;
  /** Server-established completed outcome (cash-out receipt / c2c funding / history row). */
  completedSummary: string | null;
  /** Honest boundary text when the server cannot establish the outcome. */
  boundary: string | null;
}

interface ClaimSection {
  record: PendingCashToCashLocatorClaim;
  phase: 'idle' | 'checking' | 'completed' | 'uncertain' | 'check-failed';
  completedSummary: string | null;
  boundary: string | null;
}

const OPERATION_LABELS: Record<AgentOperationType, string> = {
  CASH_IN: 'Cash→Wallet credit',
  CASH_OUT: 'Wallet→Cash payout',
  CASH_TO_CASH_SEND: 'Cash→Cash send',
};

/** The exact gap, verbatim, when Cash→Wallet cannot be established. */
export const CASH_IN_MISSING_CONTRACT =
  'Missing server contract: the API has no endpoint that looks up a Cash→Wallet operation by its Idempotency-Key. POST /api/v1/agents/cash-in only executes; GET /api/v1/agents/me/transactions supports paging and a type filter but no idempotency-key or reference lookup. Until that contract exists, absence from history cannot by itself prove the operation never executed. Nothing was resubmitted and your original reference is preserved.';

function describeCheckFailure(error: unknown): string {
  if (error instanceof ApiError) {
    return `The status check could not complete (server answered ${error.status}). Nothing was submitted again. Use “Check again” once the connection is working.`;
  }
  return 'The status check could not reach the server. Nothing was submitted again. Use “Check again” once the connection is working.';
}

export const PendingOperationRecoveryScreen: React.FC = () => {
  const navigation = useNavigation<Nav>();
  const queryClient = useQueryClient();
  const { agentId } = useAuthStore();

  const [sections, setSections] = useState<OperationSection[]>([]);
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [claim, setClaim] = useState<ClaimSection | null>(null);
  const reconciledRef = useRef(false);

  const invalidateAuthoritative = useCallback(() => {
    if (!agentId) return;
    void queryClient.invalidateQueries({ queryKey: ['agent-financial-position', agentId] });
    void queryClient.invalidateQueries({ queryKey: ['agent-transactions', agentId] });
    void queryClient.invalidateQueries({ queryKey: ['agent-history', agentId] });
  }, [agentId, queryClient]);

  /**
   * Same-Agent gate: the record must belong to the LIVE session identity.
   * Storage keys are already Agent-scoped; this re-check is defence in depth —
   * a record that disagrees with the current Agent is refused outright (shown
   * as unreadable/refused, never loaded, never cleared, never reconciled).
   */
  const verifySameAgent = useCallback(
    (recordAgentId: string): boolean => !!agentId && recordAgentId === agentId,
    [agentId],
  );

  const reconcileCashOut = useCallback(
    async (record: PendingAgentOperation): Promise<void> => {
      try {
        const result = await recoverAgentCashOut(record.idempotencyKey);
        if (result.agentId !== agentId) {
          // Server-returned receipt for a different Agent — never display or clear.
          setSections((prev) =>
            prev.map((s) =>
              s.operationType === 'CASH_OUT' && s.record.idempotencyKey === record.idempotencyKey
                ? {
                    ...s,
                    phase: 'uncertain',
                    boundary:
                      'The server returned a receipt for a different Agent. Nothing was shown or cleared. Contact support with your operation reference.',
                  }
                : s,
            ),
          );
          return;
        }
        await clearPendingAgentOperation(record.agentId, 'CASH_OUT');
        invalidateAuthoritative();
        setSections((prev) =>
          prev.map((s) =>
            s.operationType === 'CASH_OUT' && s.record.idempotencyKey === record.idempotencyKey
              ? {
                  ...s,
                  phase: 'completed',
                  completedSummary: `Completed — receipt recovered from the server. Amount ${formatNairaFromMinor(
                    result.amountMinor,
                  )} NGN · reference ${result.reference ?? result.journalId} · ${result.createdAt}`,
                  boundary: null,
                }
              : s,
          ),
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          setSections((prev) =>
            prev.map((s) =>
              s.operationType === 'CASH_OUT' && s.record.idempotencyKey === record.idempotencyKey
                ? {
                    ...s,
                    phase: 'uncertain',
                    boundary:
                      'The server has no completed receipt for this operation, but it also cannot prove nothing was executed. Status: uncertain. Nothing was submitted again and your original Idempotency-Key is preserved. Use “Confirm the server executed nothing” only if you want to cancel an uncompleted attempt — the server refuses that cancel for completed operations.',
                  }
                : s,
            ),
          );
          return;
        }
        setSections((prev) =>
          prev.map((s) =>
            s.operationType === 'CASH_OUT' && s.record.idempotencyKey === record.idempotencyKey
              ? { ...s, phase: 'check-failed', boundary: describeCheckFailure(error) }
              : s,
          ),
        );
      }
    },
    [agentId, invalidateAuthoritative],
  );

  const reconcileCashIn = useCallback(
    async (record: PendingAgentOperation): Promise<void> => {
      try {
        // Positive-only proof: a history row whose server-derived reference is
        // CASH_IN-{idempotencyKey} establishes completion. The client never
        // supplies a custom reference on this flow, so the derivation holds.
        const expectedReference = `CASH_IN-${record.idempotencyKey}`;
        let page = 1;
        let matched: { amountMinor: string; createdAt: string; reference: string | null } | null =
          null;
        // Full scan, bounded defensively. Absence after a complete scan is still
        // reported as UNCERTAIN (see CASH_IN_MISSING_CONTRACT), never as "not executed".
        for (;;) {
          const res = await getAgentTransactions({ type: 'CASH_IN', page, limit: 100 });
          const hit = res.items.find((item) => item.reference === expectedReference);
          if (hit) {
            matched = {
              amountMinor: hit.amountMinor,
              createdAt: hit.createdAt,
              reference: hit.reference,
            };
            break;
          }
          if (!res.pagination.hasNextPage || page >= res.pagination.totalPages) break;
          page += 1;
        }
        if (matched) {
          await clearPendingAgentOperation(record.agentId, 'CASH_IN');
          invalidateAuthoritative();
          setSections((prev) =>
            prev.map((s) =>
              s.operationType === 'CASH_IN' && s.record.idempotencyKey === record.idempotencyKey
                ? {
                    ...s,
                    phase: 'completed',
                    completedSummary: `Completed — found in your transaction history: ${formatNairaFromMinor(
                      matched!.amountMinor,
                    )} NGN · reference ${matched!.reference ?? expectedReference} · ${matched!.createdAt}`,
                    boundary: null,
                  }
                : s,
            ),
          );
          return;
        }
        setSections((prev) =>
          prev.map((s) =>
            s.operationType === 'CASH_IN' && s.record.idempotencyKey === record.idempotencyKey
              ? { ...s, phase: 'uncertain', boundary: CASH_IN_MISSING_CONTRACT }
              : s,
          ),
        );
      } catch (error) {
        setSections((prev) =>
          prev.map((s) =>
            s.operationType === 'CASH_IN' && s.record.idempotencyKey === record.idempotencyKey
              ? { ...s, phase: 'check-failed', boundary: describeCheckFailure(error) }
              : s,
          ),
        );
      }
    },
    [invalidateAuthoritative],
  );

  const reconcileCashToCash = useCallback(
    async (record: PendingAgentOperation): Promise<void> => {
      try {
        const outcome = await recoverCashToCashFunding(record.idempotencyKey);
        if (outcome.status === 'FOUND') {
          await clearPendingAgentOperation(record.agentId, 'CASH_TO_CASH_SEND');
          invalidateAuthoritative();
          setSections((prev) =>
            prev.map((s) =>
              s.operationType === 'CASH_TO_CASH_SEND' &&
              s.record.idempotencyKey === record.idempotencyKey
                ? {
                    ...s,
                    phase: 'completed',
                    completedSummary: `The server confirms this send exists — transfer ${outcome.transferId}, status ${outcome.lifecycleStatus}, ${formatNairaFromMinor(
                      outcome.principalMinor,
                    )} ${outcome.currency}, created ${outcome.createdAt}.`,
                    boundary: null,
                  }
                : s,
            ),
          );
          return;
        }
        if (outcome.status === 'UNKNOWN') {
          setSections((prev) =>
            prev.map((s) =>
              s.operationType === 'CASH_TO_CASH_SEND' &&
              s.record.idempotencyKey === record.idempotencyKey
                ? {
                    ...s,
                    phase: 'uncertain',
                    boundary:
                      'The server answered that it cannot determine this transfer’s outcome (status UNKNOWN). Nothing was submitted again and your original Idempotency-Key is preserved. Contact support with the operation reference if you need a reconciliation.',
                  }
                : s,
            ),
          );
          return;
        }
        // EVIDENCE_REVIEW
        setSections((prev) =>
          prev.map((s) =>
            s.operationType === 'CASH_TO_CASH_SEND' &&
            s.record.idempotencyKey === record.idempotencyKey
              ? {
                  ...s,
                  phase: 'uncertain',
                  boundary:
                    'The server flagged this transfer for evidence review. Nothing was submitted again and your original Idempotency-Key is preserved. Contact support with the operation reference — no handoff is opened automatically from this screen.',
                }
              : s,
          ),
        );
      } catch (error) {
        setSections((prev) =>
          prev.map((s) =>
            s.operationType === 'CASH_TO_CASH_SEND' &&
            s.record.idempotencyKey === record.idempotencyKey
              ? { ...s, phase: 'check-failed', boundary: describeCheckFailure(error) }
              : s,
          ),
        );
      }
    },
    [invalidateAuthoritative],
  );

  /** Load this Agent's own records, then reconcile each exactly once. */
  const runCheck = useCallback(async () => {
    if (!agentId) return;
    const found: OperationSection[] = [];
    const unreadableLabels: string[] = [];

    for (const type of ['CASH_IN', 'CASH_OUT', 'CASH_TO_CASH_SEND'] as AgentOperationType[]) {
      try {
        const record = await loadPendingAgentOperation(agentId, type);
        if (!record) continue;
        if (!verifySameAgent(record.agentId)) {
          // Defence in depth: never load, reconcile or display a foreign record.
          unreadableLabels.push(`${OPERATION_LABELS[type]} — refused (different Agent)`);
          continue;
        }
        found.push({
          key: `${type}:${record.idempotencyKey}`,
          operationType: type,
          record,
          phase: 'loading',
          completedSummary: null,
          boundary: null,
        });
      } catch {
        // Present but unreadable: surface honestly; the record is never discarded.
        unreadableLabels.push(`${OPERATION_LABELS[type]} — record exists but is unreadable`);
      }
    }

    let claimRecord: PendingCashToCashLocatorClaim | null = null;
    try {
      claimRecord = await loadPendingCashToCashLocatorClaim(agentId);
      if (claimRecord && !verifySameAgent(claimRecord.agentId)) {
        unreadableLabels.push('Cash→Cash claim — refused (different Agent)');
        claimRecord = null;
      }
    } catch {
      unreadableLabels.push('Cash→Cash claim — record exists but is unreadable');
    }

    setSections(found);
    setUnreadable(unreadableLabels);
    setClaim(
      claimRecord
        ? {
            record: claimRecord,
            phase: 'idle',
            completedSummary: null,
            boundary: null,
          }
        : null,
    );

    // Auto-reconcile the three money operations (read-only checks). The locator
    // claim is deliberately ON-DEMAND only: its recovery endpoint consumes a
    // shared rate budget, so it waits for an explicit tap.
    for (const section of found) {
      if (section.operationType === 'CASH_OUT') await reconcileCashOut(section.record);
      else if (section.operationType === 'CASH_IN') await reconcileCashIn(section.record);
      else await reconcileCashToCash(section.record);
    }
  }, [agentId, reconcileCashIn, reconcileCashOut, reconcileCashToCash, verifySameAgent]);

  useEffect(() => {
    if (!agentId || reconciledRef.current) return;
    reconciledRef.current = true;
    void runCheck();
  }, [agentId, runCheck]);

  /** Server-verified cancel: the contract refuses completed operations, so a
   *  CANCELLED answer is the server establishing non-execution — only then is
   *  resuming an editable step safe. */
  const confirmExecutedNothing = useCallback(
    async (record: PendingAgentOperation) => {
      try {
        const outcome = await cancelPendingAgentCashOut(record.idempotencyKey);
        if (outcome.status !== 'CANCELLED') throw new Error('unexpected cancel outcome');
        await clearPendingAgentOperation(record.agentId, 'CASH_OUT');
        invalidateAuthoritative();
        // Resume an EDITABLE step — the ordinary flow entry, whose recipient
        // resolution, PIN and MFA checks all run again. Never an automatic submit.
        navigation.reset({ index: 0, routes: [{ name: 'WalletToCash' }] });
      } catch {
        setSections((prev) =>
          prev.map((s) =>
            s.operationType === 'CASH_OUT' && s.record.idempotencyKey === record.idempotencyKey
              ? {
                  ...s,
                  phase: 'uncertain',
                  boundary:
                    'The server did not confirm cancellation — the operation may have completed. Nothing was cleared and nothing was submitted again. Use “Check again” or contact support with your operation reference.',
                }
              : s,
          ),
        );
      }
    },
    [invalidateAuthoritative, navigation],
  );

  /** On-demand locator-claim recovery (same Agent + original key, per contract). */
  const checkClaim = useCallback(async () => {
    if (!claim || !agentId) return;
    setClaim((prev) => (prev ? { ...prev, phase: 'checking', boundary: null } : prev));
    try {
      const result: AgentCashToCashClaimResult = await recoverAgentCashToCashClaimByNumber({
        senderPhone: claim.record.senderPhone,
        transferNumber: claim.record.transferNumber,
        idempotencyKey: claim.record.idempotencyKey,
      });
      await clearPendingCashToCashLocatorClaim(agentId);
      invalidateAuthoritative();
      setClaim({
        record: claim.record,
        phase: 'completed',
        completedSummary: `The server confirms this claim — status ${result.status}, ${formatNairaFromMinor(
          result.amountMinor,
        )} ${result.currency}, claimed ${result.claimedAt}.`,
        boundary: null,
      });
    } catch (error) {
      setClaim({
        record: claim.record,
        phase: 'check-failed',
        completedSummary: null,
        boundary:
          error instanceof ApiError && error.status === 404
            ? 'The server has no receipt for this claim and cannot prove it never executed. Status: uncertain. Nothing was submitted again and your original Idempotency-Key is preserved. Contact support with your transfer number and operation reference.'
            : describeCheckFailure(error),
      });
    }
  }, [agentId, claim, invalidateAuthoritative]);

  const nothingPending = sections.length === 0 && unreadable.length === 0 && !claim;

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      testID="pending-recovery-screen"
    >
      <Text style={styles.title}>Check interrupted operation</Text>
      <Text style={styles.intro}>
        Your session expired while an operation may have been in progress. What happened to it
        has been checked against the server just now — nothing is sent again automatically, and
        your original operation reference stays preserved.
      </Text>

      {nothingPending && (
        <Card style={styles.card} testID="recovery-nothing-pending">
          <Text style={styles.body}>
            There is no interrupted operation stored on this device for your account. Nothing
            needs checking.
          </Text>
        </Card>
      )}

      {unreadable.map((label) => (
        <Card key={label} style={styles.card} testID="recovery-unreadable">
          <Text style={styles.sectionTitle}>{label}</Text>
          <Text style={styles.body}>
            This record could not be read, so it cannot be checked from here. It has NOT been
            discarded. Contact support with your Agent ID — do not start the operation again.
          </Text>
        </Card>
      ))}

      {sections.map((section) => (
        <Card key={section.key} style={styles.card} testID={`recovery-section-${section.operationType}`}>
          <Text style={styles.sectionTitle}>{OPERATION_LABELS[section.operationType]}</Text>
          <Text style={styles.meta} testID={`recovery-idempotency-key-${section.operationType}`}>
            Original operation reference: {section.record.idempotencyKey}
          </Text>
          <Text style={styles.meta}>
            Amount {formatNairaFromMinor(section.record.amountMinor)} NGN · started{' '}
            {section.record.createdAt}
          </Text>

          {section.phase === 'loading' && (
            <Text style={styles.body} testID={`recovery-checking-${section.operationType}`}>
              Checking with the server…
            </Text>
          )}

          {section.phase === 'completed' && (
            <View testID={`recovery-completed-${section.operationType}`}>
              <Text style={styles.completedText}>{section.completedSummary}</Text>
              <Text style={styles.body}>
                This operation is settled. It was not submitted again.
              </Text>
            </View>
          )}

          {(section.phase === 'uncertain' || section.phase === 'check-failed') && (
            <View testID={`recovery-uncertain-${section.operationType}`}>
              <Text style={styles.uncertainText}>
                {section.phase === 'uncertain'
                  ? 'Status: uncertain — the server could not fully confirm what happened.'
                  : 'Status: check did not complete.'}
              </Text>
              <Text style={styles.body}>{section.boundary}</Text>
            </View>
          )}

          {(section.phase === 'uncertain' || section.phase === 'check-failed') && (
            <View style={styles.actions}>
              <Button
                label="Check again"
                testID={`recovery-recheck-${section.operationType}`}
                onPress={() => {
                  setSections((prev) =>
                    prev.map((s) =>
                      s.key === section.key
                        ? { ...s, phase: 'loading', boundary: null }
                        : s,
                    ),
                  );
                  if (section.operationType === 'CASH_OUT') void reconcileCashOut(section.record);
                  else if (section.operationType === 'CASH_IN')
                    void reconcileCashIn(section.record);
                  else void reconcileCashToCash(section.record);
                }}
              />
              {section.operationType === 'CASH_OUT' && section.phase === 'uncertain' && (
                <Button
                  label="Confirm the server executed nothing"
                  testID="recovery-confirm-nothing"
                  onPress={() => void confirmExecutedNothing(section.record)}
                />
              )}
            </View>
          )}
        </Card>
      ))}

      {claim && (
        <Card style={styles.card} testID="recovery-section-claim">
          <Text style={styles.sectionTitle}>Cash→Cash claim (6-digit transfer)</Text>
          <Text style={styles.meta} testID="recovery-claim-idempotency-key">
            Original operation reference: {claim.record.idempotencyKey}
          </Text>
          <Text style={styles.meta}>Transfer number {claim.record.transferNumber}</Text>

          {claim.phase === 'idle' && (
            <Text style={styles.body}>
              An interrupted claim attempt is stored for your account. Its status is checked on
              demand (the check uses a limited recovery budget), and nothing is claimed again
              automatically.
            </Text>
          )}
          {claim.phase === 'checking' && <Text style={styles.body}>Checking with the server…</Text>}
          {claim.phase === 'completed' && (
            <View testID="recovery-claim-completed">
              <Text style={styles.completedText}>{claim.completedSummary}</Text>
              <Text style={styles.body}>This claim is settled. It was not submitted again.</Text>
            </View>
          )}
          {(claim.phase === 'uncertain' || claim.phase === 'check-failed') && (
            <View testID="recovery-claim-uncertain">
              <Text style={styles.uncertainText}>Status: not confirmed.</Text>
              <Text style={styles.body}>{claim.boundary}</Text>
            </View>
          )}
          {(claim.phase === 'idle' || claim.phase === 'check-failed') && (
            <View style={styles.actions}>
              <Button
                label={claim.phase === 'idle' ? 'Check claim status' : 'Check again'}
                testID="recovery-claim-check"
                onPress={() => void checkClaim()}
              />
            </View>
          )}
        </Card>
      )}

      <View style={styles.actions}>
        <Button
          label="Back to home"
          testID="recovery-home"
          onPress={() => navigation.reset({ index: 0, routes: [{ name: 'Home' }] })}
        />
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.neutral.offWhite },
  content: { padding: theme.spacing.xl, paddingBottom: theme.spacing.xxl, gap: theme.spacing.md },
  title: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.primary.main,
  },
  intro: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
    lineHeight: 20,
  },
  card: {},
  sectionTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.primary.main,
    marginBottom: theme.spacing.xs,
  },
  meta: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    marginBottom: 2,
  },
  body: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.charcoal,
    lineHeight: 20,
    marginTop: theme.spacing.xs,
  },
  completedText: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.feedback.success,
    fontWeight: theme.typography.weights.medium,
    lineHeight: 20,
  },
  uncertainText: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.feedback.error,
    marginBottom: theme.spacing.xs,
  },
  actions: { gap: theme.spacing.sm, marginTop: theme.spacing.sm },
});
