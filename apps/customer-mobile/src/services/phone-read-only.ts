/**
 * Phone read-only preview mode (`EXPO_PUBLIC_PHONE_READ_ONLY=1`).
 *
 * The EAS `preview` profile (eas.json) sets this flag together with the
 * push-disabled flags, and app.config.js refuses to resolve a preview build
 * without it ("EAS preview requires push-disabled and read-only runtime
 * configuration"). Until now nothing in `src/` consumed the flag at runtime,
 * so a preview APK installed on a phone could still issue financial writes
 * against whatever API origin it was built with. This module is the runtime
 * consumer; `src/services/api-client.ts` enforces it at the single network
 * choke point (every screen and service reaches the API through ApiClient).
 *
 * Intended restriction, fail-closed: in read-only mode the app may look, but
 * it may not change anything.
 *
 * Allowed:
 *   - Every GET (dashboard, wallets, history, limits, notifications, ...).
 *   - Session establishment/teardown, without which nothing could be read:
 *     POST /customers/sessions (login), POST /customers/sessions/logout and
 *     POST /customers/registration-sessions/onboarding-logout.
 *   - The POST endpoints that are documented reads despite their verb:
 *     POST /customers/registration-sessions/onboarding-state (see
 *     mobile-onboarding-state.ts: "Authoritative onboarding-state read") and
 *     the KYC workflow `status`/`availability` projections (see
 *     customer-kyc-verification.ts), for both the authenticated and the
 *     onboarding roots.
 *
 * Blocked (never reaches the network): every other POST/PATCH/PUT/DELETE,
 * including money movement (transfers, transfer quotes and confirmation,
 * bank withdrawals, deposits, withdrawals), beneficiaries, support ticket
 * creation/replies, preferences, transaction PIN create/change, account
 * activation, virtual-account provisioning, registration and credential
 * mutations (start/otp/claim/credentials, credential recovery, temporary
 * credential rotation), KYC consent/withdraw/verify, account enquiry, and
 * push-token registration/revocation (push is separately disabled in the
 * preview profile; this is defence in depth if the flag is ever set alone).
 *
 * With the flag unset or set to anything other than '1' this module is inert
 * and normal builds are unaffected. `EXPO_PUBLIC_*` values are inlined by
 * Expo/Metro at build time, so the mode is fixed per build, exactly like
 * `EXPO_PUBLIC_PUSH_DISABLED`.
 */

export const PHONE_READ_ONLY_MESSAGE = 'This action is currently unavailable for your account.';

export class PhoneReadOnlyError extends Error {
  readonly code = 'PHONE_READ_ONLY';

  constructor() {
    super(PHONE_READ_ONLY_MESSAGE);
    this.name = 'PhoneReadOnlyError';
  }
}

export function isPhoneReadOnly(): boolean {
  return process.env.EXPO_PUBLIC_PHONE_READ_ONLY === '1';
}

/**
 * POST endpoints that remain available in read-only mode: session
 * establishment/teardown plus the documented read projections listed above.
 * Paths are stored normalised (no leading slash, no `api/v1` prefix, no
 * query string) and matched exactly — never by prefix, so a future
 * `/customers/sessions/<something>` mutation cannot slip through.
 */
const READ_ONLY_ALLOWED_POST_PATHS: ReadonlySet<string> = new Set([
  ...(process.env.EXPO_PUBLIC_PHONE_OTP_TEST === '1'
    ? [
        'customers/registration-sessions/start',
        'customers/registration-sessions/otp',
        'customers/registration-sessions/otp/verify',
      ]
    : []),
  'customers/sessions',
  ...(process.env.EXPO_PUBLIC_PHONE_REGISTRATION_TEST === '1'
    ? ['customers/registration-sessions/status', 'customers/registration-sessions/test-complete']
    : []),
  'customers/sessions/logout',
  'customers/registration-sessions/onboarding-logout',
  'customers/registration-sessions/onboarding-state',
  'customers/me/kyc/status',
  'customers/me/kyc/availability',
  'customers/registration-sessions/customer-kyc/status',
  'customers/registration-sessions/customer-kyc/availability',
]);

function normalizeEndpointPath(endpoint: string): string {
  return endpoint
    .split(/[?#]/)[0]
    .replace(/^\/+/, '')
    .replace(/^api\/v1\/+/i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

export function isPhoneReadOnlyAllowed(method: string, endpoint: string): boolean {
  if (!isPhoneReadOnly()) return true;
  const verb = method.toUpperCase();
  if (verb === 'GET') return true;
  if (verb !== 'POST') return false;
  return READ_ONLY_ALLOWED_POST_PATHS.has(normalizeEndpointPath(endpoint));
}

/** Throws PhoneReadOnlyError before any network activity when blocked. */
export function assertPhoneReadOnlyAllows(method: string, endpoint: string): void {
  if (!isPhoneReadOnlyAllowed(method, endpoint)) {
    throw new PhoneReadOnlyError();
  }
}
