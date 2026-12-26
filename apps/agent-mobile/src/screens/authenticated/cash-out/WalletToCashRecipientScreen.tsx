import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation } from '@tanstack/react-query';

import { theme } from '../../../theme';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { RecipientIdentityGlyph } from '../../../components/RecipientIdentityGlyph';
import { Button } from '../../../components/Button';
import { Input } from '../../../components/Input';
import {
  describeApiError,
  resolveCustomerRecipient,
  type ResolvedCustomerRecipientView,
} from '../../../services/agent-api';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Wallet→Cash Method 1 — Step 1: Customer identification (V1-AGENT-MOBILE-08).
 *
 * The agent enters the customer's MonieNaija receiving number / phone number.
 * Backend recipient resolution endpoint returns the authoritative customer identity.
 * Only CUSTOMER wallets with ACTIVE status are eligible for Wallet→Cash.
 * Internal database IDs, wallet UUIDs, and ledger IDs are never rendered.
 */
export const WalletToCashRecipientScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [identifier, setIdentifier] = useState('');
  const [clientError, setClientError] = useState('');
  const [customer, setCustomer] = useState<ResolvedCustomerRecipientView | null>(null);

  // Ignore both successful and failed lookups once the field or request has changed.
  const lookupGeneration = useRef(0);
  const resolveMutation = useMutation({
    mutationFn: ({ value }: { value: string; generation: number }) =>
      resolveCustomerRecipient(value),
    onSuccess: (view, { generation }) => {
      if (generation !== lookupGeneration.current) return;
      setCustomer(view);
      setClientError('');
    },
    onError: (err, { generation }) => {
      if (generation !== lookupGeneration.current) return;
      setCustomer(null);
      setClientError(describeCustomerLookupError(err));
    },
  });

  const sanitizeForLookup = (value: string) => value.replace(/[\s-]/g, '');

  const handleVerify = () => {
    const cleaned = sanitizeForLookup(identifier);
    if (!/^(\+?\d{10,13})$/.test(cleaned)) {
      setClientError('Enter the 10-digit MonieNaija receiving number (or phone number)');
      setCustomer(null);
      return;
    }
    setClientError('');
    resolveMutation.mutate({ value: cleaned, generation: ++lookupGeneration.current });
  };

  const handleProceed = () => {
    if (!customer) return;
    if (customer.ownerType !== 'CUSTOMER') {
      setClientError('Only Customer wallets can perform Wallet→Cash cash-outs.');
      return;
    }
    if (customer.status !== 'ACTIVE') {
      setClientError('This customer wallet is not active and cannot perform cash-out.');
      return;
    }
    navigation.navigate('WalletToCashAmount', { customer });
  };

  const eligible = customer?.ownerType === 'CUSTOMER' && customer?.status === 'ACTIVE';

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Find customer</Text>
        <Text style={styles.helper}>
          Enter the customer&apos;s MonieNaija receiving number or phone number to look up their
          wallet.
        </Text>

        <View style={styles.flowBanner} testID="w2c-direction-banner">
          <Text style={styles.flowTitle}>Cash-out</Text>
          <Text style={styles.flowHelper}>Wallet to cash — do not hand out cash yet.</Text>
        </View>

        <View style={styles.entryForm}>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            label="Customer’s receiving number"
            accessibilityLabel="Customer receiving number"
            accessibilityHint="Enter the 10-digit MonieNaija receiving number, or the customer phone number"
            autoComplete="tel"
            returnKeyType="search"
            onSubmitEditing={handleVerify}
            placeholder="e.g. 8000000001"
            value={identifier}
            maxLength={15}
            testID="w2c-recipient-input"
            onChangeText={(text) => {
              lookupGeneration.current += 1;
              setIdentifier(text);
              setClientError('');
              setCustomer(null);
              resolveMutation.reset();
            }}
          />
          <Button
            loading={resolveMutation.isPending}
            label="Verify customer"
            onPress={handleVerify}
            testID="w2c-recipient-verify-button"
          />
        </View>

        {(!!clientError || resolveMutation.isError) && (
          <View style={styles.errorBanner}>
            <Text
              style={styles.errorText}
              testID="w2c-recipient-error"
              accessibilityLiveRegion="polite"
              accessibilityRole="alert"
            >
              {clientError || describeApiError(resolveMutation.error)}
            </Text>
          </View>
        )}

        {resolveMutation.isPending && (
          <Text style={styles.muted} testID="w2c-recipient-resolving">
            Verifying customer…
          </Text>
        )}

        {customer && (
          <Card
            style={[styles.card, eligible && styles.verifiedCard]}
            testID="w2c-customer-identity-card"
          >
            <View style={styles.identityRow}>
              <RecipientIdentityGlyph />
              <View style={styles.identityContent}>
                <Text style={styles.sectionTitle}>
                  {eligible ? '✓ Verified' : 'Customer wallet'}
                </Text>
                <Text style={styles.displayName} testID="w2c-customer-display">
                  {customer.display}
                </Text>
                <Text selectable style={styles.receivingNumber} testID="w2c-customer-number">
                  {customer.receivingNumber}
                </Text>
                <Text style={styles.muted} testID="w2c-customer-status">
                  Wallet status: {customer.status}
                </Text>
              </View>
            </View>
            {customer.ownerType !== 'CUSTOMER' && (
              <Text style={styles.errorText} testID="w2c-customer-ineligible">
                Only Customer wallets can perform Wallet→Cash cash-outs.
              </Text>
            )}
            {customer.ownerType === 'CUSTOMER' && customer.status !== 'ACTIVE' && (
              <Text style={styles.errorText} testID="w2c-customer-inactive">
                This customer wallet is not active and cannot perform cash-out.
              </Text>
            )}
          </Card>
        )}

        {customer && eligible && (
          <Button label="Continue" onPress={handleProceed} testID="w2c-recipient-continue" />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

function describeCustomerLookupError(error: unknown): string {
  if (error instanceof Error && error.name === 'ApiError') {
    const status = (error as Error & { status?: number }).status;
    if (status === 404) {
      return 'Customer not found. Wallet→Cash requires an active customer wallet.';
    }
    // Resolution requires a unique ACTIVE NGN wallet, so an inactive or duplicated wallet is a
    // definitive answer about this customer. Retrying cannot change it, so do not offer a retry.
    if (status === 409) {
      return 'This customer has no single active NGN wallet available for cash-out. Confirm the number or ask the customer to contact support.';
    }
  }
  return describeApiError(error);
}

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
  flowBanner: {
    backgroundColor: brand.green.wash,
    borderColor: brand.green.hairline,
    borderWidth: 1,
    borderRadius: theme.radius.lg,
    padding: theme.spacing.lg,
  },
  flowTitle: {
    color: brand.green.dark,
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
  },
  flowHelper: { color: brand.ink.body, fontSize: theme.typography.sizes.sm, marginTop: 4 },
  entryForm: { marginTop: theme.spacing.md },
  card: {},
  identityRow: { flexDirection: 'row', alignItems: 'stretch' },
  identityContent: { flex: 1, minWidth: 0 },
  verifiedCard: { backgroundColor: brand.green.wash, borderColor: brand.green.hairline },
  sectionTitle: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.semibold,
    color: brand.ink.strong,
    marginBottom: theme.spacing.xs,
  },
  displayName: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.body,
  },
  receivingNumber: {
    fontSize: theme.typography.sizes.lg,
    fontWeight: theme.typography.weights.bold,
    letterSpacing: 1.5,
    color: brand.ink.body,
    fontVariant: ['tabular-nums'],
    marginVertical: theme.spacing.xs,
  },
  muted: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
  },
  errorBanner: {
    backgroundColor: theme.colors.feedback.errorLight,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
  },
});
