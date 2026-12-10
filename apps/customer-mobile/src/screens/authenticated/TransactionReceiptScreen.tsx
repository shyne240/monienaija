import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  SafeAreaView,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { theme } from '../../theme';
import { Button } from '../../components/Button';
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

type ScreenRoute = RouteProp<RootStackParamList, 'TransactionReceipt'>;
type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'TransactionReceipt'>;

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

  const load = useCallback(async () => {
    setError('');
    setShareError('');
    setDownloadError('');
    setIsLoading(true);
    try {
      setDetail(await CustomerAccountApi.transaction(transactionId));
    } catch (caught) {
      setDetail(null);
      setError(
        caught instanceof Error && caught.message
          ? caught.message
          : 'This receipt could not be loaded.',
      );
    } finally {
      setIsLoading(false);
    }
  }, [transactionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const reference = detail?.paymentReference ?? detail?.reference ?? preview?.reference ?? null;
  const amountMinor = detail?.amountMinor ?? preview?.amountMinor ?? null;
  const currency = detail?.currency ?? preview?.currency ?? 'NGN';
  const status = detail?.status ?? preview?.status ?? null;
  const narration = detail?.narration ?? preview?.narration ?? null;
  const type = detail?.type ?? preview?.type ?? null;
  const createdAt = detail?.createdAt ?? preview?.createdAt ?? null;
  const recipientName = detail?.counterparty?.displayName ?? narration ?? null;
  const title =
    type === 'FUNDING'
      ? 'Wallet funding'
      : type === 'WALLET_TRANSFER'
        ? recipientName
          ? `Transfer to ${recipientName}`
          : 'Wallet transfer'
        : transactionTypeLabel(type);
  const amount = `${currency} ${formatMinor(amountMinor)}`;
  const receivingNumber =
    detail?.counterparty?.receivingNumber ?? detail?.counterparty?.beneficiaryPhone ?? null;
  const receivingDigits = receivingNumber?.replace(/\D/g, '') ?? '';
  const maskedNumber = receivingDigits ? `•••• ${receivingDigits.slice(-4)}` : null;
  const receiptText = [
    'MonieNaija receipt',
    title,
    maskedNumber,
    `Amount: ${amount}`,
    `Date: ${formatDateTime(createdAt)}`,
    `Status: ${statusLabel(status)}`,
    reference ? `Reference: ${reference}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const copyReceipt = useCallback(async () => {
    if (!detail) return;
    try {
      await Clipboard.setStringAsync(receiptText);
      setCopied(true);
    } catch {
      setCopied(false);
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
    return (
      <View style={styles.loading} accessibilityRole="progressbar">
        <ActivityIndicator size="large" color={theme.colors.primary.main} />
        <Text style={styles.loadingText}>Loading receipt…</Text>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.receipt}>
          <View style={styles.brandRow}>
            <Text style={styles.brandMark}>◆</Text>
            <Text style={styles.brand}>monienaija</Text>
          </View>

          <View style={styles.hero}>
            <Text style={styles.title}>{title}</Text>
            {maskedNumber ? <Text style={styles.maskedNumber}>{maskedNumber}</Text> : null}
            <Text style={styles.amount}>{amount}</Text>
            <View style={styles.statusRow}>
              <StatusBadge status={statusTone(status)} />
              <Text style={styles.statusText}>{statusLabel(status)}</Text>
            </View>
          </View>

          <View style={styles.rule} />

          <ReceiptRow label="Amount" value={amount} />
          <ReceiptRow label="Date" value={formatDateTime(createdAt)} />
          {reference ? (
            <View style={styles.referenceRow}>
              <View style={styles.referenceCopy}>
                <Text style={styles.rowLabel}>Reference</Text>
                <Text style={styles.rowValue} selectable>
                  {reference}
                </Text>
              </View>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Copy receipt"
                accessibilityState={{ disabled: !detail }}
                disabled={!detail}
                onPress={copyReceipt}
                style={[styles.copyButton, !detail && styles.copyButtonDisabled]}
              >
                <Text style={styles.copyText}>{copied ? 'Copied' : 'Copy'}</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>

        {error ? (
          <View style={styles.errorCard} accessibilityRole="alert">
            <Text style={styles.errorTitle}>Receipt unavailable</Text>
            <Text style={styles.errorBody}>
              {error} The transaction history still shows the recorded status.
            </Text>
            <Button label="Try again" variant="outline" onPress={load} />
          </View>
        ) : null}
        {shareError ? <Text style={styles.shareError}>{shareError}</Text> : null}
        {downloadError ? <Text style={styles.shareError}>{downloadError}</Text> : null}

        <View style={styles.actions}>
          <View style={styles.actionRow}>
            <Button
              label="Download receipt"
              testID="download-receipt"
              onPress={downloadReceipt}
              disabled={!detail}
              loading={isDownloading}
              style={styles.actionButton}
            />
            <Button
              label="Share receipt"
              testID="share-receipt"
              variant="secondary"
              onPress={shareReceipt}
              disabled={!detail}
              style={styles.actionButton}
            />
          </View>
          <Button
            label="Get help"
            testID="receipt-get-help"
            variant="outline"
            onPress={() =>
              navigation.navigate('CreateSupportTicket', {
                category: type === 'FUNDING' ? 'FUNDING' : 'TRANSFER',
                subject: reference
                  ? `Issue with transaction ${reference}`
                  : 'Issue with a transaction',
                description: [
                  'I have a question about this transaction:',
                  `- Reference: ${reference ?? 'N/A'}`,
                  `- Amount: ${amount}`,
                  `- Status: ${statusLabel(status)}`,
                  '',
                  'Details: ',
                ].join('\n'),
              })
            }
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const ReceiptRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <View style={styles.row}>
    <Text style={styles.rowLabel}>{label}</Text>
    <Text style={styles.rowValue}>{value}</Text>
  </View>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.surface.cream },
  content: { padding: theme.spacing.lg, paddingBottom: theme.spacing.huge },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.colors.surface.cream,
  },
  loadingText: { marginTop: theme.spacing.md, color: theme.colors.neutral.slate },
  receipt: {
    backgroundColor: theme.colors.surface.white,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: theme.colors.surface.hairline,
    padding: theme.spacing.xl,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
  brandMark: { color: theme.colors.primary.main, fontSize: 22 },
  brand: {
    color: theme.colors.primary.main,
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
  },
  hero: { marginTop: theme.spacing.xl, gap: theme.spacing.sm },
  title: {
    color: theme.colors.neutral.charcoal,
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.semibold,
  },
  maskedNumber: {
    color: theme.colors.neutral.slate,
    fontSize: theme.typography.sizes.sm,
    letterSpacing: 1,
  },
  amount: {
    color: theme.colors.primary.dark,
    fontSize: 30,
    fontWeight: theme.typography.weights.bold,
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
  statusText: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.sm },
  rule: {
    height: 1,
    backgroundColor: theme.colors.surface.hairline,
    marginVertical: theme.spacing.lg,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.md,
  },
  rowLabel: { color: theme.colors.neutral.slate, fontSize: theme.typography.sizes.xs },
  rowValue: {
    flex: 1,
    textAlign: 'right',
    color: theme.colors.neutral.charcoal,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
  },
  referenceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing.sm,
    gap: theme.spacing.md,
  },
  referenceCopy: { flex: 1 },
  copyButton: {
    borderWidth: 1,
    borderColor: theme.colors.primary.main,
    borderRadius: 999,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.xs,
  },
  copyText: {
    color: theme.colors.primary.main,
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.semibold,
  },
  copyButtonDisabled: { opacity: 0.45 },
  errorCard: {
    backgroundColor: theme.colors.feedback.errorLight,
    borderRadius: 14,
    padding: theme.spacing.lg,
    marginTop: theme.spacing.md,
    gap: theme.spacing.sm,
  },
  errorTitle: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
  },
  errorBody: { color: theme.colors.neutral.charcoal, fontSize: theme.typography.sizes.sm },
  shareError: {
    color: theme.colors.feedback.error,
    marginTop: theme.spacing.md,
    textAlign: 'center',
  },
  actions: { marginTop: theme.spacing.lg, gap: theme.spacing.sm },
  actionRow: { flexDirection: 'row', gap: theme.spacing.sm },
  actionButton: { flex: 1 },
});
