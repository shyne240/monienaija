import React, { useCallback, useRef, useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { RouteProp, useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { theme } from '../../theme';
import { BrandWordmark } from '../../components/BrandWordmark';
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
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

type ScreenRoute = RouteProp<RootStackParamList, 'TransactionReceipt'>;
type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'TransactionReceipt'>;

const SCALLOP_DOTS = Array.from({ length: 16 }, (_, index) => index);

/**
 * ARENA 20 — Board 02 receipt: official wordmark, scalloped ticket edge, recipient hero with the
 * human status pill, Amount / Date / Reference rows with an icon copy control, and the approved
 * Download (pale mint) + Share (orange) action pair. The amount is a clean naira figure — the
 * currency code is never prefixed onto `formatMinor`.
 */
export const TransactionReceiptScreen: React.FC = () => {
  const route = useRoute<ScreenRoute>();
  const navigation = useNavigation<NavigationProp>();
  const { transactionId, preview } = route.params;
  const [detail, setDetail] = useState<TransactionDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [shareError, setShareError] = useState('');
  const [downloadError, setDownloadError] = useState('');
  const [copyError, setCopyError] = useState('');
  const detailRef = useRef<TransactionDetail | null>(null);

  const load = useCallback(async () => {
    setError('');
    setShareError('');
    setDownloadError('');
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
  const amountMinor = detail?.amountMinor ?? preview?.amountMinor ?? null;
  const status = detail?.status ?? preview?.status ?? null;
  const narration = detail?.narration ?? preview?.narration ?? null;
  const type = detail?.type ?? preview?.type ?? null;
  const createdAt = detail?.createdAt ?? preview?.createdAt ?? null;
  const recipientName = detail?.counterparty?.displayName ?? narration ?? null;
  const fullTitle =
    type === 'FUNDING'
      ? 'Wallet funding'
      : type === 'WALLET_TRANSFER'
        ? recipientName
          ? `Transfer to ${recipientName}`
          : 'Wallet transfer'
        : transactionTypeLabel(type);
  const showStackedTitle = type === 'WALLET_TRANSFER' && Boolean(recipientName);
  // Board 02 shows a clean naira amount; formatMinor already carries the symbol.
  const amount = formatMinor(amountMinor);
  const receivingNumber =
    detail?.counterparty?.receivingNumber ?? detail?.counterparty?.beneficiaryPhone ?? null;
  const receivingDigits = receivingNumber?.replace(/\D/g, '') ?? '';
  const maskedNumber = receivingDigits ? `•••• ${receivingDigits.slice(-4)}` : null;
  const receiptText = [
    'MonieNaija receipt',
    fullTitle,
    maskedNumber,
    `Amount: ${amount}`,
    `Date: ${formatDateTime(createdAt)}`,
    status ? `Status: ${statusLabel(status)}` : null,
    reference ? `Reference: ${reference}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const copyReceipt = useCallback(async () => {
    if (!detail) return;
    try {
      await Clipboard.setStringAsync(receiptText);
      setCopyError('');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setCopyError('Copy did not work on this device.');
    }
  }, [detail, receiptText]);

  const shareReceipt = useCallback(async () => {
    if (!detail) return;
    setShareError('');
    try {
      await Share.share({
        title: 'MonieNaija receipt',
        message: receiptText,
      });
    } catch {
      setShareError('The receipt could not be shared on this device.');
    }
  }, [detail, receiptText]);

  const downloadReceipt = useCallback(async () => {
    if (!detail) return;
    setDownloadError('');
    setIsDownloading(true);
    try {
      const directory = FileSystem.documentDirectory ?? FileSystem.cacheDirectory;
      if (!directory) throw new Error('No local receipt directory is available.');
      const safeReference = (reference ?? transactionId)
        .replace(/[^a-zA-Z0-9_-]/g, '-')
        .slice(0, 80);
      const fileUri = `${directory}MonieNaija-${safeReference}.txt`;
      await FileSystem.writeAsStringAsync(fileUri, receiptText);
      if (!(await Sharing.isAvailableAsync())) {
        throw new Error('File sharing is not available.');
      }
      await Sharing.shareAsync(fileUri, {
        mimeType: 'text/plain',
        UTI: 'public.plain-text',
        dialogTitle: 'Save receipt',
      });
    } catch {
      setDownloadError('The receipt could not be downloaded on this device.');
    } finally {
      setIsDownloading(false);
    }
  }, [detail, receiptText, reference, transactionId]);

  if (isLoading) {
    return <LoadingState message="Loading receipt…" />;
  }

  if (error && !detail && !preview) {
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.errorCard} accessibilityRole="alert">
            <Text style={styles.errorTitle}>Receipt unavailable</Text>
            <Text style={styles.errorBody}>
              {error} The transaction history still shows the recorded status.
            </Text>
            <Button label="Try again" variant="outline" icon="refresh-cw" onPress={load} />
            <Button label="Back" variant="outline" onPress={() => navigation.goBack()} />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.ticketWrap}>
          <View style={styles.ticket}>
            <View style={styles.brandRow}>
              <BrandWordmark />
            </View>

            <View style={styles.rule} />

            <View style={styles.hero}>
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
                {maskedNumber ? <Text style={styles.maskedNumber}>{maskedNumber}</Text> : null}
              </View>
              {status ? <StatusBadge status={statusTone(status)} /> : null}
            </View>

            <View style={styles.rule} />

            <ReceiptRow label="Amount" value={amount} strong />
            <ReceiptRow label="Date" value={formatDateTime(createdAt)} />
            {reference ? (
              <View style={styles.row}>
                <Text style={styles.rowLabel}>Reference</Text>
                <View style={styles.referenceValueRow}>
                  <Text style={styles.referenceValue} selectable>
                    {reference}
                  </Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Copy receipt"
                    accessibilityState={{ disabled: !detail }}
                    disabled={!detail}
                    onPress={copyReceipt}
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
          </View>

          {/* Scalloped ticket edge: page-coloured dots straddle the mint outline. */}
          <View pointerEvents="none" style={[styles.edge, styles.edgeTop]}>
            {SCALLOP_DOTS.map((index) => (
              <View key={`t${index}`} style={[styles.scallopDot, styles.scallopTop]} />
            ))}
          </View>
          <View pointerEvents="none" style={[styles.edge, styles.edgeBottom]}>
            {SCALLOP_DOTS.map((index) => (
              <View key={`b${index}`} style={[styles.scallopDot, styles.scallopBottom]} />
            ))}
          </View>
        </View>

        {error ? (
          <View style={styles.errorCard} accessibilityRole="alert">
            <Text style={styles.errorTitle}>Receipt unavailable</Text>
            <Text style={styles.errorBody}>
              {error} The transaction history still shows the recorded status.
            </Text>
            <Button label="Try again" variant="outline" icon="refresh-cw" onPress={load} />
          </View>
        ) : null}
        {shareError ? (
          <Text style={styles.inlineError} accessibilityRole="alert">
            {shareError}
          </Text>
        ) : null}
        {downloadError ? (
          <Text style={styles.inlineError} accessibilityRole="alert">
            {downloadError}
          </Text>
        ) : null}
        {copyError ? (
          <Text style={styles.inlineError} accessibilityRole="alert">
            {copyError}
          </Text>
        ) : null}
        {copied && !copyError ? (
          <Text style={styles.copyDone} accessibilityLiveRegion="polite">
            Receipt copied.
          </Text>
        ) : null}

        <View style={styles.actions}>
          <Button
            label="Download"
            icon="download"
            variant="mint"
            testID="download-receipt"
            onPress={downloadReceipt}
            disabled={!detail}
            loading={isDownloading}
            style={styles.actionButton}
          />
          <Button
            label="Share"
            icon="share-2"
            variant="accent"
            testID="share-receipt"
            onPress={shareReceipt}
            disabled={!detail}
            style={styles.actionButton}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const ReceiptRow: React.FC<{ label: string; value: string; strong?: boolean }> = ({
  label,
  value,
  strong,
}) => (
  <View style={styles.row}>
    <Text style={styles.rowLabel}>{label}</Text>
    <Text style={strong ? styles.rowValueStrong : styles.rowValue}>{value}</Text>
  </View>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.neutral.white },
  content: { padding: theme.spacing.lg, paddingBottom: theme.spacing.huge, gap: theme.spacing.md },
  ticketWrap: { position: 'relative' },
  ticket: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: theme.colors.board.mintLine,
    paddingHorizontal: theme.spacing.lg,
    paddingTop: theme.spacing.lg,
    paddingBottom: theme.spacing.lg,
  },
  edge: {
    position: 'absolute',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  edgeTop: { top: -8, left: 12, right: 12 },
  edgeBottom: { bottom: -8, left: 12, right: 12 },
  scallopDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: theme.colors.neutral.white,
    borderWidth: 1,
    borderColor: theme.colors.board.mintLine,
  },
  scallopTop: {
    borderTopColor: 'transparent',
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  scallopBottom: {
    borderBottomColor: 'transparent',
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  brandRow: { alignItems: 'flex-start' },
  rule: {
    height: 1,
    backgroundColor: theme.colors.board.hairline,
    marginVertical: theme.spacing.lg,
  },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
  },
  heroTile: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: theme.colors.board.mintSoft,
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
  maskedNumber: {
    color: theme.colors.neutral.slate,
    fontSize: theme.typography.sizes.sm,
    letterSpacing: 1,
    marginTop: 2,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: theme.spacing.sm + 2,
    gap: theme.spacing.md,
  },
  rowLabel: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.sm },
  rowValue: {
    flexShrink: 1,
    textAlign: 'right',
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
  },
  rowValueStrong: {
    flexShrink: 1,
    textAlign: 'right',
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
  },
  referenceValueRow: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  referenceValue: {
    flexShrink: 1,
    textAlign: 'right',
    color: theme.colors.board.ink,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
  },
  copyButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.board.mintSoft,
  },
  copyButtonDisabled: { opacity: 0.45 },
  errorCard: {
    backgroundColor: theme.colors.feedback.errorLight,
    borderRadius: 14,
    padding: theme.spacing.lg,
    gap: theme.spacing.sm,
  },
  errorTitle: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
  },
  errorBody: { color: theme.colors.neutral.charcoal, fontSize: theme.typography.sizes.sm },
  copyDone: {
    color: theme.colors.board.greenDeep,
    textAlign: 'center',
    fontSize: theme.typography.sizes.sm,
  },
  inlineError: {
    color: theme.colors.feedback.error,
    textAlign: 'center',
    fontSize: theme.typography.sizes.sm,
  },
  actions: { flexDirection: 'row', gap: theme.spacing.sm },
  actionButton: { flex: 1 },
});
