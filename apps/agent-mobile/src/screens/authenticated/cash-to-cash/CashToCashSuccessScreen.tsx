import React, { useEffect, useState } from 'react';
import { ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import type { RouteProp} from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../../theme';

const { brand } = theme;
import { Card } from '../../../components/Card';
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
  /**
   * Share instructions built here rather than via the shared locator builder: that payload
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
          'MonieNaija Cash→Cash claim instructions',
          `6-digit transfer number: ${result.transferNumber}`,
          `Sender phone: ${result.senderPhone}`,
          `Amount beneficiary gets: ${formatNairaFromMinor(result.principalMinor || result.amountMinor)} ${result.currency}`,
          'Present this sender phone and 6-digit transfer number at a MonieNaija Agent, with the separate one-time secret code given privately to the beneficiary and beneficiary OTP verification. This transfer is awaiting claim; no cash has been paid out yet.',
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
        setCopyFeedback('Claim locator copied (secret code excluded).');
        return;
      } catch {
        // Fall through to React Native Share sheet if browser/runtime clipboard is unavailable.
      }
    }
    await Share.share({ message: publicLocatorShareText });
    setCopyFeedback('Claim locator ready to share (secret code excluded).');
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.hero}>
        {/* Board 05: clock + Awaiting claim, not a completion check — issuing is not claiming
            and no cash has been paid out at this point. */}
        <View style={styles.heroIcon}>
          <Text style={styles.heroIconText} accessibilityElementsHidden>
            ◷
          </Text>
        </View>
        <Text style={styles.heroTitle} accessibilityRole="header" testID="c2c-success-title">
          {replayed ? 'Already recorded' : 'Cash transfer created'}
        </Text>
        {!replayed && (
          <View style={styles.awaitingPill} testID="c2c-awaiting-claim-pill">
            <Text style={styles.awaitingPillText}>Awaiting claim</Text>
          </View>
        )}
        <Text style={styles.heroSubtitle}>
          {replayed
            ? 'This submission matched an earlier one (idempotent replay) — no new transfer was created.'
            : 'The transfer is created and awaiting claim. It has not been claimed and no cash has been paid out yet. An eligible claim can credit the beneficiary Customer wallet or the claiming Agent’s NGN float for cash payout; physical cash handover is separate from that ledger settlement.'}
        </Text>
      </View>

      {/* Public Claim Locator Card (safe to copy/share — NEVER includes transferCode) */}
      {publicLocatorShareText && result.transferNumber && result.senderPhone && (
        <Card style={styles.locatorCard} testID="c2c-public-locator-card">
          <Text style={styles.locatorHeader}>Claim locator — safe to share</Text>
          <Text style={styles.locatorLabel}>6-Digit Transfer Number</Text>
          <Text selectable style={styles.transferNumber} testID="c2c-transfer-number">
            {result.transferNumber}
          </Text>
          <View style={styles.locatorRow}>
            <Text style={styles.locatorRowLabel}>Sender Phone (Normalized)</Text>
            <Text selectable style={styles.locatorRowValue} testID="c2c-sender-phone">
              {result.senderPhone}
            </Text>
          </View>
          <Text style={styles.locatorNote} testID="c2c-locator-instructions">
            Provide BOTH this 6-digit transfer number (keeping all leading zeros) and the normalized
            sender phone to locate the transfer at a claiming Agent. This public locator is NOT the
            secret transfer code.
          </Text>
          <View style={styles.locatorActions}>
            <Button
              label="Copy claim instructions"
              variant="outline"
              onPress={() => {
                void handleCopyLocator();
              }}
              testID="c2c-copy-locator-button"
              style={styles.locatorActionButton}
            />
            <Button
              label="Share instructions"
              variant="outline"
              onPress={handleShareLocator}
              testID="c2c-share-locator-button"
              style={styles.locatorActionButton}
            />
          </View>
          {!!copyFeedback && (
            <Text
              style={styles.copyFeedback}
              accessibilityLiveRegion="polite"
              testID="c2c-locator-copied-feedback"
            >
              {copyFeedback}
            </Text>
          )}
        </Card>
      )}

      {/* Prominent Display-Once Secret Transfer Code Card (strictly separated from public locator) */}
      {transferCode ? (
        <Card style={styles.codeCard} testID="c2c-transfer-code-card">
          <Text style={styles.codeCardHeader}>One-Time Secret Transfer Code</Text>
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
          <View style={styles.warningBox}>
            <Text style={styles.warningText}>
              DISPLAY-ONCE CODE: Share this secret code PRIVATELY ONLY with the named beneficiary (
              {maskPhoneNumber(result.beneficiaryPhone)}). Do NOT include this secret code in any
              public notification
              or ordinary share message. Redemption requires the public locator above PLUS this
              secret code and beneficiary OTP verification. Agent-cash mode also requires the
              claiming Agent&apos;s CASH_TO_CASH capability and transaction PIN. The code alone does
              not authorize physical cash handover and cannot be viewed again after leaving this
              screen.
            </Text>
          </View>
        </Card>
      ) : (
        <Card style={styles.card} testID="c2c-replay-card">
          <Text style={styles.muted} testID="c2c-replay-note">
            Transfer code was issued during initial creation and is not shown on replay or
            subsequent views.
          </Text>
        </Card>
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
        label="New Cash→Cash"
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
  hero: { alignItems: 'center', marginBottom: theme.spacing.sm },
  heroIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: brand.wash.mint,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: theme.spacing.sm,
  },
  heroIconText: { fontSize: 40, color: brand.green.dark },
  awaitingPill: {
    backgroundColor: brand.wash.cream,
    borderRadius: theme.radius.pill,
    paddingVertical: theme.spacing.xs,
    paddingHorizontal: theme.spacing.md,
    marginTop: theme.spacing.sm,
  },
  awaitingPillText: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.alert.amberInk,
  },
  heroTitle: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    textAlign: 'center',
  },
  heroSubtitle: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    textAlign: 'center',
    marginTop: theme.spacing.xs,
    lineHeight: 20,
  },
  card: {
    marginBottom: theme.spacing.xs,
  },
  locatorCard: {
    backgroundColor: brand.surface.page,
    borderColor: brand.green.hairline,
    borderWidth: 1.5,
    paddingVertical: theme.spacing.md,
    marginBottom: theme.spacing.xs,
    gap: theme.spacing.xs,
  },
  locatorHeader: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
    letterSpacing: 1.2,
    color: brand.ink.strong,
    textTransform: 'uppercase',
    textAlign: 'center',
  },
  locatorLabel: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    textAlign: 'center',
    marginTop: theme.spacing.xs,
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
  locatorRow: {
    flexDirection: 'column',
    alignItems: 'center',
    gap: theme.spacing.xxs,
    paddingVertical: theme.spacing.xs,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  locatorRowLabel: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
  },
  locatorRowValue: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.body,
    fontVariant: ['tabular-nums'],
  },
  locatorNote: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    lineHeight: 17,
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
  copyFeedback: {
    fontSize: theme.typography.sizes.xs,
    color: brand.green.dark,
    textAlign: 'center',
    marginTop: theme.spacing.xs,
  },
  codeCard: {
    backgroundColor: brand.wash.cream,
    borderColor: brand.alert.amberWash,
    borderWidth: 2,
    alignItems: 'center',
    paddingVertical: theme.spacing.lg,
    marginBottom: theme.spacing.xs,
  },
  codeCardHeader: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
    letterSpacing: 1.5,
    color: brand.alert.amberInk,
    textTransform: 'uppercase',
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
  warningBox: {
    backgroundColor: brand.surface.page,
    borderRadius: theme.radius.md,
    padding: theme.spacing.sm,
    marginTop: theme.spacing.xs,
  },
  warningText: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.body,
    fontWeight: theme.typography.weights.semibold,
    lineHeight: 16,
    textAlign: 'center',
  },
  muted: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    textAlign: 'center',
  },
});
