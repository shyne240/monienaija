import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import * as Crypto from 'expo-crypto';
import { Button } from '../../components/Button';
import { CustomerKycVerificationPanel } from '../../components/CustomerKycVerificationPanel';
import { DateOfBirthField } from '../../components/DateOfBirthField';
import { Input } from '../../components/Input';
import { VerificationNotice, type VerificationState } from '../../components/VerificationNotice';
import { RootStackParamList } from '../../navigation/types';
import { ApiClient, ApiError } from '../../services/api-client';
import {
  customerOnboardingKycWorkflowApi,
  type CustomerKycWorkflowStatus,
} from '../../services/customer-kyc-verification';
import {
  mobileOnboardingStateApi,
  type MobileOnboardingState,
} from '../../services/mobile-onboarding-state';
import { useSmsVerificationCode } from '../../services/sms-verification-code';
import { SecureStorage } from '../../services/secure-storage';
import { isPlausibleRecoveryPhone } from '../../services/credential-recovery';
import { FormScrollView, useCompact } from '../../components/FormScrollView';
import { theme } from '../../theme';
import { useAuthStore } from '../../store/auth-store';

type Step =
  | 'LOADING'
  | 'UNAVAILABLE'
  | 'PHONE'
  | 'OTP'
  | 'PROFILE'
  | 'IDENTITY'
  | 'RESULT'
  | 'CREDENTIALS'
  | 'CLAIM'
  | 'ONBOARDING_PENDING'
  | 'PENDING_REVIEW'
  | 'REJECTED'
  | 'ACTIVATED'
  | 'ONBOARDING_LOGIN'
  | 'ONBOARDING_AUTHENTICATED';
type Kind = 'BVN' | 'NIN';
type Session = {
  id: string;
  token: string;
  expiresAt: string;
  phase: 'PENDING' | 'VERIFIED';
  consentId?: string;
  kind?: Kind;
  verificationId?: string;
  matchedAttemptId?: string;
  draftCreated?: boolean;
  claimMatched?: boolean;
};
// Decorative artwork cropped from approved Customer v8 O20.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const phoneVerificationArt = require('../../../assets/verification-phone-approved-v8.png');
const STORAGE_KEY = 'synthetic_registration_session_v1';
const ONBOARDING_TOKEN_KEY = 'synthetic_onboarding_token_v1';
const base = '/customers/registration-sessions/';
const localPhoneTest = process.env.EXPO_PUBLIC_PHONE_REGISTRATION_TEST === '1';
async function uuid(): Promise<string> {
  const b = await Crypto.getRandomBytesAsync(16);
  b[6] = (b[6]! & 15) | 64;
  b[8] = (b[8]! & 63) | 128;
  const h = Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Single mapping from the backend's authoritative stage to this screen's step.
 *
 * `NEW` means the verified phone has no customer yet. When identity simulation is enabled (test
 * builds only) the screen continues into the synthetic flow; otherwise registration cannot proceed
 * without an approved identity provider, and the customer is told exactly that.
 */
function resolveStage(
  state: MobileOnboardingState,
  canSimulate: boolean,
):
  | 'PROFILE'
  | 'CLAIM'
  | 'CREDENTIALS'
  | 'ONBOARDING_LOGIN'
  | 'PENDING_REVIEW'
  | 'REJECTED'
  | 'ACTIVATED'
  | 'NEW' {
  switch (state.stage) {
    case 'NEW':
      return canSimulate ? 'PROFILE' : 'NEW';
    case 'CLAIM':
      return 'CLAIM';
    case 'RESUME_CLAIM':
      return 'CREDENTIALS';
    case 'LOGIN':
      return 'ONBOARDING_LOGIN';
    case 'PENDING_REVIEW':
      return 'PENDING_REVIEW';
    case 'REJECTED':
      return 'REJECTED';
    case 'ACTIVATED':
      // Never route an activated customer into onboarding: financial login is the only path that
      // issues a financial session.
      return 'ACTIVATED';
    default:
      return 'PENDING_REVIEW';
  }
}

/**
 * Resolves the next step from the authoritative onboarding state, falling back to the weaker
 * `onboarding-route` read when the projection is unavailable.
 *
 * The fallback is deliberately *less* capable: it cannot express PENDING_REVIEW/REJECTED/ACTIVATED,
 * so an unknown answer becomes "pending review" only when the legacy route also has nothing better
 * to offer. Nothing here invents an approval.
 */
async function resolveWithFallback(options: {
  sessionId: string;
  bearer: string;
  simulate: boolean;
  draftCreated: boolean;
  readState: () => Promise<MobileOnboardingState>;
  readRoute: () => Promise<{ next: string }>;
}): Promise<{
  stage:
    | 'PROFILE'
    | 'CLAIM'
    | 'CREDENTIALS'
    | 'ONBOARDING_LOGIN'
    | 'PENDING_REVIEW'
    | 'REJECTED'
    | 'ACTIVATED'
    | 'NEW';
  state: MobileOnboardingState | null;
  degraded: boolean;
}> {
  try {
    const state = await options.readState();
    return {
      stage: resolveStage(state, options.simulate),
      state,
      degraded: false,
    };
  } catch {
    const route = await options.readRoute();
    const stage =
      route.next === 'LOGIN'
        ? 'ONBOARDING_LOGIN'
        : route.next === 'RESUME_CLAIM'
          ? 'CREDENTIALS'
          : route.next === 'CLAIM'
            ? 'CLAIM'
            : route.next === 'NEW' && options.simulate
              ? 'PROFILE'
              : route.next === 'RESUME' && options.draftCreated
                ? 'CREDENTIALS'
                : 'PENDING_REVIEW';
    return { stage, state: null, degraded: true };
  }
}

/**
 * Board 01 — the customer-visible stages of Create account, matching the actual flow:
 * phone → OTP verification → details → identity → set password. The indicator must always
 * agree with the real number of steps (5).
 */
const REGISTRATION_STEPS = ['Phone', 'Verify', 'Details', 'Identity', 'Set passcode'];

const RegistrationStepper: React.FC<{ active: number }> = ({ active }) => (
  <View
    accessibilityRole="progressbar"
    accessibilityLabel="Registration progress"
    accessibilityValue={{
      min: 1,
      max: REGISTRATION_STEPS.length,
      now: active + 1,
      text: `${REGISTRATION_STEPS[active]}, step ${active + 1} of ${REGISTRATION_STEPS.length}`,
    }}
  >
    <View style={styles.stepper}>
      {REGISTRATION_STEPS.map((label, index) => (
        <React.Fragment key={label}>
          {index > 0 ? <View style={styles.stepperLine} /> : null}
          <View style={[styles.stepperDot, index <= active && styles.stepperDotActive]}>
            <Text style={[styles.stepperNumber, index <= active && styles.stepperNumberActive]}>
              {index + 1}
            </Text>
          </View>
        </React.Fragment>
      ))}
    </View>
    <Text style={styles.stepperLabel}>
      {REGISTRATION_STEPS[active]} · Step {active + 1} of {REGISTRATION_STEPS.length}
    </Text>
  </View>
);

interface RemainingRequirementsProps {
  rows: Array<{ label: string; done: boolean }>;
}

/**
 * ARENA 4 — an explicit checklist of onboarding requirements and which are fulfilled.
 *
 * `done` reflects only what the backend has already confirmed in this session (a verified phone, a
 * recorded consent, a matched identity, saved credentials). Anything not confirmed — including the
 * KYC assessment and financial activation — is shown outstanding rather than assumed.
 */
const RemainingRequirements: React.FC<RemainingRequirementsProps> = ({ rows }) => (
  <View style={styles.checklist}>
    <Text style={styles.checklistTitle}>Onboarding requirements</Text>
    {rows.map((row) => (
      <Text
        key={row.label}
        style={[styles.checklistRow, row.done ? styles.checklistDone : styles.checklistPending]}
      >
        {row.done ? '✓' : '○'} {row.label}
        {row.done ? '' : ' — outstanding'}
      </Text>
    ))}
  </View>
);

/** Phone-first entry. Synthetic registration remains test-only. */
export const RegistrationScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'Registration'>>();
  const [step, setStep] = useState<Step>('LOADING');
  const [loadAttempt, setLoadAttempt] = useState(0);
  useLayoutEffect(() => {
    // v8: p6 phone step is back-only; p24/p36 OTP is 'Verify phone';
    // p28-p35 details/identity/credentials/pending carry 'Create account'.
    navigation.setOptions?.({
      title:
        step === 'OTP'
          ? 'Verify phone'
          : step === 'LOADING' || step === 'PHONE'
            ? ''
            : 'Create account',
    });
  }, [navigation, step]);
  const [session, setSession] = useState<Session | null>(null);
  const [simulation, setSimulation] = useState(false);
  const [claimFlow, setClaimFlow] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [dob, setDob] = useState('');
  const [email, setEmail] = useState('');
  const [kind, setKind] = useState<Kind>('BVN');
  const [identifier, setIdentifier] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const [passcode, setPasscode] = useState('');
  const [passcodeConfirmation, setPasscodeConfirmation] = useState('');
  const [pin, setPin] = useState('');
  const [pinConfirmation, setPinConfirmation] = useState('');
  const [onboardingToken, setOnboardingToken] = useState<string | null>(null);
  const [onboardingKyc, setOnboardingKyc] = useState<CustomerKycWorkflowStatus | null>(null);
  const [onboardingKycError, setOnboardingKycError] = useState('');
  const [onboardingKycLoading, setOnboardingKycLoading] = useState(false);
  /**
   * The backend's authoritative onboarding stage. It is read from
   * `POST /customers/registration-sessions/onboarding-state` after phone verification and on every
   * explicit refresh/resume, and it is what drives the pending-review / rejected / activated
   * screens. The client never derives these states itself.
   */
  const [onboardingState, setOnboardingState] = useState<MobileOnboardingState | null>(null);
  const [onboardingStateError, setOnboardingStateError] = useState('');
  const [busy, setBusy] = useState(false);
  const [verification, setVerification] = useState<{
    state: VerificationState;
    detail?: string;
  } | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const post = <T,>(path: string, body: unknown, token: string | null = null) =>
    ApiClient.post<T>(`${base}${path}`, body, { registrationBearer: token });
  const save = async (value: Session) => {
    await SecureStorage.set(STORAGE_KEY, JSON.stringify(value));
    setSession(value);
  };
  const reset = async () => {
    await SecureStorage.remove(STORAGE_KEY);
    setSession(null);
    setClaimFlow(false);
    setCode('');
    setIdentifier('');
    setPasscode('');
    setPasscodeConfirmation('');
    setPin('');
    setPinConfirmation('');
    setAccepted(false);
    setError('');
    setVerification(null);
    // Start again must not leave the previous person's details on screen.
    setPhone('');
    setFirstName('');
    setLastName('');
    setDob('');
    setEmail('');
    setResult('');
    setOnboardingState(null);
    setOnboardingStateError('');
    setResendAt(0);
    setStep('PHONE');
  };
  const refreshOnboardingKyc = useCallback(async () => {
    if (!onboardingToken) return;
    setOnboardingKycLoading(true);
    setOnboardingKycError('');
    try {
      setOnboardingKyc(await customerOnboardingKycWorkflowApi(onboardingToken).status());
    } catch {
      setOnboardingKyc(null);
      setOnboardingKycError(
        'KYC status could not be loaded. Retry before submitting any information.',
      );
    } finally {
      setOnboardingKycLoading(false);
    }
  }, [onboardingToken]);
  const refreshOnboardingState = useCallback(async () => {
    if (!session || session.phase !== 'VERIFIED') return;
    setBusy(true);
    try {
      const state = await mobileOnboardingStateApi.read(session.id, session.token);
      setOnboardingState(state);
      setOnboardingStateError('');
      const resolved = resolveStage(state, __DEV__ && simulation);
      setClaimFlow(resolved === 'CLAIM' || resolved === 'CREDENTIALS');
      setStep(resolved === 'NEW' ? 'ONBOARDING_PENDING' : resolved);
    } catch (e) {
      setOnboardingStateError(
        e instanceof ApiError && e.status === 401
          ? 'Your registration session expired. Verify your phone number again.'
          : 'We could not load your registration status. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  }, [session, simulation]);
  useEffect(() => {
    if (step !== 'ONBOARDING_AUTHENTICATED' || !onboardingToken) {
      setOnboardingKyc(null);
      setOnboardingKycError('');
      return;
    }
    void refreshOnboardingKyc();
  }, [onboardingToken, refreshOnboardingKyc, step]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    let live = true;
    let availabilityConfirmed = false;
    if (localPhoneTest) {
      setStep('PHONE');
      return () => {
        live = false;
      };
    }
    (async () => {
      try {
        const a = await post<{ available: boolean }>('simulation-availability', {});
        const canSimulate = __DEV__ && a.available;
        if (live) setSimulation(canSimulate);
        availabilityConfirmed = true;
        const priorToken = await SecureStorage.get(ONBOARDING_TOKEN_KEY);
        if (priorToken) {
          try {
            const current = await post<{
              audience?: string;
              customerId?: string;
              sessionId?: string;
              expiresAt?: string;
              financialEligible?: boolean;
            }>('onboarding-session', {}, priorToken);
            if (current.audience === 'customer-api') {
              if (!current.customerId || !current.sessionId || !current.expiresAt) {
                await SecureStorage.remove(ONBOARDING_TOKEN_KEY);
              } else {
                await useAuthStore.getState().acceptSession({
                  accessToken: priorToken,
                  customerId: current.customerId,
                  sessionId: current.sessionId,
                  expiresAt: current.expiresAt,
                  audience: 'customer-api',
                });
                await SecureStorage.remove(STORAGE_KEY);
                return;
              }
            } else if (current.financialEligible === true) {
              await post('onboarding-logout', {}, priorToken).catch(() => undefined);
              await SecureStorage.remove(ONBOARDING_TOKEN_KEY);
              if (live) {
                setStep('PHONE');
                setError(
                  'Your account is now verified for full access. Verify your phone and passcode to sign in.',
                );
              }
              return;
            } else {
              if (live) {
                setOnboardingToken(priorToken);
                setStep('ONBOARDING_AUTHENTICATED');
              }
              return;
            }
          } catch (e) {
            if (!(e instanceof ApiError) || e.status !== 401) throw e;
            await SecureStorage.remove(ONBOARDING_TOKEN_KEY);
          }
        }
        const stored = await SecureStorage.get(STORAGE_KEY);
        if (!stored) {
          if (live) setStep('PHONE');
          return;
        }
        const saved = JSON.parse(stored) as Session;
        if (
          !saved.id ||
          !saved.token ||
          !saved.expiresAt ||
          !Number.isFinite(new Date(saved.expiresAt).getTime()) ||
          new Date(saved.expiresAt).getTime() <= Date.now()
        )
          throw new Error('expired');
        const status = await post<{
          status: 'PENDING' | 'VERIFIED';
          expiresAt: string;
        }>('status', { sessionId: saved.id }, saved.token);
        if (status.status !== saved.phase) throw new Error('session changed');
        if (!live) return;
        setSession(saved);
        if (status.status === 'PENDING') {
          setStep('OTP');
          setError('If your code has expired, request a new one.');
          return;
        }
        // Authoritative state: handles NEW / CLAIM / RESUME_CLAIM / LOGIN / PENDING_REVIEW /
        // REJECTED / ACTIVATED for the customer that owns this verified phone.
        const resolvedOutcome = await resolveWithFallback({
          sessionId: saved.id,
          bearer: saved.token,
          simulate: canSimulate,
          draftCreated: !!saved.draftCreated,
          readState: () => mobileOnboardingStateApi.read(saved.id, saved.token),
          readRoute: () =>
            post<{ next: string }>('onboarding-route', { sessionId: saved.id }, saved.token),
        });
        if (!live) return;
        setOnboardingState(resolvedOutcome.state);
        setOnboardingStateError(
          resolvedOutcome.degraded
            ? 'We could not load your registration status. Nothing was approved or rejected by this screen.'
            : '',
        );
        const resolved = resolvedOutcome.stage;
        if (resolved === 'ONBOARDING_LOGIN') {
          setStep('ONBOARDING_LOGIN');
          return;
        }
        if (resolved === 'PENDING_REVIEW') {
          setStep('PENDING_REVIEW');
          return;
        }
        if (resolved === 'REJECTED') {
          setStep('REJECTED');
          return;
        }
        if (resolved === 'ACTIVATED') {
          setStep('ACTIVATED');
          return;
        }
        if (resolved === 'CREDENTIALS') {
          setClaimFlow(true);
          setStep('CREDENTIALS');
          return;
        }
        if (resolved === 'CLAIM') {
          setClaimFlow(true);
          setStep(saved.claimMatched ? 'CREDENTIALS' : 'CLAIM');
          return;
        }
        if (resolved === 'NEW' && !canSimulate) {
          setStep('ONBOARDING_PENDING');
          return;
        }
        const profile = await post<{
          firstName: string;
          lastName: string;
          dateOfBirth: string;
          email: string | null;
        } | null>('synthetic-profile/status', { sessionId: saved.id }, saved.token);
        if (!live) return;
        if (profile) {
          setFirstName(profile.firstName);
          setLastName(profile.lastName);
          setDob(profile.dateOfBirth);
          setEmail(profile.email ?? '');
        }
        if (saved.kind) setKind(saved.kind);
        if (saved.draftCreated) {
          const credentials = await post<{ status: 'SET_UP' | 'NOT_SET' }>(
            'synthetic-credentials/status',
            { sessionId: saved.id },
            saved.token,
          );
          if (!live) return;
          if (credentials.status === 'SET_UP') {
            setResult(
              'Test credentials saved. You can sign in to onboarding only; financial services remain unavailable.',
            );
            setStep('RESULT');
          } else setStep('CREDENTIALS');
        } else if (saved.matchedAttemptId) {
          setResult(
            'Synthetic identity matched. Complete your test draft or retry if interrupted.',
          );
          setStep('RESULT');
        } else setStep(profile ? 'IDENTITY' : 'PROFILE');
      } catch (e) {
        if (!availabilityConfirmed || (e instanceof ApiError && e.status !== 401)) {
          if (live) setStep('UNAVAILABLE');
          return;
        }
        if (
          !(e instanceof ApiError) &&
          e instanceof Error &&
          !['expired', 'session changed'].includes(e.message) &&
          !(e instanceof SyntaxError)
        ) {
          if (live) setStep('UNAVAILABLE');
          return;
        }
        await SecureStorage.remove(STORAGE_KEY);
        if (live) {
          setStep('PHONE');
          setError(
            'Your previous session could not be resumed. Start again and verify your phone.',
          );
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [loadAttempt]);
  const withError = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      if (e instanceof ApiError && e.status === 429)
        setError('Too many requests. Please wait before trying again.');
      else if (e instanceof ApiError && e.status === 401)
        setError('The code or session is invalid or expired. If needed, start again.');
      else if (e instanceof ApiError && e.status === 409) {
        setVerification({ state: 'ADDITIONAL_INFO', detail: 'CONFLICT' });
        setError('MonieNaija needs an additional detail before this step can complete.');
      } else if (e instanceof ApiError && e.status === 422) {
        setVerification({ state: 'ADDITIONAL_INFO', detail: 'VALIDATION' });
        setError('Check the details you entered; something is missing or malformed.');
      } else if (e instanceof ApiError && e.status === 503) {
        setVerification({
          state: 'UNAVAILABLE',
          detail: 'SERVICE_UNAVAILABLE',
        });
        setError('Verification is unavailable. Nothing was verified. Please try again later.');
      } else if (e instanceof ApiError && e.status >= 500) {
        setVerification({ state: 'UNAVAILABLE', detail: 'UPSTREAM_ERROR' });
        setError('The service did not respond as expected. Nothing was verified.');
      } else setError('We could not complete this step. Check your details or try again later.');
    } finally {
      setBusy(false);
    }
  };
  const start = () => {
    if (!isPlausibleRecoveryPhone(phone)) {
      setError('Enter a valid Nigerian phone number, e.g. 08012345678');
      return;
    }
    void withError(async () => {
      const s = await post<{ id: string; token: string }>('start', {
        phone: phone.trim(),
      });
      const status = await post<{ expiresAt: string }>('status', { sessionId: s.id }, s.token);
      await save({ ...s, expiresAt: status.expiresAt, phase: 'PENDING' });
      setStep('OTP');
      setResendAt(Date.now() + 60_000);
      await post('otp', { sessionId: s.id, requestId: await uuid() }, s.token);
    });
  };
  const resend = () =>
    withError(async () => {
      if (!session || now < resendAt) return;
      setResendAt(Date.now() + 60_000);
      await post('otp', { sessionId: session.id, requestId: await uuid() }, session.token);
    });
  const verifyPhone = (candidate = code) => {
    if (!/^\d{6}$/.test(candidate)) {
      setError('Enter the six-digit verification code');
      return;
    }
    if (!session) {
      setError('Your registration session is no longer available. Start again.');
      return;
    }
    void withError(async () => {
      const r = await post<{ authorization: string }>(
        'otp/verify',
        { sessionId: session.id, code: candidate },
        session.token,
      );
      setCode('');
      await save({ ...session, token: r.authorization, phase: 'VERIFIED' });
      if (localPhoneTest) {
        setStep('PROFILE');
        return;
      }
      const outcome = await resolveWithFallback({
        sessionId: session.id,
        bearer: r.authorization,
        simulate: __DEV__ && simulation,
        draftCreated: !!session.draftCreated,
        readState: () => mobileOnboardingStateApi.read(session.id, r.authorization),
        readRoute: () =>
          post<{ next: string }>('onboarding-route', { sessionId: session.id }, r.authorization),
      });
      setOnboardingState(outcome.state);
      setOnboardingStateError(
        outcome.degraded
          ? 'We could not load your registration status. Nothing was approved or rejected by this screen.'
          : '',
      );
      // `NEW` is not a renderable step here: the caller verified its phone moments ago and identity
      // simulation is off, so the flow is reported as pending review rather than a blank screen.
      const resolved = outcome.stage === 'NEW' ? 'ONBOARDING_PENDING' : outcome.stage;
      setClaimFlow(resolved === 'CLAIM' || resolved === 'CREDENTIALS');
      setStep(resolved);
    });
  };
  // Fill in and check a code the customer lets Android read from the verification message.
  useSmsVerificationCode(step === 'OTP', (detected) => {
    setCode(detected);
    setError('');
    verifyPhone(detected);
  });
  const saveProfile = () => {
    const dobDate = new Date(`${dob.trim()}T00:00:00Z`);
    if (!firstName.trim() || !lastName.trim()) {
      setError('Enter your first and last name');
      return;
    }
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(dob.trim()) ||
      Number.isNaN(dobDate.getTime()) ||
      dobDate.toISOString().slice(0, 10) !== dob.trim() ||
      dobDate.getTime() > Date.now()
    ) {
      setError('Select your date of birth');
      return;
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter a valid email address, or leave it blank');
      return;
    }
    if (!session) {
      setError('Your registration session is no longer available. Start again.');
      return;
    }
    void withError(async () => {
      if (localPhoneTest) {
        setStep('CREDENTIALS');
        return;
      }
      await post(
        'synthetic-profile',
        {
          sessionId: session.id,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          dateOfBirth: dob.trim(),
          ...(email.trim() ? { email: email.trim() } : {}),
        },
        session.token,
      );
      setStep('IDENTITY');
    });
  };
  const completeDraft = () =>
    withError(async () => {
      if (!session?.matchedAttemptId) return;
      await post(
        'synthetic-complete',
        { sessionId: session.id, attemptId: session.matchedAttemptId },
        session.token,
      );
      await save({ ...session, draftCreated: true });
      setStep('CREDENTIALS');
    });
  const setupCredentials = () => {
    if (!session) {
      setError('Your registration session is no longer available. Start again.');
      return;
    }
    if (!/^\d{6}$/.test(passcode)) {
      setError('Choose a six-digit login passcode');
      return;
    }
    if (passcode !== passcodeConfirmation) {
      setError('The two login passcode entries do not match');
      return;
    }
    // ARENA 20: the transaction PIN is exactly four numeric digits (issuance).
    if (!/^\d{4}$/.test(pin)) {
      setError('Choose a four-digit transaction PIN');
      return;
    }
    if (pin !== pinConfirmation) {
      setError('The two transaction PIN entries do not match');
      return;
    }
    void withError(async () => {
      try {
        await post(
          localPhoneTest
            ? 'test-complete'
            : claimFlow
              ? 'claim-credentials'
              : 'synthetic-credentials',
          {
            sessionId: session.id,
            passcode,
            passcodeConfirmation,
            pin,
            pinConfirmation,
            ...(localPhoneTest
              ? {
                  firstName: firstName.trim(),
                  lastName: lastName.trim(),
                  dateOfBirth: dob.trim(),
                  ...(email.trim() ? { email: email.trim() } : {}),
                }
              : {}),
          },
          session.token,
        );
        if (localPhoneTest) {
          // Phone is the test sign-in identifier; the local adapter resolves only test accounts.
          await useAuthStore.getState().login(phone.trim(), passcode);
          if (!useAuthStore.getState().isAuthenticated) throw new Error('Test sign-in failed');
          await SecureStorage.remove(STORAGE_KEY);
          return;
        }
        let latestState = onboardingState;
        if (claimFlow) {
          try {
            latestState = await mobileOnboardingStateApi.read(session.id, session.token);
            setOnboardingState(latestState);
            setOnboardingStateError('');
          } catch {
            // Preserve prior onboarding state if reload is unavailable.
          }
        }
        const claimReadyForFinancialSignIn =
          claimFlow && latestState?.customer?.status === 'ACTIVE';
        setResult(
          claimFlow
            ? claimReadyForFinancialSignIn
              ? 'Credentials saved. Your account is approved — sign in to set up your NGN wallet.'
              : 'Credentials saved. Continue to onboarding sign in; financial services remain unavailable.'
            : 'Test credentials saved. You can sign in to onboarding only; financial services remain unavailable.',
        );
        setStep('RESULT');
      } finally {
        setPasscode('');
        setPasscodeConfirmation('');
        setPin('');
        setPinConfirmation('');
      }
    });
  };
  const claimIdentity = () => {
    if (!/^\d{11}$/.test(identifier)) {
      setError(`Enter your eleven-digit ${kind} identifier`);
      return;
    }
    if (!session) {
      setError('Your registration session is no longer available. Start again.');
      return;
    }
    void withError(async () => {
      try {
        const response = await post<{
          status: 'MATCH' | 'MISMATCH' | 'PENDING' | 'LOCKED';
        }>('claim-match', { sessionId: session.id, kind, identifier }, session.token);
        if (response.status === 'MATCH') {
          setVerification({ state: 'SUCCESS', detail: 'CLAIM_MATCH' });
          await save({ ...session, claimMatched: true });
          setClaimFlow(true);
          setStep('CREDENTIALS');
        } else if (response.status === 'MISMATCH') {
          setVerification({ state: 'MISMATCH', detail: 'CLAIM_MISMATCH' });
          setError('The identifier did not match. Check it and try again.');
        } else if (response.status === 'LOCKED') {
          setVerification({
            state: 'MANUAL_REVIEW',
            detail: 'CLAIM_ATTEMPTS_LOCKED',
          });
          setError('Too many attempts. Wait before trying again.');
        } else {
          setVerification({ state: 'PENDING', detail: 'CLAIM_PENDING' });
          setStep('ONBOARDING_PENDING');
        }
      } finally {
        setIdentifier('');
      }
    });
  };
  const onboardingLogin = () => {
    if (!/^\d{6}$/.test(passcode)) {
      setError('Enter your six-digit login passcode');
      return;
    }
    if (!session) {
      setError('Your registration session is no longer available. Start again.');
      return;
    }
    void withError(async () => {
      try {
        const login = await post<{
          accessToken: string;
          audience: string;
          customerId?: string;
          sessionId?: string;
          expiresAt?: string;
        }>('onboarding-login', { sessionId: session.id, passcode }, session.token);
        if (login.audience === 'customer-api') {
          if (!login.customerId || !login.sessionId || !login.expiresAt)
            throw new Error('missing session data');
          const financialSession = {
            accessToken: login.accessToken,
            customerId: login.customerId,
            sessionId: login.sessionId,
            expiresAt: login.expiresAt,
            audience: login.audience,
          };
          await useAuthStore.getState().acceptSession(financialSession);
          await SecureStorage.remove(STORAGE_KEY);
          setSession(null);
          return;
        }
        if (login.audience !== 'customer-onboarding') throw new Error('unexpected scope');
        await SecureStorage.set(ONBOARDING_TOKEN_KEY, login.accessToken);
        await SecureStorage.remove(STORAGE_KEY);
        setSession(null);
        setOnboardingToken(login.accessToken);
        setStep('ONBOARDING_AUTHENTICATED');
      } finally {
        setPasscode('');
      }
    });
  };
  const onboardingLogout = () =>
    withError(async () => {
      if (!onboardingToken) return;
      await post('onboarding-logout', {}, onboardingToken);
      await SecureStorage.remove(ONBOARDING_TOKEN_KEY);
      setOnboardingToken(null);
      await reset();
    });
  const verifyIdentity = () => {
    if (!accepted) {
      setError('Accept the synthetic test consent to continue');
      return;
    }
    if (!/^0000000000[0-9]$/.test(identifier)) {
      setError('Enter a synthetic test identifier from 00000000000 to 00000000009');
      return;
    }
    if (!session) {
      setError('Your registration session is no longer available. Start again.');
      return;
    }
    void withError(async () => {
      let next = session;
      if (next.kind && next.kind !== kind) throw new Error('kind cannot change');
      if (!next.consentId) {
        const c = await post<{ id: string }>(
          'consent',
          {
            sessionId: next.id,
            requestId: await uuid(),
            kind,
            accepted: true,
            noticeVersion: 'synthetic-test-v1',
            expiresAt: next.expiresAt,
          },
          next.token,
        );
        next = { ...next, consentId: c.id, kind, verificationId: await uuid() };
        await save(next);
      }
      const r = await post<{ id: string; status: string; simulated: true }>(
        'synthetic-verification',
        {
          sessionId: next.id,
          consentId: next.consentId,
          kind,
          requestId: next.verificationId,
          identifier,
        },
        next.token,
      );
      setIdentifier('');
      if (r.status === 'MATCH') {
        await save({ ...next, matchedAttemptId: r.id });
        setVerification({ state: 'SUCCESS', detail: 'SIMULATED_MATCH' });
        setResult('Synthetic identity matched. Complete your test draft or retry if interrupted.');
      } else if (r.status === 'REVIEW') {
        setVerification({ state: 'MISMATCH', detail: 'SIMULATED_REVIEW' });
        setResult(
          'The synthetic identity details did not match. Start a new session and check the fixture details.',
        );
      } else {
        setVerification({ state: 'PENDING', detail: 'SIMULATED_PENDING' });
        setResult(
          'Verification is pending. Do not submit another request; please try the same request again later.',
        );
      }
      setStep('RESULT');
    });
  };
  const [compact, setCompact] = useCompact();
  const cooldown = Math.max(0, Math.ceil((resendAt - now) / 1000));
  return (
    <View style={styles.keyboardAvoiding}>
      <FormScrollView
        onCompactChange={setCompact}
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        {(step === 'PHONE' || step === 'LOADING') && (
          <Text style={styles.title}>Create account</Text>
        )}
        {step === 'LOADING' && (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel="Checking registration availability"
          >
            <ActivityIndicator color={theme.colors.board.green} />
            <Text style={styles.message}>Checking registration availability…</Text>
          </View>
        )}
        {step === 'UNAVAILABLE' && (
          <>
            <Text style={styles.sectionTitle}>Try verification again</Text>
            <Text style={styles.message}>The verification service is unavailable right now.</Text>
            <Text style={styles.message}>
              Your check isn&apos;t complete — no successful identity result has been recorded.
              Identity verification must be available before a new account can be activated.
            </Text>
            <Button
              label="Try again"
              onPress={() => {
                setError('');
                setStep('LOADING');
                setLoadAttempt((attempt) => attempt + 1);
              }}
            />
          </>
        )}
        {simulation && ['PROFILE', 'IDENTITY', 'RESULT'].includes(step) && !claimFlow && (
          <Text style={styles.message}>
            Development simulation only. Use test data; never enter a real BVN or NIN. No account or
            wallet will be activated.
          </Text>
        )}
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        {/* Shown on every step: if the authoritative projection could not be read, the customer must
          know that what they see is a weaker answer, not a decision the platform made. */}
        {!!onboardingStateError && (
          <Text accessibilityRole="alert" style={styles.error}>
            {onboardingStateError}
          </Text>
        )}
        {!!verification && !['CREDENTIALS', 'ONBOARDING_LOGIN'].includes(step) && (
          <VerificationNotice state={verification.state} />
        )}
        {step === 'PHONE' && (
          <View style={styles.phoneContent}>
            <RegistrationStepper active={0} />
            <Text style={styles.sectionTitle}>Add your phone number</Text>
            <Text style={styles.sectionHelper}>
              We&apos;ll use it to create your account and keep it secure.
            </Text>
            <Input
              label="Phone number"
              leadingIcon="user"
              accessibilityLabel="Phone number"
              value={phone}
              onChangeText={(text) => {
                setPhone(text);
                if (error) setError('');
              }}
              autoComplete="tel"
              textContentType="telephoneNumber"
              returnKeyType="done"
              onSubmitEditing={start}
              keyboardType="phone-pad"
              placeholder="e.g. 08012345678"
            />
            <View style={styles.phoneAction}>
              <Button label="Send Verification Code" loading={busy} onPress={start} />
            </View>
          </View>
        )}
        {step === 'OTP' && (
          <View style={styles.otpContent}>
            <Text style={styles.otpStep}>Step 2 of 5: Phone verification</Text>
            {compact ? null : (
              <Image
                source={phoneVerificationArt}
                testID="phone-verification-illustration"
                style={styles.otpArt}
                resizeMode="contain"
                accessible={false}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              />
            )}
            <Text style={styles.otpTitle}>Enter the 6-digit code</Text>
            <Text style={styles.otpDescription}>
              Enter the code from your verification message. Codes expire after five minutes; the
              session expires after 15 minutes.
            </Text>
            <View style={styles.otpCodeWrap}>
              <View
                style={styles.otpCodeRow}
                pointerEvents="none"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                {Array.from({ length: 6 }, (_, index) => (
                  <View key={index} style={styles.otpCodeBox}>
                    <Text testID={`otp-digit-${index}`} style={styles.otpCodeDigit}>
                      {code[index] ?? ''}
                    </Text>
                  </View>
                ))}
              </View>
              <TextInput
                accessibilityLabel="Verification Code"
                testID="verification-code"
                style={styles.otpCodeInput}
                value={code}
                onChangeText={(text) => {
                  const digits = text.replace(/\D/g, '').slice(0, 6);
                  setCode(digits);
                  if (error) setError('');
                  // The sixth digit is the submit; nobody has to reach for a button.
                  if (digits.length === 6 && digits !== code) verifyPhone(digits);
                }}
                textContentType="oneTimeCode"
                keyboardType="number-pad"
                maxLength={6}
                placeholder="123456"
                placeholderTextColor="transparent"
                caretHidden
                selectionColor="transparent"
                autoComplete="one-time-code"
              />
            </View>
            <Button
              label={cooldown ? `Resend in ${cooldown}s` : 'Resend code'}
              disabled={cooldown > 0 || busy}
              variant="text"
              onPress={resend}
            />
            <View style={styles.phoneAction}>
              <Button label="Verify phone" loading={busy} onPress={() => verifyPhone()} />
              <Button label="Start again" variant="text" onPress={() => void reset()} />
            </View>
          </View>
        )}
        {step === 'PROFILE' && (
          <View>
            <RegistrationStepper active={2} />
            <Text style={styles.sectionTitle}>Your details</Text>
            <Text style={styles.sectionHelper}>Use the details on your identity record.</Text>
            <Text>Step 3 of 5: Details</Text>
            <Input
              testID="first-name"
              label="First name"
              accessibilityLabel="First name"
              autoComplete="given-name"
              textContentType="givenName"
              value={firstName}
              onChangeText={setFirstName}
            />
            <Input
              testID="last-name"
              label="Last name"
              accessibilityLabel="Last name"
              autoComplete="family-name"
              textContentType="familyName"
              value={lastName}
              onChangeText={setLastName}
            />
            <DateOfBirthField
              value={dob}
              onChange={(value) => {
                setDob(value);
                if (error) setError('');
              }}
            />
            <Input
              testID="email"
              label="Email address (optional)"
              accessibilityLabel="Email address (optional)"
              autoComplete="email"
              textContentType="emailAddress"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
            />
            <Button label="Continue" loading={busy} onPress={saveProfile} />
          </View>
        )}
        {step === 'IDENTITY' && (
          <View>
            <RegistrationStepper active={3} />
            <Text style={styles.sectionTitle}>Verify your identity</Text>
            <Text style={styles.sectionHelper}>Choose a record to verify your details.</Text>
            <Text>Step 4 of 5: Synthetic identity</Text>
            <Text style={styles.message}>
              For a match use Synthetic Person, born 2000-01-01 and a test identifier from
              00000000000 to 00000000009. Each test identifier can be claimed only once per type.
            </Text>
            <Button
              label={`Selected: ${kind} (tap to change)`}
              variant="outline"
              accessibilityRole="radio"
              accessibilityState={{ selected: true }}
              accessibilityLabel={`Identity record type, ${kind} selected. Activate to use ${kind === 'BVN' ? 'NIN' : 'BVN'}`}
              disabled={!!session?.kind}
              onPress={() => setKind(kind === 'BVN' ? 'NIN' : 'BVN')}
            />
            <Input
              testID="test-identifier"
              label={`${kind} test identifier`}
              value={identifier}
              onChangeText={(text) => setIdentifier(text.replace(/\D/g, ''))}
              keyboardType="number-pad"
              maxLength={11}
            />
            <Button
              label={accepted ? 'Consent accepted' : 'Accept synthetic test consent'}
              variant="outline"
              accessibilityRole="checkbox"
              accessibilityState={{ checked: accepted }}
              onPress={() => setAccepted(!accepted)}
            />
            <Text style={styles.message}>
              I consent to simulated identity verification for this test session. This is not a
              production consent notice.
            </Text>
            <Button label="Verify test identity" loading={busy} onPress={verifyIdentity} />
            <Button label="Start again" variant="text" onPress={() => void reset()} />
          </View>
        )}
        {step === 'CREDENTIALS' && (
          <View>
            <RegistrationStepper active={4} />
            <Text style={styles.sectionTitle}>Secure your account</Text>
            <Text style={styles.sectionHelper}>
              Choose separate sign-in and transaction credentials.
            </Text>
            <Text>Step 5 of 5: Secure account</Text>
            <Text style={styles.message}>
              {claimFlow
                ? 'Account matched. Choose a six-digit passcode and a separate four-digit transaction PIN.'
                : localPhoneTest
                  ? 'Choose a six-digit login passcode and a separate four-digit transaction PIN.'
                  : 'Synthetic DRAFT created. Choose a six-digit test passcode and a separate four-digit PIN. Financial services remain unavailable.'}
            </Text>
            <Input
              testID="test-passcode"
              label={claimFlow || localPhoneTest ? 'Login passcode' : 'Test login passcode'}
              secureTextEntry
              keyboardType="number-pad"
              maxLength={6}
              value={passcode}
              onChangeText={(text) => setPasscode(text.replace(/\D/g, ''))}
            />
            <Input
              testID="test-passcode-confirm"
              label={
                claimFlow || localPhoneTest
                  ? 'Confirm login passcode'
                  : 'Confirm test login passcode'
              }
              secureTextEntry
              keyboardType="number-pad"
              maxLength={6}
              value={passcodeConfirmation}
              onChangeText={(text) => setPasscodeConfirmation(text.replace(/\D/g, ''))}
            />
            <Input
              testID="test-pin"
              label={claimFlow || localPhoneTest ? 'Transaction PIN' : 'Test transaction PIN'}
              secureTextEntry
              keyboardType="number-pad"
              maxLength={4}
              value={pin}
              onChangeText={(text) => setPin(text.replace(/\D/g, ''))}
            />
            <Input
              testID="test-pin-confirm"
              label={
                claimFlow || localPhoneTest
                  ? 'Confirm transaction PIN'
                  : 'Confirm test transaction PIN'
              }
              secureTextEntry
              keyboardType="number-pad"
              maxLength={4}
              value={pinConfirmation}
              onChangeText={(text) => setPinConfirmation(text.replace(/\D/g, ''))}
            />
            <Button
              label={claimFlow || localPhoneTest ? 'Save and continue' : 'Save test credentials'}
              loading={busy}
              onPress={setupCredentials}
            />
          </View>
        )}
        {step === 'CLAIM' && (
          <View>
            <RegistrationStepper active={3} />
            <Text style={styles.sectionTitle}>Verify your identity</Text>
            <Text style={styles.sectionHelper}>Choose a record to verify your details.</Text>
            <Text>Existing account found. Enter a previously verified identifier.</Text>
            <Button
              label={`Selected: ${kind} (tap to change)`}
              variant="outline"
              accessibilityRole="radio"
              accessibilityState={{ selected: true }}
              accessibilityLabel={`Identity record type, ${kind} selected. Activate to use ${kind === 'BVN' ? 'NIN' : 'BVN'}`}
              onPress={() => setKind(kind === 'BVN' ? 'NIN' : 'BVN')}
            />
            <Input
              testID="claim-identifier"
              label={`${kind} identifier`}
              value={identifier}
              onChangeText={(text) => setIdentifier(text.replace(/\D/g, ''))}
              keyboardType="number-pad"
              maxLength={11}
              secureTextEntry
            />
            <Button label="Match verified identifier" loading={busy} onPress={claimIdentity} />
            <Button label="Start again" variant="text" onPress={() => void reset()} />
          </View>
        )}
        {step === 'ONBOARDING_PENDING' && (
          <View>
            <Text style={styles.message}>
              Your registration is not yet activated. Nothing financial has been enabled and no
              duplicate customer record was created.
            </Text>
            <RemainingRequirements
              rows={[
                {
                  label: 'Phone verified',
                  done: !!session?.phase && session.phase === 'VERIFIED',
                },
                { label: 'Identity (BVN/NIN) verified', done: false },
                {
                  label: 'Verification consent recorded',
                  done: !!session?.consentId,
                },
                { label: 'KYC assessment approved', done: false },
                { label: 'Login passcode set', done: false },
                { label: 'Transaction PIN set', done: false },
              ]}
            />
            <Button label="Start again" onPress={() => void reset()} />
          </View>
        )}
        {step === 'PENDING_REVIEW' && (
          <View>
            <Text style={styles.sectionTitle}>We&apos;re checking your details</Text>
            <Text style={styles.message}>
              Your identity check is in progress. Your identity is still under review. Nothing
              financial has been enabled, and no wallet can be created until review is complete.
            </Text>
            <RemainingRequirements
              rows={
                onboardingState
                  ? onboardingState.requirements.map((requirement) => ({
                      label: requirement.label,
                      done: requirement.state === 'MET',
                    }))
                  : [
                      { label: 'Phone verified', done: true },
                      { label: 'Identity (BVN/NIN) verified', done: false },
                      { label: 'KYC assessment approved', done: false },
                    ]
              }
            />
            {onboardingState?.customer ? (
              <Text style={styles.message}>
                Reference {onboardingState.customer.referenceMasked} · KYC{' '}
                {onboardingState.customer.kycStatus} {onboardingState.customer.kycLevel}
              </Text>
            ) : null}
            <Button
              label="Check status"
              loading={busy}
              onPress={() => void refreshOnboardingState()}
            />
            <Button label="Start again" variant="text" onPress={() => void reset()} />
          </View>
        )}
        {step === 'REJECTED' && (
          <View>
            <Text style={styles.sectionTitle}>Let&apos;s check your details</Text>
            <Text style={styles.message}>
              We couldn&apos;t match the information provided. Check your identity record — make
              sure your name, date of birth and identity number match.
            </Text>
            <Text style={styles.error}>
              Your registration could not be approved because the identity check did not pass. No
              financial service has been enabled for this phone number.
            </Text>
            {onboardingState?.outstanding?.length ? (
              <RemainingRequirements
                rows={onboardingState.requirements
                  .filter((requirement) => requirement.state !== 'MET')
                  .map((requirement) => ({
                    label: requirement.label,
                    done: false,
                  }))}
              />
            ) : null}
            {onboardingState?.customer ? (
              <Text style={styles.message}>
                Reference {onboardingState.customer.referenceMasked}
              </Text>
            ) : null}
            <Text style={styles.message}>
              If you believe this is wrong, contact support
              {onboardingState?.customer ? ' with the reference above' : ''}. Do not create a second
              registration for the same phone number.
            </Text>
            <Button label="Start again" variant="text" onPress={() => void reset()} />
          </View>
        )}
        {step === 'ACTIVATED' && (
          <View>
            {onboardingState?.credentials?.mobileOtpRequired ? (
              <>
                <Text style={styles.message}>
                  {onboardingState.nextAction ||
                    'Your account is activated. Enter your passcode to sign in.'}
                </Text>
                <Text>Enter your passcode</Text>
                <Input
                  testID="onboarding-passcode"
                  label="Login passcode"
                  secureTextEntry
                  keyboardType="number-pad"
                  maxLength={6}
                  value={passcode}
                  onChangeText={(text) => setPasscode(text.replace(/\D/g, ''))}
                />
                <Button label="Sign in" loading={busy} onPress={onboardingLogin} />
                <Button label="Start again" variant="text" onPress={() => void reset()} />
              </>
            ) : (
              <>
                <Text style={styles.message}>
                  Your account is activated. Sign in with your passcode to use financial services.
                </Text>
                <Button label="Go to sign in" onPress={() => navigation.navigate('Login')} />
              </>
            )}
          </View>
        )}
        {step === 'ONBOARDING_LOGIN' && (
          <View>
            {onboardingState?.credentials?.rotationRequired ? (
              <>
                <Text style={styles.message}>{onboardingState.nextAction}</Text>
                <Button
                  label="Sign in with temporary password"
                  onPress={() => navigation.navigate('Login')}
                />
              </>
            ) : (
              <>
                {onboardingState?.customer?.status === 'ACTIVE' ? (
                  <Text style={styles.message}>{onboardingState.nextAction}</Text>
                ) : null}
                <Text>Enter your passcode</Text>
                <Input
                  testID="onboarding-passcode"
                  label="Login passcode"
                  secureTextEntry
                  keyboardType="number-pad"
                  maxLength={6}
                  value={passcode}
                  onChangeText={(text) => setPasscode(text.replace(/\D/g, ''))}
                />
                <Button
                  label={
                    onboardingState?.customer?.status === 'ACTIVE'
                      ? 'Sign in'
                      : 'Sign in to onboarding'
                  }
                  loading={busy}
                  onPress={onboardingLogin}
                />
              </>
            )}
            <Button label="Start again" variant="text" onPress={() => void reset()} />
          </View>
        )}
        {step === 'ONBOARDING_AUTHENTICATED' && (
          <View>
            <Text style={styles.message}>
              You are signed in to onboarding only. Financial services remain unavailable because
              onboarding eligibility is separate from financial eligibility.
            </Text>
            <RemainingRequirements
              rows={[
                { label: 'Phone verified', done: true },
                { label: 'Login passcode set', done: true },
                { label: 'Transaction PIN set', done: true },
                {
                  label: 'KYC assessment approved (financial access)',
                  done: false,
                },
              ]}
            />
            {onboardingKycLoading ? <Text>Loading verification status…</Text> : null}
            {onboardingKycError ? <Text style={styles.error}>{onboardingKycError}</Text> : null}
            {onboardingToken ? (
              <CustomerKycVerificationPanel
                api={customerOnboardingKycWorkflowApi(onboardingToken)}
                workflow={onboardingKyc}
                onRefresh={refreshOnboardingKyc}
              />
            ) : null}
            <Button label="Sign out of onboarding" loading={busy} onPress={onboardingLogout} />
          </View>
        )}
        {step === 'RESULT' && (
          <View>
            <Text style={styles.message}>{result}</Text>
            {(result.startsWith('Test credentials saved') ||
              result.startsWith('Credentials saved')) && (
              <>
                {claimFlow &&
                result.startsWith('Credentials saved') &&
                onboardingState?.customer?.status !== 'ACTIVE' ? (
                  // ARENA 20 — N07 (v8 p34): the saved / access-pending registration state, mapped
                  // onto this registration result. Credentials are already created; only the
                  // account-review (financial access) step remains, exactly as the design shows.
                  <View testID="registration-progress-saved">
                    <Text style={styles.progressTitle}>Your progress is saved</Text>
                    <Text style={styles.message}>
                      There's one more account review before you can transact.
                    </Text>
                    <View style={styles.progressList}>
                      <View style={styles.progressRow}>
                        <View style={styles.progressRowText}>
                          <Text style={styles.message}>Phone verified</Text>
                          <Text style={styles.progressStatus}>Completed</Text>
                        </View>
                        <Text style={styles.progressChipDone}>Done</Text>
                      </View>
                      <View style={styles.progressRow}>
                        <View style={styles.progressRowText}>
                          <Text style={styles.message}>Credentials created</Text>
                          <Text style={styles.progressStatus}>Completed</Text>
                        </View>
                        <Text style={styles.progressChipDone}>Done</Text>
                      </View>
                      <View style={styles.progressRow}>
                        <View style={styles.progressRowText}>
                          <Text style={styles.message}>Financial access</Text>
                          <Text style={styles.progressStatus}>Account eligibility pending</Text>
                        </View>
                        <Text style={styles.progressChipPending}>Pending</Text>
                      </View>
                    </View>
                    {onboardingState?.customer ? (
                      <Text style={styles.message}>
                        Reference {onboardingState.customer.referenceMasked} · KYC{' '}
                        {onboardingState.customer.kycStatus} {onboardingState.customer.kycLevel}
                      </Text>
                    ) : null}
                    {/* Existing journey action, kept: the pending claim must still reach onboarding
                      sign-in (the approved Phase C path); v8's actions are added, not substituted. */}
                    <Button
                      label="Continue to onboarding sign in"
                      onPress={() => setStep('ONBOARDING_LOGIN')}
                    />
                    <Button
                      label="Check verification status"
                      variant="outline"
                      loading={busy}
                      onPress={() => void refreshOnboardingState()}
                    />
                    <Button
                      label="Sign out"
                      variant="text"
                      onPress={() => {
                        void reset().then(() => navigation.navigate('Login'));
                      }}
                    />
                  </View>
                ) : (
                  <>
                    <RemainingRequirements
                      rows={
                        claimFlow && onboardingState?.customer?.status === 'ACTIVE'
                          ? [
                              { label: 'Login passcode set', done: true },
                              { label: 'Transaction PIN set', done: true },
                              ...onboardingState.requirements.map((requirement) => ({
                                label: requirement.label,
                                done: requirement.state === 'MET',
                              })),
                            ]
                          : [
                              { label: 'Phone verified', done: true },
                              {
                                label: 'Identity (BVN/NIN) verified',
                                done: claimFlow || !!session?.matchedAttemptId,
                              },
                              {
                                label: 'Verification consent recorded',
                                done: true,
                              },
                              { label: 'Login passcode set', done: true },
                              { label: 'Transaction PIN set', done: true },
                              {
                                label: 'KYC assessment approved (financial access)',
                                done: false,
                              },
                            ]
                      }
                    />
                    <Button
                      label={
                        claimFlow && onboardingState?.customer?.status === 'ACTIVE'
                          ? 'Continue to sign in'
                          : 'Continue to onboarding sign in'
                      }
                      onPress={() => setStep('ONBOARDING_LOGIN')}
                    />
                  </>
                )}
              </>
            )}
            {result.startsWith('Synthetic identity matched') && (
              <Button label="Create test draft" loading={busy} onPress={completeDraft} />
            )}
            {!result.startsWith('Synthetic identity matched') &&
              !result.startsWith('Synthetic DRAFT created') &&
              !result.startsWith('Test credentials saved') &&
              !result.startsWith('Credentials saved') && (
                <Button
                  label="Return to verification"
                  variant="outline"
                  onPress={() => setStep('IDENTITY')}
                />
              )}
            <Button label="Start again" variant="text" onPress={() => void reset()} />
          </View>
        )}
        {step !== 'ONBOARDING_AUTHENTICATED' ? (
          <Button
            label="Back to Sign In"
            variant="text"
            onPress={() => navigation.navigate('Login')}
          />
        ) : null}
      </FormScrollView>
    </View>
  );
};
const styles = StyleSheet.create({
  keyboardAvoiding: { flex: 1 },
  container: {
    flexGrow: 1,
    padding: theme.spacing.lg,
    backgroundColor: theme.colors.neutral.white,
  },
  title: {
    fontSize: theme.typography.sizes.xxl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    marginBottom: theme.spacing.sm,
  },
  subtitle: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
    lineHeight: 20,
    marginBottom: theme.spacing.lg,
  },
  sectionTitle: {
    fontSize: theme.typography.sizes.md,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.board.ink,
    marginTop: theme.spacing.lg,
    marginBottom: theme.spacing.xs,
  },
  sectionHelper: {
    fontSize: theme.typography.sizes.sm,
    color: theme.colors.neutral.slate,
    lineHeight: 20,
    marginBottom: theme.spacing.md,
  },
  otpContent: { flexGrow: 1, alignItems: 'center' },
  otpStep: {
    alignSelf: 'flex-start',
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
  },
  otpArt: { width: 205, height: 145, marginTop: theme.spacing.lg },
  otpTitle: {
    fontSize: 23,
    fontWeight: '700',
    textAlign: 'center',
    color: theme.colors.board.ink,
    marginTop: theme.spacing.md,
  },
  otpCodeWrap: {
    width: '100%',
    position: 'relative',
    marginVertical: theme.spacing.md,
  },
  otpCodeRow: { flexDirection: 'row', gap: 8 },
  otpCodeBox: {
    flex: 1,
    height: 50,
    borderWidth: 1,
    borderColor: theme.colors.board.hairline,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  otpCodeDigit: {
    fontSize: 20,
    fontWeight: '600',
    color: theme.colors.board.ink,
  },
  otpCodeInput: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    color: 'transparent',
  },
  otpDescription: {
    fontSize: theme.typography.sizes.sm,
    lineHeight: 20,
    textAlign: 'center',
    color: theme.colors.neutral.slate,
    marginVertical: theme.spacing.md,
  },
  phoneContent: { flexGrow: 1 },
  phoneAction: {
    alignSelf: 'stretch',
    marginTop: 'auto',
    paddingTop: theme.spacing.xl,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: theme.spacing.md,
  },
  stepperDot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: theme.colors.board.mintLine,
    backgroundColor: theme.colors.neutral.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperDotActive: {
    backgroundColor: theme.colors.board.green,
    borderColor: theme.colors.board.green,
  },
  stepperNumber: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.board.greenDeep,
  },
  stepperNumberActive: { color: theme.colors.neutral.white },
  stepperLine: {
    height: 1,
    backgroundColor: theme.colors.board.mintLine,
    flex: 1,
  },
  stepperLabel: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
  },
  message: {
    fontSize: theme.typography.sizes.base,
    color: theme.colors.neutral.slate,
    marginVertical: theme.spacing.md,
  },
  // ARENA 20 — N07 saved / access-pending checklist (v8 p34).
  progressTitle: {
    fontSize: theme.typography.sizes.lg ?? theme.typography.sizes.base,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.neutral.charcoal,
    marginTop: theme.spacing.sm,
  },
  progressList: {
    backgroundColor: theme.colors.surface.cream,
    borderRadius: 10,
    padding: theme.spacing.md,
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.sm,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.spacing.sm,
  },
  progressRowText: { flex: 1, gap: 2 },
  progressStatus: {
    fontSize: theme.typography.sizes.xs,
    color: theme.colors.neutral.slate,
  },
  progressChipDone: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.feedback.success,
  },
  progressChipPending: {
    fontSize: theme.typography.sizes.xs,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.feedback.warning,
  },
  error: {
    color: theme.colors.feedback.error,
    marginVertical: theme.spacing.md,
  },
  checklist: {
    backgroundColor: theme.colors.surface.cream,
    borderRadius: 10,
    padding: theme.spacing.md,
    marginVertical: theme.spacing.md,
    gap: theme.spacing.xxs,
  },
  checklistTitle: {
    fontSize: theme.typography.sizes.sm,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.primary.dark,
    marginBottom: theme.spacing.xxs,
  },
  checklistRow: { fontSize: theme.typography.sizes.xs, lineHeight: 18 },
  checklistDone: { color: theme.colors.feedback.success },
  checklistPending: { color: theme.colors.neutral.slate },
});
