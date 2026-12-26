import React, { useEffect, useState } from 'react';
import { ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../../theme';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { Hero, Notice, Rows } from '../../../components/Kit';
import { CashInProgress } from '../../../components/CashInProgress';
import { Button } from '../../../components/Button';
import { AgentReceipt, receiptFromCashToCashResult } from '../../../components/AgentReceipt';
import { formatNairaFromMinor } from '../../../utils/format';
import { maskPhoneNumber } from './CashToCashRecipientScreen';
import { clearPendingTransferCode, consumePendingTransferCode } from '../../../services/agent-api';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Cash→Cash — Step 4: Display-Once Result & Receipt (V1-AGENT-MOBILE-07 / C2C-5 / C2C-8 + ARENA 1 Locator).
 *
 * CRITICAL SECURITY DISCIPLINE:
 * - transferCode is consumed once from in-memory handover and held only in
 *   ephemeral component state during this render.
 * - transferCode is NEVER placed in navigation params, NEVER in Zustand, NEVER in
 *   TanStack Query, NEVER in SecureStore, NEVER in logs, NEVER in AgentReceipt,
 *   and NEVER in public locator copy/share text or receipt share text.
 * - Six-digit transferNumber is rendered strictly as text preserving leading zeros
 *   (e.g. "000042") alongside normalized senderPhone, clearly separated from the
 *   secret one-time transferCode.
 * - On component unmount / screen exit, all transferCode references are cleared.
 */
export const CashToCashSuccessScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'CashToCashSuccess'>>();
  const { result } = route.params;

  // Single-use retrieval from ephemeral in-memory handover.
  const [transferCode, setTransferCode] = useState<string | null>(() =>
    consumePendingTransferCode(),
  );
  const [copyFeedback, setCopyFeedback] = useState('');

  // Strict cleanup on exit/unmount
  useEffect(() => {
    return () => {
      setTransferCode(null);
      clearPendingTransferCode();
    };
  }, []);

  const replayed = result.replayed === true || result.status === 'REPLAYED';
  const receipt = receiptFromCashToCashResult(result);
  const collectMinor = result.totalMinor || result.principalMinor || result.amountMinor;
  /**
   * Share built here rather than via the shared locator builder: that payload
   * also carries the full beneficiary phone, which locating a transfer does not need.
   * Only the locator contract fields (sender phone + exact 6-digit transfer number), the
   * amount and the next step are shared — never the secret code, PIN or OTP.
   */
  const publicLocatorShareText =
    typeof result.transferNumber === 'string' &&
    /^[0-9]{6}$/.test(result.transferNumber) &&
    typeof result.senderPhone === 'string' &&
    result.senderPhone.trim().length > 0
      ? [
          'How to collect your MonieNaija cash',
          `6-digit transfer number: ${result.transferNumber}`,
          `Sender phone: ${result.senderPhone}`,
          `Amount to collect: ${formatNairaFromMinor(result.principalMinor || result.amountMinor)}`,
          'Go to any MonieNaija agent with this number, the sender’s phone number and the secret code. We will also send a code to the receiver’s phone.',
        ].join('\n')
      : null;

  const handleShareLocator = () => {
    if (!publicLocatorShareText) return;
    void Share.share({ message: publicLocatorShareText });
  };

  const handleCopyLocator = async () => {
    if (!publicLocatorShareText) return;
    const clipboard = (
      globalThis as unknown as {
        navigator?: { clipboard?: { writeText?: (text: string) => Promise<void> } };
      }
    ).navigator?.clipboard;
    if (clipboard?.writeText) {
      try {
        await clipboard.writeText(publicLocatorShareText);
        setCopyFeedback('Copied. The secret code is not in it.');
        return;
      } catch {
        // Fall through to React Native Share sheet if browser/runtime clipboard is unavailable.
      }
    }
    await Share.share({ message: publicLocatorShareText });
    setCopyFeedback('Ready to share. The secret code is not in it.');
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <CashInProgress step="complete" />
      {/* Making a transfer is not paying it out, so this never shows a "paid" tick. */}
      <Hero
        icon={replayed ? 'clock' : 'check'}
        title={replayed ? 'Already done' : 'Transfer created'}
        titleTestID="c2c-success-title"
        amount={formatNairaFromMinor(result.principalMinor || result.amountMinor)}
      >
        <Text style={styles.heroText} testID="c2c-awaiting-claim-pill">
          {replayed
            ? 'This was already done. Nothing was sent twice.'
            : 'Waiting to be collected. The receiver can collect it from any MonieNaija agent.'}
        </Text>
      </Hero>

      {!replayed && (
        <Notice icon="credit-card" title={`Take ${formatNairaFromMinor(collectMinor)} in cash now`}>
          {collectMinor === (result.principalMinor || result.amountMinor)
            ? 'Take this exact amount from the sender.'
            : `This is ${formatNairaFromMinor(result.principalMinor || result.amountMinor)} for the receiver, plus the fee and VAT.`}
        </Notice>
      )}

      {/* Safe to copy and share: never holds the secret code. */}
      {publicLocatorShareText && result.transferNumber && result.senderPhone && (
        <Card style={styles.block} testID="c2c-public-locator-card">
          <Text style={styles.cardTitle}>Give this to the receiver</Text>
          <Text selectable style={styles.transferNumber} testID="c2c-transfer-number">
            {result.transferNumber}
          </Text>
          <Rows
            rows={[
              { label: 'Sender’s phone', value: result.senderPhone, testID: 'c2c-sender-phone' },
            ]}
          />
          <Text style={styles.muted} testID="c2c-locator-instructions">
            The receiver needs both numbers, and the secret code below.
          </Text>
          <View style={styles.locatorActions}>
            <Button
              label="Copy"
              icon="copy"
              variant="outline"
              onPress={() => {
                void handleCopyLocator();
              }}
              testID="c2c-copy-locator-button"
              style={styles.locatorActionButton}
            />
            <Button
              label="Share"
              icon="share"
              variant="outline"
              onPress={handleShareLocator}
              testID="c2c-share-locator-button"
              style={styles.locatorActionButton}
            />
          </View>
          {!!copyFeedback && (
            <Text
              style={styles.muted}
              accessibilityLiveRegion="polite"
              testID="c2c-locator-copied-feedback"
            >
              {copyFeedback}
            </Text>
          )}
        </Card>
      )}

      {/* The secret code shows once and is kept apart from what can be shared. */}
      {transferCode ? (
        <Card style={[styles.block, styles.codeCard]} testID="c2c-transfer-code-card">
          <Text style={styles.cardTitle}>Secret code</Text>
          <Text
            selectable
            adjustsFontSizeToFit
            minimumFontScale={0.5}
            numberOfLines={1}
            style={styles.transferCode}
            testID="c2c-transfer-code"
          >
            {transferCode}
          </Text>
          <Text style={styles.warningText}>
            Write it down for the sender now. It shows only once. The sender should tell it only to
            the receiver ({maskPhoneNumber(result.beneficiaryPhone)}).
          </Text>
        </Card>
      ) : (
        <Notice tone="cream" icon="lock" title="Secret code" testID="c2c-replay-card">
          <Text style={styles.warningText} testID="c2c-replay-note">
            The secret code was shown once and cannot be shown again.
          </Text>
        </Notice>
      )}

      {/* Shared receipt (transferCode excluded by design). Its text-share is suppressed here:
          the shared share payload carries full phone numbers, so until AgentReceipt masks
          identifiers centrally the only shareable payload on this screen is the locator
          instructions above. */}
      <AgentReceipt receipt={receipt} showShare={false} testID="c2c-receipt" />

      <Button
        label="View transaction history"
        variant="outline"
        onPress={() =>
          navigation.reset({ index: 1, routes: [{ name: 'Home' }, { name: 'Transactions' }] })
        }
        testID="c2c-success-history"
      />
      <Button
        label="Send more cash"
        variant="outline"
        onPress={() => navigation.reset({ index: 0, routes: [{ name: 'CashToCash' }] })}
        testID="c2c-success-new"
      />
      <Button
        label="Done"
        onPress={() => navigation.reset({ index: 0, routes: [{ name: 'Home' }] })}
        testID="c2c-success-done"
      />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    padding: theme.spacing.lg,
    paddingBottom: theme.spacing.xxl,
    backgroundColor: brand.surface.page,
    gap: theme.spacing.sm,
  },
  transferNumber: {
    fontSize: 28,
    fontWeight: theme.typography.weights.bold,
    letterSpacing: 6,
    color: brand.ink.body,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
    marginVertical: theme.spacing.xs,
  },
  // Stacked: two long outline labels side by side cramp/wrap at 320px (board 05 stacks them).
  locatorActions: {
    flexDirection: 'column',
    gap: theme.spacing.xs,
    marginTop: theme.spacing.xs,
  },
  locatorActionButton: {
    alignSelf: 'stretch',
  },
  codeCard: {
    backgroundColor: brand.wash.cream,
    borderColor: brand.alert.amberWash,
    borderWidth: 2,
    alignItems: 'center',
    paddingVertical: theme.spacing.lg,
    marginBottom: theme.spacing.xs,
  },
  transferCode: {
    fontSize: 32,
    fontWeight: theme.typography.weights.bold,
    letterSpacing: 4,
    color: brand.ink.strong,
    fontVariant: ['tabular-nums'],
    marginVertical: theme.spacing.sm,
    textAlign: 'center',
  },
  muted: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    textAlign: 'center',
  },
  block: { gap: theme.spacing.md },
  cardTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  heroText: {
    fontSize: theme.typography.sizes.sm,
    lineHeight: 20,
    color: brand.ink.body,
    textAlign: 'center',
  },
  warningText: { fontSize: theme.typography.sizes.sm, lineHeight: 20, color: brand.ink.body },
});
