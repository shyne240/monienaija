import { SecureStorage } from './secure-storage';

/**
 * V1-AGENT-MOBILE-IDEMPOTENCY-PERSISTENCE-01.
 *
 * Durable, Agent-scoped record of an in-flight financial operation's Idempotency-Key, so
 * that killing the app process between "request sent" and "response received" never forces
 * the Agent to mint a brand-new key for what they still believe is the same attempt.
 *
 * Separate keys isolate Cash-In, Cash-Out, and Cash-to-Cash funding. Cash-to-Cash
 * locator claims have a separate pending record below. No credential is stored here.
 *
 * Design notes (deliberately NOT a copy of customer-mobile's pending-transfer.ts):
 *  - Customer Mobile has exactly one flow/shape (Wallet→Wallet) so one storage key suffices.
 *    Agent Mobile has three distinct operation shapes and must not let one flow's pending
 *    state collide with, or be read by, another — hence `operationType` is part of the
 *    storage key, not merely a field inside the record.
 *  - Per V1-AGENT-MOBILE-IDEMPOTENCY-PERSISTENCE-AUDIT-01 Part 6: the Idempotency-Key itself
 *    — not amount/recipient/phone/narration — is the identity of the pending operation. The
 *    `params` captured alongside it are used only as a defense-in-depth sanity check (do the
 *    details the Agent is re-entering actually look like the same attempt?), never as the
 *    sole basis for deciding whether to resume a key.
 *  - Reuses the existing SecureStorage abstraction already used for Agent session data — no
 *    new storage mechanism, no new identity system.
 */

export type AgentOperationType = 'CASH_IN' | 'CASH_OUT' | 'CASH_TO_CASH_SEND';

const STORAGE_KEY_PREFIX = 'pending_agent_operation';

// Namespaced by agentId AND operationType: Agent A's Cash-In attempt can never collide with
// Agent B's, and an Agent's own Cash-In attempt can never collide with their own Cash-Out or
// Cash→Cash-send attempt (even if, implausibly, more than one were ever mid-flight at once).
function storageKeyFor(agentId: string, operationType: AgentOperationType): string {
  // Expo SecureStore rejects colons; financial recovery keys must be native-compatible.
  return operationType === 'CASH_OUT' || operationType === 'CASH_TO_CASH_SEND'
    ? `${STORAGE_KEY_PREFIX}.${agentId}.${operationType}`
    : `${STORAGE_KEY_PREFIX}:${agentId}:${operationType}`;
}

// Cash-In retains its legacy timeout; Cash-Out and Cash-to-Cash funding never expire locally.
const MAX_PENDING_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface AgentOperationParams {
  /** The single other party identifier for this operation (recipient/customer/beneficiary). */
  counterpartyId: string;
  amountMinor: string;
  currency: string;
}

export interface PendingAgentOperation extends AgentOperationParams {
  agentId: string;
  operationType: AgentOperationType;
  idempotencyKey: string;
  createdAt: string;
  /** Durable locator for an in-flight atomic replacement, never an OTP. */
  replacement?: {
    idempotencyKey: string;
    amountMinor: string;
    currency: string;
    counterpartyId: string;
  };
}

function isPendingAgentOperation(value: unknown): value is PendingAgentOperation {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.agentId === 'string' &&
    typeof v.operationType === 'string' &&
    typeof v.idempotencyKey === 'string' &&
    typeof v.counterpartyId === 'string' &&
    typeof v.amountMinor === 'string' &&
    typeof v.currency === 'string' &&
    typeof v.createdAt === 'string' &&
    (v.replacement === undefined ||
      (typeof v.replacement === 'object' &&
        v.replacement !== null &&
        typeof (v.replacement as Record<string, unknown>).idempotencyKey === 'string' &&
        typeof (v.replacement as Record<string, unknown>).amountMinor === 'string' &&
        typeof (v.replacement as Record<string, unknown>).currency === 'string' &&
        typeof (v.replacement as Record<string, unknown>).counterpartyId === 'string'))
  );
}

/**
 * Loads the persisted pending operation, but ONLY if it belongs to the given Agent and
 * operation type. Cash-Out and Cash-to-Cash funding fail closed if the record is invalid
 * or unreadable and never discard it due to elapsed time. Cash-In retains its legacy timeout.
 */
export async function loadPendingAgentOperation(
  agentId: string,
  operationType: AgentOperationType,
): Promise<PendingAgentOperation | null> {
  const key = storageKeyFor(agentId, operationType);
  const raw =
    operationType !== 'CASH_IN'
      ? await SecureStorage.getDurable(key)
      : await SecureStorage.get(key);
  if (!raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    if (operationType !== 'CASH_IN') throw new Error('Financial pending state is unreadable');
    return null;
  }

  // Defense in depth: the storage key already encodes agentId+operationType, but a stored
  // value whose own fields disagree with the key it was read from must never be trusted.
  if (
    !isPendingAgentOperation(parsed) ||
    parsed.agentId !== agentId ||
    parsed.operationType !== operationType
  ) {
    if (operationType !== 'CASH_IN') throw new Error('Financial pending state is invalid');
    return null;
  }

  const ageMs = Date.now() - new Date(parsed.createdAt).getTime();
  if (
    operationType === 'CASH_IN' &&
    (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > MAX_PENDING_AGE_MS)
  ) {
    await clearPendingAgentOperation(agentId, operationType);
    return null;
  }

  return parsed;
}

/**
 * True only if every re-entered business field matches exactly — i.e. this really does look
 * like the same logical operation the Agent is resuming, not a different one that happens to
 * land on the same screen. This is a safety NET on top of the Idempotency-Key identity, never
 * a replacement for it (per Part 6: never identify an operation solely by these fields).
 */
export function matchesPendingAgentOperation(
  intent: PendingAgentOperation,
  candidate: AgentOperationParams,
): boolean {
  return (
    intent.counterpartyId === candidate.counterpartyId &&
    intent.amountMinor === candidate.amountMinor &&
    intent.currency === candidate.currency
  );
}

/** Persisted immediately before the request is sent, so an app kill right after send is still covered. */
export async function savePendingAgentOperation(intent: PendingAgentOperation): Promise<void> {
  const key = storageKeyFor(intent.agentId, intent.operationType);
  if (intent.operationType !== 'CASH_IN')
    await SecureStorage.setDurable(key, JSON.stringify(intent));
  else await SecureStorage.set(key, JSON.stringify(intent));
}

/** Called after a DEFINITIVE outcome (success or a definitive rejection). */
export async function clearPendingAgentOperation(
  agentId: string,
  operationType: AgentOperationType,
): Promise<void> {
  const key = storageKeyFor(agentId, operationType);
  if (operationType !== 'CASH_IN') await SecureStorage.removeDurable(key);
  else await SecureStorage.remove(key);
}

const ALL_OPERATION_TYPES: AgentOperationType[] = ['CASH_IN', 'CASH_OUT', 'CASH_TO_CASH_SEND'];

/**
 * ARENA 3 — A088: does THIS Agent have any interrupted operation on this device?
 *
 * Used once, at sign-in, to decide whether the app must land on the pending-operation
 * recovery check instead of Home ("sign in to check the interrupted operation").
 *
 * Fail-closed towards TRUE: a record that exists but cannot be read (invalid/unreadable
 * durable state) still counts as present — the recovery screen must surface it as an
 * honest unreadable-state boundary rather than silently proceeding as if nothing were
 * pending. Absence of every record is the only FALSE answer; nothing is ever discarded
 * by this check.
 */
export async function hasPendingAgentOperationFor(agentId: string): Promise<boolean> {
  for (const type of ALL_OPERATION_TYPES) {
    try {
      if (await loadPendingAgentOperation(agentId, type)) return true;
    } catch {
      return true; // present-but-unreadable still requires the recovery check
    }
  }
  try {
    if (await loadPendingCashToCashLocatorClaim(agentId)) return true;
  } catch {
    return true;
  }
  return false;
}

/**
 * ARENA 1 Six-Digit Redemption (`POST /api/v1/agents/cash-to-cash/claims/recover-by-number`)
 * requires the SAME claiming Agent session AND the ORIGINAL financial `idempotencyKey` alongside
 * `(senderPhone, transferNumber)`. Persisting ONLY those non-secret locator & idempotency fields
 * immediately before `claim-by-number` ensures an interrupted claim can recover its receipt or
 * safely retry with the identical `idempotencyKey` and locked `redemptionMethod` without ever
 * minting a fresh key for an ambiguous financial attempt.
 *
 * SECURITY: NEVER stores `transferCode`, `otp`, or `agentPin`.
 */
const LOCATOR_CLAIM_STORAGE_PREFIX = 'pending_c2c_locator_claim';

function locatorClaimStorageKeyFor(agentId: string): string {
  return `${LOCATOR_CLAIM_STORAGE_PREFIX}.${agentId}`;
}

export interface CashToCashLocatorClaimParams {
  senderPhone: string;
  transferNumber: string;
  beneficiaryPhone: string;
  customerId: string;
}

export interface PendingCashToCashLocatorClaim extends CashToCashLocatorClaimParams {
  agentId: string;
  redemptionMethod: 'CUSTOMER_WALLET' | 'AGENT_CASH';
  idempotencyKey: string;
  createdAt: string;
}

function isPendingCashToCashLocatorClaim(value: unknown): value is PendingCashToCashLocatorClaim {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.agentId === 'string' &&
    typeof v.senderPhone === 'string' &&
    typeof v.transferNumber === 'string' &&
    /^[0-9]{6}$/.test(v.transferNumber) &&
    typeof v.beneficiaryPhone === 'string' &&
    typeof v.customerId === 'string' &&
    (v.redemptionMethod === 'CUSTOMER_WALLET' || v.redemptionMethod === 'AGENT_CASH') &&
    typeof v.idempotencyKey === 'string' &&
    typeof v.createdAt === 'string'
  );
}

export async function savePendingCashToCashLocatorClaim(
  intent: PendingCashToCashLocatorClaim,
): Promise<void> {
  const {
    agentId,
    senderPhone,
    transferNumber,
    beneficiaryPhone,
    customerId,
    redemptionMethod,
    idempotencyKey,
    createdAt,
  } = intent;
  await SecureStorage.setDurable(
    locatorClaimStorageKeyFor(agentId),
    JSON.stringify({
      agentId,
      senderPhone,
      transferNumber,
      beneficiaryPhone,
      customerId,
      redemptionMethod,
      idempotencyKey,
      createdAt,
    }),
  );
}

export async function clearPendingCashToCashLocatorClaim(agentId: string): Promise<void> {
  await SecureStorage.removeDurable(locatorClaimStorageKeyFor(agentId));
}

export async function loadPendingCashToCashLocatorClaim(
  agentId: string,
): Promise<PendingCashToCashLocatorClaim | null> {
  const raw = await SecureStorage.getDurable(locatorClaimStorageKeyFor(agentId));
  if (!raw) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Claim recovery state is unreadable');
  }
  if (!isPendingCashToCashLocatorClaim(parsed) || parsed.agentId !== agentId)
    throw new Error('Claim recovery state is invalid');

  return parsed;
}

export function matchesPendingCashToCashLocatorClaim(
  intent: PendingCashToCashLocatorClaim,
  candidate: CashToCashLocatorClaimParams,
): boolean {
  return (
    intent.senderPhone === candidate.senderPhone &&
    intent.transferNumber === candidate.transferNumber &&
    intent.beneficiaryPhone === candidate.beneficiaryPhone &&
    intent.customerId === candidate.customerId
  );
}

/** Called on logout / session purge — no pending operation may ever cross an Agent identity boundary. */
export async function clearAllPendingAgentOperations(agentId: string): Promise<void> {
  await Promise.all([
    ...ALL_OPERATION_TYPES.map((type) => clearPendingAgentOperation(agentId, type)),
    clearPendingCashToCashLocatorClaim(agentId),
  ]);
}
