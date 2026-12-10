import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import * as Crypto from 'expo-crypto';
import { Button } from '../../components/Button';
import { CustomerKycVerificationPanel } from '../../components/CustomerKycVerificationPanel';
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
import { SecureStorage } from '../../services/secure-storage';
import { theme } from '../../theme';
import { useAuthStore } from '../../store/auth-store';

type Step =
  | 'LOADING'
  | 'UNAVAILABLE'
  | 'PHONE'
  | 'OTP'
  | 'PROFILE'
  | 'SELF_REGISTER'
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
const STORAGE_KEY = 'synthetic_registration_session_v1';
const ONBOARDING_TOKEN_KEY = 'synthetic_onboarding_token_v1';
const base = '/customers/registration-sessions/';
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
    return { stage: resolveStage(state, options.simulate), state, degraded: false };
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
              : route.next === 'NEW'
                ? 'NEW'
                : route.next === 'RESUME' && options.draftCreated
                  ? 'CREDENTIALS'
                  : 'PENDING_REVIEW';
    return { stage, state: null, degraded: true };
  }
}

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
        {`${row.done ? '✓' : '○'} ${row.label}${row.done ? '' : ' — outstanding'}`}
      </Text>
    ))}
  </View>
);

/** Phone-first entry. Synthetic registration remains test-only. */
export const RegistrationScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'Registration'>>();
  const [step, setStep] = useState<Step>('LOADING');
  const [session, setSession] = useState<Session | null>(null);
  const [simulation, setSimulation] = useState(false);
  const [claimFlow, setClaimFlow] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [firstName, setFirstName] = useState('');
  const [middleName, setMiddleName] = useState('');
  const [lastName, setLastName] = useState('');
  const [dob, setDob] = useState('');
  const [email, setEmail] = useState('');
  const [addressLineOne, setAddressLineOne] = useState('');
  const [addressLineTwo, setAddressLineTwo] = useState('');
  const [city, setCity] = useState('');
  const [stateRegion, setStateRegion] = useState('');
  const [postalCode, setPostalCode] = useState('');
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
      setStep(resolved === 'NEW' ? 'SELF_REGISTER' : resolved);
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
        const status = await post<{ status: 'PENDING' | 'VERIFIED'; expiresAt: string }>(
          'status',
          { sessionId: saved.id },
          saved.token,
        );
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
          setStep('SELF_REGISTER');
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
  }, []);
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
      else if (e instanceof ApiError && e.status === 400) {
        setVerification({ state: 'ADDITIONAL_INFO', detail: 'VALIDATION' });
        setError('Check the details you entered; something is missing or malformed.');
      } else if (e instanceof ApiError && e.status === 409) {
        setVerification({ state: 'ADDITIONAL_INFO', detail: 'CONFLICT' });
        setError('MonieNaija needs an additional detail before this step can complete.');
      } else if (e instanceof ApiError && e.status === 422) {
        setVerification({ state: 'ADDITIONAL_INFO', detail: 'VALIDATION' });
        setError('Check the details you entered; something is missing or malformed.');
      } else if (e instanceof ApiError && e.status === 503) {
        setVerification({ state: 'UNAVAILABLE', detail: 'SERVICE_UNAVAILABLE' });
        setError('Verification is unavailable. Nothing was verified. Please try again later.');
      } else if (e instanceof ApiError && e.status >= 500) {
        setVerification({ state: 'UNAVAILABLE', detail: 'UPSTREAM_ERROR' });
        setError('The service did not respond as expected. Nothing was verified.');
      } else setError('We could not complete this step. Check your details or try again later.');
    } finally {
      setBusy(false);
    }
  };
  const start = () =>
    withError(async () => {
      if (!phone.trim()) throw new Error('phone required');
      const s = await post<{ id: string; token: string }>('start', { phone: phone.trim() });
      const status = await post<{ expiresAt: string }>('status', { sessionId: s.id }, s.token);
      await save({ ...s, expiresAt: status.expiresAt, phase: 'PENDING' });
      setStep('OTP');
      setResendAt(Date.now() + 60_000);
      await post('otp', { sessionId: s.id, requestId: await uuid() }, s.token);
    });
  const resend = () =>
    withError(async () => {
      if (!session || now < resendAt) return;
      setResendAt(Date.now() + 60_000);
      await post('otp', { sessionId: session.id, requestId: await uuid() }, session.token);
    });
  const verifyPhone = () =>
    withError(async () => {
      if (!session || !/^\d{6}$/.test(code)) throw new Error('code');
      const r = await post<{ authorization: string }>(
        'otp/verify',
        { sessionId: session.id, code },
        session.token,
      );
      setCode('');
      await save({ ...session, token: r.authorization, phase: 'VERIFIED' });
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
      const resolved = outcome.stage === 'NEW' ? 'SELF_REGISTER' : outcome.stage;
      setClaimFlow(resolved === 'CLAIM' || resolved === 'CREDENTIALS');
      setStep(resolved);
    });
  const submitSelfRegistration = () =>
    withError(async () => {
      if (
        !session ||
        !firstName.trim() ||
        !lastName.trim() ||
        !/^\d{4}-\d{2}-\d{2}$/.test(dob.trim()) ||
        !addressLineOne.trim() ||
        !city.trim() ||
        !stateRegion.trim() ||
        !/^\d{6}$/.test(passcode) ||
        passcode !== passcodeConfirmation ||
        !/^\d{6}$/.test(pin) ||
        pin !== pinConfirmation ||
        pin === passcode
      ) {
        throw new Error('invalid self-registration');
      }
      try {
        const created = await post<{
          customerId: string;
          referenceMasked: string;
          status: 'DRAFT';
          accessToken: string;
          sessionId: string;
          audience: string;
          expiresAt: string;
        }>(
          'self-register',
          {
            sessionId: session.id,
            firstName: firstName.trim(),
            ...(middleName.trim() ? { middleName: middleName.trim() } : {}),
            lastName: lastName.trim(),
            dateOfBirth: dob.trim(),
            ...(email.trim() ? { email: email.trim() } : {}),
            addressLineOne: addressLineOne.trim(),
            ...(addressLineTwo.trim() ? { addressLineTwo: addressLineTwo.trim() } : {}),
            city: city.trim(),
            state: stateRegion.trim(),
            country: 'NG',
            ...(postalCode.trim() ? { postalCode: postalCode.trim() } : {}),
            passcode,
            passcodeConfirmation,
            pin,
            pinConfirmation,
          },
          session.token,
        );
        if (created.audience !== 'customer-onboarding') {
          throw new Error('unexpected scope');
        }
        await SecureStorage.set(ONBOARDING_TOKEN_KEY, created.accessToken);
        await SecureStorage.remove(STORAGE_KEY);
        setSession(null);
        setOnboardingToken(created.accessToken);
        setStep('ONBOARDING_AUTHENTICATED');
      } finally {
        setPasscode('');
        setPasscodeConfirmation('');
        setPin('');
        setPinConfirmation('');
      }
    });
  const saveProfile = () =>
    withError(async () => {
      if (!session) return;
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
  const setupCredentials = () =>
    withError(async () => {
      if (
        !session ||
        !/^\d{6}$/.test(passcode) ||
        passcode !== passcodeConfirmation ||
        !/^\d{6}$/.test(pin) ||
        pin !== pinConfirmation ||
        pin === passcode
      ) {
        throw new Error('invalid credentials');
      }
      try {
        await post(
          claimFlow ? 'claim-credentials' : 'synthetic-credentials',
          { sessionId: session.id, passcode, passcodeConfirmation, pin, pinConfirmation },
          session.token,
        );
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
  const claimIdentity = () =>
    withError(async () => {
      if (!session || !/^\d{11}$/.test(identifier)) throw new Error('identifier');
      try {
        const response = await post<{ status: 'MATCH' | 'MISMATCH' | 'PENDING' | 'LOCKED' }>(
          'claim-match',
          { sessionId: session.id, kind, identifier },
          session.token,
        );
        if (response.status === 'MATCH') {
          setVerification({ state: 'SUCCESS', detail: 'CLAIM_MATCH' });
          await save({ ...session, claimMatched: true });
          setClaimFlow(true);
          setStep('CREDENTIALS');
        } else if (response.status === 'MISMATCH') {
          setVerification({ state: 'MISMATCH', detail: 'CLAIM_MISMATCH' });
          setError('The identifier did not match. Check it and try again.');
        } else if (response.status === 'LOCKED') {
          setVerification({ state: 'MANUAL_REVIEW', detail: 'CLAIM_ATTEMPTS_LOCKED' });
          setError('Too many attempts. Wait before trying again.');
        } else {
          setVerification({ state: 'PENDING', detail: 'CLAIM_PENDING' });
          setStep('ONBOARDING_PENDING');
        }
      } finally {
        setIdentifier('');
      }
    });
  const onboardingLogin = () =>
    withError(async () => {
      if (!session || !/^\d{6}$/.test(passcode)) throw new Error('passcode');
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
  const onboardingLogout = () =>
    withError(async () => {
      if (!onboardingToken) return;
      await post('onboarding-logout', {}, onboardingToken);
      await SecureStorage.remove(ONBOARDING_TOKEN_KEY);
      setOnboardingToken(null);
      await reset();
    });
  const verifyIdentity = () =>
    withError(async () => {
      if (!session || !accepted || !/^0000000000[0-9]$/.test(identifier))
        throw new Error('fixture or consent');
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
  const cooldown = Math.max(0, Math.ceil((resendAt - now) / 1000));
  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Continue with your phone</Text>
      {step === 'LOADING' && <Text>Checking registration availability…</Text>}
      {step === 'UNAVAILABLE' && (
        <>
          <Text style={styles.message}>Registration is temporarily unavailable.</Text>
          <Text style={styles.message}>
            Identity verification must be available before a new account can be activated. Please
            try again later.
          </Text>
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
        <VerificationNotice state={verification.state} detail={verification.detail} />
      )}
      {step === 'PHONE' && (
        <View>
          <Text>Step 1 of 4: Phone</Text>
          <Input
            label="Nigerian phone number"
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
            placeholder="e.g. 08012345678"
          />
          <Button label="Send Verification Code" loading={busy} onPress={start} />
        </View>
      )}
      {step === 'OTP' && (
        <View>
          <Text>Step 2 of 4: Phone verification</Text>
          <Text style={styles.message}>
            Enter the six-digit code. Codes expire after five minutes; the session expires after 15
            minutes.
          </Text>
          <Input
            label="Verification Code"
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            maxLength={6}
            placeholder="123456"
          />
          <Button label="Verify Code" loading={busy} onPress={verifyPhone} />
          <Button
            label={cooldown ? `Resend in ${cooldown}s` : 'Resend Code'}
            disabled={cooldown > 0 || busy}
            variant="text"
            onPress={resend}
          />
          <Button label="Start again" variant="text" onPress={() => void reset()} />
        </View>
      )}
      {step === 'PROFILE' && (
        <View>
          <Text>Step 3 of 4: Details</Text>
          <Input
            testID="first-name"
            label="First name"
            value={firstName}
            onChangeText={setFirstName}
          />
          <Input testID="last-name" label="Last name" value={lastName} onChangeText={setLastName} />
          <Input
            testID="date-of-birth"
            label="Date of birth"
            placeholder="YYYY-MM-DD"
            value={dob}
            onChangeText={setDob}
          />
          <Input
            testID="email"
            label="Email (optional)"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
          />
          <Button label="Continue" loading={busy} onPress={saveProfile} />
        </View>
      )}
      {step === 'SELF_REGISTER' && (
        <View>
          <Text>Step 3 of 4: Personal details, address &amp; credentials</Text>
          <Text style={styles.message}>
            Create your onboarding profile and choose a six-digit login passcode and separate
            transaction PIN. Next, you will review the KYC consent notice and submit your BVN or NIN
            for verification.
          </Text>
          <Input
            testID="self-first-name"
            label="First name"
            value={firstName}
            onChangeText={setFirstName}
          />
          <Input
            testID="self-middle-name"
            label="Middle name (optional)"
            value={middleName}
            onChangeText={setMiddleName}
          />
          <Input
            testID="self-last-name"
            label="Last name"
            value={lastName}
            onChangeText={setLastName}
          />
          <Input
            testID="self-date-of-birth"
            label="Date of birth"
            placeholder="YYYY-MM-DD"
            value={dob}
            onChangeText={setDob}
          />
          <Input
            testID="self-email"
            label="Email (optional)"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
          />
          <Input
            testID="self-address-line-one"
            label="Residential address line 1"
            value={addressLineOne}
            onChangeText={setAddressLineOne}
          />
          <Input
            testID="self-address-line-two"
            label="Address line 2 (optional)"
            value={addressLineTwo}
            onChangeText={setAddressLineTwo}
          />
          <Input testID="self-city" label="City / LGA" value={city} onChangeText={setCity} />
          <Input
            testID="self-state"
            label="State"
            value={stateRegion}
            onChangeText={setStateRegion}
          />
          <Input
            testID="self-postal-code"
            label="Postal code (optional)"
            value={postalCode}
            onChangeText={setPostalCode}
          />
          <Input
            testID="self-passcode"
            label="Login passcode (6 digits)"
            secureTextEntry
            keyboardType="number-pad"
            maxLength={6}
            value={passcode}
            onChangeText={setPasscode}
          />
          <Input
            testID="self-passcode-confirm"
            label="Confirm login passcode"
            secureTextEntry
            keyboardType="number-pad"
            maxLength={6}
            value={passcodeConfirmation}
            onChangeText={setPasscodeConfirmation}
          />
          <Input
            testID="self-pin"
            label="Transaction PIN (6 digits, different from passcode)"
            secureTextEntry
            keyboardType="number-pad"
            maxLength={6}
            value={pin}
            onChangeText={setPin}
          />
          <Input
            testID="self-pin-confirm"
            label="Confirm transaction PIN"
            secureTextEntry
            keyboardType="number-pad"
            maxLength={6}
            value={pinConfirmation}
            onChangeText={setPinConfirmation}
          />
          <Button
            label="Create onboarding profile"
            loading={busy}
            onPress={submitSelfRegistration}
          />
          <Button label="Start again" variant="text" onPress={() => void reset()} />
        </View>
      )}
      {step === 'IDENTITY' && (
        <View>
          <Text>Step 4 of 4: Synthetic identity</Text>
          <Text style={styles.message}>
            For a match use Synthetic Person, born 2000-01-01 and a test identifier from 00000000000
            to 00000000009. Each test identifier can be claimed only once per type.
          </Text>
          <Button
            label={`Selected: ${kind} (tap to change)`}
            variant="outline"
            disabled={!!session?.kind}
            onPress={() => setKind(kind === 'BVN' ? 'NIN' : 'BVN')}
          />
          <Input
            testID="test-identifier"
            label={`${kind} test identifier`}
            value={identifier}
            onChangeText={setIdentifier}
            keyboardType="number-pad"
            maxLength={11}
          />
          <Button
            label={accepted ? 'Consent accepted' : 'Accept synthetic test consent'}
            variant="outline"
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
          <Text style={styles.message}>
            {claimFlow
              ? 'Account matched. Choose a six-digit passcode and a separate transaction PIN.'
              : 'Synthetic DRAFT created. Choose separate six-digit test passcode and PIN. Financial services remain unavailable.'}
          </Text>
          <Input
            testID="test-passcode"
            label={claimFlow ? 'Login passcode' : 'Test login passcode'}
            secureTextEntry
            keyboardType="number-pad"
            maxLength={6}
            value={passcode}
            onChangeText={setPasscode}
          />
          <Input
            testID="test-passcode-confirm"
            label={claimFlow ? 'Confirm login passcode' : 'Confirm test login passcode'}
            secureTextEntry
            keyboardType="number-pad"
            maxLength={6}
            value={passcodeConfirmation}
            onChangeText={setPasscodeConfirmation}
          />
          <Input
            testID="test-pin"
            label={claimFlow ? 'Transaction PIN' : 'Test transaction PIN'}
            secureTextEntry
            keyboardType="number-pad"
            maxLength={6}
            value={pin}
            onChangeText={setPin}
          />
          <Input
            testID="test-pin-confirm"
            label={claimFlow ? 'Confirm transaction PIN' : 'Confirm test transaction PIN'}
            secureTextEntry
            keyboardType="number-pad"
            maxLength={6}
            value={pinConfirmation}
            onChangeText={setPinConfirmation}
          />
          <Button
            label={claimFlow ? 'Save credentials' : 'Save test credentials'}
            loading={busy}
            onPress={setupCredentials}
          />
        </View>
      )}
      {step === 'CLAIM' && (
        <View>
          <Text>Existing account found. Enter a previously verified identifier.</Text>
          <Button
            label={`Selected: ${kind} (tap to change)`}
            variant="outline"
            onPress={() => setKind(kind === 'BVN' ? 'NIN' : 'BVN')}
          />
          <Input
            testID="claim-identifier"
            label={`${kind} identifier`}
            value={identifier}
            onChangeText={setIdentifier}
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
              { label: 'Phone verified', done: !!session?.phase && session.phase === 'VERIFIED' },
              { label: 'Identity (BVN/NIN) verified', done: false },
              { label: 'Verification consent recorded', done: !!session?.consentId },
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
          <Text style={styles.message}>
            Your identity is still under review. Nothing financial has been enabled, and no wallet
            can be created until review is complete.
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
          {onboardingStateError ? <Text style={styles.error}>{onboardingStateError}</Text> : null}
          <Button
            label="Check again"
            loading={busy}
            onPress={() => void refreshOnboardingState()}
          />
          <Button label="Start again" variant="text" onPress={() => void reset()} />
        </View>
      )}
      {step === 'REJECTED' && (
        <View>
          <Text style={styles.error}>
            Your registration could not be approved because the identity check did not pass. No
            financial service has been enabled for this phone number.
          </Text>
          {onboardingState?.outstanding?.length ? (
            <RemainingRequirements
              rows={onboardingState.requirements
                .filter((requirement) => requirement.state !== 'MET')
                .map((requirement) => ({ label: requirement.label, done: false }))}
            />
          ) : null}
          <Text style={styles.message}>
            If you believe this is wrong, contact support with the reference shown in the app. Do
            not create a second registration for the same phone number.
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
                onChangeText={setPasscode}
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
                onChangeText={setPasscode}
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
                label: 'Verification consent recorded',
                done: (onboardingKyc?.consents?.length ?? 0) > 0,
              },
              {
                label: 'Identity (BVN/NIN) verified',
                done: onboardingKyc?.history?.some((item) => item.status === 'MATCH') ?? false,
              },
              {
                label: 'KYC assessment approved (financial access)',
                done: onboardingKyc?.customer?.kycStatus === 'APPROVED',
              },
            ]}
          />
          {onboardingKyc?.history?.some((item) => item.status === 'MATCH') &&
          onboardingKyc?.customer?.kycStatus !== 'APPROVED' ? (
            <Text style={styles.message}>
              Identity match recorded. Your registration is queued for compliance KYC review and
              account activation before wallet creation is unlocked.
            </Text>
          ) : null}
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
                        { label: 'Verification consent recorded', done: true },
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
      <Button label="Back to Sign In" variant="text" onPress={() => navigation.navigate('Login')} />
    </ScrollView>
  );
};
const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    padding: theme.spacing.lg,
    backgroundColor: theme.colors.neutral.white,
  },
  title: {
    fontSize: theme.typography.sizes.xl,
    fontWeight: theme.typography.weights.bold,
    color: theme.colors.primary.main,
    marginBottom: theme.spacing.md,
  },
  message: {
    fontSize: theme.typography.sizes.base,
    color: theme.colors.neutral.slate,
    marginVertical: theme.spacing.md,
  },
  error: { color: theme.colors.feedback.error, marginVertical: theme.spacing.md },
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
