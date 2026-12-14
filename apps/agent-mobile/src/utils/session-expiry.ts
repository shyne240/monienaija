import { ApiError, isBearerSessionExpired401Message } from '../services/api-client';

/**
 * ARENA 3 — A088 (session-expired recovery) decision record.
 *
 * Expiry is its own THIRD outcome class, distinct from both:
 *  - DEFINITIVE rejection (a 4xx the server affirmatively decided — nothing was
 *    committed; the pending record may be retired), and
 *  - AMBIGUOUS outcome (network error / 5xx — the request may have reached and
 *    been processed; the pending record and its Idempotency-Key must survive).
 *
 * A bearer-expiry 401 is neither: the request was refused at the door, so no
 * financial effect was produced, but the interrupted attempt's Idempotency-Key
 * is exactly what the Agent needs in order to CHECK (not re-submit) the
 * interrupted operation after signing back in. Retiring the record here would
 * destroy the only handle the recovery flow has on the original operation, so
 * session expiry must never clear pending state — only a definitive server
 * answer or a successful recovery may.
 *
 * This classifier is the single source of truth for "was this a session
 * expiry?" — a wrong-PIN 401 (Cash→Wallet / Wallet→Cash answer 401 for PIN
 * failures, NOT expiry) must never be mistaken for it. The message predicate is
 * `isBearerSessionExpired401Message` in services/api-client.ts, which matches
 * only the server's known bearer-session-expiry phrasings.
 */
export function isSessionExpiryError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 401 &&
    isBearerSessionExpired401Message(error.message)
  );
}

/** True when a store error string is the session-expiry notice (login banner gate). */
export function isSessionExpiryNotice(message: string | null | undefined): boolean {
  if (!message) return false;
  return /session has expired|log in again/i.test(message);
}
