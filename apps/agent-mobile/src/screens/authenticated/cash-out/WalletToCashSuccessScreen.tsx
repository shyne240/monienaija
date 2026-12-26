import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../../theme';

const { brand } = theme;
import { CashInProgress } from '../../../components/CashInProgress';
import { Hero, Notice } from '../../../components/Kit';
import { Button } from '../../../components/Button';
import { AgentReceipt, receiptFromCashOutResult } from '../../../components/AgentReceipt';
import { formatNairaFromMinor } from '../../../utils/format';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Wallet→Cash Method 1 — Step 4: Success, Cash Handover & Receipt (V1-AGENT-MOBILE-08).
 *
 * Prominently presents physical cash handover instructions to the agent.
 * The electronic ledger debit/credit is complete.
 * The shared receipt uses `receiptFromCashOutResult` with zero internal identifiers.
 */
export const WalletToCashSuccessScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'WalletToCashSuccess'>>();
  const { result, amountMinor, customerDisplay, customerReceivingNumber } = route.params;

  const replayed = result.replayed === true || result.status === 'REPLAYED';
  const receipt = receiptFromCashOutResult(result, customerDisplay, customerReceivingNumber);

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <CashInProgress step="complete" />
      <Hero
        icon="check"
        title={replayed ? 'Already done' : 'Cash-out done'}
        titleTestID="w2c-success-title"
        amount={formatNairaFromMinor(amountMinor)}
        amountTestID="w2c-handover-amount"
      >
        {customerDisplay
          ? `${customerDisplay} · ${customerReceivingNumber ?? ''}`.replace(/ · $/, '')
          : 'The money left the customer’s wallet.'}
      </Hero>
      {/* On a repeat this must never read as a new instruction to pay. */}
      <Notice
        tone={replayed ? 'cream' : 'mint'}
        icon={replayed ? 'shield' : 'credit-card'}
        title={replayed ? 'Do not give cash again' : 'Give the cash now'}
        testID="w2c-handover-card"
      >
        {replayed
          ? 'This cash-out was already done. Do not pay the customer twice.'
          : 'Give the customer this exact amount in cash now.'}
      </Notice>

      <AgentReceipt receipt={receipt} testID="w2c-receipt" />

      <Button
        label="View transaction history"
        variant="outline"
        onPress={() =>
          navigation.reset({ index: 1, routes: [{ name: 'Home' }, { name: 'Transactions' }] })
        }
        testID="w2c-success-history"
      />
      <Button
        label="New cash-out"
        variant="outline"
        onPress={() => navigation.reset({ index: 0, routes: [{ name: 'WalletToCash' }] })}
        testID="w2c-success-new"
      />
      <Button
        label="Done"
        onPress={() => navigation.reset({ index: 0, routes: [{ name: 'Home' }] })}
        testID="w2c-success-done"
      />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    padding: theme.spacing.xl,
    paddingBottom: theme.spacing.xxl,
    backgroundColor: brand.surface.page,
    gap: theme.spacing.sm,
  },
});
