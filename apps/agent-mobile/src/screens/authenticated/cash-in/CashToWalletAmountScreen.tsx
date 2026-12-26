import React, { useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';

import { theme } from '../../../theme';

const { brand } = theme;
import { CashInProgress } from '../../../components/CashInProgress';
import { Notice, PersonCard } from '../../../components/Kit';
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
      setError('Enter an amount more than zero.');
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
        <PersonCard name={recipient.display} detail={`MonieNaija · ${recipient.receivingNumber}`} />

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

          {!!error && (
            <View style={styles.gap}>
              <Notice tone="peach" title="Enter an amount">
                <Text
                  style={styles.errorText}
                  testID="amount-error"
                  accessibilityLiveRegion="polite"
                  accessibilityRole="alert"
                >
                  {error}
                </Text>
              </Notice>
            </View>
          )}
          <Notice
            tone="cream"
            icon="credit-card"
            title="Your float"
            testID="amount-available-float"
          >
            {floatQuery.isPending && agentId
              ? 'Checking…'
              : availableFloatMinor !== null
                ? formatNairaFromMinor(availableFloatMinor)
                : 'Not available right now'}
          </Notice>
          {amountMinor && (
            <Text style={styles.preview} testID="amount-preview">
              Collect {formatNairaFromMinor(amountMinor)} in cash and count it before you continue.
            </Text>
          )}
        </View>

        <View style={styles.spacer} />
        <Button size="large" label="Continue" onPress={handleContinue} testID="amount-continue" />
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
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  amountInput: {
    minWidth: 0,
    fontSize: 26,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  preview: {
    marginTop: theme.spacing.md,
    fontSize: theme.typography.sizes.sm,
    lineHeight: 20,
    color: brand.ink.body,
  },
  gap: { marginBottom: theme.spacing.md },
  spacer: { flex: 1, minHeight: theme.spacing.md },
  errorText: { marginTop: 3, fontSize: theme.typography.sizes.sm, color: brand.ink.body },
});
