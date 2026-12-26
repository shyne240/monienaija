import React, { useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../../theme';

const { brand } = theme;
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
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Enter cash-out amount</Text>
        <View style={styles.customerBanner} testID="w2c-amount-customer">
          <RecipientIdentityGlyph />
          <View style={styles.customerContent}>
            <Text style={styles.customerName}>{customer.display}</Text>
            <Text style={styles.helper}>{customer.receivingNumber}</Text>
          </View>
          <Text style={styles.verifiedPill}>✓ Verified</Text>
        </View>

        <View>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="decimal-pad"
            label="Cash-out amount"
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

          {amountMinor && (
            <Text style={styles.preview} testID="w2c-amount-preview">
              Cash to hand to customer after confirmation:{' '}
              {formatNairaFromMinor(amountMinor)} NGN
            </Text>
          )}
          {!!error && (
            <Text
              style={styles.errorText}
              testID="w2c-amount-error"
              accessibilityLiveRegion="polite"
              accessibilityRole="alert"
            >
              {error}
            </Text>
          )}

          <Button
            label="Review"
            onPress={handleContinue}
            testID="w2c-amount-continue"
            style={styles.button}
          />
        </View>

        <Text style={styles.footerNote}>
          Wait for confirmation before handing out cash. Once authorized, the customer&apos;s
          wallet is debited and your agent float is credited; only then hand over the physical
          cash. Fees, limits and authorization are decided by the server.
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
  customerContent: { flex: 1, minWidth: 0 },
  customerName: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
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
  customerBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    padding: theme.spacing.md,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: brand.green.hairline,
    backgroundColor: brand.green.wash,
  },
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
