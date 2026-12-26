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
      setClientError('Enter the 10-digit MonieNaija receiving number (or phone number)');
      setRecipient(null);
      return;
    }
    setClientError('');
    resolveMutation.mutate({ value: cleaned, generation: ++lookupGeneration.current });
  };

  const handleProceed = () => {
    if (!recipient) return;
    if (recipient.ownerType !== 'CUSTOMER') {
      setClientError('Only Customer wallets can receive Cash→Wallet credits');
      return;
    }
    if (recipient.status !== 'ACTIVE') {
      setClientError('This recipient wallet is not active');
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
        <Text style={styles.helper}>
          Enter the customer&apos;s MonieNaija receiving number or phone number to verify their
          wallet.
        </Text>

        <View style={styles.entryForm}>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            label="Receiving number"
            accessibilityLabel="Customer receiving number"
            accessibilityHint="Enter the 10-digit MonieNaija receiving number, or the customer phone number"
            autoComplete="tel"
            returnKeyType="search"
            onSubmitEditing={handleContinue}
            placeholder="e.g. 8000000001"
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
          <Button
            loading={resolveMutation.isPending}
            label="Verify customer"
            onPress={handleContinue}
            testID="recipient-verify-button"
          />
        </View>

        {!!clientError && (
          <View style={styles.errorBanner}>
            <Text
              style={styles.errorText}
              testID="recipient-error"
              accessibilityLiveRegion="polite"
              accessibilityRole="alert"
            >
              {clientError}
            </Text>
          </View>
        )}

        {resolveMutation.isPending && (
          <Text style={styles.muted} testID="recipient-resolving">
            Verifying recipient…
          </Text>
        )}

        {recipient && (
          <Card
            style={[styles.card, eligible && styles.verifiedCard]}
            testID="recipient-identity-card"
          >
            <View style={styles.identityRow}>
              <RecipientIdentityGlyph />
              <View style={styles.identityContent}>
                <Text style={styles.sectionTitle}>
                  {eligible
                    ? '✓ Customer verified'
                    : recipient.ownerType === 'CUSTOMER'
                      ? 'Customer wallet'
                      : 'Agent wallet'}
                </Text>
                <Text style={styles.displayName} testID="recipient-display">
                  {recipient.display}
                </Text>
                <Text selectable style={styles.receivingNumber} testID="recipient-number">
                  {recipient.receivingNumber}
                </Text>
                <Text style={styles.muted} testID="recipient-status">
                  Wallet status: {recipient.status}
                </Text>
              </View>
            </View>
            {recipient.ownerType !== 'CUSTOMER' && (
              <Text style={styles.errorText} testID="recipient-ineligible">
                Agent wallets cannot receive Cash→Wallet credits.
              </Text>
            )}
            {recipient.ownerType === 'CUSTOMER' && recipient.status !== 'ACTIVE' && (
              <Text style={styles.errorText} testID="recipient-inactive">
                This customer wallet is not active and cannot receive credits.
              </Text>
            )}
          </Card>
        )}

        {recipient && eligible && (
          <Button label="Continue" onPress={handleProceed} testID="recipient-continue" />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

function describeRecipientLookupError(error: unknown): string {
  if (error instanceof Error && error.name === 'ApiError') {
    const status = (error as Error & { status?: number }).status;
    if (status === 404) {
      return 'Customer not found. Check the receiving number and try again.';
    }
    if (status === 409) {
      return 'This customer has no single active NGN wallet available for cash-in. Confirm the number or ask the customer to contact support.';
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
  entryForm: { marginTop: theme.spacing.md },
  card: {},
  identityRow: { flexDirection: 'row', alignItems: 'stretch' },
  identityContent: { flex: 1, minWidth: 0 },
  verifiedCard: { backgroundColor: brand.green.wash, borderColor: brand.green.hairline },
  sectionTitle: {
    flexShrink: 1,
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
