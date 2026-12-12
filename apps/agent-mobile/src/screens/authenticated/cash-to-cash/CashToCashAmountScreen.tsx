import React, { useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../../theme';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { Button } from '../../../components/Button';
import { Input } from '../../../components/Input';
import { CashToCashAvailabilityNotice } from '../../../components/CashToCashAvailabilityNotice';
import { isCashToCashFundingUnavailable } from '../../../services/agent-api';
import {
  formatNairaFromMinor,
  newIdempotencyKey,
  parseNairaInputToMinor,
} from '../../../utils/format';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Cash→Cash — Step 2: Amount Entry (V1-AGENT-MOBILE-07 / C2C-2).
 *
 * NGN only, decimal keypad. Client validation blocks empty/zero/negative
 * amounts. Conversion to minor units (kobo) is a pure unit conversion.
 * Limits, fees and authorization remain backend-authoritative.
 * Exactly ONE idempotency key is minted here for the attempt.
 */
export const CashToCashAmountScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'CashToCashAmount'>>();
  const { senderPhone, beneficiaryPhone } = route.params;

  const [nairaInput, setNairaInput] = useState('');
  const [error, setError] = useState('');

  // Exactly ONE idempotency key per attempt (survives navigation + retries).
  const idempotencyKeyRef = useRef<string>(
    route.params.amountMinor ? '' : newIdempotencyKey('c2c'),
  );
  if (!idempotencyKeyRef.current) idempotencyKeyRef.current = newIdempotencyKey('c2c');

  const amountMinor = useMemo(() => parseNairaInputToMinor(nairaInput), [nairaInput]);

  /**
   * Same authoritative signal the entry step uses: the server has already refused Cash→Cash
   * authorization with a fail-closed 503 during this app session. There is no availability
   * endpoint, so this is only ever true after an observed refusal — never inferred.
   *
   * A refusal recorded deeper in the flow must not leave this step looking usable: entering an
   * amount and pressing Continue would walk the Agent straight back into a request the server has
   * already refused. The Amount step therefore renders the same settled notice as the entry step
   * and withdraws its own progression.
   */
  const sendingUnavailable = isCashToCashFundingUnavailable();

  const handleContinue = () => {
    if (!amountMinor) {
      setError('Enter an amount greater than zero (up to 2 decimal places)');
      return;
    }
    setError('');
    navigation.navigate('CashToCashConfirm', {
      senderPhone,
      beneficiaryPhone,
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
        <Text style={styles.title}>How much cash to send?</Text>
        <Text style={styles.helper}>
          From sender phone <Text style={styles.strong}>{senderPhone}</Text> to beneficiary phone{' '}
          <Text style={styles.strong}>{beneficiaryPhone}</Text>.
        </Text>

        <CashToCashAvailabilityNotice refused={sendingUnavailable} />

        <Card style={styles.card}>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="decimal-pad"
            label="Amount (NGN)"
            placeholder="0.00"
            value={nairaInput}
            testID="c2c-amount-input"
            onChangeText={(text) => {
              setNairaInput(text);
              setError('');
            }}
          />

          {amountMinor && (
            <Text style={styles.preview} testID="c2c-amount-preview">
              You will send {formatNairaFromMinor(amountMinor)} NGN
            </Text>
          )}
          {!!error && (
            <Text style={styles.errorText} testID="c2c-amount-error">
              {error}
            </Text>
          )}

          {sendingUnavailable ? (
            /* The server has refused authorization in this session. Withdraw the progression
               rather than let the Agent re-enter an amount for a request that cannot succeed. */
            <Text style={styles.errorText} testID="c2c-unavailable-progression-note">
              There is no next step for Cash→Cash here. Do not start another transfer or take the
              customer&apos;s cash. Use Cash→Wallet or Wallet→Cash, and ask your institution to
              enable Cash→Cash funding for your outlet.
            </Text>
          ) : (
            <Button
              label="Continue"
              onPress={handleContinue}
              testID="c2c-amount-continue"
              style={styles.button}
            />
          )}
        </Card>

        {/* Cash-handling rule only. Ledger mechanics (float debit, reservation, settlement) belong
            in support material, not above the amount field — an Agent needs the rule and the next
            action, not the accounting. Limits and authorization remain server-decided. */}
        <Text style={styles.footerNote}>
          Cash→Cash moves funds between customers through your outlet. Do not take cash from a
          customer before an authorization succeeds. Limits and authorization are decided by the
          server.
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
  card: {},
  preview: {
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
