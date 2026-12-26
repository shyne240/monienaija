import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp} from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../../theme';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { Button } from '../../../components/Button';
import { AgentReceipt, receiptFromCashToCashClaimResult } from '../../../components/AgentReceipt';
import { formatNairaFromMinor } from '../../../utils/format';
import {
  clearPendingCashToCashLocatorClaim,
  loadPendingCashToCashLocatorClaim,
} from '../../../services/pending-operation';
import { useAuthStore } from '../../../store/auth-store';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Cash→Cash wallet or Agent-cash redemption — success and receipt.
 *
 * Wallet mode credits the beneficiary Customer. Cash mode debits unclaimed liability and credits
 * the authenticated Agent's NGN float; physical handover remains separate from this ledger event.
 * The shared receipt contains no transfer code, OTP, Agent PIN, internal journal ID, or customer UUID.
 */
export const CashToCashClaimSuccessScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'CashToCashClaimSuccess'>>();
  const { result, customerDisplay, customerReceivingNumber, pendingLocatorClaim } = route.params;
  const { agentId } = useAuthStore();
  const [storageError, setStorageError] = useState('');
  const acknowledge = async (destination: 'Home' | 'Transactions' | 'CashToCashClaim') => {
    try {
      if (pendingLocatorClaim) {
        if (!agentId) throw new Error('Agent session unavailable');
        const pending = await loadPendingCashToCashLocatorClaim(agentId);
        if (!pending || pending.idempotencyKey !== result.idempotencyKey)
          throw new Error('Claim identity mismatch');
        await clearPendingCashToCashLocatorClaim(agentId);
      }
      navigation.reset(
        destination === 'Transactions'
          ? { index: 1, routes: [{ name: 'Home' }, { name: 'Transactions' }] }
          : { index: 0, routes: [{ name: destination }] },
      );
    } catch {
      setStorageError('Unable to acknowledge this receipt. Keep this screen and try again.');
    }
  };

  const replayed = result.replayed === true || result.status === 'REPLAYED';
  const cashPayout = result.redemptionMethod === 'AGENT_CASH';
  const receipt = receiptFromCashToCashClaimResult(
    result,
    customerDisplay,
    customerReceivingNumber,
  );
  const amountMinor = result.principalMinor || result.amountMinor;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.hero}>
        <Text style={styles.checkMark}>✓</Text>
        <Text style={styles.heroTitle} accessibilityRole="header" testID="c2c-claim-success-title">
          {cashPayout
            ? replayed
              ? 'Cash payout settlement already recorded'
              : 'Agent float credited'
            : replayed
              ? 'Wallet claim already recorded'
              : 'Customer wallet credited'}
        </Text>
        <Text style={styles.heroSubtitle}>
          {cashPayout
            ? replayed
              ? 'This receipt confirms only the ledger settlement; it does not record whether physical cash was handed over.'
              : 'The unclaimed liability was debited and your Agent NGN float credited. Physical cash handover is separate from this ledger settlement.'
            : replayed
              ? 'This is a recovered or repeated receipt. No new Customer wallet credit was created.'
              : 'The transfer principal was credited to the beneficiary Customer wallet. This transaction did not pay physical cash.'}
        </Text>
      </View>

      {pendingLocatorClaim && (
        <Card style={styles.recoveryCard} testID="c2c-claim-recovery-notice">
          <Text style={styles.recoveryTitle}>Recovered claim receipt</Text>
          <Text style={styles.recoveryText}>
            This confirms the earlier claim from its saved recovery record — it is not a new
            claim. Do not pay out again; first confirm whether any cash handover for this claim
            already happened.
          </Text>
        </Card>
      )}

      <Card
        style={[
          styles.walletCreditCard,
          cashPayout ? styles.cashPayoutCard : styles.walletCard,
        ]}
        testID={cashPayout ? 'c2c-claim-agent-float-card' : 'c2c-claim-wallet-credit-card'}
      >
        <Text style={styles.walletCreditTitle}>
          {cashPayout ? 'Amount credited to Agent float' : 'Amount credited to Customer wallet'}
        </Text>
        <Text
          style={styles.walletCreditAmount}
          testID={cashPayout ? 'c2c-claim-agent-float-amount' : 'c2c-claim-wallet-credit-amount'}
        >
          {`${formatNairaFromMinor(amountMinor)} NGN`}
        </Text>
        <Text style={styles.walletCreditNote}>
          {cashPayout
            ? replayed || pendingLocatorClaim
              ? 'Physical cash handover is separate from this ledger settlement and is not recorded here — confirm whether it already happened before handing over any cash.'
              : 'Authorization is confirmed. Cash to hand over to the beneficiary is the amount above; the handover itself is separate from this ledger settlement.'
            : 'No physical cash handout is included in this wallet redemption.'}
        </Text>
      </Card>

      {/* Text-share suppressed: the shared receipt share payload carries the full beneficiary
          phone; re-enable once AgentReceipt masks identifiers centrally. */}
      <AgentReceipt receipt={receipt} showShare={false} testID="c2c-claim-receipt" />

      {!!storageError && (
        <Text style={styles.storageError} accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {storageError}
        </Text>
      )}
      <Button
        label="View transaction history"
        variant="outline"
        onPress={() => {
          void acknowledge('Transactions');
        }}
        testID="c2c-claim-success-history"
      />
      <Button
        label="New Cash-to-Cash claim"
        variant="outline"
        onPress={() => {
          void acknowledge('CashToCashClaim');
        }}
        testID="c2c-claim-success-new"
      />
      <Button
        label="Done"
        onPress={() => {
          void acknowledge('Home');
        }}
        testID="c2c-claim-success-done"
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
  checkMark: {
    fontSize: 48,
    color: brand.green.main,
    marginBottom: theme.spacing.xs,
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
  recoveryCard: {
    backgroundColor: brand.wash.cream,
    borderColor: brand.wash.cream,
    gap: theme.spacing.xs,
  },
  recoveryTitle: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.alert.amberInk,
  },
  recoveryText: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
    lineHeight: 20,
  },
  storageError: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.feedback.error,
    fontWeight: theme.typography.weights.medium,
  },
  walletCreditCard: {
    borderWidth: 1.5,
    alignItems: 'center',
    paddingVertical: theme.spacing.lg,
  },
  // Mint = wallet credit confirmed; cream = cash still to hand over after authorization.
  walletCard: { backgroundColor: brand.wash.mint, borderColor: brand.green.hairline },
  cashPayoutCard: { backgroundColor: brand.wash.cream, borderColor: brand.wash.cream },
  walletCreditTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    textAlign: 'center',
  },
  walletCreditAmount: {
    fontSize: 28,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    marginVertical: theme.spacing.xs,
    fontVariant: ['tabular-nums'],
  },
  walletCreditNote: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    textAlign: 'center',
  },
});
