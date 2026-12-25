import { create } from 'zustand';

import { ApiClient, onCustomerSessionExpired } from '../services/api-client';
import { pushNotifications } from '../services/push-notifications';
import { SecureStorage } from '../services/secure-storage';

export const ORDINARY_CUSTOMER_AUDIENCE = 'customer-api';

/**
 * ARENA 20 — the splash screen renders only while `isHydrating` (the initial
 * `restoreSession`), never while a session operation (login, credential rotation, logout)
 * owns the `isLoading` transition: remounting the navigator mid-operation raced
 * `restoreSession` (React "maximum update depth" crash) and unmounted the sign-in screen
 * before its own failure state (N40 connection-unavailable, N10 sign-in error) could
 * render. `isLoading` remains the in-screen spinner flag; the operation settles the
 * routing when it finishes. Cold start is unaffected: with no operation in flight the
 * splash restores the session immediately, with no artificial delay.
 */
let sessionOperationActive = false;
export const isSessionOperationActive = (): boolean => sessionOperationActive;
export const ONBOARDING_TOKEN_STORAGE_KEY = 'synthetic_onboarding_token_v1';

export interface UserSession {
  accessToken: string;
  sessionId: string;
  expiresAt: string;
  customerId: string;
  audience: string;
  /** Minutes without use before signing out, as set in Admin Web. */
  idleTimeoutMinutes?: number | null;
}

interface AuthState {
  isAuthenticated: boolean;
  isLoading: boolean;
  /**
   * True only until the initial `restoreSession` settles. The navigator shows the splash
   * exclusively on this flag so a login attempt's `isLoading` never unmounts the screen
   * that must render the attempt's outcome (N40 / N10).
   */
  isHydrating: boolean;
  session: UserSession | null;
  customerId: string | null;
  error: string | null;
  /**
   * ARENA 20 — N39 (v8 p64): true only when the backend rejected the active session (401) and
   * the session was ended. The sign-in screen shows the "Please sign in again" state from this
   * flag; it never claims a payment outcome and never restores the rejected session.
   */
  sessionEnded: boolean;
  rotationRequired: boolean;
  /** Set only when the backend proved a workforce-issued temporary credential. */
  rotationCustomerId: string | null;
  login: (identifier: string, password: string) => Promise<void>;
  /**
   * ARENA 4 — completes the first-login rotation contract (`POST /customers/credentials/rotate`).
   * The temporary password is verified and replaced by the backend, which then issues the first
   * genuine session; the app never mints a session or keeps the temporary password.
   */
  rotateTemporaryCredential: (currentPassword: string, newPassword: string) => Promise<void>;
  clearRotation: () => void;
  acceptSession: (session: UserSession) => Promise<void>;
  logout: () => Promise<void>;
  restoreSession: () => Promise<void>;
  clearError: () => void;
}

/**
 * V1-CUSTOMER-02 — login is wired to the real, hardened backend session
 * contract (`POST /customers/sessions`, see `CustomerAppController.login`
 * and `docs/V1/A23-CUSTOMER-APP-CONTRACT.md`). There is no mock/sandbox
 * authentication fallback: an authentication failure is always a real
 * failure, never a locally-fabricated session. This app never mints its
 * own bearer tokens.
 */
export const useAuthStore = create<AuthState>((set) => ({
  isAuthenticated: false,
  isLoading: true,
  isHydrating: true,
  session: null,
  customerId: null,
  error: null,
  sessionEnded: false,
  rotationRequired: false,
  rotationCustomerId: null,

  login: async (identifier: string, password: string) => {
    sessionOperationActive = true;
    set({
      isLoading: true,
      error: null,
      rotationRequired: false,
      rotationCustomerId: null,
      sessionEnded: false,
    });
    try {
      const trimmedIdentifier = identifier.trim();

      const response = await ApiClient.post<{
        rotationRequired?: boolean;
        customerId?: string;
        accessToken?: string;
        tokenType?: string;
        expiresAt?: string;
        sessionId?: string;
        idleTimeoutMinutes?: number | null;
      }>('/customers/sessions', { identifier: trimmedIdentifier, password });

      if (response.rotationRequired) {
        // Workforce-issued temporary credential: the backend verified it but issued NO session.
        // The customer must rotate it before a real session can exist (see
        // `POST /customers/credentials/rotate`, implemented by `rotateTemporaryCredential`).
        set({
          isLoading: false,
          rotationRequired: true,
          rotationCustomerId: response.customerId ?? null,
          error: null,
        });
        return;
      }

      if (!response.accessToken || !response.customerId) {
        throw new Error('Authentication response was missing required session data');
      }

      const sessionData: UserSession = {
        accessToken: response.accessToken,
        sessionId: response.sessionId ?? '',
        expiresAt: response.expiresAt ?? new Date(Date.now() + 3600 * 1000).toISOString(),
        customerId: response.customerId,
        audience: ORDINARY_CUSTOMER_AUDIENCE,
        ...(response.idleTimeoutMinutes ? { idleTimeoutMinutes: response.idleTimeoutMinutes } : {}),
      };

      await SecureStorage.setDurable('auth_session_token', sessionData.accessToken);
      await SecureStorage.setDurable('auth_customer_id', sessionData.customerId);
      await SecureStorage.setDurable('auth_session_data', JSON.stringify(sessionData));
      await SecureStorage.removeDurable(ONBOARDING_TOKEN_STORAGE_KEY);

      set({
        isAuthenticated: true,
        isLoading: false,
        session: sessionData,
        customerId: sessionData.customerId,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Authentication failed';
      set({
        isLoading: false,
        error: message,
        isAuthenticated: false,
        session: null,
        customerId: null,
      });
      throw err;
    } finally {
      sessionOperationActive = false;
    }
  },

  acceptSession: async (sessionData: UserSession) => {
    const expiresAt = new Date(sessionData.expiresAt);
    if (
      sessionData.audience !== ORDINARY_CUSTOMER_AUDIENCE ||
      !sessionData.accessToken ||
      !sessionData.customerId ||
      !sessionData.sessionId ||
      !Number.isFinite(expiresAt.getTime()) ||
      expiresAt.getTime() <= Date.now()
    ) {
      throw new Error('Invalid ordinary customer session handoff');
    }

    await SecureStorage.setDurable('auth_session_token', sessionData.accessToken);
    await SecureStorage.setDurable('auth_customer_id', sessionData.customerId);
    await SecureStorage.setDurable('auth_session_data', JSON.stringify(sessionData));
    await SecureStorage.removeDurable(ONBOARDING_TOKEN_STORAGE_KEY);

    set({
      isAuthenticated: true,
      isLoading: false,
      session: sessionData,
      customerId: sessionData.customerId,
      error: null,
      rotationRequired: false,
      rotationCustomerId: null,
    });
  },

  /**
   * ARENA 4 first-login rotation. The backend verifies the temporary password, replaces it and
   * issues the first genuine session; the app never mints a token or keeps the temporary one.
   */
  rotateTemporaryCredential: async (currentPassword: string, newPassword: string) => {
    const customerId = useAuthStore.getState().rotationCustomerId;
    if (!customerId) {
      throw new Error('Start signing in again: no pending credential rotation was found.');
    }
    sessionOperationActive = true;
    set({ isLoading: true, error: null });
    try {
      const response = await ApiClient.post<{
        accessToken?: string;
        sessionId?: string;
        expiresAt?: string;
        customerId?: string;
        idleTimeoutMinutes?: number | null;
      }>('/customers/credentials/rotate', { customerId, currentPassword, newPassword });
      if (!response.accessToken || !response.customerId) {
        throw new Error('Authentication response was missing required session data');
      }
      await useAuthStore.getState().acceptSession({
        accessToken: response.accessToken,
        sessionId: response.sessionId ?? '',
        expiresAt: response.expiresAt ?? new Date(Date.now() + 3600 * 1000).toISOString(),
        customerId: response.customerId,
        audience: ORDINARY_CUSTOMER_AUDIENCE,
        ...(response.idleTimeoutMinutes ? { idleTimeoutMinutes: response.idleTimeoutMinutes } : {}),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Credential rotation failed';
      set({ isLoading: false, rotationRequired: true, error: message });
      throw err;
    } finally {
      sessionOperationActive = false;
    }
  },

  clearRotation: () => set({ rotationRequired: false, rotationCustomerId: null, error: null }),

  logout: async () => {
    sessionOperationActive = true;
    set({ isLoading: true });
    try {
      const session = useAuthStore.getState().session;
      if (session) {
        // ARENA 22: retire this device's push destination while the session that registered it
        // is still valid. Done before the session token is cleared, so the revocation carries
        // the outgoing customer's own authority; it is best-effort and never blocks logout.
        try {
          await pushNotifications.beforeCustomerSignOut(session.customerId);
        } catch {
          // A stale destination is still revoked server-side on the next registration by a
          // different customer (ACCOUNT_SWITCH), so logout must never fail on push cleanup.
        }
        try {
          // Bearer token is attached automatically by ApiClient from SecureStorage;
          // never send the raw access token in a request body.
          await ApiClient.post('/customers/sessions/logout');
        } catch {
          // Best-effort server-side revocation; local session is cleared regardless.
        }
      }
    } finally {
      await SecureStorage.removeDurable('auth_session_token');
      await SecureStorage.removeDurable('auth_customer_id');
      await SecureStorage.removeDurable('auth_session_data');
      // V1-MOBILE-REAL-WORLD-VALIDATION-01: logout deliberately does NOT clear this customer's
      // pending Wallet-to-Wallet transfer intent. A pending intent only ever exists because the
      // last attempt ended AMBIGUOUSLY (every definitive outcome — success or a 4xx rejection —
      // already clears it immediately in SendMoneyScreen). Discarding it on logout previously
      // meant: ambiguous transfer failure -> customer logs out -> logs back in as the SAME
      // customer -> re-submits the SAME transfer -> a brand-new Idempotency-Key is minted
      // because the old one was wiped -> if the original ambiguous request had actually already
      // committed server-side, this creates a SECOND, duplicate debit/credit. The storage key
      // is already scoped by `customerId` (`pending_wallet_transfer_intent:<customerId>`, see
      // storageKeyFor() in pending-transfer.ts), so a DIFFERENT customer signing into this
      // device can never read or collide with this record regardless of whether logout clears
      // it — clearing on logout was removing real retry-safety for no actual isolation benefit.
      // The 24-hour staleness window (MAX_PENDING_AGE_MS) still bounds how long an unresolved
      // intent can ever be resumed, logout or not. See
      // docs/V1/V1-MOBILE-REAL-WORLD-VALIDATION-01.md Part 16.
      set({
        isAuthenticated: false,
        isLoading: false,
        session: null,
        customerId: null,
        error: null,
        sessionEnded: false,
      });
      sessionOperationActive = false;
    }
  },

  restoreSession: async () => {
    set({ isLoading: true });
    try {
      const token = await SecureStorage.getDurable('auth_session_token');
      const customerId = await SecureStorage.getDurable('auth_customer_id');
      const sessionDataStr = await SecureStorage.getDurable('auth_session_data');

      if (token && customerId && sessionDataStr) {
        const sessionData = JSON.parse(sessionDataStr) as UserSession;

        // Verify expiration, identity consistency, and ordinary customer-api audience.
        const expiresAt = new Date(sessionData.expiresAt);
        if (
          sessionData.audience === ORDINARY_CUSTOMER_AUDIENCE &&
          sessionData.accessToken === token &&
          sessionData.customerId === customerId &&
          Number.isFinite(expiresAt.getTime()) &&
          expiresAt.getTime() > Date.now()
        ) {
          set({
            isAuthenticated: true,
            session: sessionData,
            customerId: sessionData.customerId,
          });
        } else {
          // Token expired or invalid scope/state
          await SecureStorage.removeDurable('auth_session_token');
          await SecureStorage.removeDurable('auth_customer_id');
          await SecureStorage.removeDurable('auth_session_data');
        }
      }
    } catch (err) {
      console.warn('Failed to restore session from storage:', err);
    } finally {
      set({ isLoading: false, isHydrating: false });
    }
  },

  clearError: () => set({ error: null, sessionEnded: false }),
}));

if (typeof onCustomerSessionExpired === 'function') {
  onCustomerSessionExpired(() => {
    // ARENA 22: an expired session must not leave a live push destination behind on this
    // handset. The local markers are dropped immediately; the server-side row is retired by the
    // next registration (ACCOUNT_SWITCH) or by the session-hygiene sweep. No token is read here.
    void pushNotifications.beforeCustomerSignOut(null).catch(() => undefined);
    useAuthStore.setState({
      isAuthenticated: false,
      isLoading: false,
      session: null,
      customerId: null,
      error: 'Your session has expired. Please log in again.',
      // N39: the sign-in screen surfaces this as the "Please sign in again" state.
      sessionEnded: true,
    });
  });
}
