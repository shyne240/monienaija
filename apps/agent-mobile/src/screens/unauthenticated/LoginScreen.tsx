import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import { theme } from '../../theme';
import { BrandWordmark } from '../../components/BrandWordmark';
import { Input } from '../../components/Input';
import { useAuthStore } from '../../store/auth-store';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const { brand } = theme;

/**
 * Agent sign in (spec §6): POST /agents/sessions {agentId, password}.
 * On success the session establishes the authenticated experience.
 * If the backend requests mandatory credential rotation the store enters the
 * pending-rotation state and the navigator gates the app onto the rotation
 * screen — the UI never establishes a session in that branch.
 *
 * Visual redesign (approved board 01 "Agent sign in"): official wordmark, a single primary action
 * in brand green, and the temporary-password notice demoted to supporting copy instead of a
 * full-width card, so the form leads.
 *
 * DELIBERATE DEVIATION FROM THE BOARD: the board labels the first field "Phone number", but this
 * app and its API authenticate with the Agent ID (a UUID) — `/agents/sessions` takes `agentId`,
 * and the store/validation enforce UUID shape. Following the board literally would relabel a field
 * the backend cannot accept and mislead the Agent about what to type, so the label, the UUID
 * validation and the error copy are all kept exactly as they were. Raised in the PR for design
 * confirmation rather than silently "fixed" in either direction.
 */
export const LoginScreen: React.FC = () => {
  const [agentId, setAgentId] = useState('');
  const [password, setPassword] = useState('');
  const [validationError, setValidationError] = useState('');

  const { login, isLoading, error, clearError } = useAuthStore();

  const handleLogin = async () => {
    if (!agentId.trim()) {
      setValidationError('Agent ID is required');
      return;
    }
    if (!UUID_PATTERN.test(agentId.trim())) {
      setValidationError('Agent ID must be a valid UUID');
      return;
    }
    if (!password) {
      setValidationError('Password is required');
      return;
    }

    setValidationError('');
    clearError();

    try {
      // Rotation-required results are handled by the store/navigator.
      await login(agentId, password);
    } catch {
      // Error surfaces through the store's error state.
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.container}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.brandBlock}>
          <BrandWordmark width={230} testID="login-wordmark" />
          <Text style={styles.title} testID="login-title">
            Agent sign in
          </Text>
        </View>

        {(!!validationError || !!error) && (
          <View style={styles.errorBanner} testID="login-error">
            <Text style={styles.errorText}>{validationError || error}</Text>
          </View>
        )}

        <View style={styles.form}>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            label="Agent ID"
            placeholder="Agent UUID"
            value={agentId}
            testID="agent-id-input"
            onChangeText={(text) => {
              setAgentId(text);
              if (validationError) setValidationError('');
            }}
          />

          <Input
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            label="Password"
            placeholder="••••••••"
            value={password}
            testID="password-input"
            onChangeText={(text) => {
              setPassword(text);
              if (validationError) setValidationError('');
            }}
          />
        </View>

        {/*
          Primary action: brand-green pill, matching the board's single-button hierarchy.
          A Pressable (not a Text with onPress) so the label keeps its own colour — react-native-web
          applies a default link colour to pressable text, which turned the label blue on web.
        */}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: isLoading, busy: isLoading }}
          disabled={isLoading}
          testID="login-button"
          onPress={handleLogin}
          style={({ pressed }) => [
            styles.primaryButton,
            isLoading && styles.primaryButtonDisabled,
            pressed && styles.primaryButtonPressed,
          ]}
        >
          <Text style={styles.primaryButtonLabel}>{isLoading ? 'Signing in…' : 'Sign in'}</Text>
        </Pressable>

        <View style={styles.notice} testID="login-security-note">
          <MaterialCommunityIcons
            name="shield-check-outline"
            size={16}
            color={brand.ink.muted}
            style={styles.noticeIcon}
          />
          <Text style={styles.noticeText}>
            First-time sign in with an issued temporary password will require you to set a new
            password before you can continue.
          </Text>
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
    paddingHorizontal: theme.spacing.xxl,
    paddingTop: theme.spacing.huge,
    paddingBottom: theme.spacing.xxl,
    justifyContent: 'center',
  },
  brandBlock: {
    alignItems: 'center',
    marginBottom: theme.spacing.xxxl,
  },
  title: {
    marginTop: theme.spacing.xl,
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    letterSpacing: -0.4,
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
  primaryButton: {
    marginTop: theme.spacing.lg,
    backgroundColor: brand.green.main,
    borderRadius: theme.radius.md,
    paddingVertical: theme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonPressed: {
    backgroundColor: brand.green.dark,
  },
  primaryButtonDisabled: {
    backgroundColor: brand.green.dark,
    opacity: 0.75,
  },
  primaryButtonLabel: {
    color: theme.colors.neutral.white,
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: theme.spacing.xxl,
    gap: theme.spacing.sm,
  },
  noticeIcon: {
    marginTop: 1,
  },
  noticeText: {
    flex: 1,
    fontSize: theme.typography.sizes.sm,
    lineHeight: 18,
    color: brand.ink.muted,
  },
});
