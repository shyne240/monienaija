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
 * Additionally, only when `EXPO_PUBLIC_PHONE_JOURNEYS_TEST=1` (the isolated PC test build), the
 * customer journeys in `CUSTOMER_JOURNEYS` below: quoted wallet transfers, simulated bank
 * transfers, recipients, support, PIN and passcode change, preferences and recovery. The server
 * keeps its own copy of the list and refuses anything else, so the flag alone changes nothing.
 *
 * Blocked (never reaches the network): every other POST/PATCH/PUT/DELETE, including account
 * activation, virtual-account provisioning, deposits, identity verification and consent, tier
 * changes, and push-token registration/revocation (push is separately disabled in the preview
 * profile; this is defence in depth if the flag is ever set alone).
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

const UUID = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';

/** Matched exactly after normalisation, never by prefix. Mirrors the test server's own list. */
const CUSTOMER_JOURNEYS: ReadonlyArray<readonly [method: string, path: RegExp]> = (
  [
    ['POST', 'me/transfer-quotes'],
    ['POST', 'me/transfer-quotes/:id/confirm'],
    ['POST', 'me/banking/account-enquiry'],
    ['POST', 'me/banking/beneficiaries/bank-accounts'],
    ['PATCH', 'me/banking/beneficiaries/:id'],
    ['POST', 'me/withdrawal-commitments'],
    ['POST', 'me/beneficiaries'],
    ['PATCH', 'me/beneficiaries/:id'],
    ['POST', 'me/support/tickets'],
    ['POST', 'me/support/tickets/:id/messages'],
    ['POST', 'me/transaction-pin/change'],
    ['POST', 'me/password'],
    ['PATCH', 'me/profile'],
    ['POST', 'me/block'],
    ['POST', 'me/scheduled-transfers'],
    ['POST', 'me/scheduled-transfers/:id/cancel'],
    ['POST', 'me/sessions/revoke-others'],
    ['PATCH', ':id/preferences'],
    ['POST', 'credential-recovery/challenges'],
    ['POST', 'credential-recovery/challenges/verify'],
    ['POST', 'credential-recovery/complete'],
  ] as const
).map(([method, path]) => [method, new RegExp(`^customers/${path.replace(/:id/g, UUID)}$`)]);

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
  const path = normalizeEndpointPath(endpoint);
  if (
    process.env.EXPO_PUBLIC_PHONE_JOURNEYS_TEST === '1' &&
    CUSTOMER_JOURNEYS.some(
      ([journeyMethod, pattern]) => journeyMethod === verb && pattern.test(path),
    )
  )
    return true;
  if (verb !== 'POST') return false;
  return READ_ONLY_ALLOWED_POST_PATHS.has(path);
}

/** Throws PhoneReadOnlyError before any network activity when blocked. */
export function assertPhoneReadOnlyAllows(method: string, endpoint: string): void {
  if (!isPhoneReadOnlyAllowed(method, endpoint)) {
    throw new PhoneReadOnlyError();
  }
}
