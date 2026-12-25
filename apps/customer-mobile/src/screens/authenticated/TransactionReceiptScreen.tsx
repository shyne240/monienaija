import React, { useCallback, useRef, useState } from 'react';
import { SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { RouteProp, useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import * as Clipboard from 'expo-clipboard';

import { theme } from '../../theme';
import { BrandWordmark } from '../../components/BrandWordmark';
import { Button } from '../../components/Button';
import { LoadingState } from '../../components/LoadingState';
import { StatusBadge } from '../../components/StatusBadge';
import { CustomerAccountApi, type TransactionDetail } from '../../services/customer-account';
import { useBankName } from '../../services/bank-directory';
import { statusTone } from '../../services/presentation';
import {
  RECEIPT_PDF_AVAILABLE,
  saveReceiptImage,
  saveReceiptPdf,
  shareReceiptImage,
  shareReceiptPdf,
} from '../../services/receipt-image';
import {
  breakable,
  describeTransaction,
  maskNumber,
  receiptLines,
} from '../../services/receipt-view';
import { RootStackParamList } from '../../navigation/types';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

type ScreenRoute = RouteProp<RootStackParamList, 'TransactionReceipt'>;
type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'TransactionReceipt'>;

const SCALLOP_DOTS = Array.from({ length: 16 }, (_, index) => index);

/** Lets the screen redraw before the picture is taken. */
const nextFrame = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

/**
 * The receipt card: official wordmark, scalloped edge, who the money went to or came from, then
 * every recorded fact. Download saves this card to the phone's photos and Share sends the same
 * picture; the copy control stays on screen but is left out of the picture.
 */
export const TransactionReceiptScreen: React.FC = () => {
  const route = useRoute<ScreenRoute>();
  const navigation = useNavigation<NavigationProp>();
  const { transactionId, preview } = route.params;
  const [detail, setDetail] = useState<TransactionDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<'download' | 'share' | null>(null);
  const [saved, setSaved] = useState('');
  /** Which button is waiting for the customer to choose image or PDF. */
  const [choosing, setChoosing] = useState<'download' | 'share' | null>(null);
  const [owner, setOwner] = useState<{ name: string | null; number: string | null }>({
    name: null,
    number: null,
  });
  const cardRef = useRef<View>(null);
  const bankName = useBankName();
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
      // The customer's own name completes the From and To lines. Without it the receipt still shows
      // everything recorded about the transaction itself.
      const home = await CustomerAccountApi.dashboard().catch(() => null);
      setOwner({
        name: home?.profile?.displayName ?? home?.profile?.legalName ?? null,
        number: home?.receivingIdentity ?? null,
      });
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
  const shown = (detail ??
    (preview ? { id: transactionId, ...preview } : null)) as TransactionDetail | null;
  const status = shown?.status ?? null;
  const wording = describeTransaction(
    shown?.type,
    shown?.direction,
    shown?.counterparty?.displayName,
    status,
  );
  const lines = shown ? receiptLines(shown, owner, bankName) : [];
  const maskedNumber = maskNumber(
    detail?.counterparty?.receivingNumber ?? detail?.counterparty?.beneficiaryPhone,
  );
  const receiptText = [
    'MonieNaija receipt',
    [wording.lead, wording.title].filter(Boolean).join(' '),
    ...lines.map((line) => `${line.label}: ${line.value.replace(/\n/g, ', ')}`),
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

  const withPicture = useCallback(
    async (
      action: 'download' | 'share',
      run: (card: React.RefObject<View>, name: string) => Promise<void>,
      done: string,
    ) => {
      if (!detail) return;
      setShareError('');
      setDownloadError('');
      setSaved('');
      setChoosing(null);
      setBusy(action);
      try {
        await nextFrame();
        const name = (reference ?? transactionId).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80);
        await run(cardRef, `MonieNaija-${name}`);
        if (action === 'download') setSaved(done);
      } catch (caught) {
        // The customer closed the folder chooser: nothing went wrong.
        if (caught instanceof Error && caught.message === 'CANCELLED') return;
        if (action === 'share') setShareError('The receipt could not be shared on this device.');
        else
          setDownloadError(
            caught instanceof Error && caught.message === 'PHOTO_PERMISSION'
              ? 'Allow MonieNaija to save photos, then try again. You can also use Share.'
              : 'The receipt could not be downloaded on this device.',
          );
      } finally {
        setBusy(null);
      }
    },
    [detail, reference, transactionId],
  );

  const asImage = (action: 'download' | 'share') =>
    withPicture(
      action,
      action === 'download' ? saveReceiptImage : shareReceiptImage,
      'Receipt saved to your photos.',
    );
  const asPdf = (action: 'download' | 'share') =>
    withPicture(
      action,
      action === 'download' ? saveReceiptPdf : shareReceiptPdf,
      'Receipt saved as a PDF.',
    );
  const start = (action: 'download' | 'share') => {
    if (RECEIPT_PDF_AVAILABLE) setChoosing((current) => (current === action ? null : action));
    else void asImage(action);
  };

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
        <View ref={cardRef} collapsable={false} style={styles.ticketWrap}>
          <View style={styles.ticket}>
            <View style={styles.brandRow}>
              <BrandWordmark />
            </View>

            <View style={styles.rule} />

            <View style={styles.hero}>
              <View style={styles.heroTile}>
                <Feather
                  name={wording.direction === 'IN' ? 'arrow-down-left' : 'send'}
                  size={22}
                  color={theme.colors.board.green}
                />
              </View>
              <View style={styles.heroTitleBlock}>
                {wording.lead ? <Text style={styles.heroTitleSmall}>{wording.lead}</Text> : null}
                <Text style={styles.heroTitle}>{wording.title}</Text>
                {maskedNumber ? <Text style={styles.maskedNumber}>{maskedNumber}</Text> : null}
              </View>
              {status ? <StatusBadge status={statusTone(status)} /> : null}
            </View>

            <View style={styles.rule} />

            {lines.map((line) => (
              <ReceiptRow key={line.label} {...line} />
            ))}
            {reference ? (
              <View style={styles.row}>
                <Text style={styles.rowLabel}>Reference</Text>
                <View style={styles.referenceValueRow}>
                  <Text style={styles.referenceValue} selectable>
                    {breakable(reference)}
                  </Text>
                  {busy ? null : (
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
                  )}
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
        {saved ? (
          <Text style={styles.copyDone} accessibilityLiveRegion="polite">
            {saved}
          </Text>
        ) : null}
        {copied && !copyError ? (
          <Text style={styles.copyDone} accessibilityLiveRegion="polite">
            Receipt copied.
          </Text>
        ) : null}

        {choosing ? (
          <View style={styles.choice} testID="receipt-format">
            <Text style={styles.choiceTitle}>
              {choosing === 'download' ? 'Download as' : 'Share as'}
            </Text>
            <View style={styles.actions}>
              <Button
                label="Image"
                icon="image"
                variant="outline"
                testID="receipt-as-image"
                onPress={() => void asImage(choosing)}
                style={styles.actionButton}
              />
              <Button
                label="PDF"
                icon="file-text"
                variant="outline"
                testID="receipt-as-pdf"
                onPress={() => void asPdf(choosing)}
                style={styles.actionButton}
              />
            </View>
          </View>
        ) : null}

        <View style={styles.actions}>
          <Button
            label="Download"
            icon="download"
            variant="mint"
            testID="download-receipt"
            onPress={() => start('download')}
            disabled={!detail || busy !== null}
            loading={busy === 'download'}
            style={styles.actionButton}
          />
          <Button
            label="Share"
            icon="share-2"
            variant="accent"
            testID="share-receipt"
            onPress={() => start('share')}
            disabled={!detail || busy !== null}
            loading={busy === 'share'}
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
    <Text style={strong ? styles.rowValueStrong : styles.rowValue}>{breakable(value)}</Text>
  </View>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.neutral.white },
  content: { padding: theme.spacing.lg, paddingBottom: theme.spacing.huge, gap: theme.spacing.md },
  // Plain white with room for the scalloped edge, so the saved picture has clean margins.
  ticketWrap: { position: 'relative', backgroundColor: theme.colors.neutral.white, padding: 10 },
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
  edgeTop: { top: 2, left: 22, right: 22 },
  edgeBottom: { bottom: 2, left: 22, right: 22 },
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
    alignItems: 'flex-start',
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
  choice: { gap: theme.spacing.sm },
  choiceTitle: {
    color: theme.colors.neutral.slate,
    fontSize: theme.typography.sizes.sm,
    textAlign: 'center',
  },
  actions: { flexDirection: 'row', gap: theme.spacing.sm },
  actionButton: { flex: 1 },
});
