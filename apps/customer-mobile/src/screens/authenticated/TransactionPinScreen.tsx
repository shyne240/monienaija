import React, { useCallback, useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { Feather } from '@expo/vector-icons';
import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { LoadingState } from '../../components/LoadingState';
import { ApiClient, ApiError } from '../../services/api-client';
import { RootStackParamList } from '../../navigation/types';

// Verification of an existing PIN accepts the legacy 4-12 range (pre-transition PINs
// keep working); newly issued PINs are exactly four digits (ARENA 20 contract).
const PIN_REGEX = /^\d{4,12}$/;
const NEW_PIN_REGEX = /^\d{4}$/;

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'TransactionPin'>;

type PinStatus = 'LOADING' | 'NOT_SET' | 'ACTIVE' | 'LOCKED' | 'STATUS_ERROR';

interface PinStatusResponse {
  status: 'NOT_SET' | 'ACTIVE' | 'LOCKED';
  exists: boolean;
  accountLocked: boolean;
  pinVersion?: number;
  lastChangedAt?: string;
}

/**
 * V1-CUSTOMER-05 — Secure Customer Transaction PIN management.
 *
 * Distinguishes three operations against the real backend contract:
 *  - CREATE  (`POST customers/me/transaction-pin`)        — only offered when
 *    `GET customers/me/transaction-pin` reports NOT_SET. The backend now
 *    rejects a second create with 409 if a PIN already exists, so this
 *    screen never lets a create attempt silently overwrite an existing PIN.
 *  - CHANGE  (`POST customers/me/transaction-pin/change`) — only offered
 *    when status is ACTIVE. Requires the current PIN as proof of knowledge
 *    before the server will replace it (same 5-attempt lockout counter used
 *    by Wallet→Wallet authorization).
 *  - LOCKED  — a locked PIN is never reset from inside a signed-in session
 *    without proof of identity. ARENA 4 (C-9) added the accepted self-service
 *    recovery contract, which is deliberately UNAUTHENTICATED and reachable
 *    only from the sign-in screen (it also revokes every live session). This
 *    screen therefore points at that path and at Support instead of
 *    presenting an in-session "Reset PIN" button that cannot prove identity.
 *
 * The PIN values exist only in local component state: never logged, never
 * written to SecureStore/Zustand/navigation params, and cleared on submit,
 * success, error, status change, and unmount.
 */
export const TransactionPinScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();

  const [status, setStatus] = useState<PinStatus>('LOADING');
  const [pinVersion, setPinVersion] = useState<number | undefined>(undefined);

  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const clearPinFields = useCallback(() => {
    setCurrentPin('');
    setNewPin('');
    setConfirmPin('');
  }, []);

  const loadStatus = useCallback(async () => {
    setError('');
    try {
      const res = await ApiClient.get<PinStatusResponse>('/customers/me/transaction-pin');
      setPinVersion(res.pinVersion);
      setStatus(res.status);
    } catch (err) {
      setStatus('STATUS_ERROR');
      setError(
        err instanceof ApiError
          ? err.message || 'Could not load Transaction PIN status.'
          : 'Could not load Transaction PIN status.',
      );
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      clearPinFields();
      setSuccess('');
      void loadStatus();
      return () => {
        clearPinFields();
      };
    }, [clearPinFields, loadStatus]),
  );

  useEffect(
    () => () => {
      clearPinFields();
    },
    [clearPinFields],
  );

  const handleCreate = async () => {
    setError('');
    setSuccess('');

    if (!NEW_PIN_REGEX.test(newPin.trim())) {
      setError('Transaction PIN must be exactly 4 numeric digits.');
      return;
    }
    if (newPin.trim() !== confirmPin.trim()) {
      setError('PIN confirmation does not match.');
      return;
    }

    setIsLoading(true);
    try {
      await ApiClient.post('/customers/me/transaction-pin', {
        pin: newPin.trim(),
      });
      setSuccess('Transaction PIN created successfully.');
      clearPinFields();
      await loadStatus();
    } catch (err) {
      clearPinFields();
      setError(
        err instanceof ApiError
          ? err.message || 'Could not create Transaction PIN.'
          : 'Could not create Transaction PIN.',
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleChange = async () => {
    setError('');
    setSuccess('');

    if (!PIN_REGEX.test(currentPin.trim())) {
      setError('Current PIN must be 4 to 12 numeric digits.');
      return;
    }
    if (!NEW_PIN_REGEX.test(newPin.trim())) {
      setError('New PIN must be exactly 4 numeric digits.');
      return;
    }
    if (newPin.trim() !== confirmPin.trim()) {
      setError('New PIN confirmation does not match.');
      return;
    }
    if (currentPin.trim() === newPin.trim()) {
      setError('New PIN must be different from your current PIN.');
      return;
    }

    setIsLoading(true);
    try {
      await ApiClient.post('/customers/me/transaction-pin/change', {
        currentPin: currentPin.trim(),
        newPin: newPin.trim(),
      });
      setSuccess('Your PIN is updated');
      clearPinFields();
      await loadStatus();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && /locked/i.test(err.message || '')) {
        // The change attempt itself triggered (or hit) the lockout — refresh status so the
        // screen switches to the LOCKED view instead of re-showing a change form the
        // backend will now always reject.
        clearPinFields();
        await loadStatus();
        return;
      }
      clearPinFields();
      setError(
        err instanceof ApiError && err.status === 401
          ? "Your current PIN wasn't accepted. Check it before trying again."
          : err instanceof ApiError
            ? err.message || 'Could not change Transaction PIN.'
            : 'Could not change Transaction PIN.',
      );
    } finally {
      setIsLoading(false);
    }
  };

  if (status === 'LOADING') {
    return <LoadingState message="Checking Transaction PIN status..." />;
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.container}
    >
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.header}>
          <View style={styles.lockTile}>
            <Feather name="lock" size={26} color={theme.colors.board.orange} />
          </View>
          <Text style={styles.title}>
            {status === 'NOT_SET' ? 'Create transaction PIN' : 'Change transaction PIN'}
          </Text>
          <Text style={styles.subtitle}>
            Your Transaction PIN authorizes every Wallet-to-Wallet transfer you send. Keep it secret
            — MonieNaija staff will never ask you for it.
          </Text>
        </View>

        {!!error && (
          <View style={styles.errorBanner} accessibilityRole="alert" testID="pin-error">
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {!!success && success !== 'Your PIN is updated' && (
          <View style={styles.successBanner} accessibilityRole="alert" testID="pin-success">
            <Text style={styles.successText}>{success}</Text>
          </View>
        )}

        {status === 'STATUS_ERROR' && (
          <View style={styles.form}>
            <Button
              label="Retry"
              onPress={() => {
                setStatus('LOADING');
                void loadStatus();
              }}
            />
          </View>
        )}

        {status === 'LOCKED' && (
          <View style={styles.form}>
            <View style={styles.lockedBanner}>
              <Text style={styles.lockedTitle}>Transaction PIN locked</Text>
              <Text style={styles.lockedText}>
                Your Transaction PIN was locked after too many incorrect attempts. It cannot be
                reset from inside a signed-in session: a PIN reset needs a one-time code plus the
                verification evidence MonieNaija already holds for you. Sign out and choose “Forgot
                your transaction PIN?” on the sign-in screen to start recovery (that closes every
                open session), or contact Support to have the PIN unlocked.
              </Text>
            </View>
            <Button
              label="Contact Support"
              style={styles.button}
              onPress={() =>
                navigation.navigate('CreateSupportTicket', {
                  category: 'PIN',
                  subject: 'Transaction PIN locked',
                  description:
                    'My Transaction PIN is locked after too many incorrect attempts and I need Support to unlock it.',
                })
              }
            />
          </View>
        )}

        {status === 'NOT_SET' && (
          <View style={styles.form}>
            <Input
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="number-pad"
              maxLength={4}
              label="New Transaction PIN"
              testID="pin-new-input"
              placeholder="Enter new PIN"
              value={newPin}
              onChangeText={(text) => {
                setNewPin(text);
                if (error) setError('');
              }}
            />
            <Input
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="number-pad"
              maxLength={4}
              label="Confirm Transaction PIN"
              testID="pin-confirm-input"
              placeholder="Confirm new PIN"
              value={confirmPin}
              onChangeText={(text) => {
                setConfirmPin(text);
                if (error) setError('');
              }}
            />
            <Button
              loading={isLoading}
              disabled={isLoading}
              label="Create Transaction PIN"
              testID="pin-submit-button"
              style={styles.button}
              onPress={handleCreate}
            />
          </View>
        )}

        {status === 'ACTIVE' && success === 'Your PIN is updated' && (
          <View style={styles.form} testID="pin-updated">
            <Text style={styles.title}>Your PIN is updated</Text>
            <Text style={styles.subtitle}>Use your new transaction PIN for future payments.</Text>
            <View style={styles.successBanner} accessibilityRole="alert">
              <Text style={styles.successText}>
                Change completed — your previous PIN can no longer authorise a transaction.
              </Text>
            </View>
            <Button
              label="Back to Profile"
              style={styles.button}
              onPress={() => navigation.navigate('Profile')}
            />
          </View>
        )}

        {status === 'ACTIVE' && success !== 'Your PIN is updated' && (
          <View style={styles.form}>
            <Text style={styles.activeNote}>
              {pinVersion
                ? `PIN version ${pinVersion} is active.`
                : 'A Transaction PIN is active on this account.'}{' '}
              Enter your current PIN to set a new one.
            </Text>
            <Input
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="number-pad"
              maxLength={12}
              label="Current PIN"
              testID="pin-current-input"
              placeholder="Enter current PIN"
              value={currentPin}
              onChangeText={(text) => {
                setCurrentPin(text);
                if (error) setError('');
              }}
            />
            <Input
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="number-pad"
              maxLength={4}
              label="New transaction PIN"
              testID="pin-new-input"
              placeholder="Enter new PIN"
              value={newPin}
              onChangeText={(text) => {
                setNewPin(text);
                if (error) setError('');
              }}
            />
            <Input
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="number-pad"
              maxLength={4}
              label="Confirm new PIN"
              testID="pin-confirm-input"
              placeholder="Confirm new PIN"
              value={confirmPin}
              onChangeText={(text) => {
                setConfirmPin(text);
                if (error) setError('');
              }}
            />
            <Button
              loading={isLoading}
              disabled={isLoading}
              label="Change PIN"
              testID="pin-submit-button"
              style={styles.button}
              onPress={handleChange}
            />
          </View>
        )}

        <Text style={styles.recoveryNote}>
          Forgotten your PIN? Changing or resetting it always needs proof of identity. If you cannot
          use the current PIN, sign out and use the recovery option on the sign-in screen.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.neutral.white,
  },
  scrollContent: {
    flexGrow: 1,
    padding: theme.spacing.xl,
  },
  header: {
    marginBottom: theme.spacing.xl,
    alignItems: 'center',
    gap: theme.spacing.sm,
  },
  lockTile: {
    width: 64,
    height: 64,
    borderRadius: 18,
    backgroundColor: theme.colors.board.peach,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: theme.spacing.xs,
  },
  title: {
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    marginBottom: theme.spacing.xs,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: theme.typography.sizes.base,
    color: theme.colors.neutral.slate,
    textAlign: 'center',
    lineHeight: 22,
  },
  activeNote: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
    marginBottom: theme.spacing.md,
  },
  form: {
    width: '100%',
  },
  button: {
    marginTop: theme.spacing.md,
  },
  errorBanner: {
    backgroundColor: theme.colors.feedback.errorLight,
    padding: theme.spacing.md,
    borderRadius: 8,
    marginBottom: theme.spacing.lg,
    borderWidth: 1,
    borderColor: theme.colors.feedback.error,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
  },
  successBanner: {
    backgroundColor: theme.colors.feedback.successLight,
    padding: theme.spacing.md,
    borderRadius: 8,
    marginBottom: theme.spacing.lg,
    borderWidth: 1,
    borderColor: theme.colors.feedback.success,
  },
  successText: {
    color: theme.colors.feedback.success,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
  },
  lockedBanner: {
    backgroundColor: theme.colors.feedback.errorLight,
    padding: theme.spacing.md,
    borderRadius: 8,
    marginBottom: theme.spacing.lg,
    borderWidth: 1,
    borderColor: theme.colors.feedback.error,
  },
  lockedTitle: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    marginBottom: theme.spacing.xs,
  },
  recoveryNote: {
    marginTop: theme.spacing.xl,
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.gray,
    lineHeight: 18,
  },
  lockedText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
  },
});
