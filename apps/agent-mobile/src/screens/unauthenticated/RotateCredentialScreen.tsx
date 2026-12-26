import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { theme } from '../../theme';

const { brand } = theme;
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { Card } from '../../components/Card';
import { useAuthStore } from '../../store/auth-store';
import { AGENT_PASSCODE_LENGTH, isNewAgentPasscode } from '../../config/credential-format';
import { toPressHandler } from '../../utils/press-handler';

/**
 * Mandatory first-login credential rotation (spec §7):
 * POST /agents/credentials/rotate {agentId, currentPassword, newPassword}.
 * The temporary (workforce-issued) password proves possession; the new password
 * (min 8 chars) becomes the agent's credential. On success, the backend issues
 * the agent's first real session and the app enters the authenticated
 * experience. Neither the temporary nor the new password is persisted or logged.
 */
export const RotateCredentialScreen: React.FC = () => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [validationError, setValidationError] = useState('');

  const { rotateCredentials, cancelRotation, isLoading, error, clearError } = useAuthStore();

  useEffect(
    () => () => {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    },
    [],
  );

  const handleCancel = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setValidationError('');
    cancelRotation();
  };

  const handleRotation = async () => {
    if (!currentPassword) {
      setValidationError('Your current (temporary) password is required');
      return;
    }
    if (!isNewAgentPasscode(newPassword)) {
      setValidationError(
        `Your new passcode must be exactly ${AGENT_PASSCODE_LENGTH} digits, using numbers only.`,
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setValidationError('The two passcodes do not match. Please re-enter them.');
      return;
    }
    if (newPassword === currentPassword) {
      setValidationError('Choose a passcode that differs from the one you were issued.');
      return;
    }

    setValidationError('');
    clearError();

    try {
      await rotateCredentials(currentPassword, newPassword);
    } catch {
      // Error surfaces through the store's error state.
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.container}
    >
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Text style={styles.title} testID="rotation-title" accessibilityRole="header">
            Set your passcode
          </Text>
          <Text style={styles.subtitle}>
            Your account still uses the passcode or temporary password you were issued. Set your
            own six-digit passcode to continue. You will need it every time you sign in.
          </Text>
        </View>

        <Card variant="flat" style={styles.infoBanner} testID="rotation-security-note">
          <Text style={styles.infoText}>
            For your security: never share your passcode. MonieNaija staff will never ask for it.
            Your sign-in passcode is separate from the 4-digit PIN used to authorize transactions.
          </Text>
        </Card>

        {(!!validationError || !!error) && (
          <View style={styles.errorBanner} testID="rotation-error" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            <Text style={styles.errorText}>{validationError || error}</Text>
          </View>
        )}

        <View style={styles.form}>
          <Input
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            label="Current passcode or password"
            accessibilityLabel="Current passcode or password"
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="next"
            placeholder="What you were issued"
            value={currentPassword}
            testID="current-password-input"
            onChangeText={(text) => {
              setCurrentPassword(text);
              if (validationError) setValidationError('');
              if (error) clearError();
            }}
          />

          <Input
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            maxLength={AGENT_PASSCODE_LENGTH}
            label={`New passcode (${AGENT_PASSCODE_LENGTH} digits)`}
            accessibilityLabel={`New passcode, ${AGENT_PASSCODE_LENGTH} digits`}
            autoComplete="new-password"
            textContentType="newPassword"
            returnKeyType="next"
            placeholder={`${AGENT_PASSCODE_LENGTH} digits, numbers only`}
            value={newPassword}
            testID="new-password-input"
            onChangeText={(text) => {
              setNewPassword(text);
              if (validationError) setValidationError('');
              if (error) clearError();
            }}
          />

          <Input
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            maxLength={AGENT_PASSCODE_LENGTH}
            label="Confirm new passcode"
            accessibilityLabel="Confirm new passcode"
            autoComplete="new-password"
            textContentType="newPassword"
            returnKeyType="done"
            onSubmitEditing={toPressHandler(handleRotation)}
            placeholder="Repeat the six digits"
            value={confirmPassword}
            testID="confirm-password-input"
            onChangeText={(text) => {
              setConfirmPassword(text);
              if (validationError) setValidationError('');
              if (error) clearError();
            }}
          />

          <Button
            loading={isLoading}
            label="Set Passcode"
            style={styles.button}
            testID="rotate-button"
            onPress={toPressHandler(handleRotation)}
          />
          <Button
            disabled={isLoading}
            label="Back to Sign In"
            variant="outline"
            style={styles.button}
            testID="rotate-cancel-button"
            onPress={handleCancel}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: brand.surface.page,
  },
  scrollContent: {
    flexGrow: 1,
    padding: theme.spacing.xl,
    justifyContent: 'center',
  },
  header: {
    marginBottom: theme.spacing.xl,
  },
  title: {
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    letterSpacing: -0.4,
    marginBottom: theme.spacing.sm,
  },
  subtitle: {
    fontSize: theme.typography.sizes.base,
    color: brand.ink.muted,
    lineHeight: 22,
  },
  infoBanner: {
    marginBottom: theme.spacing.lg,
    padding: theme.spacing.md,
    backgroundColor: brand.wash.mint,
    borderColor: brand.green.hairline,
    borderWidth: 1,
  },
  infoText: {
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
    lineHeight: 18,
  },
  errorBanner: {
    backgroundColor: theme.colors.feedback.errorLight,
    borderRadius: theme.radius.md,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.lg,
  },
  errorText: {
    color: theme.colors.feedback.error,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.medium,
  },
  form: {
    width: '100%',
  },
  button: {
    marginTop: theme.spacing.sm,
  },
});
