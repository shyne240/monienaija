import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp} from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../../theme';

const { brand } = theme;
import { Button } from '../../../components/Button';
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
  const receipt = receiptFromCashInResult(result);

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      {/* Board 03 stepper, completed. Local because shared CashInProgress only
          models amount/review; see notes proposal to extend it. */}
      <View
        style={styles.stepper}
        accessibilityLabel="Cash-in complete step"
        testID="success-stepper"
      >
        {(['Amount', 'Review', 'Complete'] as const).map((label, index) => (
          <View style={styles.stepItem} key={label}>
            <Text style={[styles.stepNumber, index === 2 && styles.stepActive]}>
              {index < 2 ? '✓' : '3'}
            </Text>
            <Text style={styles.stepLabel}>{label}</Text>
          </View>
        ))}
      </View>
      <View style={styles.hero}>
        <View style={styles.checkCircle}>
          <Text style={styles.checkMark}>✓</Text>
        </View>
        <Text style={styles.heroTitle} testID="success-title">
          {replayed ? 'Already recorded' : 'Cash-in completed'}
        </Text>
        <Text style={styles.heroSubtitle}>
          {replayed
            ? 'This submission matched an earlier one (idempotent replay) — no new credit was created.'
            : 'Wallet credited'}
        </Text>
        <Text style={styles.heroAmount} testID="success-amount">
          {`${formatNairaFromMinor(amountMinor)} NGN`}
        </Text>
      </View>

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
        label="New Cash→Wallet"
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
  stepper: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginHorizontal: theme.spacing.md,
  },
  stepItem: { alignItems: 'center', width: '33%', gap: theme.spacing.xs },
  stepNumber: {
    overflow: 'hidden',
    textAlign: 'center',
    width: 24,
    height: 24,
    lineHeight: 22,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: brand.green.main,
    color: brand.green.main,
    fontWeight: theme.typography.weights.bold,
    backgroundColor: brand.surface.page,
  },
  stepActive: { backgroundColor: brand.green.main, color: '#FFFFFF' },
  stepLabel: {
    fontSize: theme.typography.sizes.xs,
    color: brand.green.dark,
    fontWeight: theme.typography.weights.bold,
  },
  hero: {
    alignItems: 'center',
    backgroundColor: brand.green.wash,
    borderColor: brand.green.hairline,
    borderWidth: 1,
    borderRadius: theme.radius.xl,
    padding: theme.spacing.xl,
    marginBottom: theme.spacing.sm,
  },
  checkCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: brand.green.main,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: theme.spacing.sm,
  },
  checkMark: { fontSize: 30, color: '#FFFFFF', fontWeight: theme.typography.weights.bold },
  heroAmount: {
    fontSize: 28,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    textAlign: 'center',
    flexShrink: 1,
    marginTop: theme.spacing.xs,
    fontVariant: ['tabular-nums'],
  },
  heroTitle: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  heroSubtitle: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    textAlign: 'center',
    marginTop: theme.spacing.xs,
    lineHeight: 20,
  },
});
