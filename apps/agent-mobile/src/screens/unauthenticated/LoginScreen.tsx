import React, { useState } from 'react';
import { toPressHandler } from '../../utils/press-handler';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { theme } from '../../theme';
import { BrandWordmark } from '../../components/BrandWordmark';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { useAuthStore } from '../../store/auth-store';
import {
  AGENT_PASSCODE_LENGTH,
  LEGACY_CREDENTIAL_MAX_LENGTH,
  isAcceptableSignInCredential,
  isDigitsOnly,
} from '../../config/credential-format';

/** An agent number (953339 or AGT953339), a For example 08012345678, or the older long ID. */
const AGENT_LOGIN_PATTERN =
  /^(?:(?:AGT)?\d{6,9}|(?:\+?234|0)[789]\d{9}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

const { brand } = theme;

/**
 * Agent sign in (spec §6): POST /agents/sessions {agentId, password}.
 * On success the session establishes the authenticated experience.
 * If the backend requests mandatory credential rotation the store enters the
 * pending-rotation state and the navigator gates the app onto the rotation
 * screen — the UI never establishes a session in that branch.
 *
 * Visual design follows the approved board 01 "Agent sign in": official wordmark, one primary
 * action in brand green, and the temporary-password notice as supporting copy rather than a
 * full-width card, so the form leads.
 *
 * The first field takes the agent number or the agent's confirmed phone number; the server finds
 * the agent. The API field keeps its old name, `agentId`.
 */
export const LoginScreen: React.FC = () => {
  const [agentId, setAgentId] = useState('');
  const [credential, setCredential] = useState('');
  const [validationError, setValidationError] = useState('');
  const [showCredential, setShowCredential] = useState(false);

  const { login, isLoading, error, clearError } = useAuthStore();

  const handleLogin = async () => {
    if (!agentId.trim()) {
      setValidationError('Enter your agent number or phone number');
      return;
    }
    const typed = agentId.trim();
    if (!AGENT_LOGIN_PATTERN.test(typed) && !AGENT_LOGIN_PATTERN.test(typed.replace(/[\s-]/g, ''))) {
      setValidationError('That number does not look right. Check it and try again.');
      return;
    }
    if (!credential) {
      setValidationError('Enter your 6-digit passcode to continue');
      return;
    }
    // Entry is deliberately permissive: a 6-digit passcode is the norm, but an Agent who has not
    // yet migrated still holds a staff-issued temporary credential or an older password, and must
    // be able to sign in. Rejecting a non-6-digit value here would lock them out of their own
    // account. The server validates the real credential; this only catches an empty field.
    if (!isAcceptableSignInCredential(credential)) {
      setValidationError('Enter your 6-digit passcode to continue');
      return;
    }

    setValidationError('');
    clearError();

    try {
      // Rotation-required results are handled by the store/navigator.
      await login(agentId, credential);
    } catch {
      // Error surfaces through the store's error state.
    }
  };

  /**
   * Keyboard choice follows what is being typed, not what we hope is there. Someone entering a
   * six-digit passcode gets a numeric pad; someone whose credential contains letters gets the full
   * keyboard automatically, because forcing `numeric` would make a legacy credential untypable.
   */
  const [lettersWanted, setLettersWanted] = useState(false);
  const useNumericKeypad = !lettersWanted && (credential === '' || isDigitsOnly(credential));

  /**
   * The six-digit shape is a NEW-credential rule, never an ENTRY limit.
   *
   * Capping the field at six characters while the numeric pad is showing silently truncated every
   * staff-issued temporary credential and legacy password: typing `AuditAgent!2026` left `AuditA`
   * in the box and the server answered "Invalid credentials", which reads to the Agent as a wrong
   * passcode rather than as a field that ate their input. Entry is therefore always permissive
   * (see `isAcceptableSignInCredential`); the length is communicated by the label, and the server
   * decides whether the credential is correct.
   */
  const entryMaxLength = LEGACY_CREDENTIAL_MAX_LENGTH;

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
          <BrandWordmark width={210} testID="login-wordmark" />
          <Text style={styles.title} testID="login-title" accessibilityRole="header">
            Agent sign in
          </Text>
          <Text style={styles.subtitle}>Welcome back to your Agent workspace.</Text>
        </View>

        {(!!validationError || !!error) && (
          <View style={styles.errorBanner} testID="login-error" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            <Text style={styles.errorText}>{validationError || error}</Text>
            {/* A session expiry alone does not establish whether any earlier operation completed. */}
            {/you were signed out/i.test(validationError || error || '') && (
              <Text style={styles.errorText} testID="login-expiry-recovery">
                If you were in the middle of a payment, sign in and check History before you try again.
                Signing in does not send anything again.
              </Text>
            )}
          </View>
        )}

        <View style={styles.form}>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            icon="user"
            label="Agent number or phone"
            accessibilityLabel="Agent number or phone"
            autoComplete="username"
            textContentType="username"
            returnKeyType="next"
            placeholder="For example 953339"
            value={agentId}
            testID="agent-id-input"
            onChangeText={(text) => {
              setAgentId(text);
              if (validationError) setValidationError('');
              if (error) clearError();
            }}
          />

          <Input
            icon="lock"
            secret={{
              shown: showCredential,
              onToggle: () => setShowCredential((v) => !v),
              name: 'passcode',
              testID: 'login-toggle-passcode-visibility',
            }}
            autoCapitalize="none"
            autoCorrect={false}
            label={`Passcode (${AGENT_PASSCODE_LENGTH} digits)`}
            accessibilityLabel={`Passcode, ${AGENT_PASSCODE_LENGTH} digits`}
            autoComplete="current-password"
            textContentType="password"
            returnKeyType="done"
            onSubmitEditing={toPressHandler(handleLogin)}
            placeholder={`Your ${AGENT_PASSCODE_LENGTH}-digit passcode`}
            value={credential}
            testID="password-input"
            keyboardType={useNumericKeypad ? 'number-pad' : 'default'}
            maxLength={entryMaxLength}
            onChangeText={(text) => {
              setCredential(text);
              if (validationError) setValidationError('');
              if (error) clearError();
            }}
          />
          <Text style={styles.noticeText} testID="login-security-note">
            First sign-in? Use the temporary password you were given. You will then choose your own
            6-digit passcode.
          </Text>
          {/* A number pad cannot type a temporary password that has letters in it. */}
          <Button
            label={lettersWanted ? 'Show the number keyboard' : 'My password has letters'}
            variant="text"
            size="small"
            style={styles.keyboardSwitch}
            testID="login-letters-keyboard"
            onPress={() => setLettersWanted((v) => !v)}
          />
        </View>

        <View style={styles.spacer} />
        <Button
          label={isLoading ? 'Signing in…' : 'Sign in'}
          disabled={isLoading}
          testID="login-button"
          size="large"
          onPress={toPressHandler(handleLogin)}
        />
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
    paddingHorizontal: theme.spacing.xl,
    paddingTop: 88,
    paddingBottom: theme.spacing.xxl,
  },
  brandBlock: {
    alignItems: 'flex-start',
    marginBottom: theme.spacing.xl,
  },
  title: {
    marginTop: theme.spacing.xxxl,
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: brand.ink.strong,
    letterSpacing: -0.4,
  },
  subtitle: {
    marginTop: theme.spacing.xs,
    fontSize: theme.typography.sizes.sm,
    color: brand.ink.body,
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
  spacer: { flex: 1, minHeight: theme.spacing.xxl },
  keyboardSwitch: { alignSelf: 'flex-start', paddingHorizontal: 0 },
  noticeText: {
    fontSize: theme.typography.sizes.sm,
    lineHeight: 18,
    color: brand.ink.muted,
  },
});
