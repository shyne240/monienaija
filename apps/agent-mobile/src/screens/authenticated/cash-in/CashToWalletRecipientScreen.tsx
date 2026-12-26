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
  resolveAgentRecipient,
  type ResolvedRecipientView,
} from '../../../services/agent-api';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Cash→Wallet — Step 1: recipient (V1-AGENT-MOBILE-04).
 *
 * The agent enters the customer's MonieNaija receiving number / phone and the
 * backend resolution endpoint (GET /recipients/resolve) returns the identity.
 * Only backend-returned identity is shown (display + receiving number +
 * status). AGENT recipients are ineligible for Cash→Wallet per the backend
 * contract, so they are blocked client-side with a clear message. No customer
 * records are searched locally; no internal IDs displayed.
 */
export const CashToWalletRecipientScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [identifier, setIdentifier] = useState('');
  const [clientError, setClientError] = useState('');
  const [recipient, setRecipient] = useState<ResolvedRecipientView | null>(null);

  // A lookup can finish after the input has changed or a newer lookup has started. Never
  // associate that older response with the current recipient field.
  const lookupGeneration = useRef(0);
  const resolveMutation = useMutation({
    mutationFn: ({ value }: { value: string; generation: number }) => resolveAgentRecipient(value),
    onSuccess: (view, { generation }) => {
      if (generation !== lookupGeneration.current) return;
      setRecipient(view);
      setClientError('');
    },
    // A stale failure must not label the number now in the field as not found.
    onError: (err, { generation }) => {
      if (generation !== lookupGeneration.current) return;
      setRecipient(null);
      setClientError(describeRecipientLookupError(err));
    },
  });

  const sanitizeForLookup = (value: string) => value.replace(/[\s-]/g, '');

  const handleContinue = () => {
    const cleaned = sanitizeForLookup(identifier);
    if (!/^(\+?\d{10,13})$/.test(cleaned)) {
      setClientError('Enter the customer’s phone number');
      setRecipient(null);
      return;
    }
    setClientError('');
    resolveMutation.mutate({ value: cleaned, generation: ++lookupGeneration.current });
  };

  const handleProceed = () => {
    if (!recipient) return;
    if (recipient.ownerType !== 'CUSTOMER') {
      setClientError('Cash-in is for customers only');
      return;
    }
    if (recipient.status !== 'ACTIVE') {
      setClientError('This customer’s wallet is not active');
      return;
    }
    navigation.navigate('CashToWalletAmount', { recipient });
  };

  const eligible = recipient?.ownerType === 'CUSTOMER' && recipient?.status === 'ACTIVE';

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
            onSubmitEditing={handleContinue}
            placeholder="For example 08012345678"
            value={identifier}
            maxLength={15}
            testID="recipient-input"
            onChangeText={(text) => {
              lookupGeneration.current += 1;
              setIdentifier(text);
              setClientError('');
              setRecipient(null);
              resolveMutation.reset();
            }}
          />
        </View>

        {!!clientError && (
          <Notice tone="peach" title="Check the number">
            <Text
              style={styles.errorText}
              testID="recipient-error"
              accessibilityLiveRegion="polite"
              accessibilityRole="alert"
            >
              {clientError}
            </Text>
          </Notice>
        )}

        {resolveMutation.isPending && (
          <Text style={styles.muted} testID="recipient-resolving">
            Looking for the customer…
          </Text>
        )}

        {recipient && (
          <View style={styles.result} testID="recipient-identity-card">
            {eligible && (
              <Notice icon="check" title="Customer found">
                Check that this is the right person.
              </Notice>
            )}
            <PersonCard name={recipient.display} nameTestID="recipient-display">
              <Text selectable style={styles.receivingNumber} testID="recipient-number">
                {recipient.receivingNumber}
              </Text>
            </PersonCard>
            {recipient.ownerType !== 'CUSTOMER' && (
              <Notice tone="peach" title="Not a customer">
                <Text style={styles.errorText} testID="recipient-ineligible">
                  This number belongs to an agent. Cash-in is for customers.
                </Text>
              </Notice>
            )}
            {recipient.ownerType === 'CUSTOMER' && recipient.status !== 'ACTIVE' && (
              <Notice tone="peach" title="Wallet not active">
                <Text style={styles.errorText} testID="recipient-inactive">
                  This customer cannot receive money now. Ask them to contact support.
                </Text>
              </Notice>
            )}
          </View>
        )}

        <View style={styles.spacer} />
        {recipient && eligible ? (
          <Button
            size="large"
            label="Continue"
            onPress={handleProceed}
            testID="recipient-continue"
          />
        ) : (
          <Button
            size="large"
            loading={resolveMutation.isPending}
            label="Find customer"
            onPress={handleContinue}
            testID="recipient-verify-button"
          />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

function describeRecipientLookupError(error: unknown): string {
  if (error instanceof Error && error.name === 'ApiError') {
    const status = (error as Error & { status?: number }).status;
    if (status === 404) {
      return 'Customer not found. Check the number and try again.';
    }
    if (status === 409) {
      return 'This customer cannot receive money now. Check the number or ask them to contact support.';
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
  result: { gap: theme.spacing.md },
  spacer: { flex: 1, minHeight: theme.spacing.md },
  receivingNumber: { marginTop: 2, fontSize: theme.typography.sizes.sm, color: brand.ink.body },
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
});
