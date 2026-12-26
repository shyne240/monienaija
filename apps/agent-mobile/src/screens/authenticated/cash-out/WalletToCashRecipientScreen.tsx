import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation } from '@tanstack/react-query';

import { theme } from '../../../theme';

const { brand } = theme;
import { Notice, PersonCard } from '../../../components/Kit';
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
      setClientError('This number belongs to an agent. Cash-out is for customers.');
      return;
    }
    if (customer.status !== 'ACTIVE') {
      setClientError('This customer’s wallet is not active. Ask them to contact support.');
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
        <Text style={styles.helper}>Enter the customer’s phone number or MonieNaija number.</Text>

        <View style={styles.entryForm}>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            icon="user"
            label="Phone or MonieNaija number"
            accessibilityLabel="Customer receiving number"
            accessibilityHint="Enter the 10-digit MonieNaija receiving number, or the customer phone number"
            autoComplete="tel"
            returnKeyType="search"
            onSubmitEditing={handleVerify}
            placeholder="For example 08012345678"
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
        </View>

        {(!!clientError || resolveMutation.isError) && (
          <Notice tone="peach" title="Check the number">
            <Text
              style={styles.errorText}
              testID="w2c-recipient-error"
              accessibilityLiveRegion="polite"
              accessibilityRole="alert"
            >
              {clientError || describeApiError(resolveMutation.error)}
            </Text>
          </Notice>
        )}

        {resolveMutation.isPending && (
          <Text style={styles.muted} testID="w2c-recipient-resolving">
            Looking for the customer…
          </Text>
        )}

        {customer && (
          <View style={styles.result} testID="w2c-customer-identity-card">
            {eligible && (
              <Notice icon="check" title="Customer found">
                Check that this is the right person.
              </Notice>
            )}
            <PersonCard name={customer.display} nameTestID="w2c-customer-display">
              <Text selectable style={styles.receivingNumber} testID="w2c-customer-number">
                {customer.receivingNumber}
              </Text>
            </PersonCard>
            {customer.ownerType !== 'CUSTOMER' && (
              <Notice tone="peach" title="Not a customer">
                <Text style={styles.errorText} testID="w2c-customer-ineligible">
                  This number belongs to an agent. Cash-out is for customers.
                </Text>
              </Notice>
            )}
            {customer.ownerType === 'CUSTOMER' && customer.status !== 'ACTIVE' && (
              <Notice tone="peach" title="Wallet not active">
                <Text style={styles.errorText} testID="w2c-customer-inactive">
                  This customer’s wallet is not active. Ask them to contact support.
                </Text>
              </Notice>
            )}
          </View>
        )}

        <View style={styles.spacer} testID="w2c-direction-banner" />
        {customer && eligible ? (
          <Button
            size="large"
            label="Continue"
            onPress={handleProceed}
            testID="w2c-recipient-continue"
          />
        ) : (
          <Button
            size="large"
            loading={resolveMutation.isPending}
            label="Find customer"
            onPress={handleVerify}
            testID="w2c-recipient-verify-button"
          />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

function describeCustomerLookupError(error: unknown): string {
  if (error instanceof Error && error.name === 'ApiError') {
    const status = (error as Error & { status?: number }).status;
    if (status === 404) {
      return 'Customer not found. Check the number.';
    }
    // Resolution requires a unique ACTIVE NGN wallet, so an inactive or duplicated wallet is a
    // definitive answer about this customer. Retrying cannot change it, so do not offer a retry.
    if (status === 409) {
      return 'This customer cannot take cash out now. Check the number or ask them to contact support.';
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
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  helper: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    lineHeight: 20,
  },
  entryForm: { marginTop: theme.spacing.md },
  muted: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
  },
  errorText: {
    marginTop: 3,
    fontSize: theme.typography.sizes.sm,
    lineHeight: 19,
    color: brand.ink.body,
  },
  result: { gap: theme.spacing.md },
  spacer: { flex: 1, minHeight: theme.spacing.md },
  receivingNumber: { marginTop: 2, fontSize: theme.typography.sizes.sm, color: brand.ink.body },
});
