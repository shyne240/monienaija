import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';

import { theme } from '../../theme';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { ApiError } from '../../services/api-client';
import { RootStackParamList } from '../../navigation/types';
import {
  CredentialRecoveryApi,
  RecoveryFeedback,
  RecoveryPolicyView,
  RecoveryPurpose,
  RecoveryStep,
  describeRecoveryFailure,
  isPlausibleRecoveryPhone,
  isRecoveryChallengeExpired,
  isValidNewSecret,
} from '../../services/credential-recovery';

type NavigationProp = NativeStackNavigationProp<RootStackParamList, 'CredentialRecovery'>;
type RouteType = RouteProp<RootStackParamList, 'CredentialRecovery'>;

const PURPOSE_COPY: Record<RecoveryPurpose, { title: string; secretLabel: string; done: string }> =
  {
    LOGIN_PASSCODE: {
      title: 'Set new passcode',
      secretLabel: 'New login passcode',
      done: 'Your login passcode was replaced. Sign in with the new passcode.',
    },
    TRANSACTION_PIN: {
      title: 'Set your transaction PIN',
      secretLabel: 'New transaction PIN',
      done: 'Your transaction PIN was replaced. Sign in again — recovery closed every open session, so the app will ask you to log in.',
    },
  };

/**
 * ARENA 4 (C-9) — self-service credential recovery UI against the accepted backend contract.
 *
 * Deliberate constraints:
 *  - The screen is reachable without a session (recovery exists precisely for a customer who
 *    cannot sign in) and never issues or restores one itself.
 *  - Phone possession is not authority: the OTP only unlocks the request, and completion needs the
 *    server-side trusted-evidence gate. When the policy is off, the evidence is unavailable, or the
 *    backend answers SUPPORT_REQUIRED, the form is replaced by the support pathway.
 *  - The OTP, recovery token, passcode and PIN live only in component state: never persisted,
 *    never logged, never placed in navigation params, and cleared when the request closes.
 */
export const CredentialRecoveryScreen: React.FC = () => {
  const navigation = useNavigation<NavigationProp>();
  const route = useRoute<RouteType>();
  const purpose: RecoveryPurpose = route.params?.purpose ?? 'LOGIN_PASSCODE';
  const copy = PURPOSE_COPY[purpose];
  // ARENA 20: passcode = six digits, transaction PIN = four digits (matches backend issuance).
  const secretLength = purpose === 'TRANSACTION_PIN' ? 4 : 6;
  const secretWord = secretLength === 4 ? 'four' : 'six';

  const [policy, setPolicy] = useState<RecoveryPolicyView | null>(null);
  const [policyLoading, setPolicyLoading] = useState(true);
  const [resendAtMs, setResendAtMs] = useState(0);
  const [nowMs, setNowMs] = useState(Date.now());
  const phoneRef = useRef<TextInput>(null);
  const codeRef = useRef<TextInput>(null);
  const secretRef = useRef<TextInput>(null);
  const confirmationRef = useRef<TextInput>(null);
  const [policyError, setPolicyError] = useState<string>('');
  const [step, setStep] = useState<RecoveryStep>('PHONE');
  const [phone, setPhone] = useState(route.params?.phone ?? '');
  const [code, setCode] = useState('');
  const [secret, setSecret] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [recoveryToken, setRecoveryToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [validationError, setValidationError] = useState('');
  const [feedback, setFeedback] = useState<RecoveryFeedback | null>(null);
  // N35: server-supplied lifetimes, recorded the moment each response arrives so a 401 can be
  // attributed to real elapsed expiry (the server's 401 body is identical for a wrong code).
  const [challengeIssuedAtMs, setChallengeIssuedAtMs] = useState<number | null>(null);
  const [challengeExpiresInSeconds, setChallengeExpiresInSeconds] = useState(0);
  const [tokenIssuedAtMs, setTokenIssuedAtMs] = useState<number | null>(null);
  const [tokenExpiresInSeconds, setTokenExpiresInSeconds] = useState(0);

  const loadPolicy = useCallback(async () => {
    setPolicyLoading(true);
    setPolicyError('');
    try {
      const view = await CredentialRecoveryApi.policy();
      setPolicy(view);
    } catch (error) {
      setPolicy(null);
      setPolicyError(describeRecoveryFailure(error, 'PHONE').body);
    } finally {
      setPolicyLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPolicy();
  }, [loadPolicy]);

  useEffect(() => {
    if (resendAtMs <= Date.now()) return undefined;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [resendAtMs]);
  const resendCooldown = Math.max(0, Math.ceil((resendAtMs - nowMs) / 1000));

  const fail = (error: unknown, atStep: RecoveryStep) => {
    setFeedback(describeRecoveryFailure(error, atStep));
  };

  const handleRequestChallenge = async () => {
    if (!isPlausibleRecoveryPhone(phone)) {
      setValidationError('Enter the Nigerian phone number on your account, e.g. 08012345678');
      phoneRef.current?.focus();
      return;
    }
    setValidationError('');
    setFeedback(null);
    setSubmitting(true);
    try {
      const response = await CredentialRecoveryApi.requestChallenge(phone.trim(), purpose);
      // ACCEPTED is deliberately identical whether or not the number is recoverable: never state
      // that an account exists — only what happens next if it does.
      setChallengeId(response.challengeId);
      setResendAtMs(Date.now() + Math.max(0, response.resendAfterSeconds) * 1000);
      setNowMs(Date.now());
      setChallengeIssuedAtMs(Date.now());
      setChallengeExpiresInSeconds(response.expiresInSeconds);
      setCode('');
      setStep('OTP');
    } catch (error) {
      fail(error, 'PHONE');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify = async () => {
    if (!/^\d{6}$/.test(code)) {
      setValidationError('Enter the six-digit code from the SMS');
      codeRef.current?.focus();
      return;
    }
    setValidationError('');
    setFeedback(null);
    setSubmitting(true);
    try {
      const response = await CredentialRecoveryApi.verifyChallenge(challengeId, code);
      setRecoveryToken(response.recoveryToken);
      setTokenIssuedAtMs(Date.now());
      setTokenExpiresInSeconds(response.expiresInSeconds);
      setCode('');
      setStep('SECRET');
    } catch (error) {
      setCode('');
      // N35: the server's 401 is identical for a wrong code and an expired challenge. Only when
      // the challenge's own server-supplied lifetime has fully elapsed do we show the expiry state;
      // a wrong code keeps the existing honest "did not match" feedback and attempt counting.
      if (
        error instanceof ApiError &&
        error.status === 401 &&
        challengeIssuedAtMs !== null &&
        isRecoveryChallengeExpired(challengeIssuedAtMs, challengeExpiresInSeconds)
      ) {
        setFeedback(null);
        setValidationError('');
        setStep('EXPIRED');
      } else {
        fail(error, 'OTP');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleComplete = async () => {
    if (!isValidNewSecret(secret, purpose)) {
      setValidationError(
        `Enter exactly ${secretLength} digits for the ${copy.secretLabel.toLowerCase()}`,
      );
      secretRef.current?.focus();
      return;
    }
    if (secret !== confirmation) {
      setValidationError('The two entries do not match');
      confirmationRef.current?.focus();
      return;
    }
    setValidationError('');
    setFeedback(null);
    setSubmitting(true);
    try {
      await CredentialRecoveryApi.complete(recoveryToken, secret, confirmation);
      setSecret('');
      setConfirmation('');
      setRecoveryToken('');
      setStep('DONE');
    } catch (error) {
      setSecret('');
      setConfirmation('');
      // N35: an expired recovery token is the same server-side expiry rule as the challenge —
      // elapsed time past the server-issued `expiresInSeconds` proves it; nothing was changed.
      if (
        error instanceof ApiError &&
        error.status === 401 &&
        tokenIssuedAtMs !== null &&
        isRecoveryChallengeExpired(tokenIssuedAtMs, tokenExpiresInSeconds)
      ) {
        setRecoveryToken('');
        setFeedback(null);
        setValidationError('');
        setStep('EXPIRED');
      } else {
        fail(error, 'SECRET');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const policyBlocked =
    policyError !== '' ||
    (policy !== null && (!policy.enabled || !policy.purposes.includes(purpose)));

  // v8: p7/p8 login-passcode recovery is back-only; p60/p61/p63 terminal
  // states carry 'Recover account'; p62/p66 PIN recovery carries
  // 'Recover transaction PIN'.
  useLayoutEffect(() => {
    navigation.setOptions?.({
      title:
        purpose === 'TRANSACTION_PIN'
          ? 'Recover transaction PIN'
          : step === 'DONE' || step === 'EXPIRED' || feedback?.supportRequired || policyBlocked
            ? 'Recover account'
            : '',
    });
  }, [navigation, purpose, step, feedback?.supportRequired, policyBlocked]);

  const renderPolicyState = () => (
    <View style={styles.form}>
      <View style={[styles.banner, styles.bannerWarning]}>
        <Text style={styles.bannerTitle}>
          {policyError
            ? 'Recovery is unavailable right now'
            : 'Self-service reset is not available'}
        </Text>
        <Text style={styles.bannerBody}>
          {policyError ||
            'MonieNaija is not currently approving in-app resets for this credential under its recovery policy. Nothing has been changed. Contact Support to have it reset for you — Support will confirm your identity through an approved process before anything is changed.'}
        </Text>
      </View>
      {policyError ? (
        <Button
          label="Try again"
          variant="outline"
          onPress={() => {
            void loadPolicy();
          }}
        />
      ) : null}
      <Button
        label="Back to sign in"
        style={styles.button}
        onPress={() => navigation.navigate('Login')}
      />
      <Text style={styles.footnote}>
        A phone number on its own is never enough to reset a passcode or transaction PIN, and no
        reset unlocks financial access that your account is not eligible for.
      </Text>
    </View>
  );

  const renderFeedback = () =>
    feedback ? (
      <View
        accessibilityRole="alert"
        style={[styles.banner, feedback.tone === 'warning' && styles.bannerWarning]}
      >
        <Text style={styles.bannerTitle}>{feedback.title}</Text>
        <Text style={styles.bannerBody}>{feedback.body}</Text>
      </View>
    ) : null;

  const renderBody = () => {
    if (step === 'DONE') {
      return (
        <View style={styles.form}>
          <Text style={styles.title}>You&apos;re ready to sign in</Text>
          <View style={[styles.banner, styles.bannerSuccess]}>
            <Text style={styles.bannerTitle}>Sign in again</Text>
            <Text style={styles.bannerBody}>{copy.done}</Text>
          </View>
          <Button
            label="Go to sign in"
            style={styles.button}
            onPress={() => navigation.navigate('Login')}
          />
        </View>
      );
    }

    // N35 — v8 p60: expired OTP/session state, in design copy. Reached only after the server
    // refused with401 and the server-supplied lifetime has provably elapsed (see handlers).
    if (step === 'EXPIRED') {
      return (
        <View style={styles.form}>
          <Text style={styles.title}>Let&apos;s send a new code</Text>
          <Text style={styles.helperText}>
            Your recovery code has expired. Request a fresh code to continue.
          </Text>
          <View accessibilityRole="alert" style={[styles.banner, styles.bannerWarning]}>
            <Text style={styles.bannerTitle}>Your credential has not been changed.</Text>
            <Text style={styles.bannerBody}>
              The expired code cannot reset anything. Request a fresh code to continue.
            </Text>
          </View>
          <Button
            loading={submitting}
            label="Send a new code"
            variant="accent"
            style={styles.button}
            onPress={handleRequestChallenge}
          />
          <Button
            label="Back to sign in"
            variant="text"
            disabled={submitting}
            onPress={() => navigation.navigate('Login')}
          />
        </View>
      );
    }

    // N36: a support-required outcome is terminal in-app. The form must not stay
    // retryable behind the banner (the service contract states this explicitly).
    if (feedback?.supportRequired) {
      return (
        <View style={styles.form}>
          <Text style={styles.title}>We need a little more help</Text>
          <Text style={styles.helperText}>
            We couldn&apos;t complete the identity checks for account recovery. Your account stays
            protected — your credential hasn&apos;t changed. Contact Support through an approved
            channel to finish, or return to sign in.
          </Text>
          <Button
            label="Back to sign in"
            style={styles.button}
            onPress={() => navigation.navigate('Login')}
          />
        </View>
      );
    }

    if (policyLoading && !policy && !policyError) {
      return (
        <View
          style={styles.form}
          accessibilityRole="progressbar"
          accessibilityLabel="Checking recovery availability"
        >
          <ActivityIndicator color={theme.colors.board.green} />
          <Text style={styles.helperText}>Checking recovery availability…</Text>
        </View>
      );
    }

    if (policyBlocked) return renderPolicyState();

    if (step === 'PHONE') {
      return (
        <View style={styles.form}>
          <Text style={styles.helperText}>
            MonieNaija will send a six-digit code to the phone number on your account. The code
            alone does not reset anything: the server also checks the verification evidence it
            already holds for you.
          </Text>
          <Input
            ref={phoneRef}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="phone-pad"
            label="Phone Number"
            accessibilityLabel="Phone Number"
            autoComplete="tel"
            textContentType="telephoneNumber"
            returnKeyType="done"
            onSubmitEditing={() => void handleRequestChallenge()}
            placeholder="e.g. 08012345678"
            value={phone}
            onChangeText={(text) => {
              setPhone(text);
              if (validationError) setValidationError('');
              if (feedback) setFeedback(null);
            }}
          />
          <Button
            loading={submitting}
            label="Send recovery code"
            style={styles.button}
            onPress={handleRequestChallenge}
          />
        </View>
      );
    }

    if (step === 'OTP') {
      return (
        <View style={styles.form}>
          <Text style={styles.helperText}>
            If that number belongs to a MonieNaija account, an SMS with a six-digit code is on its
            way. It expires shortly and can be used once.
          </Text>
          <Input
            ref={codeRef}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="number-pad"
            label="Six-digit code"
            accessibilityLabel="Six-digit code"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            returnKeyType="done"
            onSubmitEditing={() => void handleVerify()}
            maxLength={6}
            placeholder="123456"
            value={code}
            onChangeText={(text) => {
              setCode(text.replace(/\D/g, ''));
              if (validationError) setValidationError('');
            }}
          />
          <Button
            loading={submitting}
            label="Verify code"
            variant="accent"
            style={styles.button}
            onPress={handleVerify}
          />
          <Button
            label={resendCooldown > 0 ? `Send a new code in ${resendCooldown}s` : 'Send a new code'}
            variant="text"
            disabled={submitting || resendCooldown > 0}
            onPress={handleRequestChallenge}
          />
        </View>
      );
    }

    return (
      <View style={styles.form}>
        <Text style={styles.title}>{copy.title}</Text>
        <Text style={styles.helperText}>
          {purpose === 'TRANSACTION_PIN'
            ? 'Choose a new four-digit PIN after your recovery checks are approved. For payments only — your six-digit login passcode remains separate.'
            : 'Choose a six-digit login passcode for your account. Exactly six numeric digits.'}{' '}
          Choose a new value only you know. MonieNaija never shows it back to you and never stores
          it in readable form.
        </Text>
        <Input
          ref={secretRef}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="number-pad"
          label={copy.secretLabel}
          accessibilityLabel={copy.secretLabel}
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="next"
          onSubmitEditing={() => confirmationRef.current?.focus()}
          maxLength={secretLength}
          placeholder={`Enter ${secretWord} digits`}
          secureTextEntry
          value={secret}
          onChangeText={(text) => {
            setSecret(text.replace(/\D/g, ''));
            if (validationError) setValidationError('');
          }}
        />
        <Input
          ref={confirmationRef}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="number-pad"
          label={
            purpose === 'TRANSACTION_PIN' ? 'Confirm transaction PIN' : 'Confirm login passcode'
          }
          accessibilityLabel={
            purpose === 'TRANSACTION_PIN' ? 'Confirm transaction PIN' : 'Confirm login passcode'
          }
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="done"
          onSubmitEditing={() => void handleComplete()}
          maxLength={secretLength}
          placeholder={`Repeat ${secretWord} digits`}
          secureTextEntry
          value={confirmation}
          onChangeText={(text) => {
            setConfirmation(text.replace(/\D/g, ''));
            if (validationError) setValidationError('');
          }}
        />
        <Button
          loading={submitting}
          label={purpose === 'TRANSACTION_PIN' ? 'Save transaction PIN' : 'Save passcode'}
          style={styles.button}
          onPress={handleComplete}
        />
        <Text style={styles.footnote}>
          Completing this closes every open session for your account, including this device.
        </Text>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.container}
    >
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {step !== 'SECRET' &&
          step !== 'DONE' &&
          step !== 'EXPIRED' &&
          !feedback?.supportRequired && (
            <View style={styles.header}>
              <Text style={styles.eyebrow}>Account recovery</Text>
              <Text style={styles.title}>
                {purpose === 'TRANSACTION_PIN' ? 'Recover transaction PIN' : 'Recover account'}
              </Text>
              <Text style={styles.subtitle}>
                {purpose === 'TRANSACTION_PIN'
                  ? 'Get a code to recover your account and set a new transaction PIN.'
                  : 'Get a code to recover your account and set a new login passcode.'}
              </Text>
              <Text style={styles.purposeTitle}>{copy.title}</Text>
              <Text style={styles.purposeNote}>
                Recovery is a separate, evidence-based process. It never grants financial access and
                never overrides a compliance hold or session restriction.
              </Text>
            </View>
          )}

        {!!validationError && (
          <View accessibilityRole="alert" style={styles.banner}>
            <Text style={styles.bannerTitle}>Check your details</Text>
            <Text style={styles.bannerBody}>{validationError}</Text>
          </View>
        )}

        {renderFeedback()}
        {renderBody()}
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
    justifyContent: 'center',
  },
  header: {
    marginBottom: theme.spacing.lg,
  },
  eyebrow: {
    fontSize: 10,
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    color: theme.colors.board.greenDeep,
    marginBottom: theme.spacing.xxs,
  },
  title: {
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    marginBottom: theme.spacing.sm,
  },
  subtitle: {
    fontSize: theme.typography.sizes.base,
    color: theme.colors.neutral.slate,
    lineHeight: 22,
    marginBottom: theme.spacing.md,
  },
  purposeTitle: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.semibold,
    color: theme.colors.board.ink,
    marginBottom: theme.spacing.xs,
  },
  purposeNote: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
    lineHeight: 18,
  },
  form: {
    gap: theme.spacing.md,
  },
  helperText: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
    lineHeight: 20,
  },
  banner: {
    backgroundColor: theme.colors.feedback.errorLight,
    padding: theme.spacing.md,
    borderRadius: 10,
    marginBottom: theme.spacing.md,
    borderLeftWidth: 3,
    borderLeftColor: theme.colors.feedback.error,
    gap: theme.spacing.xxs,
  },
  bannerWarning: {
    backgroundColor: theme.colors.feedback.warningLight,
    borderLeftColor: theme.colors.feedback.warning,
  },
  bannerSuccess: {
    backgroundColor: theme.colors.feedback.successLight,
    borderLeftColor: theme.colors.feedback.success,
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
  button: {
    marginTop: theme.spacing.xs,
  },
  footnote: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.gray,
    lineHeight: 18,
  },
});
