import React, { useState } from 'react';
import { toPressHandler } from '../../utils/press-handler';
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
import {
  AGENT_PASSCODE_LENGTH,
  LEGACY_CREDENTIAL_MAX_LENGTH,
  isAcceptableSignInCredential,
  isDigitsOnly,
} from '../../config/credential-format';

/**
 * The backend's credential is a UUID (`@IsUUID()` on AgentLoginDto). The pattern is kept, but the
 * name no longer leaks the term into copy, and the copy never says "UUID".
 */
const AGENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
 * ---------------------------------------------------------------------------------------------
 * PENDING — PHONE-NUMBER SIGN IN (Arena 3 correction). The approved board labels the first field
 * "Phone number". This screen cannot honestly do that yet, and the trace of the existing contract
 * is unambiguous:
 *
 *   client   POST api/v1/agents/sessions  { agentId, password }
 *   DTO      src/agent-authentication/dto/agent-login.dto.ts  @IsUUID() agentId
 *   service  AgentAuthenticationExecutionService.authenticate({ agentId, ... })
 *   entity   src/agent/agent.entity.ts  — agents table has NO phone column at all
 *
 * So an Agent ID is the only credential shape the backend accepts, and there is no column on the
 * agent to look a phone number up against. The only number the platform holds for an agent is the
 * `agent_receiving_numbers.receiving_number` — a 10-digit merchant collection number assigned by
 * the platform, not the agent's own phone, so it is not a substitute.
 *
 * Phone sign-in therefore needs backend work before this screen can change (see PR #105 body for
 * the full list). Until that exists, this keeps the WORKING flow and the UUID validation, and does
 * not relabel a field the API would reject — a phone number typed into a UUID field can only fail
 * with "invalid credentials", which is exactly the confusing dead end the design is trying to
 * remove.
 *
 * What we CAN and do fix here, per the correction: every user-facing mention of "UUID", the raw
 * `agentId` field name and other internal terminology is gone. The label is "Agent ID", the
 * placeholder is a plain example, and the validation errors speak in plain language.
 * ---------------------------------------------------------------------------------------------
 */
export const LoginScreen: React.FC = () => {
  const [agentId, setAgentId] = useState('');
  const [credential, setCredential] = useState('');
  const [validationError, setValidationError] = useState('');
  const [showCredential, setShowCredential] = useState(false);

  const { login, isLoading, error, clearError } = useAuthStore();

  const handleLogin = async () => {
    if (!agentId.trim()) {
      setValidationError('Enter your Agent ID to continue');
      return;
    }
    // Format check stays: it turns a doomed round-trip into an immediate, specific message.
    // The wording deliberately avoids "UUID" — that is our internal identifier format, not
    // something the agent should have to know about.
    if (!AGENT_ID_PATTERN.test(agentId.trim())) {
      setValidationError('That Agent ID does not look right. It is the long ID from your welcome message.');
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
  const useNumericKeypad = credential === '' || isDigitsOnly(credential);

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
          <BrandWordmark width={230} testID="login-wordmark" />
          <Text style={styles.title} testID="login-title" accessibilityRole="header">
            Agent sign in
          </Text>
        </View>

        {(!!validationError || !!error) && (
          <View style={styles.errorBanner} testID="login-error" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            <Text style={styles.errorText}>{validationError || error}</Text>
            {/* A session expiry alone does not establish whether any earlier operation completed. */}
            {/session has expired|log in again/i.test(validationError || error || '') && (
              <Text style={styles.errorText} testID="login-expiry-recovery">
                If you were in the middle of a money operation, sign in again and check its status
                before retrying — do not start a replacement. Session expiry does not establish the
                outcome. Signing in will not resend anything.
              </Text>
            )}
          </View>
        )}

        <View style={styles.form}>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            label="Agent ID"
            accessibilityLabel="Agent ID"
            autoComplete="username"
            textContentType="username"
            returnKeyType="next"
            placeholder="Your Agent ID"
            value={agentId}
            testID="agent-id-input"
            onChangeText={(text) => {
              setAgentId(text);
              if (validationError) setValidationError('');
              if (error) clearError();
            }}
          />

          <Input
            secureTextEntry={!showCredential}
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
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={showCredential ? 'Hide passcode' : 'Show passcode'}
          accessibilityState={{ selected: showCredential }}
          testID="login-toggle-passcode-visibility"
          onPress={() => setShowCredential((v) => !v)}
          style={({ pressed }) => [styles.visibilityToggle, pressed && styles.pressedOpacity]}
        >
          <MaterialCommunityIcons
            name={showCredential ? 'eye-outline' : 'eye-off-outline'}
            size={18}
            color={brand.green.main}
          />
          <Text style={styles.visibilityToggleText}>{showCredential ? 'Hide' : 'Show'} passcode</Text>
        </Pressable>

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
          onPress={toPressHandler(handleLogin)}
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
            First time here? Sign in with the six-digit passcode you were issued, then choose your
            own. Still on an older password or temporary credential? Enter it as-is — you will be
            asked to set a passcode after signing in.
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
    borderRadius: theme.radius.pill,
    minHeight: 52,
    paddingVertical: theme.spacing.lg,
    paddingHorizontal: theme.spacing.xl,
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
  visibilityToggle: {
    alignSelf: 'flex-end',
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing.sm,
    minHeight: 44,
    paddingHorizontal: theme.spacing.md,
    borderRadius: theme.radius.pill,
  },
  visibilityToggleText: {
    color: brand.green.main,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.semibold,
  },
  pressedOpacity: { opacity: 0.7 },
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
