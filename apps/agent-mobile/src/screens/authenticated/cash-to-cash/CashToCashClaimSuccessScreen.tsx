import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../../theme';

const { brand } = theme;
import { Hero, Notice } from '../../../components/Kit';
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
  const { result, customerDisplay, customerReceivingNumber, pendingLocatorClaim, justClaimed } =
    route.params;
  const { agentId } = useAuthStore();
  const [storageError, setStorageError] = useState('');
  const acknowledge = async (destination: 'Home' | 'Transactions' | 'CashToCashClaim') => {
    try {
      if (pendingLocatorClaim) {
        if (!agentId) throw new Error('Sign in again');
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
      setStorageError('We could not save this. Stay on this page and try again.');
    }
  };

  const replayed = result.replayed === true || result.status === 'REPLAYED';
  const earlierClaim = pendingLocatorClaim && (!justClaimed || replayed);
  const cashPayout = result.redemptionMethod === 'AGENT_CASH';
  const receipt = receiptFromCashToCashClaimResult(
    result,
    customerDisplay,
    customerReceivingNumber,
  );
  const amountMinor = result.principalMinor || result.amountMinor;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Hero
        icon="check"
        titleTestID="c2c-claim-success-title"
        title={
          cashPayout
            ? replayed
              ? 'This cash was already paid'
              : 'Cash payout approved'
            : replayed
              ? 'This was already paid to the wallet'
              : 'Customer wallet credited'
        }
        testID={cashPayout ? 'c2c-claim-agent-float-card' : 'c2c-claim-wallet-credit-card'}
        amount={formatNairaFromMinor(amountMinor)}
        amountTestID={
          cashPayout ? 'c2c-claim-agent-float-amount' : 'c2c-claim-wallet-credit-amount'
        }
      >
        {cashPayout
          ? replayed
            ? 'This was paid before. Nothing new was added to your float.'
            : 'This amount was added to your float.'
          : replayed
            ? 'This was paid before. Nothing was paid twice.'
            : 'The money is in the receiver’s wallet.'}
      </Hero>

      {earlierClaim && (
        <Notice
          tone="cream"
          icon="clock"
          title="This is an earlier claim"
          testID="c2c-claim-recovery-notice"
        >
          It is not a new claim. Do not pay out again. First check whether you already gave the
          cash.
        </Notice>
      )}

      {cashPayout && !replayed && !earlierClaim ? (
        <Notice icon="credit-card" title="Give the cash now">
          Give the receiver this exact amount in cash now.
        </Notice>
      ) : (
        <Notice tone="cream" icon="shield" title="Do not give any cash">
          {cashPayout
            ? 'Check whether you already gave the cash before you give any.'
            : 'The receiver has the money in their wallet.'}
        </Notice>
      )}

      {/* Text-share suppressed: the shared receipt share payload carries the full beneficiary
          phone; re-enable once AgentReceipt masks identifiers centrally. */}
      <AgentReceipt receipt={receipt} showShare={false} testID="c2c-claim-receipt" />

      {!!storageError && (
        <Text
          style={styles.storageError}
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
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
        label="New claim"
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
  storageError: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.feedback.error,
    fontWeight: theme.typography.weights.medium,
  },
  // Mint = wallet credit confirmed; cream = cash still to hand over after authorization.
});
