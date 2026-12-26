import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../../theme';

const { brand } = theme;
import { Button } from '../../../components/Button';
import { CashInProgress } from '../../../components/CashInProgress';
import { Hero } from '../../../components/Kit';
import { formatNairaFromMinor } from '../../../utils/format';
import { AgentReceipt, receiptFromCashInResult } from '../../../components/AgentReceipt';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Cash→Wallet — Step 4: success + receipt (V1-AGENT-MOBILE-06 refactor).
 *
 * The receipt body is produced by the SHARED receipt renderer fed with the
 * authoritative backend result (status/REPLAYED honesty, amount, recipient,
 * server reference, time). Internal ledger/journal/customer identifiers are
 * never displayed. History-derived receipts come from the same renderer, so
 * this presentation is consistent before and after app restarts.
 */
export const CashToWalletSuccessScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'CashToWalletSuccess'>>();
  const { result, amountMinor } = route.params;

  const replayed = result.replayed === true || result.status === 'REPLAYED';
  const receipt = receiptFromCashInResult(result, route.params.recipientName);

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <View testID="success-stepper">
        <CashInProgress step="complete" />
      </View>
      <Hero
        icon="check"
        title={replayed ? 'Already done' : 'Wallet credited'}
        titleTestID="success-title"
        amount={formatNairaFromMinor(amountMinor)}
        amountTestID="success-amount"
      >
        {replayed
          ? 'This was already done. Nothing was sent twice.'
          : 'The money is in the customer’s wallet.'}
      </Hero>

      <AgentReceipt receipt={receipt} testID="c2w-receipt" />

      <Button
        label="View transaction history"
        variant="outline"
        onPress={() =>
          navigation.reset({ index: 1, routes: [{ name: 'Home' }, { name: 'Transactions' }] })
        }
        testID="success-history"
      />
      <Button
        label="New cash-in"
        variant="outline"
        onPress={() => navigation.reset({ index: 0, routes: [{ name: 'CashToWallet' }] })}
        testID="success-new"
      />
      <Button
        label="Done"
        onPress={() => navigation.reset({ index: 0, routes: [{ name: 'Home' }] })}
        testID="success-done"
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
