import React, { useCallback, useRef, useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { RouteProp, useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import * as Clipboard from 'expo-clipboard';

import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { LoadingState } from '../../components/LoadingState';
import { StatusBadge } from '../../components/StatusBadge';
import { CustomerAccountApi, type TransactionDetail } from '../../services/customer-account';
import {
  formatDateTime,
  formatMinor,
  statusLabel,
  statusTone,
  transactionTypeLabel,
} from '../../services/presentation';
import { RootStackParamList } from '../../navigation/types';
import { customerFailureCopy } from '../../services/transfer-view';

type ScreenRoute = RouteProp<RootStackParamList, 'TransactionDetail'>;
type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'TransactionDetail'>;

const STATUS_EXPLANATIONS: Record<string, string> = {
  COMPLETED:
    'This transaction settled. The amount shown is what actually moved for your wallet after the backend recorded completion.',
  PENDING:
    'This transaction is still in progress. It is not complete, so do not treat the amount as settled yet. It will update here when the backend resolves it.',
  PROCESSING:
    'The backend is processing this transaction. It is not complete yet, and this screen will show the resolved status when there is one.',
  PENDING_RECOVERY:
    'This transaction hit an interruption and is being reconciled. It is unresolved: neither completed nor failed, and it may still change.',
  FAILED:
    'This transaction failed. The amount shown is what was attempted; check with support if you need the debit outcome confirmed.',
  CANCELLED: 'This transaction was cancelled before completion.',
  EXPIRED: 'This transaction expired before it was completed.',
  REVERSED:
    'This transaction was reversed. The settlement no longer stands as originally recorded.',
};

/**
 * ARENA 4 / ARENA 20 — transaction details on Board 02.
 *
 * Reads `GET /customers/me/transactions/:transferId`, which is SELF-scoped (a transaction that does
 * not involve one of the caller's wallets is a 404). The screen follows the approved board: mint
 * hero with recipient, amount, date and status; a Breakdown card with Amount sent / Fee / a
 * highlighted Total; a Reference card with copy; then Receipt and Get help actions. The status
 * explanation still only ever describes what the backend recorded.
 */
export const TransactionDetailScreen: React.FC = () => {
  const route = useRoute<ScreenRoute>();
  const navigation = useNavigation<NavigationProp>();
  const { transactionId, preview } = route.params;
  const { width } = useWindowDimensions();

  const [detail, setDetail] = useState<TransactionDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const detailRef = useRef<TransactionDetail | null>(null);

  const load = useCallback(async () => {
    setError('');
    // Reload on focus (returning from Receipt/support) without flashing a spinner over
    // already-loaded details; a failed reload keeps the last known detail.
    if (!detailRef.current) setIsLoading(true);
    try {
      const next = await CustomerAccountApi.transaction(transactionId);
      detailRef.current = next;
      setDetail(next);
    } catch (caught) {
      setError(
        caught instanceof Error && caught.message
          ? caught.message
          : 'This receipt could not be loaded.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [transactionId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const reference = detail?.paymentReference ?? detail?.reference ?? preview?.reference ?? null;
  const copyReference = useCallback(async () => {
    if (!detail || !reference) return;
    try {
      await Clipboard.setStringAsync(reference);
      setCopyError('');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setCopyError('Copy did not work on this device. Long-press the reference to copy it.');
    }
  }, [detail, reference]);

  if (isLoading) {
    return <LoadingState message="Loading transaction…" />;
  }

  if (error && !detail && !preview) {
    // Nothing authoritative is known: do not render a hero/breakdown of placeholders.
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.errorCard} accessibilityRole="alert">
            <Text style={styles.errorTitle}>Transaction unavailable</Text>
            <Text style={styles.errorBody}>
              {error} Your transaction history still shows the recorded status.
            </Text>
            <Button label="Try again" variant="outline" icon="refresh-cw" onPress={load} />
            <Button label="Back" variant="outline" onPress={() => navigation.goBack()} />
            <Button
              label="Get help"
              icon="headphones"
              onPress={() =>
                navigation.navigate('CreateSupportTicket', {
                  category: 'TRANSFER',
                  subject: 'Issue with a transaction',
                  description: 'I have a question about a transaction that would not load.',
                })
              }
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  const amountMinor = detail?.amountMinor ?? preview?.amountMinor ?? null;
  const currency = detail?.currency ?? preview?.currency ?? 'NGN';
  const status = detail?.status ?? preview?.status ?? null;
  const narration = detail ? (detail.narration ?? null) : (preview?.narration ?? null);
  const type = detail?.type ?? preview?.type ?? null;
  const createdAt = detail?.createdAt ?? preview?.createdAt ?? null;
  const settled = (status ?? '').toUpperCase() === 'COMPLETED';
  const baseExplanation = STATUS_EXPLANATIONS[(status ?? '').toUpperCase()];
  /**
   * ARENA 20 review finding — terminal rejections (transfer FAILED/CANCELLED, funding REJECTED)
   * posted no ledger movement: the breakdown must present the amount as an attempt and state
   * "Nothing debited" instead of implying a debit. Pending/unknown outcomes are untouched.
   */
  const normalizedStatus = (status ?? '').toUpperCase();
  const definitiveRejection =
    (type === 'WALLET_TRANSFER' &&
      (normalizedStatus === 'FAILED' || normalizedStatus === 'CANCELLED')) ||
    (type === 'FUNDING' && normalizedStatus === 'REJECTED');
  // Raw backend failure text can carry internal identifiers (ledger account UUIDs, machine
  // codes); only the mapped customer-facing sentence is ever rendered here.
  const explanation = definitiveRejection
    ? 'This transaction did not go through and nothing was debited. The amount shown is what was attempted.'
    : baseExplanation;
  const failureCopy = customerFailureCopy(
    detail?.failureCode,
    detail?.failureMessage,
    definitiveRejection,
  );

  const recipientName = detail?.counterparty?.displayName ?? null;
  const fullTitle =
    type === 'FUNDING'
      ? 'Wallet funding'
      : type === 'WALLET_TRANSFER'
        ? recipientName
          ? `Transfer to ${recipientName}`
          : 'Wallet transfer'
        : transactionTypeLabel(type);
  const compactLongName = width <= 340 && (recipientName?.length ?? 0) > 20;
  const compactLongReference = width <= 340 && (reference?.length ?? 0) > 25;
  const showStackedTitle = type === 'WALLET_TRANSFER' && Boolean(recipientName);

  const feeMinor = detail?.feeMinor ?? null;
  const vatMinor = detail?.vatMinor ?? null;
  const totalDebitMinor = detail?.totalDebitMinor ?? null;
  const numericAmount = Number(amountMinor ?? 0) || 0;
  const numericFee = Number(feeMinor ?? 0) || 0;
  const numericVat = Number(vatMinor ?? 0) || 0;
  const feeKnown = feeMinor !== null && feeMinor !== undefined && feeMinor !== '';
  const totalMinor =
    totalDebitMinor !== null && totalDebitMinor !== undefined && totalDebitMinor !== ''
      ? totalDebitMinor
      : feeKnown
        ? numericAmount + numericFee + numericVat
        : null;

  const helpDescription = [
    'I have a question about this transaction:',
    `- Reference: ${reference ?? 'N/A'}`,
    `- Amount: ${currency} ${formatMinor(amountMinor)}`,
    `- Status: ${statusLabel(status)}`,
    '',
    'Details: ',
  ].join('\n');

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <View style={styles.heroTop}>
            <View style={styles.heroTile}>
              <Feather name="send" size={22} color={theme.colors.board.green} />
            </View>
            <View style={styles.heroTitleBlock}>
              {showStackedTitle ? (
                <>
                  <Text style={styles.heroTitleSmall}>Transfer to</Text>
                  <Text style={styles.heroTitle}>{recipientName}</Text>
                </>
              ) : (
                <Text style={styles.heroTitle}>{fullTitle}</Text>
              )}
            </View>
            {!compactLongName && status ? <StatusBadge status={statusTone(status)} /> : null}
          </View>
          {compactLongName && status ? <StatusBadge status={statusTone(status)} /> : null}

          <Text
            style={styles.heroAmount}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.55}
          >
            {formatMinor(amountMinor)}
          </Text>
          <Text style={styles.heroDate}>{formatDateTime(createdAt)}</Text>
          {narration && narration !== fullTitle ? (
            <Text style={styles.heroNarration}>{narration}</Text>
          ) : null}
        </View>

        <Text style={styles.sectionTitle}>Breakdown</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <Text style={styles.rowLabel}>
              {definitiveRejection ||
              ['FAILED', 'CANCELLED', 'EXPIRED', 'REJECTED'].includes(normalizedStatus)
                ? 'Attempted amount'
                : 'Amount sent'}
            </Text>
            <Text style={styles.rowValue}>{formatMinor(amountMinor)}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.rowLabel}>Fee</Text>
            <Text style={styles.rowValue}>
              {definitiveRejection ? '₦0.00' : feeKnown ? formatMinor(feeMinor) : '—'}
            </Text>
          </View>
          {numericVat > 0 && !definitiveRejection ? (
            <View style={styles.row}>
              <Text style={styles.rowLabel}>VAT</Text>
              <Text style={styles.rowValue}>{formatMinor(vatMinor)}</Text>
            </View>
          ) : null}
          {definitiveRejection ? (
            <View style={[styles.row, styles.totalRow]}>
              <Text style={styles.totalLabel}>Nothing debited</Text>
              <Text style={styles.totalValue}>{formatMinor(0)}</Text>
            </View>
          ) : (
            <View style={[styles.row, styles.totalRow]}>
              <Text style={styles.totalLabel}>Total</Text>
              <Text style={styles.totalValue}>{formatMinor(totalMinor)}</Text>
            </View>
          )}
        </View>

        {reference ? (
          <View style={styles.card}>
            <View style={styles.referenceRow}>
              {compactLongReference ? (
                <View style={styles.referenceStack}>
                  <Text style={styles.referenceLabel}>Reference</Text>
                  <Text style={styles.stackedReferenceValue} selectable>
                    {reference}
                  </Text>
                </View>
              ) : (
                <>
                  <Text style={styles.referenceLabel}>Reference</Text>
                  <Text style={styles.referenceValue} selectable>
                    {reference}
                  </Text>
                </>
              )}
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Copy reference"
                accessibilityState={{ disabled: !detail }}
                disabled={!detail}
                onPress={copyReference}
                style={[styles.copyButton, !detail && styles.copyButtonDisabled]}
                hitSlop={8}
              >
                <Feather
                  name={copied ? 'check' : 'copy'}
                  size={20}
                  color={copied ? theme.colors.board.green : theme.colors.board.greenDeep}
                />
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {!!copyError && (
          <Text style={styles.copyError} accessibilityRole="alert">
            {copyError}
          </Text>
        )}
        {copied && !copyError ? (
          <Text style={styles.copyDone} accessibilityLiveRegion="polite">
            Reference copied.
          </Text>
        ) : null}

        {!settled && !!explanation && (
          <View style={styles.noteCard}>
            <Text style={styles.noteTitle}>
              {settled ? 'Settled transaction' : `Status: ${statusLabel(status)}`}
            </Text>
            <Text style={styles.noteBody}>{explanation}</Text>
          </View>
        )}
        {!!failureCopy && (
          <View style={styles.failureCard}>
            <Text style={styles.failureTitle}>Why it did not go through</Text>
            <Text style={styles.failureBody}>{failureCopy}</Text>
          </View>
        )}

        {!!error && (
          <View style={styles.errorCard} accessibilityRole="alert">
            <Text style={styles.errorTitle}>Receipt unavailable</Text>
            <Text style={styles.errorBody}>
              {error} Your transaction history still shows the recorded status.
            </Text>
            <Button label="Try again" variant="outline" icon="refresh-cw" onPress={load} />
          </View>
        )}

        <View style={styles.actions}>
          <Button
            label="Receipt"
            icon="file-text"
            variant="mint"
            testID="open-transaction-receipt"
            disabled={!detail}
            style={styles.actionButton}
            onPress={() =>
              navigation.navigate('TransactionReceipt', {
                transactionId,
                preview: {
                  type,
                  narration,
                  reference,
                  amountMinor,
                  currency,
                  status,
                  createdAt,
                },
              })
            }
          />
          <Button
            label="Get help"
            icon="headphones"
            testID="transaction-get-help"
            style={styles.actionButton}
            onPress={() =>
              navigation.navigate('CreateSupportTicket', {
                category: type === 'FUNDING' ? 'FUNDING' : 'TRANSFER',
                subject: reference
                  ? `Issue with transaction ${reference}`
                  : 'Issue with a transaction',
                description: helpDescription,
              })
            }
          />
        </View>

        {settled && !!explanation && (
          <View style={styles.noteCard}>
            <Text style={styles.noteTitle}>
              {settled ? 'Settled transaction' : `Status: ${statusLabel(status)}`}
            </Text>
            <Text style={styles.noteBody}>{explanation}</Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.neutral.white },
  content: { padding: theme.spacing.lg, paddingBottom: theme.spacing.huge, gap: theme.spacing.md },
  hero: {
    backgroundColor: theme.colors.board.mint,
    borderRadius: 20,
    padding: theme.spacing.lg,
    gap: theme.spacing.xs,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    marginBottom: theme.spacing.xs,
  },
  heroTile: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: theme.colors.board.mintStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitleBlock: { flex: 1 },
  heroTitleSmall: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.board.ink,
    fontWeight: theme.typography.weights.regular,
  },
  heroTitle: {
    fontSize: theme.typography.sizes.md,
    color: theme.colors.board.ink,
    fontWeight: theme.typography.weights.bold,
  },
  heroAmount: {
    fontSize: 34,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    marginTop: theme.spacing.xs,
  },
  heroDate: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.board.ink,
    marginTop: 2,
  },
  heroNarration: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    marginTop: 2,
  },
  sectionTitle: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    marginTop: theme.spacing.xs,
  },
  card: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.md,
    gap: theme.spacing.md,
  },
  rowLabel: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
  },
  rowValue: {
    flexShrink: 1,
    textAlign: 'right',
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.board.ink,
    fontWeight: theme.typography.weights.medium,
  },
  copyError: { color: theme.colors.feedback.error, fontSize: theme.typography.sizes.sm },
  copyDone: { color: theme.colors.board.greenDeep, fontSize: theme.typography.sizes.sm },
  totalRow: {
    backgroundColor: theme.colors.board.cream,
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 14,
  },
  totalLabel: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.board.ink,
    fontWeight: theme.typography.weights.bold,
  },
  totalValue: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.board.ink,
    fontWeight: theme.typography.weights.bold,
  },
  referenceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.xxs,
    gap: theme.spacing.sm,
  },
  referenceStack: { flex: 1, gap: theme.spacing.xxs },
  stackedReferenceValue: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.board.ink,
    fontWeight: theme.typography.weights.medium,
  },
  referenceLabel: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
  },
  referenceValue: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.board.ink,
    fontWeight: theme.typography.weights.medium,
    flex: 1,
    textAlign: 'right',
  },
  copyButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyButtonDisabled: { opacity: 0.45 },
  noteCard: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    padding: theme.spacing.lg,
    gap: theme.spacing.xs,
  },
  noteTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.greenDeep,
  },
  noteBody: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.charcoal,
    lineHeight: 20,
  },
  failureCard: {
    backgroundColor: theme.colors.feedback.errorLight,
    borderRadius: 14,
    padding: theme.spacing.lg,
    gap: theme.spacing.xs,
  },
  failureTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.feedback.error,
  },
  failureBody: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.charcoal,
    lineHeight: 20,
  },

  errorCard: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  errorTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.feedback.error,
  },
  errorBody: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.charcoal,
    lineHeight: 20,
  },
  actions: {
    flexDirection: 'row',
    gap: theme.spacing.sm,
    marginTop: theme.spacing.sm,
  },
  actionButton: { flex: 1 },
});
