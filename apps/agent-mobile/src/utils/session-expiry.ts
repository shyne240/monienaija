import { isBearerSessionExpired401Message } from '../services/api-client';
import { saveExpiryRecovery } from '../services/expiry-recovery';
import type { AgentOperationType } from '../services/pending-operation';

/**
 * A088 — session expiry, distinguished from every other 401.
 *
 * A 401 in the Agent App is overloaded. Cash→Wallet and Wallet→Cash return 401 for a wrong or
 * locked transaction PIN, and those endpoints deliberately opt out of automatic session purge for
 * exactly that reason. Only the bearer-session messages mean the session itself lapsed, and
 * `isBearerSessionExpired401Message` is the single place that classification already lives.
 *
 * Why this needs its own predicate rather than reusing `isAmbiguousOperationOutcome`:
 *
 *  - Ambiguity asks "might this have committed?". Expiry answers "no — an expired session cannot
 *    authorize anything", so it is NOT ambiguous and must not be treated as an uncertain outcome.
 *  - But it is also NOT a definitive business rejection, and that is the trap. The financial
 *    confirm screens treat "not ambiguous" as "safe to retire the pending record". Doing that on
 *    expiry destroys the original idempotency key and the locked parameters, so an Agent who signs
 *    back in and retries would submit a fresh key for work that may already have committed.
 *
 * Expiry is therefore a third state: submission blocked, recovery state preserved, reauthentication
 * required, reconciliation still owed before any retry.
 *
 * WHERE THE AGENT ACTUALLY SEES THIS
 * A bearer-expired 401 is purged inside ApiClient before a screen's onError runs, so the operator
 * is returned to Sign In rather than shown an in-screen banner. That is why no expiry banner exists
 * on the confirm screens: it would be unreachable. The explanation lives on LoginScreen
 * (`login-expiry-recovery`), and the preserved record is what makes the post-login retry reconcile
 * instead of forking a new idempotency key.
 */
export function isSessionExpiryError(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== 'ApiError') return false;
  const status = (error as Error & { status?: number }).status;
  return status === 401 && isBearerSessionExpired401Message(error.message);
}

/**
 * True when a failed financial submission must leave the pending-operation record (and therefore
 * the original idempotency key) on disk.
 *
 * Both cases preserve it, for different reasons: an ambiguous outcome may have committed, and an
 * expired session has not been evaluated at all. Only a definitive business rejection is safe to
 * retire.
 */
export function mustPreservePendingOperation(error: unknown, isAmbiguous: (e: unknown) => boolean) {
  return isSessionExpiryError(error) || isAmbiguous(error);
}

/**
 * A088 — on session expiry, record which operation was interrupted so that after reauthentication
 * the Agent can be offered a reconciliation instead of silently losing the thread.
 *
 * Separate from `mustPreservePendingOperation` on purpose. That predicate answers "must the
 * Idempotency-Key survive?". This one answers "may we later offer recovery?" — and they are not the
 * same question. An ambiguous network failure also preserves the key, but the Agent is still signed
 * in and the screen can reconcile in place, so no post-login offer is needed (and none would be
 * reachable). Only an expiry destroys the session, and only an expiry therefore needs a record that
 * survives the purge.
 *
 * Non-throwing by design: this runs inside a mutation's `onError`, where the Agent has already been
 * returned to Sign In. Failing to write a navigation hint must never mask the original error or
 * change the financial outcome. The pending-operation record — the thing that actually matters — was
 * already written before submission.
 */
export async function recordSessionExpiryRecovery(
  error: unknown,
  agentId: string | null | undefined,
  operationType: AgentOperationType,
): Promise<void> {
  if (!isSessionExpiryError(error) || !agentId) return;
  try {
    await saveExpiryRecovery(agentId, operationType);
  } catch {
    // A missing recovery hint degrades to the generic notice on the Login screen, which is a worse
    // experience but not an unsafe one.
  }
}
