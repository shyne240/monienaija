import React, { useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../../theme';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { RecipientIdentityGlyph } from '../../../components/RecipientIdentityGlyph';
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
      setError('Enter an amount greater than zero (up to 2 decimal places)');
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
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>How much cash does the customer want?</Text>
        <View style={styles.customerBanner}>
          <RecipientIdentityGlyph />
          <Text style={styles.helper}>
            Debiting customer wallet of <Text style={styles.strong}>{customer.display}</Text> (
            {customer.receivingNumber}).
          </Text>
        </View>

        <Card style={styles.card}>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="decimal-pad"
            label="Amount (NGN)"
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

          {amountMinor && (
            <Text style={styles.preview} testID="w2c-amount-preview">
              Customer will withdraw {formatNairaFromMinor(amountMinor)} NGN
            </Text>
          )}
          {!!error && (
            <Text style={styles.errorText} testID="w2c-amount-error">
              {error}
            </Text>
          )}

          <Button
            label="Continue"
            onPress={handleContinue}
            testID="w2c-amount-continue"
            style={styles.button}
          />
        </Card>

        <Text style={styles.footerNote}>
          Once authorized, the customer&apos;s wallet is debited and your agent float is credited.
          You will then hand over the physical cash to the customer.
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
    flex: 1,
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
  },
  strong: { fontWeight: theme.typography.weights.bold, color: brand.ink.body },
  customerBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: theme.spacing.md,
    borderRadius: theme.radius.md,
    backgroundColor: brand.green.wash,
  },
  card: {},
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
  button: { marginTop: theme.spacing.xs },
  footerNote: {
    fontSize: theme.typography.sizes.xs,
    color: brand.ink.muted,
    lineHeight: 17,
  },
});
