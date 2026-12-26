import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { theme } from '../../../theme';
import {
  AGENT_TRANSACTION_PIN_LENGTH,
  isAcceptableTransactionPinEntry,
  isNewAgentTransactionPin,
} from '../../../config/credential-format';

const { brand } = theme;
import { Card } from '../../../components/Card';
import { Button } from '../../../components/Button';
import { Input } from '../../../components/Input';
import {
  changeAgentTransactionPin,
  describeTransactionPinError,
  setAgentTransactionPin,
} from '../../../services/agent-api';
import { useAuthStore } from '../../../store/auth-store';
import type { RootStackParamList } from '../../../navigation/types';

/**
 * Legacy entry guard only. A CURRENT PIN may be any length the platform previously issued (4–32),
 * so this must stay permissive; the NEW PIN is checked with `isNewAgentTransactionPin`.
 */
const LEGACY_ENTRY_OK = isAcceptableTransactionPinEntry;

/**
 * Agent Set / Change Transaction PIN Screen (V1-AGENT-MOBILE-10 / PIN-2..4, hardened V1-AGENT-05).
 *
 * Requirements:
 * - Supports initial creation (mode === 'CREATE', POST transaction-pin — CREATE-ONLY,
 *   409 if a PIN already exists) and a known-PIN change (mode === 'ROTATE', POST
 *   transaction-pin/change — a single atomic request).
 * - New PIN is EXACTLY FOUR digits (owner-approved contract), enforced server-side by
 *   `IsAgentTransactionPin` and mirrored here for instant feedback.
 * - A CURRENT PIN is accepted at any legacy length (4–32) so an Agent whose PIN predates the
 *   four-digit rule can still prove it and migrate. Nothing is truncated or reset.
 * - The transaction PIN is NOT the sign-in passcode; the copy says so explicitly.
 * - In ROTATE mode, the server verifies the current PIN and rotates it in ONE request
 *   (changeAgentTransactionPin). V1-AGENT-05 note: this used to be a client-orchestrated
 *   "verify PIN, then call set-PIN" two-step flow — a client-side-only check that any
 *   client bypassing the verify call could defeat, because the old set-PIN endpoint
 *   unconditionally overwrote an existing PIN. The current PIN is now proven
 *   server-side, atomically, as part of the same request that performs the rotation.
 * - Strict ephemeral credentials rule: PINs exist ONLY in component state, are never
 *   logged, persisted in SecureStore/Zustand/React Query, or passed in navigation params,
 *   and are cleared on submit, success, error, or unmount.
 */
export const SetTransactionPinScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'SetTransactionPin'>>();
  const mode = route.params?.mode ?? 'CREATE';
  const isRotate = mode === 'ROTATE';
  const { agentId } = useAuthStore();
  const queryClient = useQueryClient();

  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [clientError, setClientError] = useState('');
  const [isSuccess, setIsSuccess] = useState(false);

  // Safety: wipe sensitive credentials when component unmounts
  useEffect(
    () => () => {
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
    },
    [],
  );

  const pinMutation = useMutation<void, unknown, void>({
    mutationFn: async () => {
      if (isRotate) {
        // Single atomic server-side request: the server verifies currentPin (via the
        // same lockout machinery used for financial authorization) and rotates to
        // newPin only if that verification succeeds. No separate client-side verify step.
        await changeAgentTransactionPin(currentPin.trim(), newPin.trim());
      } else {
        await setAgentTransactionPin(newPin.trim(), confirmPin.trim());
      }
    },
    onSuccess: () => {
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      setClientError('');
      setIsSuccess(true);
      void queryClient.invalidateQueries({ queryKey: ['agent-transaction-pin-status', agentId] });
    },
    onError: () => {
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
    },
  });

  const handleSubmit = () => {
    setClientError('');

    if (isRotate) {
      if (!currentPin.trim()) {
        setClientError('Enter your current Transaction PIN.');
        return;
      }
      if (!LEGACY_ENTRY_OK(currentPin.trim())) {
        setClientError('Enter your current Transaction PIN.');
        return;
      }
    }

    if (!newPin.trim()) {
      setClientError('Enter your new Transaction PIN.');
      return;
    }

    if (!isNewAgentTransactionPin(newPin.trim())) {
      setClientError(
        `Your new Transaction PIN must be exactly ${AGENT_TRANSACTION_PIN_LENGTH} digits.`,
      );
      return;
    }

    if (isRotate && newPin.trim() === currentPin.trim()) {
      setClientError('New PIN must be different from current PIN.');
      return;
    }

    if (!confirmPin.trim()) {
      setClientError('Confirm your new Transaction PIN.');
      return;
    }

    if (newPin.trim() !== confirmPin.trim()) {
      setClientError('PIN confirmation does not match.');
      return;
    }

    pinMutation.mutate();
  };

  // Server errors (wrong current PIN, locked, invalid format, etc.) are translated through
  // the shared describeTransactionPinError helper for both CREATE and ROTATE modes — the
  // backend now reports these consistently (401 incorrect/format, 403 locked).
  const failureText = clientError
    ? clientError
    : pinMutation.isError
      ? describeTransactionPinError(pinMutation.error)
      : '';

  if (isSuccess) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Card style={styles.successCard} testID="pin-success-card">
          <Text style={styles.checkMark}>✓</Text>
          <Text style={styles.successTitle} testID="pin-success-title" accessibilityRole="header" accessibilityLiveRegion="polite">
            {isRotate ? 'Transaction PIN Updated' : 'Transaction PIN Set'}
          </Text>
          <Text style={styles.successMessage} testID="pin-success-message">
            {isRotate
              ? 'Your Agent Transaction PIN has been changed successfully. Use your new PIN for future transaction authorizations.'
              : 'Your Agent Transaction PIN is now active. You will use it to authorize financial transactions.'}
          </Text>
          <Button
            label="Done"
            onPress={() => navigation.navigate('TransactionPinManage')}
            testID="pin-success-done"
            style={styles.button}
          />
        </Card>
      </ScrollView>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title} accessibilityRole="header">
          {isRotate ? 'Change Transaction PIN' : 'Set Transaction PIN'}
        </Text>
        <Text style={styles.helper}>
          {isRotate
            ? 'Enter your current Transaction PIN, then choose a new 4-digit PIN.'
            : 'Choose a 4-digit PIN. You will need it to authorize cash-in and cash-to-cash transactions. It is separate from your sign-in passcode.'}
        </Text>

        <Card style={styles.card}>
          {isRotate && (
            <Input
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="number-pad"
              secureTextEntry
              accessibilityLabel="Current Transaction PIN"
              label="Current Transaction PIN"
              placeholder="Your current PIN"
              value={currentPin}
              maxLength={32}
              testID="pin-input-current"
              returnKeyType="next"
              onChangeText={(text) => {
                setCurrentPin(text);
                setClientError('');
              }}
            />
          )}

          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            secureTextEntry
            accessibilityLabel={`New Transaction PIN (${AGENT_TRANSACTION_PIN_LENGTH} digits)`}
            label={`New Transaction PIN (${AGENT_TRANSACTION_PIN_LENGTH} digits)`}
            placeholder="••••"
            value={newPin}
            maxLength={AGENT_TRANSACTION_PIN_LENGTH}
            testID="pin-input-new"
            returnKeyType="next"
            onChangeText={(text) => {
              setNewPin(text.replace(/\D/g, ''));
              setClientError('');
            }}
          />

          <Input
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            secureTextEntry
            accessibilityLabel="Confirm New Transaction PIN"
            label="Confirm New Transaction PIN"
            placeholder="••••"
            value={confirmPin}
            maxLength={AGENT_TRANSACTION_PIN_LENGTH}
            testID="pin-input-confirm"
            returnKeyType="done"
            onSubmitEditing={handleSubmit}
            onChangeText={(text) => {
              setConfirmPin(text.replace(/\D/g, ''));
              setClientError('');
            }}
          />

          {!!failureText && (
            <Text
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
              style={styles.errorText}
              testID="pin-form-error"
            >
              {failureText}
            </Text>
          )}

          <Button
            loading={pinMutation.isPending}
            label={
              pinMutation.isPending
                ? 'Processing…'
                : isRotate
                  ? 'Update Transaction PIN'
                  : 'Save Transaction PIN'
            }
            onPress={handleSubmit}
            testID="pin-submit-button"
            style={styles.button}
          />
        </Card>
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
    backgroundColor: brand.surface.page,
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
  card: {
    gap: theme.spacing.sm,
  },
  successCard: {
    alignItems: 'center',
    backgroundColor: brand.wash.mint,
    borderColor: brand.green.hairline,
    paddingVertical: theme.spacing.xl,
    gap: theme.spacing.sm,
  },
  checkMark: {
    fontSize: 48,
    color: brand.green.main,
    marginBottom: theme.spacing.xs,
  },
  successTitle: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    textAlign: 'center',
  },
  successMessage: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.muted,
    textAlign: 'center',
    lineHeight: 20,
    marginHorizontal: theme.spacing.md,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
    marginVertical: theme.spacing.xs,
  },
  button: {
    marginTop: theme.spacing.xs,
  },
});
