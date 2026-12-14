import type { AgentOperationType } from './pending-operation';

/**
 * A088 — the allowlist of places an interrupted operation may be resumed.
 *
 * WHY AN ALLOWLIST AND NOT A ROUTE PARAMETER
 * The obvious implementation of "return the Agent to where they were" is to persist a route name
 * alongside the pending operation and navigate back to it after reauthentication. That is an open
 * redirect with extra steps: whatever writes the persisted record decides where a freshly
 * authenticated session lands, and a corrupted or hand-edited value would steer an authenticated
 * Agent into an arbitrary screen — including a confirm screen pre-populated for a different
 * operation.
 *
 * So the persisted record carries only an `operationType`, and this module is the single
 * translation from that closed union to a navigation target. A value that is not one of the known
 * operation types resolves to `null`, and `null` means "no recovery destination" — the caller falls
 * back to Home rather than guessing.
 *
 * The second reason is contractual. Only some operations have a server endpoint that can answer
 * "did my interrupted attempt commit?". A destination is listed as `recoverable` only where such an
 * endpoint exists AND is Agent-session-scoped on the server. Where none exists we still send the
 * Agent somewhere useful, but that destination tells the truth: it cannot reconcile for them.
 */

/** A navigation target this app owns. Never a value read from storage. */
export type RecoveryTarget = 'WalletToCashConfirm' | 'CashToCashConfirm' | 'CashToCashClaimConfirm';

export interface RecoveryDestination {
  target: RecoveryTarget | null;
  /** True when the server exposes a reconciliation endpoint for this operation type. */
  recoverable: boolean;
  /**
   * Why recovery is not possible, for the honest status copy. `null` when it is possible.
   * Deliberately phrased as a missing capability, not as a failure.
   */
  blockedReason: string | null;
}

/**
 * CASH_IN (Cash→Wallet) is deliberately NOT recoverable.
 *
 * `POST /api/v1/agents/cash-in` accepts an Idempotency-Key, but there is no
 * `GET`/`POST` endpoint that returns the status of a cash-in by that key — no `cash-in/recover`,
 * no `replacement-status`. Cash-Out has `cash-out/recover` and Cash-to-Cash has
 * `recover-funding`; cash-in has neither.
 *
 * Without one, the client cannot answer "did the interrupted cash-in commit?". Minting a new key to
 * find out would be exactly the fork this whole mechanism exists to prevent, and retrying with the
 * same key would re-submit a money movement. So the only honest outcome is to preserve the record,
 * tell the Agent it is outstanding, and refuse to guess. See A088-RECOVERY.md for the exact
 * contract that would close this.
 */
const DESTS: Record<AgentOperationType, RecoveryDestination> = {
  CASH_IN: {
    target: null,
    recoverable: false,
    blockedReason:
      'Cash-in has no status check yet, so this app cannot confirm whether your last attempt went through.',
  },
  CASH_OUT: {
    target: 'WalletToCashConfirm',
    recoverable: true,
    blockedReason: null,
  },
  CASH_TO_CASH_SEND: {
    target: 'CashToCashConfirm',
    recoverable: true,
    blockedReason: null,
  },
};

/**
 * Resolves a persisted operation type to a navigation target.
 *
 * Accepts `unknown` on purpose: the caller is reading it back from durable storage, where anything
 * could be. An unrecognised value must never fall through to a target.
 */
export function resolveRecoveryDestination(operationType: unknown): RecoveryDestination {
  if (typeof operationType !== 'string') {
    return { target: null, recoverable: false, blockedReason: null };
  }
  return Object.prototype.hasOwnProperty.call(DESTS, operationType)
    ? DESTS[operationType as AgentOperationType]
    : { target: null, recoverable: false, blockedReason: null };
}

/** True when this operation type is one the allowlist understands at all. */
export function isKnownOperationType(value: unknown): value is AgentOperationType {
  return (
    typeof value === 'string' && Object.prototype.hasOwnProperty.call(DESTS, value)
  );
}
