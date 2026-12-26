import React, { useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../../theme';

const { brand } = theme;
import { Button } from '../../../components/Button';
import { Notice, Rows } from '../../../components/Kit';
import { CashInProgress } from '../../../components/CashInProgress';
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
      setError('Enter an amount more than zero.');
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
        <CashInProgress step="amount" />
        <Text style={styles.title} accessibilityRole="header">
          How much to send?
        </Text>
        <Text style={styles.helper} testID="c2c-amount-parties">
          From <Text style={styles.strong}>{maskPhoneNumber(senderPhone)}</Text> to{' '}
          <Text style={styles.strong}>{maskPhoneNumber(beneficiaryPhone)}</Text>.
        </Text>

        <CashToCashAvailabilityNotice refused={sendingUnavailable} />

        <View>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="decimal-pad"
            accessibilityLabel="Amount the receiver gets"
            autoComplete="off"
            returnKeyType="done"
            onSubmitEditing={handleContinue}
            label="Amount the receiver gets"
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

          {!!error && (
            <Notice tone="peach" title="Enter an amount">
              <Text
                style={styles.errorText}
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
                testID="c2c-amount-error"
              >
                {error}
              </Text>
            </Notice>
          )}
          {/* There is no fee to show before the server prices the transfer, so say so. */}
          {amountMinor && (
            <Rows
              testID="c2c-amount-breakdown"
              rows={[
                {
                  label: 'Receiver gets',
                  value: formatNairaFromMinor(amountMinor),
                  testID: 'c2c-amount-preview',
                },
                { label: 'Fee', value: 'Shown after you confirm', testID: 'c2c-amount-fee' },
                {
                  label: 'Total to collect',
                  value: 'Shown after you confirm',
                  testID: 'c2c-amount-total',
                },
              ]}
            />
          )}
        </View>

        <View style={styles.spacer} />
        {sendingUnavailable ? (
          <Text
            style={styles.errorText}
            accessibilityRole="alert"
            testID="c2c-unavailable-progression-note"
          >
            Do not take the customer’s cash. You can still do cash-in and cash-out.
          </Text>
        ) : (
          <Button
            size="large"
            label="Continue"
            onPress={handleContinue}
            testID="c2c-amount-continue"
          />
        )}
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
  errorText: {
    marginTop: 3,
    fontSize: theme.typography.sizes.sm,
    lineHeight: 19,
    color: brand.ink.body,
  },
  spacer: { flex: 1, minHeight: theme.spacing.md },
});
