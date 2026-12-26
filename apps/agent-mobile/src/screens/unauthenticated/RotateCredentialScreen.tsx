import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Feather } from '@expo/vector-icons';

import { theme } from '../../theme';

const { brand } = theme;
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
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
  const [shown, setShown] = useState(false);
  const eye = { shown, onToggle: () => setShown((v) => !v), name: 'passcodes' };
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
            Choose your own 6-digit passcode. You will use it every time you sign in.
          </Text>
        </View>

        {(!!validationError || !!error) && (
          <View style={styles.errorBanner} testID="rotation-error" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            <Text style={styles.errorText}>{validationError || error}</Text>
          </View>
        )}

        <View style={styles.form}>
          <Input
            icon="lock"
            secret={eye}
            autoCapitalize="none"
            autoCorrect={false}
            label="The password you were given"
            accessibilityLabel="The password you were given"
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="next"
            placeholder="The password you were given"
            value={currentPassword}
            testID="current-password-input"
            onChangeText={(text) => {
              setCurrentPassword(text);
              if (validationError) setValidationError('');
              if (error) clearError();
            }}
          />

          <Input
            icon="lock"
            secret={eye}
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
            icon="lock"
            secret={eye}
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

          <View style={styles.infoBanner} testID="rotation-security-note">
            <Feather name="info" size={18} color={brand.green.main} />
            <View style={styles.infoCopy}>
              <Text style={styles.infoTitle}>Keep it private</Text>
              <Text style={styles.infoText}>
                Never share your passcode. MonieNaija staff will never ask for it.
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.spacer} />
        <View style={styles.form}>
          <Button
            loading={isLoading}
            size="large"
            label="Save passcode"
            style={styles.button}
            testID="rotate-button"
            onPress={toPressHandler(handleRotation)}
          />
          <Button
            disabled={isLoading}
            size="large"
            label="Back to sign in"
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
    padding: theme.spacing.lg,
    flexDirection: 'row',
    gap: theme.spacing.md,
    borderRadius: theme.radius.lg,
    backgroundColor: brand.wash.mint,
  },
  infoCopy: { flex: 1 },
  infoTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    marginBottom: 2,
  },
  spacer: { flex: 1, minHeight: theme.spacing.lg },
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
