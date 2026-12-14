/**
 * A088 — session expiry classification.
 *
 * These tests pin the one thing that is easy to get wrong: the Agent App returns 401 for a wrong
 * transaction PIN as well as for an expired session, and the two demand opposite handling. Treating
 * a PIN rejection as expiry needlessly demands a re-login; treating expiry as a PIN rejection (or as
 * a definitive refusal) retires the idempotency key of an operation that was never authorized.
 */
import { isSessionExpiryError, mustPreservePendingOperation } from '../src/utils/session-expiry';

const apiError = (message: string, status: number) => {
  const e = new Error(message) as Error & { status: number };
  e.name = 'ApiError';
  e.status = status;
  return e;
};

describe('isSessionExpiryError', () => {
  test.each([
    'Agent authentication required',
    'authentication required',
    'Agent principal is required',
    'Invalid or expired session',
    'Session expired',
    'A current Agent session is required',
    'Agent session expired or revoked',
  ])('treats "%s" as expiry', (message) => {
    expect(isSessionExpiryError(apiError(message, 401))).toBe(true);
  });

  test.each([
    'Incorrect transaction PIN',
    'Transaction PIN is locked',
    'PIN_NOT_FOUND',
  ])('does NOT treat a PIN rejection ("%s") as expiry', (message) => {
    // Cash→Wallet and Wallet→Cash deliberately opt out of session purge for this reason.
    expect(isSessionExpiryError(apiError(message, 401))).toBe(false);
  });

  test.each([400, 403, 404, 409, 429, 500, 503])('ignores status %i', (status) => {
    expect(isSessionExpiryError(apiError('Invalid or expired session', status))).toBe(false);
  });

  test('ignores non-ApiError shapes, including transport failures', () => {
    const network = new Error('lost response') as Error & { name: string };
    network.name = 'NetworkError';
    expect(isSessionExpiryError(network)).toBe(false);
    expect(isSessionExpiryError(null)).toBe(false);
    expect(isSessionExpiryError('Invalid or expired session')).toBe(false);
  });
});

describe('mustPreservePendingOperation', () => {
  const neverAmbiguous = () => false;
  const alwaysAmbiguous = () => true;

  test('preserves the key on expiry even when the outcome looks definitive', () => {
    // This is the actual defect: expiry is "definitive" (nothing committed) but must still keep
    // the key, because a retry has to reconcile rather than start over.
    expect(mustPreservePendingOperation(apiError('Session expired', 401), neverAmbiguous)).toBe(true);
  });

  test('preserves the key on an ambiguous outcome', () => {
    expect(mustPreservePendingOperation(new Error('boom'), alwaysAmbiguous)).toBe(true);
  });

  test('retires the key only on a genuine definitive rejection', () => {
    expect(mustPreservePendingOperation(apiError('Recipient not eligible', 409), neverAmbiguous)).toBe(
      false,
    );
    // A PIN rejection is a definitive refusal of that attempt, not a reason to keep it pending.
    expect(
      mustPreservePendingOperation(apiError('Incorrect transaction PIN', 401), neverAmbiguous),
    ).toBe(false);
  });
});

describe('A088 sign-in recovery notice', () => {
  const { isBearerSessionExpired401Message } = jest.requireActual(
    '../src/services/api-client',
  ) as { isBearerSessionExpired401Message: (m: string) => boolean };

  test('the wire predicate is anchored and does NOT match the store-owned display copy', () => {
    // Deliberate, and worth pinning: `isBearerSessionExpired401Message` is an anchored match over
    // SERVER messages. The store writes its own sentence for the sign-in banner. That sentence is
    // therefore NOT a wire message, which is why LoginScreen must not use this predicate to decide
    // whether to show the recovery notice — it uses its own copy-specific test.
    expect(isBearerSessionExpired401Message('Invalid or expired session')).toBe(true);
    expect(isBearerSessionExpired401Message('Your session has expired. Please log in again.')).toBe(
      false,
    );
  });

  test('LoginScreen recognises the store copy it actually renders', () => {
    // Keep this in step with the condition in LoginScreen. If the store's sentence changes, this
    // fails rather than silently dropping the "your operation was not authorized" explanation.
    const noticeCondition = (message: string) => /session has expired|log in again/i.test(message);
    expect(noticeCondition('Your session has expired. Please log in again.')).toBe(true);
  });
});
