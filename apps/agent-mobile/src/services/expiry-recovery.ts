import { SecureStorage } from './secure-storage';
import { isKnownOperationType, type RecoveryDestination, resolveRecoveryDestination } from './recovery-destination';
import type { AgentOperationType } from './pending-operation';

/**
 * A088 — the record that survives a session purge and allows a safe recovery AFTER reauthentication.
 *
 * WHY THIS IS SEPARATE FROM `pending-operation.ts`
 * `pending-operation.ts` holds the secret-free business record of an in-flight operation: the
 * Idempotency-Key plus the locked parameters. It is written *before* submission and is scoped by
 * (agentId, operationType). It deliberately survives an expiry, which is why the original key is
 * still there when the Agent signs back in.
 *
 * This module holds the much smaller fact that a *session expired while an operation was open*, plus
 * the closed-set operation type needed to pick a destination. It exists so the Login screen can say
 * something true and specific ("you were signing a cash-out") instead of the generic notice, and so
 * that the post-login step knows a reconciliation is owed.
 *
 * WHAT IS NEVER STORED HERE
 * No bearer token, no access token, no session id, no PIN, no OTP, no transfer code. The whole point
 * of an expiry is that the credential is dead; keeping a copy so the app could "helpfully" retry
 * would retain a credential the server has already revoked, and would let a screen act without a
 * live session. `expiredSessionRecovery` contains exactly four scalar strings and nothing else —
 * see the assertion in `saveExpiryRecovery`.
 */

const STORAGE_KEY_PREFIX = 'agent_expiry_recovery';

/**
 * Keyed by Agent so one Agent's interrupted operation can never be offered to another. Note this is
 * the Agent the *expired* session belonged to: it is read back only to be compared against the
 * freshly authenticated Agent, never trusted on its own.
 */
function storageKeyFor(agentId: string): string {
  // Expo SecureStore rejects colons, so this key uses dots only.
  return `${STORAGE_KEY_PREFIX}.${agentId}`;
}

export interface ExpiredSessionRecovery {
  /** The Agent whose session expired — the only Agent allowed to resume this. */
  agentId: string;
  /**
   * Closed set: which operation was open. Never a route name, never a screen, never a URL.
   * See `recovery-destination.ts` for the allowlist that turns this into a destination.
   */
  operationType: AgentOperationType;
  /** When the expiry was observed, so stale recovery offers can be discarded. */
  expiredAt: string;
  /** Schema marker. Bumped if the shape ever changes. */
  v: 1;
}

/** The only fields this record may ever contain. Used to fail closed on anything extra. */
const ALLOWED_FIELDS = ['agentId', 'operationType', 'expiredAt', 'v'] as const;

function isExpiredSessionRecovery(value: unknown): value is ExpiredSessionRecovery {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  // Fail closed on unknown fields rather than ignoring them: an unexpected field is a sign the
  // record came from somewhere other than this module, or that it was tampered with.
  const keys = Object.keys(v);
  if (keys.length !== ALLOWED_FIELDS.length) return false;
  if (!keys.every((k) => (ALLOWED_FIELDS as readonly string[]).includes(k))) return false;
  return (
    typeof v.agentId === 'string' &&
    v.agentId.length > 0 &&
    isKnownOperationType(v.operationType) &&
    typeof v.expiredAt === 'string' &&
    Number.isFinite(new Date(v.expiredAt).getTime()) &&
    v.v === 1
  );
}

/**
 * Records that a session expired while an operation was open.
 *
 * Called from the expiry path, which has already decided the operation must be preserved. This is
 * additive: it never clears the pending-operation record, because that record holds the original
 * Idempotency-Key that makes reconciliation possible at all.
 */
export async function saveExpiryRecovery(
  agentId: string,
  operationType: AgentOperationType,
): Promise<void> {
  if (!agentId) throw new Error('Cannot record an expiry without an Agent identity');
  const record: ExpiredSessionRecovery = {
    agentId,
    operationType,
    expiredAt: new Date().toISOString(),
    v: 1,
  };
  // Defense in depth: the object literal above is the only constructor, but assert the shape before
  // it reaches storage so a future edit that adds a field (a token, say) fails here instead of
  // shipping.
  if (!isExpiredSessionRecovery(record)) {
    throw new Error('Refusing to persist an expiry record of unexpected shape');
  }
  await SecureStorage.setDurable(storageKeyFor(agentId), JSON.stringify(record));
}

/**
 * Reads the expiry record for a given Agent.
 *
 * Returns `null` when there is none, when it belongs to a different Agent, or when it is
 * malformed. A malformed record is treated as absent rather than thrown, because this runs during
 * sign-in and a corrupt recovery hint must never be able to block an Agent from authenticating.
 * (Contrast `pending-operation.ts`, which DOES throw for cash-out: there a corrupt record means the
 * original key may be lost, which is a financial safety issue worth surfacing. Here it is only a
 * navigation hint.)
 */
export async function loadExpiryRecovery(agentId: string): Promise<ExpiredSessionRecovery | null> {
  if (!agentId) return null;
  let raw: string | null;
  try {
    raw = await SecureStorage.getDurable(storageKeyFor(agentId));
  } catch {
    // Durable storage unavailable (e.g. the web target). Absence is the honest answer: we cannot
    // offer recovery we cannot verify.
    return null;
  }
  if (!raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isExpiredSessionRecovery(parsed)) return null;
  // The storage key already encodes the Agent, but a record whose own field disagrees with the key
  // it was read from must never be trusted. Same defense-in-depth rule as pending-operation.ts.
  if (parsed.agentId !== agentId) return null;
  return parsed;
}

/** Clears the recovery hint. Called once the Agent has been given the reconciliation, or on logout. */
export async function clearExpiryRecovery(agentId: string): Promise<void> {
  if (!agentId) return;
  await SecureStorage.removeDurable(storageKeyFor(agentId));
}

/**
 * The post-authentication gate.
 *
 * Given the Agent who just signed in, returns the recovery offer ONLY if the persisted record
 * belongs to that same Agent. A different Agent signing in on the same installation gets `null` and
 * therefore sees nothing of the previous Agent's operation — it is not merely hidden, it is never
 * loaded into a variable the UI can render.
 *
 * This is the identity boundary the A088 decision requires, expressed as one function so there is a
 * single place to audit it.
 */
export async function claimExpiryRecoveryFor(
  authenticatedAgentId: string,
): Promise<{ record: ExpiredSessionRecovery; destination: RecoveryDestination } | null> {
  const record = await loadExpiryRecovery(authenticatedAgentId);
  if (!record) return null;
  // Re-assert the boundary even though loadExpiryRecovery already filtered on it. Cheap, and it
  // means a future refactor of the loader cannot silently widen access.
  if (record.agentId !== authenticatedAgentId) return null;
  return { record, destination: resolveRecoveryDestination(record.operationType) };
}
