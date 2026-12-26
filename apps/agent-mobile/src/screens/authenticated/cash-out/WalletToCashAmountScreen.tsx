import React, { useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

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
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Wallet→Cash Method 1 — Step 2: Amount (V1-AGENT-MOBILE-08).
 *
 * NGN only, numeric keypad. Client validation blocks empty/zero/negative
 * amounts; minor unit conversion is purely decimal formatting — fees, limits
 * and authorization remain exclusively server-side. A single idempotency key
 * is minted here and preserved across retries.
 */
export const WalletToCashAmountScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'WalletToCashAmount'>>();
  const customer = route.params.customer;

  const [nairaInput, setNairaInput] = useState('');
  const [error, setError] = useState('');
  // Exactly ONE idempotency key per attempt (survives navigation + retries).
  const idempotencyKeyRef = useRef<string>(
    route.params.amountMinor ? '' : newIdempotencyKey('w2c'),
  );
  if (!idempotencyKeyRef.current) idempotencyKeyRef.current = newIdempotencyKey('w2c');

  const amountMinor = useMemo(() => parseNairaInputToMinor(nairaInput), [nairaInput]);

  const handleContinue = () => {
    if (!amountMinor) {
      setError('Enter an amount more than zero.');
      return;
    }
    setError('');
    navigation.navigate('WalletToCashConfirm', {
      customer,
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
        <Text style={styles.title}>Enter cash-out amount</Text>
        <PersonCard
          name={customer.display}
          detail={`MonieNaija · ${customer.receivingNumber}`}
          testID="w2c-amount-customer"
        />

        <View>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="decimal-pad"
            label="Amount"
            accessibilityLabel="Cash-out amount in naira"
            accessibilityHint="Enter the cash amount the customer wants to withdraw"
            returnKeyType="done"
            onSubmitEditing={handleContinue}
            prefix="₦"
            style={styles.amountInput}
            placeholder="0.00"
            value={nairaInput}
            testID="w2c-amount-input"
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
                  testID="w2c-amount-error"
                  accessibilityLiveRegion="polite"
                  accessibilityRole="alert"
                >
                  {error}
                </Text>
              </Notice>
            </View>
          )}
          <Notice tone="cream" icon="shield" title="Do not give cash yet">
            Give the cash only when this app says the cash-out is done.
          </Notice>
          {amountMinor && (
            <Text style={styles.preview} testID="w2c-amount-preview">
              You will give the customer {formatNairaFromMinor(amountMinor)}.
            </Text>
          )}
        </View>

        <View style={styles.spacer} />
        <Button
          size="large"
          label="Continue"
          onPress={handleContinue}
          testID="w2c-amount-continue"
        />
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
  strong: { fontWeight: theme.typography.weights.bold, color: brand.ink.body },
  amountInput: {
    minWidth: 0,
    fontSize: 26,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  errorText: {
    marginTop: 3,
    fontSize: theme.typography.sizes.sm,
    lineHeight: 19,
    color: brand.ink.body,
  },
  preview: {
    marginTop: theme.spacing.md,
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
  },
  gap: { marginBottom: theme.spacing.md },
  spacer: { flex: 1, minHeight: theme.spacing.md },
});
