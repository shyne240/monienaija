import { StatusBar } from 'expo-status-bar';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Feather } from '@expo/vector-icons';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { FormScrollView } from '../../components/FormScrollView';
import {
  disableFingerprint,
  fingerprintOwner,
  readWithFingerprint,
} from '../../services/fingerprint-sign-in';
import { SecureStorage } from '../../services/secure-storage';
import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { SupportContact } from '../../components/SupportContact';
import { ConnectionUnavailableState } from '../../components/ConnectionUnavailableState';
import { useAuthStore } from '../../store/auth-store';
import { ApiError, NetworkError } from '../../services/api-client';
import { RootStackParamList } from '../../navigation/types';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'Login'>;

interface LoginFeedback {
  title: string;
  body: string;
  tone: 'error' | 'warning';
}

/**
 * Maps an authentication failure to the real backend condition. The app never softens an
 * eligibility refusal into a generic error, and never suggests a session exists when it does not.
 */
export function describeLoginFailure(error: unknown): LoginFeedback {
  if (error instanceof NetworkError) {
    return {
      title: 'No connection',
      body: 'MonieNaija could not be reached. Check your connection and try again — you have not been signed in.',
      tone: 'warning',
    };
  }
  if (error instanceof ApiError) {
    switch (error.status) {
      case 401:
        return {
          title: 'Sign-in failed',
          body: 'That phone number, Customer ID or passcode is not correct. Check it and try again. After 5 wrong tries sign-in locks; use Forgot passcode to open it. If you blocked your account, contact support.',
          tone: 'error',
        };
      case 403:
        return {
          title: 'Account cannot sign in',
          body: 'This account is not permitted to sign in to the customer app right now. Contact support if you believe this is wrong.',
          tone: 'error',
        };
      case 409:
        return {
          title: 'Financial access not yet available',
          body: 'Your account exists and your credentials are correct, but it is not yet eligible for financial services. Complete verification in onboarding, or contact support.',
          tone: 'warning',
        };
      case 423:
        return {
          title: 'Account temporarily locked',
          body: 'Too many failed attempts. Wait before trying again; do not keep retrying or the lockout continues.',
          tone: 'warning',
        };
      case 429:
        return {
          title: 'Too many attempts',
          body: 'Please wait a moment before trying again.',
          tone: 'warning',
        };
      case 503:
        return {
          title: 'Service unavailable',
          body: 'The sign-in service is not available right now, so no session was created. Try again later.',
          tone: 'warning',
        };
      default:
        return {
          title: 'Sign-in failed',
          body:
            error.message || 'MonieNaija could not complete the sign-in. No session was created.',
          tone: 'error',
        };
    }
  }
  return {
    title: 'Sign-in failed',
    body: 'MonieNaija could not complete the sign-in. No session was created.',
    tone: 'error',
  };
}

/**
 * Only the phone number or Customer ID is remembered in ordinary storage. The passcode is kept only
 * for customers who switch fingerprint sign-in on, locked behind the phone's own fingerprint check.
 */
const LAST_IDENTIFIER_KEY = 'sign-in.identifier';

export const LoginScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [failure, setFailure] = useState<LoginFeedback | null>(null);
  // ARENA 20 — N40: true only for a transport failure (no HTTP response), never for a server
  // outcome. While true the dedicated "Let's reconnect" state replaces the form's feedback.
  const [networkDown, setNetworkDown] = useState(false);
  const identifierRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);

  useEffect(() => {
    let live = true;
    SecureStorage.getDurable(LAST_IDENTIFIER_KEY)
      .then((remembered) => {
        // Never replace what the customer has already started typing.
        if (live && remembered) setIdentifier((current) => current || remembered);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const [fingerprintReady, setFingerprintReady] = useState(false);
  useEffect(() => {
    let live = true;
    void fingerprintOwner().then((owner) => {
      if (live) setFingerprintReady(!!owner);
    });
    return () => {
      live = false;
    };
  }, []);

  const { login, isLoading, rotationRequired, sessionEnded } = useAuthStore();

  const storeFailure = useMemo<LoginFeedback | null>(() => {
    if (rotationRequired) {
      return {
        title: 'Password change required',
        body: 'This is a temporary password. It must be changed before any session can be issued.',
        tone: 'warning',
      };
    }
    return null;
  }, [rotationRequired]);

  const handleLogin = async () => {
    if (!identifier.trim()) {
      setValidationError('Phone number or Customer ID is required');
      identifierRef.current?.focus();
      return;
    }
    if (!password) {
      setValidationError('Passcode is required');
      passwordRef.current?.focus();
      return;
    }

    setValidationError('');
    setFailure(null);

    try {
      await login(identifier, password);
      SecureStorage.setDurable(LAST_IDENTIFIER_KEY, identifier.trim()).catch(() => undefined);
      setNetworkDown(false);
    } catch (error) {
      if (error instanceof NetworkError) {
        // N40: transport failure — dedicated reconnect state, not a fabricated server outcome.
        setFailure(null);
        setNetworkDown(true);
      } else {
        setNetworkDown(false);
        setFailure(describeLoginFailure(error));
      }
    }
  };

  const handleFingerprint = async () => {
    setValidationError('');
    setFailure(null);
    let saved: Awaited<ReturnType<typeof readWithFingerprint>>;
    try {
      saved = await readWithFingerprint();
    } catch {
      // Cancelled or not recognised. The passcode form is still there.
      return;
    }
    if (!saved) {
      // The phone's fingerprints changed, so it threw the saved passcode away.
      await disableFingerprint();
      setFingerprintReady(false);
      setFailure({
        title: 'Use your passcode',
        body: 'Your fingerprint setup on this phone needs to be done again. Sign in with your passcode, then turn it on in Profile, Security and fingerprint.',
        tone: 'warning',
      });
      return;
    }
    try {
      await login(saved.customerId, saved.passcode);
      setNetworkDown(false);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await disableFingerprint();
        setFingerprintReady(false);
        setFailure({
          title: 'Use your new passcode',
          body: 'Your passcode has changed. Sign in with it, then turn fingerprint sign-in on again in Profile.',
          tone: 'warning',
        });
      } else {
        // The retry button on the no-connection page repeats the passcode form, so keep the
        // customer on the form and let them try either way again.
        setFailure(describeLoginFailure(error));
      }
    }
  };

  const feedback = failure ?? storeFailure;

  // v8: p5 sign-in is back-only; p37/p38/p64 error/restricted/session-ended
  // carry 'Sign in'; p65 connection-unavailable carries 'MonieNaija'.
  useLayoutEffect(() => {
    navigation.setOptions?.({
      title: networkDown ? 'MonieNaija' : feedback || sessionEnded ? 'Sign in' : '',
    });
  }, [navigation, networkDown, feedback, sessionEnded]);

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <FormScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {!networkDown && (
          <View style={styles.header}>
            <Text style={styles.title}>Sign in</Text>
            <Text style={styles.subtitle}>Access your MonieNaija account.</Text>
          </View>
        )}

        {networkDown ? (
          // ARENA 20 — N40 (v8 p65): dedicated connection state with a real retry of the
          // same credentials. Signed-out support remains unavailable; no payment outcome is claimed.
          <ConnectionUnavailableState
            onRetry={handleLogin}
            retrying={isLoading}
            onEditDetails={() => setNetworkDown(false)}
            editDetailsLabel="Edit sign-in details"
          />
        ) : (
          <>
            {sessionEnded && (
              // ARENA 20 — N39 (v8 p64): the backend rejected the active session; the app
              // surfaces the honest sign-in-again state and never restores that session.
              <View
                accessibilityRole="alert"
                style={[styles.banner, styles.bannerWarning]}
                testID="session-ended"
              >
                <Text style={styles.bannerTitle}>Please sign in again</Text>
                <Text style={styles.bannerBody}>Your session has ended.</Text>
                <Text style={styles.bannerBody}>
                  Payment still being checked? After signing in, check its status before starting
                  another transfer.
                </Text>
              </View>
            )}

            {(!!validationError || !!feedback) && (
              <View
                accessibilityRole="alert"
                style={[styles.banner, feedback?.tone === 'warning' && styles.bannerWarning]}
              >
                <Text style={styles.bannerTitle}>{feedback?.title ?? 'Check your details'}</Text>
                <Text style={styles.bannerBody}>
                  {feedback?.body ?? 'Fix the highlighted field and try again.'}
                </Text>
              </View>
            )}

            {feedback ? <SupportContact /> : null}

            <View style={styles.form}>
              <Input
                ref={identifierRef}
                autoCapitalize="none"
                autoCorrect={false}
                label="Phone number or Customer ID"
                leadingIcon="user"
                accessibilityLabel="Phone number or Customer ID"
                placeholder="Phone or Customer ID"
                textContentType="username"
                autoComplete="username"
                returnKeyType="next"
                error={validationError.startsWith('Phone number') ? validationError : undefined}
                onSubmitEditing={() => passwordRef.current?.focus()}
                value={identifier}
                onChangeText={(text) => {
                  setIdentifier(text);
                  if (validationError) setValidationError('');
                  if (failure) setFailure(null);
                  if (networkDown) setNetworkDown(false);
                }}
              />

              {/* ARENA 20 credential contract: permanent login credentials are the six-digit
              passcode (design O02). The field stays format-permissive on purpose so
              pre-transition credentials and staff-issued temporary passwords can still
              be entered — no existing user is stranded at sign-in. */}
              <View style={styles.passwordField}>
                <Input
                  ref={passwordRef}
                  secureTextEntry={!passwordVisible}
                  autoCapitalize="none"
                  autoCorrect={false}
                  label="6-digit login passcode"
                  accessibilityLabel="6-digit login passcode"
                  placeholder="••••••"
                  textContentType="password"
                  autoComplete="current-password"
                  returnKeyType="done"
                  error={validationError === 'Passcode is required' ? validationError : undefined}
                  onSubmitEditing={() => void handleLogin()}
                  style={styles.passwordInput}
                  value={password}
                  onChangeText={(text) => {
                    setPassword(text);
                    if (validationError) setValidationError('');
                    if (failure) setFailure(null);
                    if (networkDown) setNetworkDown(false);
                  }}
                />
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={passwordVisible ? 'Hide password' : 'Show password'}
                  accessibilityState={{ selected: passwordVisible }}
                  style={styles.passwordToggle}
                  onPress={() => setPasswordVisible((visible) => !visible)}
                >
                  <Feather name={passwordVisible ? 'eye-off' : 'eye'} size={20} color="#007B43" />
                </TouchableOpacity>
              </View>

              <View style={styles.formLinks}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Forgot passcode?"
                  hitSlop={8}
                  style={styles.formLinkTarget}
                  onPress={() =>
                    navigation.navigate('CredentialRecovery', {
                      purpose: 'LOGIN_PASSCODE',
                    })
                  }
                >
                  <Text style={styles.formLink}>Forgot passcode?</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Recover transaction PIN"
                  hitSlop={8}
                  style={styles.formLinkTarget}
                  onPress={() =>
                    navigation.navigate('CredentialRecovery', {
                      purpose: 'TRANSACTION_PIN',
                    })
                  }
                >
                  <Text style={styles.formLink}>Recover transaction PIN</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Lost your phone? Block my account"
                  hitSlop={8}
                  style={styles.formLinkTarget}
                  onPress={() => navigation.navigate('BlockAccount')}
                >
                  <Text style={styles.formLink}>Lost your phone? Block my account</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.submitArea}>
                <Button
                  testID="login-submit"
                  accessibilityRole="button"
                  loading={isLoading}
                  label="Sign in"
                  style={styles.button}
                  onPress={handleLogin}
                />
                {fingerprintReady ? (
                  <Button
                    testID="login-fingerprint"
                    label="Sign in with fingerprint"
                    variant="outline"
                    disabled={isLoading}
                    onPress={() => void handleFingerprint()}
                  />
                ) : null}
              </View>

              {rotationRequired && (
                <Button
                  label="Change my temporary password"
                  variant="secondary"
                  onPress={() => navigation.navigate('CredentialRotation')}
                />
              )}
            </View>
          </>
        )}
      </FormScrollView>
    </View>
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
    justifyContent: 'flex-start',
  },
  header: {
    marginBottom: theme.spacing.xl,
  },
  eyebrow: {
    fontSize: 10,
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    color: theme.colors.surface.goldInk,
    marginBottom: theme.spacing.xxs,
  },
  title: {
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.neutral.black,
    marginBottom: theme.spacing.sm,
  },
  subtitle: {
    fontSize: theme.typography.sizes.base,
    color: theme.colors.neutral.slate,
    lineHeight: 22,
  },
  banner: {
    backgroundColor: theme.colors.feedback.errorLight,
    padding: theme.spacing.md,
    borderRadius: 10,
    marginBottom: theme.spacing.lg,
    borderLeftWidth: 3,
    borderLeftColor: theme.colors.feedback.error,
    gap: theme.spacing.xxs,
  },
  bannerWarning: {
    backgroundColor: theme.colors.feedback.warningLight,
    borderLeftColor: theme.colors.feedback.warning,
  },
  bannerTitle: {
    color: theme.colors.neutral.charcoal,
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
  },
  bannerBody: {
    color: theme.colors.neutral.charcoal,
    fontSize: theme.typography.sizes.xs,
    lineHeight: 18,
  },
  form: {
    width: '100%',
    flexGrow: 1,
  },
  passwordField: { position: 'relative' },
  passwordInput: { paddingRight: 40 },
  passwordToggle: {
    position: 'absolute',
    right: 4,
    top: 24,
    width: 44,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitArea: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    paddingTop: theme.spacing.xl,
    gap: theme.spacing.md,
  },
  formLinks: {
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
  formLink: {
    color: '#007B43',
    fontSize: theme.typography.sizes.sm,
    fontWeight: '600',
  },
  formLinkTarget: { minHeight: 44, justifyContent: 'center' },
  button: {
    marginTop: theme.spacing.md,
    backgroundColor: theme.colors.board.greenDeep,
  },
});
