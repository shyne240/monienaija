import React, { useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../../theme';

const { brand } = theme;
import { Button } from '../../../components/Button';
import { Input } from '../../../components/Input';
import { CashToCashAvailabilityNotice } from '../../../components/CashToCashAvailabilityNotice';
import { maskPhoneNumber } from './CashToCashRecipientScreen';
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
  const { senderPhone, beneficiaryPhone, resolvedBeneficiary } = route.params;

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
    // Keyboard submit must not bypass the withdrawn progression in the refused state.
    if (sendingUnavailable) return;
    if (!amountMinor) {
      setError('Enter an amount greater than zero (up to 2 decimal places)');
      return;
    }
    setError('');
    navigation.navigate('CashToCashConfirm', {
      senderPhone,
      beneficiaryPhone,
      ...(resolvedBeneficiary?.phone === beneficiaryPhone ? { resolvedBeneficiary } : {}),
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
        <Text style={styles.title} accessibilityRole="header">
          Enter amount
        </Text>
        <Text style={styles.helper} testID="c2c-amount-parties">
          Cash the beneficiary will get. From sender{' '}
          <Text style={styles.strong}>{maskPhoneNumber(senderPhone)}</Text> to beneficiary{' '}
          <Text style={styles.strong}>{maskPhoneNumber(beneficiaryPhone)}</Text>.
        </Text>

        <CashToCashAvailabilityNotice refused={sendingUnavailable} />

        <View>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="decimal-pad"
            accessibilityLabel="Amount beneficiary gets (NGN)"
            autoComplete="off"
            returnKeyType="done"
            onSubmitEditing={handleContinue}
            label="Amount beneficiary gets (NGN)"
            prefix="₦"
            style={styles.amountInput}
            placeholder="0.00"
            value={nairaInput}
            testID="c2c-amount-input"
            onBlur={() => {
              if (amountMinor) setNairaInput(formatNairaFromMinor(amountMinor).slice(1));
            }}
            onChangeText={(text) => {
              setNairaInput(text);
              setError('');
            }}
          />

          {amountMinor && (
            <View style={styles.breakdown} testID="c2c-amount-breakdown">
              {/* Board 05 breakdown, without inventing its illustrative fee: no fee/total
                  contract exists before authorization, so those rows say so explicitly. */}
              <View style={[styles.breakdownRow, styles.breakdownMint]}>
                <Text style={styles.breakdownLabel}>Beneficiary gets cash</Text>
                <Text style={styles.breakdownValue} testID="c2c-amount-preview">
                  {formatNairaFromMinor(amountMinor)} NGN
                </Text>
              </View>
              <View style={[styles.breakdownRow, styles.breakdownCream]}>
                <Text style={styles.breakdownLabel}>Fee</Text>
                <Text style={styles.breakdownValue} testID="c2c-amount-fee">
                  Unavailable before authorization
                </Text>
              </View>
              <View style={[styles.breakdownRow, styles.breakdownPeach]}>
                <Text style={styles.breakdownLabel}>Total to collect from sender</Text>
                <Text style={styles.breakdownValue} testID="c2c-amount-total">
                  Confirmed only after authorization
                </Text>
              </View>
            </View>
          )}
          {!!error && (
            <Text
              style={styles.errorText}
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
              testID="c2c-amount-error"
            >
              {error}
            </Text>
          )}

          {sendingUnavailable ? (
            /* The server has refused authorization in this session. Withdraw the progression
               rather than let the Agent re-enter an amount for a request that cannot succeed. */
            <Text
              style={styles.errorText}
              accessibilityRole="alert"
              testID="c2c-unavailable-progression-note"
            >
              There is no next step for Cash→Cash here. Do not start another transfer or take the
              customer&apos;s cash. Use Cash→Wallet or Wallet→Cash, and ask your institution to
              enable Cash→Cash funding for your outlet.
            </Text>
          ) : (
            <Button
              label="Review"
              onPress={handleContinue}
              testID="c2c-amount-continue"
              style={styles.button}
            />
          )}
        </View>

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
    padding: theme.spacing.lg,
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
  strong: { fontWeight: theme.typography.weights.bold, color: brand.ink.body },
  amountInput: {
    minWidth: 0,
    fontSize: 26,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
  },
  breakdown: { gap: theme.spacing.xs, marginBottom: theme.spacing.xs },
  breakdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: theme.spacing.sm,
    borderRadius: theme.radius.md,
    paddingVertical: theme.spacing.sm,
    paddingHorizontal: theme.spacing.md,
  },
  breakdownMint: { backgroundColor: brand.wash.mint },
  breakdownCream: { backgroundColor: brand.wash.cream },
  breakdownPeach: { backgroundColor: brand.wash.peach },
  breakdownLabel: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
    flexShrink: 1,
  },
  breakdownValue: {
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    flexShrink: 1,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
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
