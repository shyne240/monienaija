import React, { useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';

import { theme } from '../../../theme';

const { brand } = theme;
import { CashInProgress } from '../../../components/CashInProgress';
import { Button } from '../../../components/Button';
import { Input } from '../../../components/Input';
import {
  formatNairaFromMinor,
  newIdempotencyKey,
  parseNairaInputToMinor,
} from '../../../utils/format';
import { getAgentFinancialPosition } from '../../../services/agent-api';
import { useAuthStore } from '../../../store/auth-store';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Cash→Wallet — Step 2: amount (V1-AGENT-MOBILE-04).
 *
 * NGN only, numeric keypad. Client validation blocks empty/zero/negative
 * amounts; kobo derivation is a PURE unit conversion — fees, limits and
 * authorization remain exclusively server-side. A single idempotency key is
 * minted here and kept for the whole attempt so double-executions cannot
 * duplicate.
 */
export const CashToWalletAmountScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'CashToWalletAmount'>>();
  const recipient = route.params.recipient;

  const { agentId } = useAuthStore();
  // Board 03 cream tile: available float is a server read, never derived here.
  // Same query key as Home/Confirm invalidation so the value stays coherent.
  const floatQuery = useQuery({
    queryKey: ['agent-financial-position', agentId],
    queryFn: getAgentFinancialPosition,
    enabled: !!agentId,
    staleTime: 30_000,
    retry: false,
  });
  const availableFloatMinor =
    floatQuery.data?.walletExists && floatQuery.data.currency === 'NGN'
      ? floatQuery.data.availableBalanceMinor
      : null;

  const [nairaInput, setNairaInput] = useState('');
  const [error, setError] = useState('');
  // Exactly ONE idempotency key per attempt (survives navigation + retries).
  const idempotencyKeyRef = useRef<string>(
    route.params.amountMinor ? '' : newIdempotencyKey('c2w'),
  );
  if (!idempotencyKeyRef.current) idempotencyKeyRef.current = newIdempotencyKey('c2w');

  const amountMinor = useMemo(() => parseNairaInputToMinor(nairaInput), [nairaInput]);

  const handleContinue = () => {
    if (!amountMinor) {
      setError('Enter an amount greater than zero (up to 2 decimal places)');
      return;
    }
    setError('');
    navigation.navigate('CashToWalletConfirm', {
      recipient,
      amountMinor,
      idempotencyKey: idempotencyKeyRef.current,
    });
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <CashInProgress step="amount" />
        <Text style={styles.title}>Enter cash-in amount</Text>
        <Text style={styles.helper}>
          Amount of cash to receive from <Text style={styles.strong}>{recipient.display}</Text>{' '}
          ({recipient.receivingNumber}) to credit their wallet.
        </Text>

        <View>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="decimal-pad"
            label="Amount"
            accessibilityLabel="Cash-in amount in naira"
            accessibilityHint="Enter the cash amount to receive from the customer"
            returnKeyType="done"
            onSubmitEditing={handleContinue}
            prefix="₦"
            style={styles.amountInput}
            placeholder="0.00"
            value={nairaInput}
            testID="amount-input"
            onBlur={() => {
              if (amountMinor) setNairaInput(formatNairaFromMinor(amountMinor).slice(1));
            }}
            onChangeText={(text) => {
              setNairaInput(text);
              setError('');
            }}
          />

          {amountMinor && (
            <Text style={styles.preview} testID="amount-preview">
              Customer wallet credit {formatNairaFromMinor(amountMinor)} NGN
            </Text>
          )}
          {!!error && (
            <Text
              style={styles.errorText}
              testID="amount-error"
              accessibilityLiveRegion="polite"
              accessibilityRole="alert"
            >
              {error}
            </Text>
          )}

          <View style={styles.floatTile} testID="amount-available-float">
            <Text style={styles.floatLabel}>Available agent float</Text>
            <Text style={styles.floatValue}>
              {floatQuery.isPending && agentId
                ? 'Checking…'
                : availableFloatMinor !== null
                  ? `${formatNairaFromMinor(availableFloatMinor)} NGN`
                  : 'Unavailable right now'}
            </Text>
          </View>

          <Button
            label="Continue"
            onPress={handleContinue}
            testID="amount-continue"
            style={styles.button}
          />
        </View>

        <Text style={styles.footerNote}>
          The physical cash remains outside the electronic ledger — MonieNaija records only the
          electronic credit. Fees, limits and authorization are decided by the server.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: brand.surface.page },
  container: {
    flexGrow: 1,
    padding: theme.spacing.xl,
    paddingBottom: theme.spacing.xxl,
    gap: theme.spacing.md,
  },
  title: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  helper: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
  },
  strong: { fontWeight: theme.typography.weights.bold, color: brand.ink.body },
  amountInput: {
    minWidth: 0,
    fontSize: 26,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  preview: {
    backgroundColor: brand.wash.cream,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
    marginBottom: theme.spacing.xs,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
    marginBottom: theme.spacing.xs,
  },
  floatTile: {
    backgroundColor: brand.wash.cream,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.sm,
  },
  floatLabel: { fontSize: theme.typography.sizes.sm, color: brand.ink.muted },
  floatValue: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    flexShrink: 1,
  },
  button: { marginTop: theme.spacing.xs },
  footerNote: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    lineHeight: 17,
  },
});
