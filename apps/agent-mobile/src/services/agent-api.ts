import { ApiClient, isBearerSessionExpired401Message } from './api-client';

/**
 * Agent Mobile — typed bindings for the exact backend contracts
 * (src/agent-authentication, verified by V1-AGENT-MFA-API-01/a21 suites).
 * Only authentication + identity contracts are bound in the foundation task;
 * financial surfaces arrive in later phases per the approved specification.
 */

export interface AgentSession {
  accessToken: string;
  tokenType: string;
  expiresAt: string;
  agentId: string;
  sessionId: string;
}

export interface AgentLoginRotationRequired {
  rotationRequired: true;
  agentId: string;
}

export type AgentLoginResult = AgentSession | AgentLoginRotationRequired;

export function isRotationRequired(result: AgentLoginResult): result is AgentLoginRotationRequired {
  return (result as AgentLoginRotationRequired).rotationRequired === true;
}

export interface AgentIdentity {
  id: string;
  reference: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

/** POST /api/v1/agents/sessions (backend alias /agents/login unused by design). */
export async function agentLogin(agentId: string, password: string): Promise<AgentLoginResult> {
  return ApiClient.post<AgentLoginResult>('api/v1/agents/sessions', { agentId, password });
}

/**
 * POST /api/v1/agents/credentials/rotate — mandatory temporary-credential rotation.
 *
 * `currentCredential` is whatever the Agent was issued: the 16-character base64url temporary
 * credential, a legacy password, or an existing six-digit passcode. The server accepts all of
 * them so nobody is locked out mid-migration.
 *
 * `newPasscode` is the new authoritative shape — exactly six numeric digits, enforced by the
 * server's `IsAgentPasscode` validator. The wire field is `newPasscode` (it was `newPassword`
 * when the rule was 8–128 free-text characters); the rename is deliberate so an old build fails
 * loudly instead of setting a wrongly-shaped secret.
 */
export async function agentRotateCredentials(
  agentId: string,
  currentCredential: string,
  newPasscode: string,
): Promise<AgentSession> {
  return ApiClient.post<AgentSession>('api/v1/agents/credentials/rotate', {
    agentId,
    currentPassword: currentCredential,
    newPasscode,
  });
}

/** POST /api/v1/agents/sessions/logout — revokes the presented Bearer session. */
export async function agentLogout(): Promise<{ revoked: boolean }> {
  return ApiClient.post<{ revoked: boolean }>('api/v1/agents/sessions/logout', {});
}

/** GET /api/v1/agents/me — agent identity (never hashes/PIN/secrets). */
export async function getAgentMe(): Promise<AgentIdentity> {
  return ApiClient.get<AgentIdentity>('api/v1/agents/me');
}

/* ---------------------------------------------------------------------------
 * Operating-context read contracts (V1-AGENT-MOBILE-02) — exact shapes
 * verified from src/agent/agent-app.controller.ts. No fields invented.
 * ------------------------------------------------------------------------- */

export interface AgentClassView {
  id: string;
  reference: string;
  code: string;
  name: string;
  isActive: boolean;
}

/** GET /agents/me/profile — superset of /agents/me with agent class. */
export interface AgentProfile extends AgentIdentity {
  /** Business name from the agent's application, when there is one. */
  name?: string | null;
  agentClassId: string | null;
  agentClass: AgentClassView | null;
}

export async function getAgentProfile(): Promise<AgentProfile> {
  return ApiClient.get<AgentProfile>('api/v1/agents/me/profile');
}

/** GET /agents/me/financial-position — ledger-derived balance (minor units). */
export interface AgentFinancialPosition {
  agentId: string;
  currency: string;
  balanceMinor: string;
  availableBalanceMinor: string;
  walletExists: boolean;
  walletId?: string;
  ledgerAccountId?: string;
  status?: string;
}

export async function getAgentFinancialPosition(): Promise<AgentFinancialPosition> {
  return ApiClient.get<AgentFinancialPosition>('api/v1/agents/me/financial-position');
}

/**
 * GET /agents/me/limits — agent-safe read-only projection of the authoritative
 * limit-catalog configuration and current window usage (mirrors the customer
 * V1-CUSTOMER-08 contract). Informational only: enforcement stays server-side
 * inside each financial transaction. The backend never exposes internal policy
 * identifiers (profile codes, assignment/rule ids, channels) through this view.
 */
export interface AgentLimitWindowView {
  dimension: string;
  period: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  kind: 'AMOUNT' | 'COUNT';
  limitMinor: string | null;
  limitCount: number | null;
  usedMinor: string | null;
  usedCount: number | null;
  reservedMinor: string | null;
  reservedCount: number | null;
  remainingMinor: string | null;
  remainingCount: number | null;
  windowResetsAt: string;
}

export interface AgentLimitProductView {
  product: string;
  direction: 'INCOMING' | 'OUTGOING';
  currency: string;
  configured: boolean;
  perTransactionMinMinor: string | null;
  perTransactionMaxMinor: string | null;
  walletBalanceMaxMinor: string | null;
  windows: AgentLimitWindowView[];
}

export interface AgentLimitsView {
  agentId: string;
  currency: string;
  asOf: string;
  products: AgentLimitProductView[];
}

export async function getAgentLimits(): Promise<AgentLimitsView> {
  return ApiClient.get<AgentLimitsView>('api/v1/agents/me/limits');
}

/** Canonical backend service identifiers (agents/me/capabilities). */
export type AgentCanonicalService =
  | 'EXTERNAL_BANK_TRANSFER'
  | 'WALLET_TRANSFER'
  | 'CASH_IN'
  | 'CASH_OUT'
  | 'CASH_TO_CASH'
  | 'AGENT_FUNDING'
  | 'AGENT_DEFUNDING';

export interface AgentCapabilityEvaluation {
  service: string;
  canonicalService: AgentCanonicalService;
  allowed: boolean;
  reason: string | null;
}

/** GET /agents/me/capabilities — backend-authoritative capability evaluation. */
export interface AgentCapabilities {
  agentId: string;
  permittedServices: AgentCanonicalService[];
  evaluations: AgentCapabilityEvaluation[];
}

export async function getAgentCapabilities(): Promise<AgentCapabilities> {
  return ApiClient.get<AgentCapabilities>('api/v1/agents/me/capabilities');
}

/** Raw contract of GET /agents/me/receiving-number. */
export interface AgentReceivingNumberView {
  id: string;
  agentId: string;
  receivingNumber: string;
  status: string;
  assignedAt: string;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface AgentReceivingNumberNone {
  agentId: string;
  receivingNumber: null;
  status: 'NONE';
}

export async function getAgentReceivingNumber(): Promise<AgentReceivingNumberView | null> {
  const raw: AgentReceivingNumberView | AgentReceivingNumberNone = await ApiClient.get(
    'api/v1/agents/me/receiving-number',
  );
  // Backend answers {receivingNumber: null, status: 'NONE'} when unassigned —
  // normalize to null ("not assigned"); otherwise the full assignment view.
  if (raw && raw.receivingNumber === null) {
    return null;
  }
  return raw;
}

/** GET /agents/me/outlets — safe projection list (array, possibly empty). */
export interface AgentOutlet {
  id: string;
  agentId: string;
  reference: string;
  code: string;
  name: string;
  displayName: string | null;
  status: string;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function getAgentOutlets(): Promise<AgentOutlet[]> {
  return ApiClient.get<AgentOutlet[]>('api/v1/agents/me/outlets');
}

/** GET /agents/me/terminals — safe projection list (array, possibly empty). */
export interface AgentTerminal {
  id: string;
  agentId: string;
  outletId: string | null;
  reference: string;
  code: string;
  label: string | null;
  status: string;
  serialNumber: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function getAgentTerminals(): Promise<AgentTerminal[]> {
  return ApiClient.get<AgentTerminal[]>('api/v1/agents/me/terminals');
}

/* ---------------------------------------------------------------------------
 * MFA challenge contract (V1-AGENT-MFA-API-01, consumed by V1-AGENT-MOBILE-03).
 * POST /agents/me/mfa-challenges — issue-only surface: it NEVER returns the
 * OTP, and there is NO standalone Agent-facing verification endpoint (the OTP
 * is supplied to the transaction execution endpoints themselves in a later
 * phase). Exactly two purposes exist; no others are ever sent.
 * ------------------------------------------------------------------------- */

export type MfaChallengePurpose = 'WALLET_TO_CASH' | 'CASH_TO_CASH_CLAIM';

export interface AgentMfaChallenge {
  challengeId: string;
  customerId: string;
  purpose: MfaChallengePurpose;
  deliveryChannel: string;
  destinationMasked: string;
  delivered: boolean;
  issuedAt: string;
  expiresAt: string;
  ttlSeconds: number;
}

/**
 * Issue a customer-MFA challenge for a future transaction step.
 * `ttlSeconds` is forwarded ONLY when the caller explicitly supplies it —
 * otherwise the backend default applies and the server still reports the
 * effective ttl in the response.
 */
export async function requestAgentMfaChallenge(
  customerId: string,
  purpose: MfaChallengePurpose,
  ttlSeconds?: number,
  cashOutContext?:
    | {
        amountMinor: string;
        currency: string;
        operationKey: string;
        supersedesOperationKey?: string;
      }
    | {
        senderPhone: string;
        transferNumber: string;
        redemptionMethod: 'AGENT_CASH' | 'CUSTOMER_WALLET';
      }
    | { transferId: string; redemptionMethod: 'AGENT_CASH' | 'CUSTOMER_WALLET' },
): Promise<AgentMfaChallenge> {
  const body: Record<string, unknown> = { customerId, purpose, ...(cashOutContext ?? {}) };
  if (ttlSeconds !== undefined) {
    body.ttlSeconds = ttlSeconds;
  }
  return ApiClient.post<AgentMfaChallenge>('api/v1/agents/me/mfa-challenges', body);
}

/* ---------------------------------------------------------------------------
 * Recipient / Customer Resolution (GET /agents/me/transfer-recipient)
 * ------------------------------------------------------------------------- */

/**
 * The Agent's own scoped resolution endpoint.
 *
 * The three Agent money journeys previously used the generic `GET /recipients/resolve`, which an
 * Agent principal cannot call: the route declares `agentAccess: 'ANY'` while
 * `AuthorizationService.checkAgentScope` treats `'ANY'` as a denial, so every lookup came back
 * `403 Authorization denied` and cash-in, cash-out and cash-to-cash claim all died at their first
 * step.
 *
 * `GET /agents/me/transfer-recipient` is the route the Agent app is meant to use. It is scoped to
 * the authenticated Agent (`agents/me`), it is already exercised by the backend suite
 * (test/a23-customer-app.integration.spec.ts) for BOTH recipient kinds — CUSTOMER and AGENT — and
 * it returns exactly what these screens need, including the `ownerId` they carry internally as
 * `customerId`.
 *
 * One behavioural difference is handled explicitly by each caller: this endpoint resolves to a
 * unique ACTIVE wallet, so it answers `409` instead of `200` when the recipient has no unambiguous
 * NGN wallet. That is a real, displayable look-up outcome, not an outage.
 */
export const RECIPIENT_RESOLUTION_PATH = 'api/v1/agents/me/transfer-recipient';

/** Recipient identity as resolved for the authenticated Agent. */
export interface ResolvedRecipientView {
  ownerType: 'CUSTOMER' | 'AGENT';
  receivingNumber: string;
  display: string;
  status: string;
}

interface AgentRecipientResolutionBody {
  ownerType: 'CUSTOMER' | 'AGENT';
  ownerId: string;
  receivingNumber: string;
  display: string;
  status: string;
  /** Present for both recipient kinds: resolution requires a unique ACTIVE NGN wallet. */
  walletId: string;
  currency: string;
}

/**
 * The single wire call behind both resolvers. Currency is required by the endpoint and the Agent
 * app is NGN-only, so it is fixed here rather than threaded through every screen.
 */
function resolveRecipientForAgent(identifier: string): Promise<AgentRecipientResolutionBody> {
  return ApiClient.get<AgentRecipientResolutionBody>(
    `${RECIPIENT_RESOLUTION_PATH}?identifier=${encodeURIComponent(
      identifier.trim(),
    )}&currency=NGN`,
  );
}

/**
 * Customer recipient with internal customerId (used exclusively by the
 * API binding layer for MFA challenge issuance and cash-out requests;
 * NEVER rendered in user-facing UI).
 */
export interface ResolvedCustomerRecipientView extends ResolvedRecipientView {
  customerId: string;
}

/**
 * Identity needed to credit/debit a recipient, for CUSTOMER and AGENT recipients alike.
 * The backend internal `ownerId` is stripped for generic views, or assigned to `customerId`
 * internally for authorized financial commands.
 */
export async function resolveAgentRecipient(identifier: string): Promise<ResolvedRecipientView> {
  const raw = await resolveRecipientForAgent(identifier);
  return {
    ownerType: raw.ownerType,
    receivingNumber: raw.receivingNumber,
    display: raw.display,
    status: raw.status,
  };
}

/**
 * A086 — advisory identity-eligibility preflight.
 *
 * Sits on the SAME authorized beneficiary-resolution path, so entitlement and recipient binding are
 * enforced server-side exactly as for `resolveCustomerRecipient`. The app uses it to tell an Agent
 * up front whether a claim is worth starting, and — critically — to distinguish "the customer is not
 * eligible" from "we could not find out".
 *
 * It is ADVISORY. It never authorizes anything and must never gate a cash handover: settlement
 * revalidates independently, and a stale ELIGIBLE here is caught there.
 */
export type IdentityEligibilityVerdict = 'ELIGIBLE' | 'INELIGIBLE' | 'UNABLE_TO_DETERMINE';

export interface IdentityEligibilityView {
  verdict: IdentityEligibilityVerdict;
  reason: string;
  checkedAt: string;
  advisory: true;
}

export interface IdentityEligibilityPreflight {
  receivingNumber: string;
  display: string;
  redemptionMethod: 'CUSTOMER_WALLET' | 'AGENT_CASH';
  eligibility: IdentityEligibilityView;
}

export async function preflightIdentityEligibility(
  identifier: string,
  redemptionMethod: 'CUSTOMER_WALLET' | 'AGENT_CASH',
): Promise<IdentityEligibilityPreflight> {
  return ApiClient.get<IdentityEligibilityPreflight>(
    `${RECIPIENT_RESOLUTION_PATH}/identity-eligibility?identifier=${encodeURIComponent(
      identifier.trim(),
    )}&redemptionMethod=${redemptionMethod}`,
  );
}

/**
 * Agent-facing copy for a preflight verdict.
 *
 * `UNABLE_TO_DETERMINE` deliberately does NOT read as a refusal: telling an Agent a real customer is
 * ineligible when the check simply failed is a false statement about that customer, and would invite
 * turning them away. It also does not read as approval.
 */
export function describeIdentityEligibility(result: IdentityEligibilityView): string {
  switch (result.verdict) {
    case 'ELIGIBLE':
      return 'The receiver’s ID looks fine. It is checked again when you confirm. Do not give any cash yet.';
    case 'INELIGIBLE':
      return 'This receiver cannot collect cash yet. Ask them to finish their ID check first.';
    default:
      return 'We could not check the receiver’s ID right now, so do not treat this as approved. Try again before you confirm.';
  }
}

export async function resolveCustomerRecipient(
  identifier: string,
): Promise<ResolvedCustomerRecipientView> {
  const raw = await resolveRecipientForAgent(identifier);
  return {
    ownerType: raw.ownerType,
    customerId: raw.ownerId,
    receivingNumber: raw.receivingNumber,
    display: raw.display,
    status: raw.status,
  };
}

/* ---------------------------------------------------------------------------
 * Cash→Wallet (V1-AGENT-MOBILE-04) — exact backend contract
 * (src/agent/agent-cash-in.controller.ts + recipient-resolution).
 * ------------------------------------------------------------------------- */

export interface AgentCashInRequest {
  recipientIdentifier: string;
  /** kobo, /^[1-9]\d*$/ — derived from UI naira input only (never computed for money logic). */
  amountMinor: string;
  currency: 'NGN';
  idempotencyKey: string;
  pin: string;
}

/** Server transaction result for Cash→Wallet (201). Internal ledger/customer
 * ids stay typed for truthfulness but are never rendered by the UI. */
export interface AgentCashInResult {
  status: 'COMPLETED' | 'REPLAYED';
  journalId: string;
  agentId: string;
  recipientCustomerId: string;
  recipientReceivingNumber: string;
  /** The plain number people quote, e.g. 000155. */
  number?: string | null;
  amountMinor: string;
  currency: string;
  idempotencyKey: string;
  requestHash: string;
  replayed: boolean;
  correlationId?: string;
  reference?: string;
  createdAt: string;
}

/** POST /agents/cash-in (201). PIN failure surfaces as 401 — never purge session. */
export async function agentCashIn(request: AgentCashInRequest): Promise<AgentCashInResult> {
  return ApiClient.post<AgentCashInResult>(
    'api/v1/agents/cash-in',
    { ...request },
    { idempotencyKey: request.idempotencyKey, preserveSessionOn401: true },
  );
}

/* ---------------------------------------------------------------------------
 * Cash→Cash Initiation (V1-AGENT-MOBILE-07) — exact backend contract
 * (src/agent/agent-cash-to-cash.controller.ts + agent-cash-to-cash.service.ts).
 * ------------------------------------------------------------------------- */

export interface AgentCashToCashRequest {
  /** Sending customer's For example 08012345678 (never inferred from Agent login phone). */
  senderPhone: string;
  beneficiaryPhone: string;
  /** kobo minor units, /^[1-9]\d*$/ */
  amountMinor: string;
  currency: 'NGN';
  idempotencyKey: string;
  agentPin: string;
  reference?: string;
  description?: string;
  correlationId?: string;
  metadata?: Record<string, unknown>;
}

export interface AgentCashToCashResult {
  status: 'COMPLETED' | 'REPLAYED';
  transferId: string;
  journalId: string;
  agentId: string;
  /** Canonical 10-digit Nigerian sender phone (optional on pre-backfill legacy rows). */
  senderPhone?: string;
  /** Exact 6-digit decimal string preserving leading zeros (optional on pre-backfill legacy rows). */
  transferNumber?: string;
  beneficiaryPhone: string;
  principalMinor: string;
  feeMinor: string;
  vatMinor: string;
  totalMinor: string;
  currency: string;
  amountMinor: string;
  idempotencyKey: string;
  requestHash: string;
  replayed: boolean;
  correlationId?: string;
  reference?: string;
  createdAt: string;
  /** One-time plaintext transfer code — returned ONLY on initial 201 COMPLETED, never on replay. */
  transferCode?: string;
}

/** Safe projection of result for navigation/receipts — transferCode is strictly omitted. */
export type SafeCashToCashResult = Omit<AgentCashToCashResult, 'transferCode'>;

/** POST /agents/cash-to-cash (201). PIN failure surfaces as 401 (preserve session). */
export async function agentCashToCash(
  request: AgentCashToCashRequest,
): Promise<AgentCashToCashResult> {
  return ApiClient.post<AgentCashToCashResult>(
    'api/v1/agents/cash-to-cash',
    { ...request },
    { idempotencyKey: request.idempotencyKey, preserveSessionOn401: true },
  );
}

export type CashToCashFundingRecovery =
  | { status: 'UNKNOWN' }
  | { status: 'EVIDENCE_REVIEW'; transferId?: string }
  | {
      status: 'FOUND';
      transferId: string;
      lifecycleStatus: 'UNCLAIMED' | 'CLAIMED' | 'CANCELLED' | 'EXPIRED';
      principalMinor: string;
      currency: string;
      journalId: string;
      claimJournalId: string | null;
      disposition: 'PENDING' | null;
      senderPhone: string | null;
      transferNumber: string | null;
      createdAt: string;
      expiresAt: string;
      expiredAt: string | null;
    };
export async function recoverCashToCashFunding(
  idempotencyKey: string,
): Promise<CashToCashFundingRecovery> {
  return ApiClient.post<CashToCashFundingRecovery>('api/v1/agents/cash-to-cash/recover-funding', {
    idempotencyKey,
  });
}

export async function handoffCashToCashOperation(
  idempotencyKey: string,
  reason: 'UNKNOWN_OUTCOME' | 'LOST_TRANSFER_CODE' | 'EVIDENCE_REVIEW',
): Promise<{ id: string; status: 'UNRESOLVED' }> {
  return ApiClient.post('api/v1/agents/cash-to-cash/operation-handoff', { idempotencyKey, reason });
}

let pendingDisplayOnceTransferCode: string | null = null;

export function setPendingTransferCode(code?: string | null): void {
  pendingDisplayOnceTransferCode = code ?? null;
}

export function consumePendingTransferCode(): string | null {
  const code = pendingDisplayOnceTransferCode;
  pendingDisplayOnceTransferCode = null;
  return code;
}

export function clearPendingTransferCode(): void {
  pendingDisplayOnceTransferCode = null;
}

/**
 * True when the server has established that Send cashing cannot be authorized, i.e. the
 * authorization call failed closed with HTTP 503.
 *
 * IMPORTANT — what this can and cannot tell us. `CashToCashFundingAuthority` raises
 * `ServiceUnavailableException` for several distinct conditions (missing financial context, an
 * unattributed wallet/ledger account, a missing policy authority, and a policy that is absent,
 * expired or institution-mismatched). The response body masks all of them as
 * `{"code":"SERVICE_UNAVAILABLE","message":"Internal server error"}` — the specific reason and
 * `NO_APPROVED_FUNDING_POLICY` are NOT sent to the client.
 *
 * So this predicate means exactly: "the server refused; the operation cannot be authorized right
 * now." It must never be used to claim the Agent's institution lacks a policy — the client cannot
 * know that. It only reads the response the server sent; it never infers availability or overrides
 * a policy decision.
 */
/** The server's answer when the agent's shop is not yet joined to a partner bank. */
const NOT_SET_UP = /Institutional financial context|UNATTRIBUTED_/i;

export function isCashToCashAuthorizationRefused(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== 'ApiError') return false;
  const { status, message } = error as Error & { status?: number };
  return status === 503 || (status === 409 && NOT_SET_UP.test(message));
}

/**
 * Session-scoped memory that the server has refused Cash→Cash authorization for this Agent (503).
 *
 * There is no availability/preflight endpoint, so the only authoritative signal is the refusal
 * itself, observed at the Confirm step. Keeping it in module memory lets the entry screen drop a
 * progression that would be refused again, for the rest of this app session. It is deliberately
 * NOT persisted: availability can be restored by the institution at any time, so a fresh launch
 * must re-ask rather than remember a stale refusal. It never grants or denies anything — the
 * server remains the only authority.
 */
let cashToCashFundingUnavailable = false;

export function markCashToCashFundingUnavailable(): void {
  cashToCashFundingUnavailable = true;
}

export function isCashToCashFundingUnavailable(): boolean {
  return cashToCashFundingUnavailable;
}

/** Test-only: forget an observed refusal. */
export function resetCashToCashFundingUnavailable(): void {
  cashToCashFundingUnavailable = false;
}

export function describeCashToCashError(error: unknown): string {
  if (error instanceof Error && error.name === 'ApiError') {
    const status = (error as Error & { status?: number; code?: string }).status;
    const code = (error as Error & { status?: number; code?: string }).code;
    if (status === 401) {
      if (isBearerSessionExpired401Message(error.message)) {
        return 'You were signed out. Sign in again.';
      }
      if (/locked/i.test(error.message)) return 'Your PIN is locked. Contact support.';
      if (/PIN_NOT_FOUND/i.test(error.message)) {
        return 'You have no PIN yet. Set it under Account, Transaction PIN.';
      }
      return 'Wrong PIN. Try again.';
    }
    if (status === 403) {
      return 'Send cash is not switched on for you.';
    }
    if (
      status === 409 &&
      (code === 'C2C_LOCATOR_UNAVAILABLE' ||
        /Unable to allocate transfer number/i.test(error.message))
    ) {
      return 'We could not give this transfer a number. Try again.';
    }
    // Cash→Cash authorization fails closed (backend answers 503 from CashToCashFundingAuthority).
    // The generic 5xx copy ("temporarily unavailable, please retry") would invite an Agent to retry
    // an operation that cannot succeed and, worse, to keep the customer's cash. So say plainly that
    // no transfer was created and no cash should change hands, and point to who can fix it.
    //
    // The body masks the reason (the same 503 covers a missing financial context, an unattributed
    // wallet, a missing policy authority and an absent/expired policy), so this message must NOT
    // name a cause. It reports the refusal only — the screen's refused banner does the same.
    if (isCashToCashAuthorizationRefused(error)) {
      return 'This transfer was refused and no transfer was created. Do not take cash from the customer. Contact MonieNaija support.';
    }
  }
  return describeApiError(error);
}

/* ---------------------------------------------------------------------------
 * Wallet→Cash Method 1 (V1-AGENT-MOBILE-08) — exact backend contract
 * (src/agent/agent-cash-out.controller.ts + agent-cash-out.service.ts).
 * Requires Agent PIN + Customer PIN + Customer OTP (from MFA challenge).
 * Customer wallet is debited, Agent electronic float is credited.
 * ------------------------------------------------------------------------- */

export interface AgentCashOutRequest {
  customerId: string;
  amountMinor: string;
  currency: 'NGN';
  idempotencyKey: string;
  agentPin: string;
  customerPin: string;
  mfaChallengeId: string;
  otp: string;
  reference?: string;
  description?: string;
  correlationId?: string;
  metadata?: Record<string, unknown>;
}

export interface AgentCashOutResult {
  /** The plain number people quote, e.g. 000155. */
  number?: string | null;
  status: 'COMPLETED' | 'REPLAYED';
  journalId: string;
  agentId: string;
  customerId: string;
  amountMinor: string;
  currency: string;
  idempotencyKey: string;
  requestHash: string;
  replayed: boolean;
  correlationId?: string;
  reference?: string;
  createdAt: string;
}

/** POST /agents/cash-out (201). Multi-party authorization, preserveSessionOn401. */
export async function agentCashOut(request: AgentCashOutRequest): Promise<AgentCashOutResult> {
  return ApiClient.post<AgentCashOutResult>(
    'api/v1/agents/cash-out',
    { ...request },
    { idempotencyKey: request.idempotencyKey, preserveSessionOn401: true },
  );
}

export async function handoffCashOutReconciliation(
  idempotencyKey: string,
  reason: 'UNKNOWN_OUTCOME' | 'REPLACEMENT_UNKNOWN' | 'RECEIPT_UNAVAILABLE',
): Promise<{ id: string }> {
  return ApiClient.post('api/v1/agents/cash-out/reconciliation-handoff', {
    idempotencyKey,
    reason,
  });
}

export async function getCashOutReplacementStatus(
  idempotencyKey: string,
  replacementOperationKey: string,
): Promise<{
  status: 'REPLACED';
  replacementStatus: string;
  customerId: string;
  amountMinor: string;
  currency: string;
}> {
  return ApiClient.post('api/v1/agents/cash-out/replacement-status', {
    idempotencyKey,
    replacementOperationKey,
  });
}

/** Cancels only an uncompleted intent; completed outcomes must be recovered. */
export async function cancelPendingAgentCashOut(
  idempotencyKey: string,
): Promise<{ status: 'CANCELLED' }> {
  return ApiClient.post('api/v1/agents/cash-out/cancel-pending', { idempotencyKey });
}

/** Read-only recovery. The server derives all transaction details from the receipt. */
export async function recoverAgentCashOut(idempotencyKey: string): Promise<AgentCashOutResult> {
  return ApiClient.post<AgentCashOutResult>('api/v1/agents/cash-out/recover', { idempotencyKey });
}

export function describeCashOutError(error: unknown): string {
  if (error instanceof Error && error.name === 'ApiError') {
    const status = (error as Error & { status?: number }).status;
    const msg = error.message;
    if (status === 401) {
      if (isBearerSessionExpired401Message(msg)) {
        return 'You were signed out. Sign in again.';
      }
      if (/Customer PIN is locked|Customer.*locked/i.test(msg)) {
        return 'The customer’s PIN is locked. Ask them to contact support.';
      }
      if (/Customer PIN/i.test(msg)) {
        return 'The customer’s PIN is wrong. Ask them to try again.';
      }
      if (/Agent PIN is locked|locked/i.test(msg)) {
        return 'Your PIN is locked. Contact support.';
      }
      if (/PIN_NOT_FOUND/i.test(msg)) {
        return 'You have no PIN yet. Set it under Account, Transaction PIN.';
      }
      if (/Agent PIN|PIN invalid/i.test(msg)) {
        return 'Your PIN is wrong. Try again.';
      }
      if (/OTP invalid|MFA_INVALID_OTP/i.test(msg)) {
        return 'The customer’s code is wrong. Check it and try again.';
      }
      return 'Wrong PIN. Try again.';
    }
    if (status === 400) {
      if (/OTP expired|expired/i.test(msg)) {
        return 'The code is too old. Send a new one.';
      }
      if (/OTP invalid|OTP verification failed|MISMATCH/i.test(msg)) {
        return 'The customer’s code is wrong. Check it and try again.';
      }
      if (/OTP already used/i.test(msg)) {
        return 'The code was already used. Send a new one.';
      }
      return describeApiError(error);
    }
    if (status === 403) {
      return 'Cash-out is not switched on for you.';
    }
    if (status === 409 || status === 422) {
      if (/insufficient/i.test(msg)) {
        return 'The customer does not have enough money for this cash-out.';
      }
      return describeApiError(error);
    }
  }
  return describeApiError(error);
}

/* ---------------------------------------------------------------------------
 * Cash→Cash redemption — Customer-wallet credit or Agent-cash float credit.
 * Cash mode is permissioned by the authenticated Agent and transaction PIN.
 * ------------------------------------------------------------------------- */

export interface AgentCashToCashClaimRequest {
  transferId: string;
  beneficiaryPhone: string;
  transferCode: string;
  customerId: string;
  mfaChallengeId: string;
  otp: string;
  idempotencyKey: string;
  redemptionMethod?: 'CUSTOMER_WALLET' | 'AGENT_CASH';
  agentPin?: string;
  reference?: string;
  description?: string;
  correlationId?: string;
  metadata?: Record<string, unknown>;
}

/**
 * ARENA 1 Approved Six-Digit Redemption DTO (`POST /api/v1/agents/cash-to-cash/claim-by-number`).
 * `transferId` is strictly forbidden (`@IsEmpty()` on `CashToCashLocatorClaimDto`).
 * `transferNumber` MUST be an exact 6-digit decimal string (`^[0-9]{6}$`) preserving leading zeros.
 */
export interface AgentCashToCashClaimByNumberRequest {
  senderPhone: string;
  transferNumber: string;
  beneficiaryPhone: string;
  transferCode: string;
  customerId: string;
  mfaChallengeId: string;
  otp: string;
  idempotencyKey: string;
  redemptionMethod?: 'CUSTOMER_WALLET' | 'AGENT_CASH';
  agentPin?: string;
  reference?: string;
  description?: string;
  correlationId?: string;
  metadata?: Record<string, unknown>;
  transferId?: never;
}

export interface AgentCashToCashRecoverByNumberRequest {
  senderPhone: string;
  transferNumber: string;
  idempotencyKey: string;
}

export interface AgentCashToCashClaimResult {
  status: 'COMPLETED' | 'REPLAYED';
  transferId: string;
  journalId: string;
  beneficiaryPhone: string;
  principalMinor: string;
  currency: string;
  amountMinor: string;
  claimantCustomerId: string;
  redemptionMethod?: 'CUSTOMER_WALLET' | 'AGENT_CASH';
  idempotencyKey: string;
  requestHash: string;
  replayed: boolean;
  correlationId?: string;
  reference?: string;
  claimedAt: string;
}

const SIX_DIGIT_TRANSFER_NUMBER_REGEX = /^[0-9]{6}$/;

/**
 * Primary Agent B redemption endpoint (`POST /api/v1/agents/cash-to-cash/claim-by-number`, HTTP 200).
 * Never substitutes `transferNumber` into `transferId` and strips any stray `transferId` field.
 */
export async function agentCashToCashClaimByNumber(
  request: AgentCashToCashClaimByNumberRequest,
): Promise<AgentCashToCashClaimResult> {
  // Strip any stray `transferId` so a caller can never smuggle a UUID into the locator endpoint.
  // The binding is named and dropped explicitly; the rest of the payload is forwarded unchanged.
  const { transferId: droppedTransferId, ...rest } =
    request as AgentCashToCashClaimByNumberRequest & { transferId?: unknown };
  void droppedTransferId;
  const trimmedTransferNumber = String(rest.transferNumber ?? '').trim();
  if (!SIX_DIGIT_TRANSFER_NUMBER_REGEX.test(trimmedTransferNumber)) {
    throw new Error('Transfer number must be an exact 6-digit string (e.g. 000042).');
  }
  const payload: AgentCashToCashClaimByNumberRequest = {
    ...rest,
    senderPhone: rest.senderPhone.trim(),
    transferNumber: trimmedTransferNumber,
  };
  return ApiClient.post<AgentCashToCashClaimResult>(
    'api/v1/agents/cash-to-cash/claim-by-number',
    payload,
    { idempotencyKey: payload.idempotencyKey, preserveSessionOn401: true },
  );
}

/**
 * ARENA 1 locator receipt recovery (`POST /api/v1/agents/cash-to-cash/claims/recover-by-number`, HTTP 200).
 * Requires a current session of the SAME claiming Agent and the ORIGINAL financial `idempotencyKey`.
 * Consumes the shared locator rate budget — invoke only when recovering a persisted/uncertain attempt.
 */
export async function recoverAgentCashToCashClaimByNumber(
  request: AgentCashToCashRecoverByNumberRequest,
): Promise<AgentCashToCashClaimResult> {
  const trimmedTransferNumber = String(request.transferNumber ?? '').trim();
  if (!SIX_DIGIT_TRANSFER_NUMBER_REGEX.test(trimmedTransferNumber)) {
    throw new Error('Transfer number must be an exact 6-digit string (e.g. 000042).');
  }
  return ApiClient.post<AgentCashToCashClaimResult>(
    'api/v1/agents/cash-to-cash/claims/recover-by-number',
    {
      senderPhone: request.senderPhone.trim(),
      transferNumber: trimmedTransferNumber,
      idempotencyKey: request.idempotencyKey.trim(),
    },
  );
}

/**
 * Legacy internal UUID compatibility endpoint (`POST /agents/cash-to-cash/claim`, HTTP 200).
 * Retained for backward compatibility; never pass a 6-digit `transferNumber` here.
 */
export async function agentCashToCashClaim(
  request: AgentCashToCashClaimRequest,
): Promise<AgentCashToCashClaimResult> {
  return ApiClient.post<AgentCashToCashClaimResult>(
    'api/v1/agents/cash-to-cash/claim',
    { ...request },
    { idempotencyKey: request.idempotencyKey, preserveSessionOn401: true },
  );
}

/**
 * Legacy internal UUID recovery endpoint (`GET /agents/cash-to-cash/claims/:transferId`).
 * Retained for backward compatibility; never pass a 6-digit `transferNumber` here.
 */
export async function getAgentCashToCashClaim(
  transferId: string,
): Promise<AgentCashToCashClaimResult> {
  return ApiClient.get<AgentCashToCashClaimResult>(
    `api/v1/agents/cash-to-cash/claims/${encodeURIComponent(transferId)}`,
  );
}

export function describeCashToCashClaimError(error: unknown): string {
  if (error instanceof Error && error.name === 'ApiError') {
    const status = (error as Error & { status?: number; code?: string }).status;
    const code = (error as Error & { status?: number; code?: string }).code;
    const msg = error.message;
    if (
      code === 'C2C_CLAIM_NOT_AVAILABLE' ||
      (status === 404 && /Claim not available/i.test(msg))
    ) {
      return 'This claim did not go through. Check the sender’s phone, the transfer number, the secret code, the receiver’s code and your PIN. Send a new code if you need one.';
    }
    if (code === 'C2C_LOCATOR_RATE_LIMITED' || status === 429) {
      return 'Too many tries. Wait one minute, then try again.';
    }
    if (
      code === 'C2C_RETRY_REQUIRED' ||
      (status === 503 && /Claim outcome unavailable/i.test(msg))
    ) {
      return 'We do not know yet whether this went through. Check it before you try again.';
    }
    if (status === 404) {
      if (/Customer/i.test(msg)) {
        return 'Receiver not found. Check the number.';
      }
      return 'Transfer not found. Check the transfer number and the phone numbers.';
    }
    if (status === 409) {
      if (/expired/i.test(msg)) {
        return 'This transfer is too old to be collected.';
      }
      if (/already claimed/i.test(msg)) {
        // Design frame A090 ("Already redeemed... This transfer cannot be paid again... No new
        // cash handover"). The backend's own message is "Transfer already claimed; use receipt
        // recovery" — it names the recovery route, which the old copy dropped, and the design adds
        // the consequence an Agent standing in front of a customer actually needs: no second
        // handover. Keeping only "has already been claimed" leaves the two dangerous readings open
        // (try again, or pay it out anyway), so both are closed explicitly.
        return (
          'This transfer was already collected. It cannot be paid again. ' +
          'Do not hand over any cash. Look in History for the receipt.'
        );
      }
      if (/Idempotency key/i.test(msg)) {
        return 'Something changed. Go back and start this claim again.';
      }
      if (/concurrent retries|TRANSACTION_CONTENTION_RETRY_EXHAUSTED/i.test(msg)) {
        return 'The system is busy. Check this claim before you try again.';
      }
      return describeApiError(error);
    }
    if (status === 403) {
      if (/locked/i.test(msg)) {
        return 'The secret code is locked after too many wrong tries. Contact support.';
      }
      // A086: prefer the server's stable precondition code over pattern-matching its prose. The
      // codes are the contract; the message text is not. Both are checked because older deployed
      // servers may not send a code yet, but the code path is authoritative when present.
      if (
        code === 'CUSTOMER_CASH_PAYOUT_KYC_NOT_CURRENT' ||
        /current approved Customer KYC assessment/i.test(msg)
      ) {
        return 'The receiver’s ID is not approved yet, so cash cannot be paid. Ask them to finish their ID check. Do not give any cash.';
      }
      if (
        code === 'CUSTOMER_KYC_ASSESSMENT_NOT_VALID' ||
        /Wallet redemption KYC assessment.*expired/i.test(msg)
      ) {
        return 'The receiver’s ID is not approved yet. Ask them to finish their ID check in the MonieNaija app.';
      }
      if (
        code === 'CUSTOMER_IDENTITY_NOT_APPROVED' ||
        /identity not verified|KYC/i.test(msg)
      ) {
        return 'The receiver’s ID is not approved yet. Ask them to finish their ID check in the MonieNaija app.';
      }
      if (/Agent.*(eligible|class|permit)|CASH_TO_CASH/i.test(msg)) {
        return 'Claim cash is not switched on for you.';
      }
      return 'You cannot pay out this transfer.';
    }
    if (status === 401) {
      if (isBearerSessionExpired401Message(msg)) {
        return 'You were signed out. Sign in again.';
      }
      if (/Transfer code/i.test(msg)) {
        return 'The secret code is wrong. Check it and try again.';
      }
      if (/PIN changed or was revoked/i.test(msg)) {
        return 'Your PIN was changed. Enter your new PIN and try again.';
      }
      if (/Agent PIN is locked|Transaction PIN is locked/i.test(msg)) {
        return 'Your PIN is locked. Contact support.';
      }
      if (/PIN_NOT_FOUND/i.test(msg)) {
        return 'You have no PIN yet. Set it under Account, Transaction PIN.';
      }
      if (/Agent PIN invalid|Transaction PIN invalid/i.test(msg)) {
        return 'Wrong PIN. Try again.';
      }
      return 'Sign in again.';
    }
    if (status === 400) {
      if (/OTP expired|expired/i.test(msg)) {
        return 'The code is too old. Send a new one.';
      }
      if (/OTP invalid|OTP verification failed|MISMATCH/i.test(msg)) {
        return 'The customer’s code is wrong. Check it and try again.';
      }
      if (/OTP already used|REPLAYED/i.test(msg)) {
        return 'The code was already used. Send a new one.';
      }
      if (/Beneficiary phone/i.test(msg)) {
        return 'The receiver’s phone does not match this transfer.';
      }
      if (/transferNumber/i.test(msg)) {
        return 'Enter all six digits of the transfer number.';
      }
      if (/senderPhone/i.test(msg)) {
        return 'Enter the sender’s Nigerian phone number.';
      }
      if (/transferId/i.test(msg)) {
        return 'That transfer number does not look right.';
      }
      if (/transferCode/i.test(msg)) {
        return 'That secret code does not look right.';
      }
      return describeApiError(error);
    }
  }
  return describeApiError(error);
}

/* ---------------------------------------------------------------------------
 * Unified Agent transaction history (V1-AGENT-MOBILE-06).
 * GET /agents/me/transactions — verified against
 * src/agent/agent-transaction-history.service.ts (V1-AGENT-HISTORY-01).
 * ------------------------------------------------------------------------- */

export type AgentHistoryType =
  | 'WALLET_TRANSFER'
  | 'CASH_IN'
  | 'CASH_OUT'
  | 'CASH_TO_CASH'
  | 'CASH_TO_CASH_CLAIM'
  | 'AGENT_FUNDING'
  | 'AGENT_DEFUNDING'
  | 'EXTERNAL_BANK_TRANSFER';

export type AgentHistoryDirection = 'DEBIT' | 'CREDIT' | 'UNKNOWN';

export type AgentHistoryCounterparty =
  | { type: 'CUSTOMER'; name?: string; beneficiaryPhone?: string | null }
  | { type: 'AGENT'; name?: string }
  | { type: 'AGGREGATOR'; aggregatorId?: string | null }
  | { type: 'WORKFORCE' }
  | null;

export interface AgentHistoryCommission {
  commissionMinor: string;
  payable: boolean;
  treatment: string | null;
}

export interface AgentHistoryItem {
  id: string;
  type: string;
  status: string;
  amountMinor: string;
  currency: string;
  direction: string;
  createdAt: string;
  completedAt: string | null;
  reference: string | null;
  narration: string | null;
  feeMinor: string;
  vatMinor?: string;
  counterparty: AgentHistoryCounterparty;
  commission: AgentHistoryCommission | null;
  failureCode: string | null;
  failureMessage: string | null;
}

export interface AgentHistoryPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
}

export interface AgentUnifiedHistoryResponse {
  items: AgentHistoryItem[];
  pagination: AgentHistoryPagination;
}

export interface AgentTransactionsQuery {
  page?: number;
  limit?: number;
  type?: AgentHistoryType;
}

/** GET /agents/me/transactions — project-supported paging + type filter only. */
export async function getAgentTransactions(
  query: AgentTransactionsQuery = {},
): Promise<AgentUnifiedHistoryResponse> {
  const params = new URLSearchParams();
  if (query.page != null) params.set('page', String(query.page));
  if (query.limit != null) params.set('limit', String(query.limit));
  if (query.type) params.set('type', query.type);
  const qs = params.toString();
  return ApiClient.get<AgentUnifiedHistoryResponse>(
    `api/v1/agents/me/transactions${qs ? `?${qs}` : ''}`,
  );
}

/**
 * V1-AGENT-MOBILE-IDEMPOTENCY-PERSISTENCE-01.
 *
 * Distinguishes an AMBIGUOUS outcome (we genuinely do not know whether the backend already
 * committed the financial effect — a dropped/timed-out connection or a 5xx response, where the
 * request may have reached and been processed by the server before the response was lost) from
 * a DEFINITIVE one (a 4xx the server affirmatively rejected the request for: bad PIN, invalid
 * OTP, insufficient balance, validation failure, etc. — nothing was committed).
 *
 * Only an ambiguous outcome justifies keeping the original Idempotency-Key alive for reuse; a
 * definitive rejection means it is safe to let the Agent start a clean new logical operation.
 */
export function isAmbiguousOperationOutcome(error: unknown): boolean {
  if (error instanceof Error && error.name === 'NetworkError') {
    return true;
  }
  if (error instanceof Error && error.name === 'ApiError') {
    const status = (error as Error & { status?: number }).status;
    return typeof status === 'number' && status >= 500;
  }
  // Unknown/unexpected error shapes (e.g. a thrown non-ApiError like the client-side
  // "challenge missing" guard) are treated as definitive — they never reached the network.
  return false;
}

/**
 * User-facing message for API failures (§9 error handling):
 * raw server errors are not surfaced verbatim when not meaningful to an agent.
 */
/** Limits in the agent's words. */
const LIMIT_WORDS: Record<string, string> = {
  LIMIT_MIN_AMOUNT_NOT_MET: 'This amount is too small.',
  LIMIT_MAX_AMOUNT_EXCEEDED: 'This amount is more than the most allowed at one time.',
  LIMIT_DAILY_AMOUNT_EXCEEDED: 'This would go over the limit for today.',
  LIMIT_WEEKLY_AMOUNT_EXCEEDED: 'This would go over the limit for this week.',
  LIMIT_MONTHLY_AMOUNT_EXCEEDED: 'This would go over the limit for this month.',
  LIMIT_YEARLY_AMOUNT_EXCEEDED: 'This would go over the limit for this year.',
  LIMIT_DAILY_COUNT_EXCEEDED: 'There have been too many transactions today.',
  LIMIT_WEEKLY_COUNT_EXCEEDED: 'There have been too many transactions this week.',
  LIMIT_MONTHLY_COUNT_EXCEEDED: 'There have been too many transactions this month.',
  LIMIT_YEARLY_COUNT_EXCEEDED: 'There have been too many transactions this year.',
  LIMIT_WALLET_BALANCE_EXCEEDED: 'The customer’s wallet cannot hold this much.',
  LIMIT_FIRST_DAY_EXCEEDED: 'This is more than a new account may move on its first day.',
  CUSTOMER_DAILY_OUTBOUND_LIMIT_EXCEEDED: 'The customer has reached their limit for today.',
};
const SYSTEM_WORDS =
  /[A-Z]{3,}_[A-Z]|[0-9a-f]{8}-[0-9a-f]{4}-|\b(principal|idempotency|ledger|journal|institution\w*|capabilit\w*|minor units?|payload|null|undefined)\b/i;

/** The server's own sentence when it reads like one, otherwise a plain one. */
function plainRefusal(message: string, code?: string): string {
  if (code && LIMIT_WORDS[code]) return LIMIT_WORDS[code];
  if (/insufficient/i.test(message)) return 'There is not enough money for this.';
  return SYSTEM_WORDS.test(message)
    ? 'This could not be done. Check the details, or contact MonieNaija support.'
    : message;
}

export function describeApiError(error: unknown): string {
  if (error instanceof Error && error.name === 'ApiError') {
    const status = (error as Error & { status?: number }).status;
    const code = (error as Error & { code?: string }).code;
    if (status === 401) return 'You were signed out. Sign in again.';
    if (status === 403) return 'This is not switched on for your account.';
    // Missing Agent limit configuration is an operator action, not a transient outage: the
    // backend refuses the movement (503 LIMIT_PROFILE_MISSING) and retrying cannot help. Say what
    // happened and who can fix it instead of the generic 5xx "retry" copy.
    if (code === 'LIMIT_PROFILE_MISSING')
      return 'Your limits are not set yet, so nothing was sent. Contact MonieNaija support.';
    if (typeof status === 'number' && status >= 500)
      return 'The service is busy. Try again in a moment.';
    return plainRefusal(error.message, code);
  }
  if (error instanceof Error && error.name === 'NetworkError') {
    // A LOST RESPONSE IS NOT A FAILURE — AND NOT ONLY WHEN IT IS A TIMEOUT.
    //
    // `describeCashToCashError`, `describeCashOutError` and `describeCashToCashClaimError` all fall
    // through to this function for network errors, so this single branch decides what an Agent is
    // told whenever a financial request ends without an HTTP response.
    //
    // A timeout is the obvious ambiguous case: we stopped listening while the server may have been
    // committing. But it is not the only one. A connection dropped after the request bytes went out
    // — a lost response — produces the identical client-side rejection, and a generic transport
    // failure cannot be distinguished from one either. All of them mean "we do not know", and the
    // only honest instruction is to reconcile before submitting again.
    //
    // The sole case that may invite an immediate retry is a request we provably never sent, which
    // the client marks `not-sent` (body could not be serialised, so `fetch` was never reached).
    if ((error as Error & { outcomeUnknown?: boolean }).outcomeUnknown) {
      return (
        'The connection dropped, so we do not know yet whether this went through. ' +
        'Do not start another one. Look in History first, and contact support if it is not there.'
      );
    }
    return 'No internet. Check your connection and try again.';
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'Something went wrong. Try again.';
}

// ──────────────────────────────────────────────
// Transaction PIN Management (V1-AGENT-MOBILE-10)
// ──────────────────────────────────────────────

export interface AgentTransactionPinStatus {
  status: 'NOT_SET' | 'ACTIVE' | 'LOCKED';
  exists: boolean;
  accountLocked: boolean;
  pinVersion?: number;
  lastChangedAt?: string;
  failedCount?: number;
  lockedAt?: string;
  lockReason?: string;
}

export interface AgentSetPinResult {
  agentId: string;
  pinVersion: number;
  updatedAt: string;
}

export interface AgentVerifyPinResult {
  verified: boolean;
  reason?: string;
  locked?: boolean;
}

/** GET /agents/me/transaction-pin (V1-AGENT-MOBILE-10 / PIN-1). */
export async function getAgentTransactionPinStatus(): Promise<AgentTransactionPinStatus> {
  return ApiClient.get<AgentTransactionPinStatus>('api/v1/agents/me/transaction-pin');
}

/** POST /agents/me/transaction-pin (V1-AGENT-MOBILE-10 / PIN-2..3). PIN is NEVER persisted. */
export async function setAgentTransactionPin(
  pin: string,
  pinConfirmation?: string,
): Promise<AgentSetPinResult> {
  return ApiClient.post<AgentSetPinResult>(
    'api/v1/agents/me/transaction-pin',
    { pin, pinConfirmation },
    { preserveSessionOn401: true },
  );
}

/** POST /agents/me/transaction-pin/verify (V1-AGENT-MOBILE-10 / PIN-4). PIN is NEVER persisted. */
export async function verifyAgentTransactionPin(pin: string): Promise<AgentVerifyPinResult> {
  return ApiClient.post<AgentVerifyPinResult>(
    'api/v1/agents/me/transaction-pin/verify',
    { pin },
    { preserveSessionOn401: true },
  );
}

/**
 * POST /agents/me/transaction-pin/change (V1-AGENT-05). Atomically proves knowledge of the
 * CURRENT PIN and replaces it with a new one in a single server-side operation — the server
 * verifies currentPin via the SAME lockout machinery used for financial authorization before
 * rotating the PIN. This replaces the former client-orchestrated "verify then set" flow (two
 * separate requests), which could be bypassed by any client that skipped the verify call and
 * invoked the (now create-only) set endpoint directly. PIN is NEVER persisted on-device.
 */
export async function changeAgentTransactionPin(
  currentPin: string,
  newPin: string,
): Promise<AgentSetPinResult> {
  return ApiClient.post<AgentSetPinResult>(
    'api/v1/agents/me/transaction-pin/change',
    { currentPin, newPin },
    { preserveSessionOn401: true },
  );
}

/**
 * Safe translation of PIN management errors (V1-AGENT-MOBILE-10 / PIN-5).
 * Never exposes hashes, SQL traces, or internal server errors.
 */
export function describeTransactionPinError(error: unknown): string {
  if (error instanceof Error && error.name === 'ApiError') {
    const status = (error as Error & { status?: number }).status;
    const msg = error.message || '';
    if (status === 401) {
      if (isBearerSessionExpired401Message(msg)) {
        return 'You were signed out. Sign in again.';
      }
      if (/format/i.test(msg) || /invalid pin/i.test(msg)) {
        return 'Invalid PIN format. PIN must be 4 to 12 numeric digits.';
      }
      return 'Wrong PIN. Try again.';
    }
    if (status === 403) {
      if (/locked/i.test(msg)) {
        return 'Your PIN is locked after too many wrong tries. Contact support.';
      }
      return 'You cannot change the PIN on this account. Contact support.';
    }
    if (status === 400) {
      return msg || 'Invalid PIN request. Please check your input and try again.';
    }
    if (status === 409) {
      return 'You already have a PIN. Use Change transaction PIN.';
    }
    if (typeof status === 'number' && status >= 500) {
      return 'The service is busy. Try again in a moment.';
    }
    return describeApiError(error);
  }
  if (error instanceof Error && error.name === 'NetworkError') {
    return 'No internet. Check your connection and try again.';
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'Something went wrong. Try again.';
}

// ──────────────────────────────────────────────
// Agent Support Ticket Management (V1-AGENT-MOBILE-11)
// ──────────────────────────────────────────────

export type SupportTicketCategory =
  | 'FUNDING'
  | 'TRANSFER'
  | 'WALLET'
  | 'CASH_IN'
  | 'CASH_OUT'
  | 'CASH_TO_CASH'
  | 'PROFILE'
  | 'PIN'
  | 'AUTHENTICATION'
  | 'AGENT_FUNDING'
  | 'OUTLET'
  | 'TERMINAL'
  | 'OTHER';

export type SupportTicketPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type SupportTicketStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';

export interface AgentSupportTicket {
  id: string;
  reference: string;
  subject: string;
  category: SupportTicketCategory;
  description: string;
  status: SupportTicketStatus;
  priority: SupportTicketPriority;
  fundingRequestId?: string | null;
  relatedTransferId?: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
  closedAt?: string | null;
  version: number;
}

export interface AgentSupportTicketListResponse {
  items: AgentSupportTicket[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
  };
}

export interface CreateAgentSupportTicketInput {
  subject: string;
  category: SupportTicketCategory;
  description: string;
  priority?: SupportTicketPriority;
  fundingRequestId?: string;
  relatedTransferId?: string;
  idempotencyKey?: string;
}

export interface AgentSupportTicketMessage {
  id: string;
  ticketId: string;
  authorType: string;
  authorId: string;
  body: string;
  isInternal: boolean;
  createdAt: string;
  updatedAt: string;
}

/** GET /agents/me/support/tickets (V1-AGENT-MOBILE-11). */
export async function getAgentSupportTickets(
  page: number = 1,
  limit: number = 20,
): Promise<AgentSupportTicketListResponse> {
  return ApiClient.get<AgentSupportTicketListResponse>(
    `api/v1/agents/me/support/tickets?page=${page}&limit=${limit}`,
  );
}

/** GET /agents/me/support/tickets/:id (V1-AGENT-MOBILE-11). */
export async function getAgentSupportTicket(ticketId: string): Promise<AgentSupportTicket> {
  return ApiClient.get<AgentSupportTicket>(
    `api/v1/agents/me/support/tickets/${encodeURIComponent(ticketId)}`,
  );
}

/** POST /agents/me/support/tickets (V1-AGENT-MOBILE-11). */
export async function createAgentSupportTicket(
  input: CreateAgentSupportTicketInput,
): Promise<AgentSupportTicket> {
  const { idempotencyKey, ...body } = input;
  return ApiClient.post<AgentSupportTicket>(
    'api/v1/agents/me/support/tickets',
    body,
    idempotencyKey ? { idempotencyKey } : undefined,
  );
}

/** GET /agents/me/support/tickets/:id/messages (V1-AGENT-MOBILE-11). */
export async function getAgentSupportTicketMessages(
  ticketId: string,
): Promise<AgentSupportTicketMessage[]> {
  return ApiClient.get<AgentSupportTicketMessage[]>(
    `api/v1/agents/me/support/tickets/${encodeURIComponent(ticketId)}/messages`,
  );
}

/** POST /agents/me/support/tickets/:id/messages (V1-AGENT-MOBILE-11). */
export async function createAgentSupportTicketMessage(
  ticketId: string,
  body: string,
): Promise<AgentSupportTicketMessage> {
  return ApiClient.post<AgentSupportTicketMessage>(
    `api/v1/agents/me/support/tickets/${encodeURIComponent(ticketId)}/messages`,
    { body },
  );
}

/**
 * Safe translation of Support errors (V1-AGENT-MOBILE-11).
 * Never exposes SQL traces, internal server errors, or sensitive payload data.
 */
export function describeSupportError(error: unknown): string {
  if (error instanceof Error && error.name === 'ApiError') {
    const status = (error as Error & { status?: number }).status;
    const msg = error.message || '';
    if (status === 401) {
      return 'You were signed out. Sign in again.';
    }
    if (status === 403) {
      return 'You are not permitted to perform this support action.';
    }
    if (status === 404) {
      return 'The requested support ticket was not found.';
    }
    if (status === 409) {
      return 'This support request cannot be processed in its current state.';
    }
    if (status === 400) {
      return msg || 'Invalid support request. Please check your input and try again.';
    }
    if (typeof status === 'number' && status >= 500) {
      return 'The service is busy. Try again in a moment.';
    }
    return describeApiError(error);
  }
  if (error instanceof Error && error.name === 'NetworkError') {
    return 'No internet. Check your connection and try again.';
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'Something went wrong. Try again.';
}
