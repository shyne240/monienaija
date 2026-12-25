import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Clipboard from 'expo-clipboard';

import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { LoadingState } from '../../components/LoadingState';
import { StatusBadge } from '../../components/StatusBadge';
import { formatDateTime, formatMinor, statusLabel } from '../../services/presentation';
import { BankingApi, type TransferStatus } from '../../services/banking';
import { RootStackParamList } from '../../navigation/types';

type StepState = 'done' | 'current' | 'pending' | 'failed';

interface TimelineStep {
  title: string;
  body: string;
  state: StepState;
}

/**
 * Board 03's track timeline, derived only from the server state — it never claims a step the
 * backend has not confirmed. `CONFIRMING`/`PROCESSING`/`AUTHORIZED` show the money in flight;
 * only `SUCCESSFUL` marks the final step complete.
 */
function buildTimeline(
  status: TransferStatus,
  state: TransferStatus['state'] | undefined,
): TimelineStep[] {
  const steps = [
    {
      title: 'Transfer initiated',
      body: formatDateTime(status.createdAt),
      state: 'done' as StepState,
    },
    {
      title: 'Processing',
      body: "We're sending the money to the bank.",
      state: 'pending' as StepState,
    },
    {
      title: "At the recipient's bank",
      body: `Awaiting confirmation from ${status.bankCode}.`,
      state: 'pending' as StepState,
    },
    {
      title: 'Completed',
      body: "You'll see a confirmation shortly.",
      state: 'pending' as StepState,
    },
  ];
  switch (state) {
    case 'SUCCESSFUL':
      return steps.map((step) => ({ ...step, state: 'done' as StepState }));
    case 'REVERSED':
      // The contract does not say the money reached the recipient's bank before reversal.
      return steps.map((step, index) => ({
        ...step,
        state: (index === 0 ? 'done' : index === 3 ? 'failed' : 'pending') as StepState,
        ...(index === 3 ? { title: 'Reversed', body: 'This transfer was reversed.' } : {}),
      }));
    case 'REJECTED':
    case 'CANCELLED':
      return steps.map((step, index) => ({
        ...step,
        state: (index === 0 ? 'done' : index === 1 ? 'failed' : 'pending') as StepState,
      }));
    case 'CONFIRMING':
    case 'PROCESSING':
    case 'AUTHORIZED':
      return steps.map((step, index) => ({
        ...step,
        state: (index === 0 ? 'done' : index === 1 ? 'current' : 'pending') as StepState,
      }));
    default:
      return steps;
  }
}

type Props = NativeStackScreenProps<RootStackParamList, 'TransferStatus'>;

/**
 * Bank transfer status and recovery.
 *
 * This screen exists for one situation: a customer sent money, is not sure whether it worked, and is
 * about to make it worse by sending it again. Its most important job is the `CONFIRMING` state, where the
 * honest answer is "we submitted this and have not yet confirmed the outcome". Telling that customer to
 * retry risks paying twice; telling them it failed when it may have succeeded is worse. So the copy for
 * copy is explicit that they must not retry, and there is no button that would resubmit.
 *
 * Statuses are rendered from the server's vocabulary, never inferred. The screen never says "successful"
 * unless the provider gave an authoritative outcome, and it never invents a receipt reference.
 */
export const TransferStatusScreen: React.FC<Props> = ({ route, navigation }) => {
  const { operationReference } = route.params;
  const [status, setStatus] = useState<TransferStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  useLayoutEffect(() => {
    navigation.setOptions?.({
      title: status?.state === 'PROCESSING' ? 'Track transfer' : 'Transfer status',
      headerTitleAlign: 'center',
      headerTintColor: theme.colors.board.green,
      headerTitleStyle: { color: theme.colors.board.ink },
      headerShadowVisible: false,
    });
  }, [navigation, status?.state]);

  const refreshingRef = useRef(false);
  const load = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    setError('');
    try {
      setStatus(await BankingApi.transferStatus(operationReference));
    } catch {
      // Keep the last authoritative status on screen; a failed refresh must not
      // erase a known PROCESSING/CONFIRMING state into an apparent unknown.
      setError(
        'We could not check this transfer right now. This does not mean it failed — check again before doing anything else.',
      );
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
      setIsLoading(false);
    }
  }, [operationReference]);

  useEffect(() => {
    void load();
  }, [load]);

  if (isLoading) {
    return <LoadingState message="Checking your transfer…" />;
  }

  const state = status?.state;
  const timeline = status ? buildTimeline(status, state) : [];

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={[styles.content, state === 'PROCESSING' && styles.processingContent]}
      >
        {/* ARENA 20 — O11 (v8 p15): the approved artwork header for this screen. */}
        {state !== 'PROCESSING' && <Text style={styles.eyebrow}>Track transfer</Text>}
        {state !== 'PROCESSING' && (
          <Text style={styles.title}>
            {state === 'SUCCESSFUL'
              ? 'Transfer completed'
              : state === 'REJECTED'
                ? 'Transfer failed'
                : state === 'REVERSED'
                  ? 'Transfer reversed'
                  : state === 'CANCELLED'
                    ? 'Transfer cancelled'
                    : state === 'CONFIRMING'
                      ? 'Still confirming'
                      : state === 'AUTHORIZED'
                        ? 'Authorised, awaiting the bank'
                        : 'Pending'}
          </Text>
        )}

        {!!error && (
          <View style={styles.banner} accessibilityRole="alert">
            <Text style={styles.bannerText}>{error}</Text>
          </View>
        )}

        {status ? (
          <>
            {/*
              The CONFIRMING warning comes first and is the most prominent element on the screen, because
              it is the only thing that prevents a duplicate payment.
            */}
            {state === 'CONFIRMING' ? (
              <View style={styles.warningCard} accessibilityLiveRegion="polite">
                <Text style={styles.warningTitle}>Do not send this again</Text>
                <Text style={styles.warningBody}>
                  We sent your transfer to the bank but have not received a final answer yet.
                  Sending it again could pay the recipient twice. Check again for an updated status.
                </Text>
              </View>
            ) : null}

            {state === 'PROCESSING' ? (
              <View style={styles.processingCard} accessibilityLiveRegion="polite">
                <View style={styles.processingIcon} />
                <View style={styles.processingCopy}>
                  <Text style={styles.processingTitle}>Processing</Text>
                  <Text style={styles.warningBody}>Your transfer is being processed.</Text>
                </View>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Check again"
                  onPress={() => void load()}
                  hitSlop={8}
                  style={styles.processingRefresh}
                >
                  <Feather name="refresh-cw" size={20} color={theme.colors.board.greenDeep} />
                </TouchableOpacity>
              </View>
            ) : null}

            {/* Board 06 failed hero replaces the timeline for a rejected transfer. */}
            {state === 'REJECTED' ? (
              <View style={styles.failedCard} accessibilityLiveRegion="polite">
                <View style={styles.failedIcon}>
                  <Feather name="x" size={30} color={theme.colors.feedback.error} />
                </View>
                <Text style={styles.failedBody}>
                  The bank did not complete this transfer. Check its status or contact support for
                  more information.
                </Text>
                <View style={styles.failedRefRow}>
                  <Text style={styles.failedRefLabel}>Reference</Text>
                  <Text style={styles.failedRefValue} selectable>
                    {status.operationReference}
                  </Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Copy transfer reference"
                    style={styles.failedCopyButton}
                    hitSlop={8}
                    onPress={() => {
                      void Clipboard.setStringAsync(status.operationReference).then(() => {
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      });
                    }}
                  >
                    <Feather
                      name={copied ? 'check' : 'copy'}
                      size={16}
                      color={theme.colors.board.greenDeep}
                    />
                  </TouchableOpacity>
                </View>
                <Text style={styles.failedNote}>
                  The transfer was not completed. If your balance changed, contact support with the
                  reference above.
                </Text>
              </View>
            ) : null}

            {/* Board 03 track timeline — every step state comes from the server's state. */}
            <View
              style={[
                styles.timelineCard,
                state === 'PROCESSING' && styles.processingTimeline,
                state === 'REJECTED' && styles.hidden,
              ]}
            >
              {timeline.map((step, index) => (
                <View
                  key={step.title}
                  accessible
                  accessibilityLabel={`${step.title}: ${step.state}. ${step.body}`}
                  style={[
                    styles.timelineRow,
                    index < timeline.length - 1 &&
                      (state === 'PROCESSING'
                        ? styles.processingTimelineRow
                        : styles.timelineRowSpaced),
                  ]}
                >
                  <View style={styles.timelineRail}>
                    <View
                      style={[
                        styles.timelineDot,
                        step.state === 'done' && styles.timelineDotDone,
                        step.state === 'current' && styles.timelineDotCurrent,
                        step.state === 'failed' && styles.timelineDotFailed,
                      ]}
                    >
                      {step.state === 'done' ? (
                        <Feather name="check" size={11} color={theme.colors.neutral.white} />
                      ) : step.state === 'failed' ? (
                        <Feather name="x" size={11} color={theme.colors.feedback.error} />
                      ) : null}
                    </View>
                    {index < timeline.length - 1 ? <View style={styles.timelineLine} /> : null}
                  </View>
                  <View style={styles.timelineCopy}>
                    <Text style={styles.timelineTitle}>{step.title}</Text>
                    <Text style={styles.timelineBody}>{step.body}</Text>
                  </View>
                </View>
              ))}
            </View>

            {state !== 'PROCESSING' && (
              <View style={styles.card}>
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>Amount</Text>
                  <Text style={styles.rowValue}>{formatMinor(status.amountMinor)}</Text>
                </View>
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>Status</Text>
                  {/*
                StatusBadge only accepts its known vocabulary; AUTHORIZED and CONFIRMING are real states that
                it cannot render, and forcing them into PENDING would misstate what is happening. The
                heading and the warning card carry those states instead.
              */}
                  {status.state === 'SUCCESSFUL' ||
                  status.state === 'REJECTED' ||
                  status.state === 'REVERSED' ||
                  status.state === 'CANCELLED' ? (
                    <StatusBadge
                      status={
                        status.state === 'SUCCESSFUL'
                          ? 'SUCCESS'
                          : status.state === 'REJECTED'
                            ? 'FAILED'
                            : status.state === 'REVERSED'
                              ? 'EXPIRED'
                              : 'CANCELLED'
                      }
                    />
                  ) : (
                    <Text style={styles.rowValue}>{statusLabel(status.state)}</Text>
                  )}
                </View>
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>Sent to</Text>
                  <Text style={styles.rowValue} selectable>
                    {status.bankCode} · •••• {status.accountNumberLast4}
                  </Text>
                </View>
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>Started</Text>
                  <Text style={styles.rowValue}>{formatDateTime(status.createdAt)}</Text>
                </View>

                {state === 'REJECTED' ? (
                  <Text style={styles.hint}>
                    The bank did not complete this transfer. If your balance changed, contact
                    support with the reference above.
                  </Text>
                ) : null}
                {state === 'REVERSED' ? (
                  <Text style={styles.hint}>
                    This transfer was reversed. Check your wallet and history; contact support with
                    the reference above if anything looks wrong.
                  </Text>
                ) : null}
              </View>
            )}

            <View
              style={[styles.referenceCard, state === 'PROCESSING' && styles.processingReference]}
            >
              <Text style={styles.referenceLabel}>Transaction reference</Text>
              <View
                style={[
                  styles.referenceValueRow,
                  state === 'PROCESSING' && styles.processingReferenceValueRow,
                ]}
              >
                <Text
                  style={[
                    styles.referenceValue,
                    state === 'PROCESSING' && styles.processingReferenceText,
                  ]}
                  selectable
                >
                  {status.operationReference}
                </Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Copy transfer reference"
                  hitSlop={8}
                  style={[styles.copyButton, state === 'PROCESSING' && styles.processingCopyButton]}
                  onPress={() => {
                    void Clipboard.setStringAsync(status.operationReference).then(() => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    });
                  }}
                >
                  <Feather
                    name={copied ? 'check' : 'copy'}
                    size={18}
                    color={copied ? theme.colors.board.green : theme.colors.board.greenDeep}
                  />
                </TouchableOpacity>
              </View>
            </View>
          </>
        ) : null}

        {/* Refresh is the only action. There is deliberately no "try again" control. */}
        <View style={state === 'PROCESSING' ? styles.processingActions : styles.actions}>
          {state !== 'PROCESSING' && (
            <Button
              label="Check again"
              onPress={() => void load()}
              loading={refreshing}
              disabled={refreshing}
            />
          )}
          <Button
            label="Get help"
            icon="headphones"
            variant="mint"
            onPress={() => navigation.navigate('Support')}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.neutral.white },
  content: { padding: theme.spacing.lg, gap: theme.spacing.md },
  eyebrow: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.board.greenDeep,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  title: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  hidden: { display: 'none' },
  processingContent: { flexGrow: 1 },
  actions: { gap: theme.spacing.md },
  processingActions: { gap: theme.spacing.sm, marginTop: 'auto' },
  processingTimeline: {
    borderWidth: 0,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  processingTimelineRow: { minHeight: 53 },
  processingReference: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: theme.spacing.md,
  },
  processingReferenceValueRow: { flex: 1, justifyContent: 'flex-end' },
  processingReferenceText: { textAlign: 'right' },
  processingCopyButton: {
    backgroundColor: 'transparent',
    width: 44,
    height: 44,
  },
  processingRefresh: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  failedCard: {
    backgroundColor: theme.colors.board.tileWarm,
    borderRadius: 16,
    padding: theme.spacing.lg,
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  failedIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 2.5,
    borderColor: theme.colors.feedback.error,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.neutral.white,
  },
  failedBody: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.board.ink,
    textAlign: 'center',
    lineHeight: 20,
  },
  failedRefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: theme.colors.neutral.white,
    borderRadius: 10,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
    alignSelf: 'stretch',
  },
  failedRefLabel: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
  },
  failedRefValue: {
    flex: 1,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.ink,
    textAlign: 'right',
  },
  failedNote: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    textAlign: 'center',
    lineHeight: 17,
  },
  timelineCard: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    padding: theme.spacing.lg,
  },
  timelineRow: { flexDirection: 'row', gap: theme.spacing.md },
  timelineRowSpaced: { paddingBottom: theme.spacing.md },
  timelineRail: { alignItems: 'center', width: 24 },
  timelineDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: theme.colors.neutral.lightGray,
    backgroundColor: theme.colors.neutral.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timelineDotDone: {
    backgroundColor: theme.colors.board.green,
    borderColor: theme.colors.board.green,
  },
  timelineDotCurrent: {
    borderColor: theme.colors.board.orange,
    backgroundColor: theme.colors.board.peach,
  },
  timelineDotFailed: {
    borderColor: theme.colors.feedback.error,
    backgroundColor: theme.colors.feedback.errorLight,
  },
  timelineLine: {
    width: 2,
    flex: 1,
    backgroundColor: theme.colors.board.hairline,
    marginTop: 2,
  },
  timelineCopy: { flex: 1, paddingBottom: theme.spacing.xs },
  timelineTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  timelineBody: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    marginTop: 2,
    lineHeight: 17,
  },
  card: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  referenceCard: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    padding: theme.spacing.lg,
    gap: theme.spacing.xs,
  },
  referenceLabel: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
  },
  referenceValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  referenceValue: {
    flex: 1,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.ink,
  },
  copyButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.board.mintSoft,
  },
  failedCopyButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  processingCard: {
    backgroundColor: '#ffebdd',
    borderRadius: 14,
    padding: theme.spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  processingIcon: {
    width: 38,
    height: 38,
    borderWidth: 4,
    borderColor: theme.colors.board.orange,
    borderBottomColor: '#ffc39b',
    borderRadius: 19,
  },
  processingCopy: { flex: 1, gap: 4 },
  processingTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
  },
  warningCard: {
    backgroundColor: theme.colors.feedback.warningLight,
    borderRadius: 12,
    padding: theme.spacing.md,
    gap: 6,
  },
  warningTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.feedback.warning,
  },
  warningBody: {
    fontSize: theme.typography.sizes.sm,
    lineHeight: 20,
    color: theme.colors.neutral.slate,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  rowLabel: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
  },
  rowValue: {
    flexShrink: 1,
    textAlign: 'right',
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.ink,
  },
  hint: {
    fontSize: theme.typography.sizes.xs,
    lineHeight: 18,
    color: theme.colors.neutral.slate,
  },
  banner: {
    backgroundColor: theme.colors.feedback.errorLight,
    borderRadius: 10,
    padding: theme.spacing.md,
  },
  bannerText: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.feedback.error,
  },
});
