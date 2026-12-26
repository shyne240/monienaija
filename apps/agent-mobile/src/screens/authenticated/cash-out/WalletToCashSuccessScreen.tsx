import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp} from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../../theme';

const { brand } = theme;
import { Card } from '../../../components/Card';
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
      <View style={styles.hero}>
        <View style={styles.checkCircle}>
          <Text style={styles.checkMark}>✓</Text>
        </View>
        <View style={styles.heroText}>
          <Text style={styles.heroTitle} testID="w2c-success-title">
            {replayed ? 'Already recorded' : 'Completed'}
          </Text>
          <Text style={styles.heroSubtitle}>
            {replayed
              ? 'This cash-out was already completed (idempotent replay). Verify physical cash was already handed over — do not pay again.'
              : 'Cash-out confirmed. The customer wallet has been debited and your float credited.'}
          </Text>
        </View>
      </View>

      {!!customerDisplay && (
        <Card style={styles.customerCard} testID="w2c-success-customer">
          <View style={styles.customerContent}>
            <Text style={styles.customerName}>{customerDisplay}</Text>
            {!!customerReceivingNumber && (
              <Text style={styles.customerNumber}>{customerReceivingNumber}</Text>
            )}
          </View>
          <Text style={styles.verifiedPill}>✓ Verified</Text>
        </Card>
      )}

      {/* Board 04 cream cash-to-give tile. On replay this must never read as a
          fresh instruction to pay. */}
      <Card style={styles.handoverCard} testID="w2c-handover-card">
        <Text style={styles.handoverTitle}>{replayed ? 'Cash already given' : 'Cash to give'}</Text>
        <Text style={styles.handoverAmount} testID="w2c-handover-amount">
          {`${formatNairaFromMinor(amountMinor)} NGN`}
        </Text>
        <Text style={styles.handoverNote}>
          {replayed
            ? 'Confirm this amount was already handed over. Do not hand out cash again.'
            : 'Hand the customer the exact amount above in physical banknotes now that the cash-out is confirmed.'}
        </Text>
      </Card>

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
        label="New Wallet→Cash"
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
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.md,
    backgroundColor: brand.green.wash,
    borderColor: brand.green.hairline,
    borderWidth: 1,
    borderRadius: theme.radius.xl,
    padding: theme.spacing.lg,
    marginBottom: theme.spacing.sm,
  },
  heroText: { flex: 1, minWidth: 0 },
  checkCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: brand.green.main,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkMark: { fontSize: 26, color: '#FFFFFF', fontWeight: theme.typography.weights.bold },
  customerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    backgroundColor: brand.green.wash,
    borderColor: brand.green.hairline,
  },
  customerContent: { flex: 1, minWidth: 0 },
  customerName: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  customerNumber: { fontSize: theme.typography.sizes.sm, color: brand.ink.muted },
  verifiedPill: {
    flexShrink: 0,
    overflow: 'hidden',
    backgroundColor: brand.surface.page,
    borderColor: brand.green.hairline,
    borderWidth: 1,
    borderRadius: theme.radius.pill,
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: theme.spacing.xs,
    color: brand.green.dark,
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
  },
  heroTitle: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  heroSubtitle: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    marginTop: theme.spacing.xs,
    lineHeight: 20,
  },
  handoverCard: {
    backgroundColor: brand.wash.cream,
    borderColor: brand.wash.cream,
    alignItems: 'center',
    paddingVertical: theme.spacing.lg,
  },
  handoverTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.body,
    textAlign: 'center',
  },
  handoverAmount: {
    fontSize: 28,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    marginVertical: theme.spacing.xs,
    textAlign: 'center',
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
  },
  handoverNote: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    textAlign: 'center',
  },
});
