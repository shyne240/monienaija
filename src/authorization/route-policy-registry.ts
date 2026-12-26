import { Injectable } from '@nestjs/common';

import type { AuthorizationPolicy } from './authorization.types';

export type RouteAuthenticationMode =
  | 'PRINCIPAL'
  | 'WORKFORCE_ASSERTION'
  | 'WORKFORCE_SESSION'
  | 'PROVIDER_CALLBACK'
  | 'AGENT_LOGIN'
  | 'APPLICATION_ACCESS'
  | 'CUSTOMER_LOGIN'
  | 'SUPPORT_LOGIN';

export interface RoutePolicyInput {
  method: string;
  url: string;
  params?: Record<string, string | undefined>;
}

export interface RoutePolicyResolution {
  public: boolean;
  authenticationMode?: RouteAuthenticationMode;
  policy?: AuthorizationPolicy;
  resourceType: string;
  resourceId?: string;
  customerId?: string;
  agentId?: string;
  aggregatorId?: string;
  /** Preserve the controller's denied-function audit when this route is stopped by the guard. */
  auditDeniedWorkforceFunction?: boolean;
  /** Preserve this controller's 401 for non-workforce principals before evaluating catalogue gates. */
  rejectNonWorkforcePrincipalWith401?: boolean;
}

const PUBLIC_ROUTES = new Set([
  // Public read-only projection of active, Cash-to-Cash eligible physical outlets.
  'GET /api/v1/public/agents/cash-to-cash-outlets',
  'GET /api/v1/health',
  'GET /api/v1/health/ready',
  // REPORT-32 M-01 (remediated on integration/main-backend-frontend-20261030): the API version
  // metadata moved OFF this list. It used to be public even though the generic internal contract
  // (and this file's own generic-branch comment) declares `/internal/**` non-public, so an
  // anonymous caller could read current/supported API version headers from an internal path.
  // It is now an explicit catalogue-gated workforce read (see
  // INTERNAL_OPERATIONAL_ROUTE_POLICIES below). Public liveness/probe needs remain covered by
  // `GET /api/v1/health` and `GET /api/v1/health/ready`.
  // ARENA 4 — customer self-service credential recovery. Unauthenticated by design: the caller
  // holds no session yet. Authority is OTP-to-verified-phone + trusted identity evidence, enforced
  // inside the service; the response shape is enumeration-safe and nothing here issues a session.
  'GET /api/v1/customers/credential-recovery/policy',
  'POST /api/v1/customers/credential-recovery/challenges',
  'POST /api/v1/customers/credential-recovery/challenges/verify',
  'POST /api/v1/customers/credential-recovery/complete',
  // V1-CUSTOMER-ONBOARDING-01 — customer registration front door (decided hybrid model,
  // docs/V1-CUSTOMER-ONBOARDING-DECISION-01.md). Unauthenticated by design: no session-
  // bearing auth mode exists pre-registration. Abuse is bounded inside the registration
  // service (per-phone/per-IP token buckets, OTP lockout/cooldown); the surface can only
  // create DRAFT customers + verified phone metadata — never ACTIVE/wallets/credentials.
  'POST /api/v1/customers/registration/otp',
  'POST /api/v1/customers/registration/otp/verify',
  'POST /api/v1/customers/registration',
  'POST /api/v1/customers/registration-sessions/simulation-availability',
  'POST /api/v1/customers/registration-sessions/start',
  'POST /api/v1/customers/registration-sessions/otp',
  'POST /api/v1/customers/registration-sessions/otp/verify',
  'POST /api/v1/customers/registration-sessions/synthetic-profile',
  'POST /api/v1/customers/registration-sessions/synthetic-profile/status',
  'POST /api/v1/customers/registration-sessions/synthetic-verification',
  'POST /api/v1/customers/registration-sessions/synthetic-complete',
  'POST /api/v1/customers/registration-sessions/synthetic-credentials',
  'POST /api/v1/customers/registration-sessions/synthetic-credentials/status',
  'POST /api/v1/customers/registration-sessions/onboarding-route',
  // Mobile onboarding state: the authoritative NEW/CLAIM/RESUME_CLAIM/LOGIN/PENDING_REVIEW/
  // REJECTED/ACTIVATED read for the phone-verified registration session. Scoped by that
  // session's verified phone only (never a caller-supplied customer id) and returns no
  // identifiers, credentials or provider data.
  'POST /api/v1/customers/registration-sessions/onboarding-state',
  'POST /api/v1/customers/registration-sessions/claim-match',
  'POST /api/v1/customers/registration-sessions/claim-credentials',
  'POST /api/v1/customers/registration-sessions/onboarding-login',
  'POST /api/v1/customers/registration-sessions/onboarding-session',
  'POST /api/v1/customers/registration-sessions/onboarding-logout',
  'POST /api/v1/customers/registration-sessions/customer-kyc/status',
  'POST /api/v1/customers/registration-sessions/customer-kyc/availability',
  'POST /api/v1/customers/registration-sessions/customer-kyc/consent',
  'POST /api/v1/customers/registration-sessions/customer-kyc/consent/withdraw',
  'POST /api/v1/customers/registration-sessions/customer-kyc/verification',
  'POST /api/v1/customers/registration-sessions/consent',
  'POST /api/v1/customers/registration-sessions/consent/withdraw',
  'POST /api/v1/customers/registration-sessions/verification',
  'POST /api/v1/customers/registration-sessions/availability',
  'POST /api/v1/customers/registration-sessions/status',
  'POST /api/v1/customers/registration-sessions/revoke',
]);

/**
 * REPORT-32 H-01 / M-01 — explicit least-privilege policies for the internal operational read
 * surface.
 *
 * Before this table existed, every one of these paths fell through to the registry's generic
 * `/api/v1/internal/` catch-all, whose policy listed the four workforce principal *types* and
 * declared no function, role or scope gate. `RuntimeAccessGuard` only enforces gates a policy
 * explicitly declares, so a valid SUPPORT session (or any OPERATOR/SERVICE/PRIVILEGED session,
 * whatever catalogue role it actually held) could read deployment readiness, migration metadata,
 * reconciliation status, pending-outbox counts, safe configuration and API version metadata.
 * `OperationsController` already re-checked metrics/diagnostics/outbox at the controller with
 * `requireFunction`, but `ProductionController` performed no capability check at all.
 *
 * A principal type is authentication evidence, not an authorization decision. Each route below
 * therefore requires an explicit, existing catalogue function from
 * `src/authorization-catalogue/authorization-catalogue.seed.ts` — no function identifier is
 * invented here, and none of these grants is broader than the function's documented meaning:
 *
 *   - `diagnostics.view`  — "View operational diagnostics endpoints" (SUPER_ADMIN,
 *                           FINANCE_AUDITOR, OPERATIONS).
 *   - `reconciliation.view` — "View reconciliation run status/exceptions" (SUPER_ADMIN,
 *                           FINANCE_AUDITOR, TREASURY).
 *   - `metrics.view`      — "View operational metrics" (SUPER_ADMIN, FINANCE_AUDITOR, OPERATIONS).
 *   - `outbox.view`       — "View the transactional outbox/event delivery queue"
 *                           (SUPER_ADMIN, FINANCE_AUDITOR, OPERATIONS).
 *
 * `GET /internal/readiness` and `GET /internal/deployment` return the SAME payload
 * (`ProductionReadinessService.getReadiness()`), which embeds reconciliation PASS/WARNING/ERROR
 * alongside data-source, migration and pending-outbox state. They therefore require BOTH
 * `diagnostics.view` (schema/deployment diagnostics) and `reconciliation.view` (financial
 * reconciliation state) — an all-of gate, so they are reachable only by roles holding both, i.e.
 * SUPER_ADMIN and FINANCE_AUDITOR. OPERATIONS keeps metrics/diagnostics/outbox/configuration and
 * the public `/health/ready` probe; TREASURY (whose V1 grant is exactly `reconciliation.view`)
 * does not gain deployment or migration visibility from that single function.
 *
 * SUPPORT is deliberately absent from `allowedPrincipalTypes` for every route in this table: the
 * approved V1 SUPPORT scope is "read + funding-maker + support-queue only" (UAT-SEC-005 /
 * UAT-ADMIN-011) and a SUPPORT principal holds none of these function codes. Denial is therefore
 * doubly enforced — principal type, then function.
 *
 * This is a guard-level policy (defense in depth) layered on top of, never instead of, the
 * controller-level `requireFunction` checks in `OperationsController`. No controller check is
 * removed by this table, and no route is granted a capability it did not already declare.
 */
const INTERNAL_OPERATIONAL_ROUTE_POLICIES: Record<
  string,
  { resourceType: string; requiredFunctions: readonly string[] }
> = {
  'GET /api/v1/internal/readiness': {
    resourceType: 'internal-readiness',
    requiredFunctions: ['diagnostics.view', 'reconciliation.view'],
  },
  'GET /api/v1/internal/deployment': {
    resourceType: 'internal-deployment',
    requiredFunctions: ['diagnostics.view', 'reconciliation.view'],
  },
  'GET /api/v1/internal/configuration': {
    resourceType: 'internal-configuration',
    requiredFunctions: ['diagnostics.view'],
  },
  'GET /api/v1/internal/version': {
    resourceType: 'internal-version',
    requiredFunctions: ['diagnostics.view'],
  },
  'GET /api/v1/internal/metrics': {
    resourceType: 'internal-metrics',
    requiredFunctions: ['metrics.view'],
  },
  'GET /api/v1/internal/diagnostics': {
    resourceType: 'internal-diagnostics',
    requiredFunctions: ['diagnostics.view'],
  },
  'GET /api/v1/internal/outbox': {
    resourceType: 'internal-outbox',
    requiredFunctions: ['outbox.view'],
  },
};

/**
 * ARENA 3D — administrative banking routes.
 *
 * Each route maps to the narrowest capability that does its job. `banking.provider.view` is a read;
 * proposing, approving, running reconciliation and resolving an exception are four distinct
 * capabilities because they are four different risks. In particular, approval is not implied by
 * proposal: the whole point of a two-person governance control is that the proposer cannot approve
 * their own change, and giving one function both would silently defeat it.
 */
const BANKING_ADMIN_ROUTE_POLICIES: ReadonlyArray<{
  method: 'GET' | 'POST';
  /**
   * Anchored pattern. These routes carry path parameters, so an exact-string key would silently fail
   * to match and let the request fall through to the generic `/internal/` branch, which authenticates
   * a workforce caller without constraining the capability. Each pattern is anchored and the
   * parameter segment is deliberately narrow: `[0-9a-f-]{36}` cannot match a path traversal, a
   * wildcard or a nested route.
   */
  pattern: RegExp;
  resourceType: string;
  allowedPrincipalTypes: readonly ('OPERATOR' | 'SERVICE' | 'PRIVILEGED')[];
  requiredFunctions: readonly string[];
}> = [
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/banking\/providers$/,
    resourceType: 'banking-provider-readiness',
    allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    requiredFunctions: ['banking.provider.view'],
  },
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/banking\/capabilities$/,
    resourceType: 'banking-provider-capabilities',
    allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    requiredFunctions: ['banking.provider.view'],
  },
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/banking\/governance\/[0-9a-f-]{36}$/i,
    resourceType: 'banking-provider-governance',
    allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    requiredFunctions: ['banking.provider.view'],
  },
  {
    method: 'POST',
    pattern: /^\/api\/v1\/internal\/banking\/governance\/[0-9a-f-]{36}\/proposals$/i,
    resourceType: 'banking-provider-proposal',
    allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    requiredFunctions: ['banking.provider.propose'],
  },
  {
    // Approval is PRIVILEGED only. This is the two-person control: the proposer cannot approve, and a
    // separate function code means holding `propose` does not confer `approve`.
    method: 'POST',
    pattern:
      /^\/api\/v1\/internal\/banking\/governance\/[0-9a-f-]{36}\/proposals\/[0-9a-f-]{36}\/decide$/i,
    resourceType: 'banking-provider-approval',
    allowedPrincipalTypes: ['PRIVILEGED'],
    requiredFunctions: ['banking.provider.approve'],
  },
  // ---------------------------------------------------------------- credential profiles
  // Arena 9 — Monnify Sandbox/Live credential profiles for the Admin Web.
  //
  // Three distinct capabilities because they are three distinct risks: reading the masked status,
  // *supplying* a credential, and *publishing* one. Note that approval is PRIVILEGED-only and that the
  // pattern deliberately does not overlap the proposal routes below, so a wrong method cannot fall
  // through to a read policy.
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/banking\/credential-profiles$/,
    resourceType: 'banking-credential-profile',
    allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    requiredFunctions: ['banking.provider.view'],
  },
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/banking\/credential-profiles\/proposals$/,
    resourceType: 'banking-credential-profile',
    allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    requiredFunctions: ['banking.provider.view'],
  },
  {
    method: 'POST',
    pattern: /^\/api\/v1\/internal\/banking\/credential-profiles\/proposals$/,
    resourceType: 'banking-credential-proposal',
    allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
    requiredFunctions: ['banking.provider.propose'],
  },
  {
    method: 'POST',
    pattern:
      /^\/api\/v1\/internal\/banking\/credential-profiles\/proposals\/[0-9a-f-]{36}\/(?:approve|reject)$/i,
    resourceType: 'banking-credential-approval',
    allowedPrincipalTypes: ['PRIVILEGED'],
    requiredFunctions: ['banking.provider.approve'],
  },
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/banking\/reconciliation\/[0-9a-f-]{36}\/runs$/i,
    resourceType: 'banking-reconciliation-runs',
    allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    requiredFunctions: ['reconciliation.view'],
  },
  {
    method: 'POST',
    pattern: /^\/api\/v1\/internal\/banking\/reconciliation\/[0-9a-f-]{36}\/runs$/i,
    resourceType: 'banking-reconciliation-run',
    allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    requiredFunctions: ['banking.reconciliation.run'],
  },
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/banking\/reconciliation\/[0-9a-f-]{36}\/exceptions$/i,
    resourceType: 'banking-reconciliation-exceptions',
    allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    requiredFunctions: ['reconciliation.view'],
  },
  {
    method: 'POST',
    pattern: /^\/api\/v1\/internal\/banking\/reconciliation\/exceptions\/[^/]+\/resolve$/i,
    resourceType: 'banking-reconciliation-resolution',
    allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
    requiredFunctions: ['banking.reconciliation.resolve'],
  },
  // Bank → Wallet (Monnify interim). Reads use the existing reconciliation view function;
  // processing and governed decisions use the existing reconciliation resolve function. No new
  // function code or role grant is introduced by this journey.
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/banking\/bank-to-wallet\/transactions$/,
    resourceType: 'bank-to-wallet-transactions',
    allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    requiredFunctions: ['reconciliation.view'],
  },
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/banking\/bank-to-wallet\/exceptions\/[0-9a-f-]{36}$/i,
    resourceType: 'bank-to-wallet-exception',
    allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    requiredFunctions: ['reconciliation.view'],
  },
  {
    method: 'POST',
    pattern: /^\/api\/v1\/internal\/banking\/bank-to-wallet\/process$/,
    resourceType: 'bank-to-wallet-process',
    allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
    requiredFunctions: ['banking.reconciliation.resolve'],
  },
  {
    method: 'POST',
    pattern:
      /^\/api\/v1\/internal\/banking\/bank-to-wallet\/exceptions\/[0-9a-f-]{36}\/(decision|execute)$/i,
    resourceType: 'bank-to-wallet-exception-decision',
    allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
    requiredFunctions: ['banking.reconciliation.resolve'],
  },
  // Money that arrived and was never credited, plus the sources this deployment cannot answer.
  // Read-only and deliberately on `reconciliation.view`: adding a new catalogue function to serve a
  // screen would widen protected authority for operational convenience, which the mission forbids.
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/banking\/institution\/[0-9a-f-]{36}\/unresolved-funds$/,
    resourceType: 'banking-unresolved-funds',
    allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
    requiredFunctions: ['reconciliation.view'],
  },
];

/**
 * Admin Web Finance Operations.
 *
 * Every route here is a workforce *read*. The two write paths an operator can reach remain the
 * already-registered ones (`POST /ledger/journals/:id/reversal-request`, `POST
 * /ledger/journals/:id/reversal`, and the banking exception resolution route), so no new mutation
 * capability is created by this surface.
 *
 * The guard pins the function each route needs, and the controller re-checks the same function.
 * Institution scope is not expressible in a route policy because it is a per-row fact resolved
 * from `workforce_institution_assignments`; the service resolves it on every request and answers
 * 404 outside scope.
 */
const FINANCE_OPERATIONS_ROUTE_POLICIES: ReadonlyArray<{
  method: 'GET';
  pattern: RegExp;
  resourceType: string;
  requiredFunctions: readonly string[];
}> = [
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/finance-operations\/ledger\/journals$/,
    resourceType: 'finance-ledger-search',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/finance-operations\/ledger\/journals\/[0-9a-f-]{36}$/i,
    resourceType: 'finance-ledger-journal',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/ledger\/journals\/[0-9a-f-]{36}\/reversal-eligibility$/i,
    resourceType: 'finance-ledger-reversal-state',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/finance-operations\/transactions\/[^/]+\/journal$/i,
    resourceType: 'finance-transaction-journal-link',
    requiredFunctions: ['transaction.view'],
  },
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/finance-operations\/reconciliation\/institutions$/,
    resourceType: 'finance-reconciliation-institutions',
    requiredFunctions: ['reconciliation.view'],
  },
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/finance-operations\/reconciliation\/breaks$/,
    resourceType: 'finance-reconciliation-breaks',
    requiredFunctions: ['reconciliation.view'],
  },
];

/**
 * Finance → Reconciliation, "Platform Funds vs. Bank Balance".
 *
 * Dedicated table (not the shared FINANCE_OPERATIONS list) because the workflow is write-capable
 * in the record sense — a maker submits and a checker signs off — so each route declares its own
 * resource type. The catalogue gate is `ledger.view`, the same capability FINANCE_PREPARER /
 * FINANCE_CONTROLLER / SUPER_ADMIN / FINANCE_AUDITOR / TREASURY hold; there is deliberately no
 * invented function. Role gates (FINANCE_PREPARER records/submits, FINANCE_CONTROLLER reviews)
 * are enforced in the controller/service on top of this policy, and institution scope is resolved
 * from workforce_institution_assignments on every request.
 */
const PLATFORM_FUNDS_ROUTE_POLICIES: readonly Readonly<{
  method: string;
  pattern: RegExp;
  resourceType: string;
  requiredFunctions: readonly string[];
}>[] = [
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/finance-operations\/platform-funds\/scope$/,
    resourceType: 'finance-platform-funds-scope',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/finance-operations\/platform-funds\/settlement-accounts$/,
    resourceType: 'finance-platform-funds-settlement-accounts',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/finance-operations\/platform-funds\/comparisons$/,
    resourceType: 'finance-platform-funds-comparisons',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'POST',
    pattern: /^\/api\/v1\/internal\/finance-operations\/platform-funds\/comparisons\/preview$/,
    resourceType: 'finance-platform-funds-preview',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'POST',
    pattern: /^\/api\/v1\/internal\/finance-operations\/platform-funds\/comparisons$/,
    resourceType: 'finance-platform-funds-comparison-create',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/platform-funds\/comparisons\/[0-9a-f-]{36}$/i,
    resourceType: 'finance-platform-funds-comparison',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'PATCH',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/platform-funds\/comparisons\/[0-9a-f-]{36}$/i,
    resourceType: 'finance-platform-funds-comparison-update',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'POST',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/platform-funds\/comparisons\/[0-9a-f-]{36}\/timing-items$/i,
    resourceType: 'finance-platform-funds-timing-item-add',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'DELETE',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/platform-funds\/comparisons\/[0-9a-f-]{36}\/timing-items\/[0-9a-f-]{36}$/i,
    resourceType: 'finance-platform-funds-timing-item-remove',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'POST',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/platform-funds\/comparisons\/[0-9a-f-]{36}\/submit$/i,
    resourceType: 'finance-platform-funds-comparison-submit',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'POST',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/platform-funds\/comparisons\/[0-9a-f-]{36}\/review$/i,
    resourceType: 'finance-platform-funds-comparison-review',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/platform-funds\/comparisons\/[0-9a-f-]{36}\/snapshots$/i,
    resourceType: 'finance-platform-funds-snapshots',
    requiredFunctions: ['ledger.view'],
  },
];

/**
 * Provider Settlement Report & Statement Reconciliation (Arena 10).
 *
 * Strictly non-posting reconciliation evidence & review surface under `ledger.view`.
 * Write actions additionally enforce MFA + `FINANCE_PREPARER` (import/propose) and independent
 * `FINANCE_CONTROLLER` (review) inside `SettlementReconciliationService`, with dynamic institution
 * scope resolved on every request.
 */
const SETTLEMENT_RECONCILIATION_ROUTE_POLICIES: readonly Readonly<{
  method: string;
  pattern: RegExp;
  resourceType: string;
  requiredFunctions: readonly string[];
}>[] = [
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/overview$/,
    resourceType: 'finance-settlement-reconciliation-overview',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'POST',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/imports\/preview$/,
    resourceType: 'finance-settlement-reconciliation-import-preview',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'POST',
    pattern: /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/imports$/,
    resourceType: 'finance-settlement-reconciliation-import-create',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern: /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/imports$/,
    resourceType: 'finance-settlement-reconciliation-imports-list',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/imports\/[^/]+$/i,
    resourceType: 'finance-settlement-reconciliation-import-detail',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/transaction-matches$/,
    resourceType: 'finance-settlement-reconciliation-matches-list',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/transaction-matches\/[^/]+$/i,
    resourceType: 'finance-settlement-reconciliation-match-detail',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'POST',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/transaction-matches\/[^/]+\/propose$/i,
    resourceType: 'finance-settlement-reconciliation-match-propose',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'POST',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/transaction-matches\/[^/]+\/review$/i,
    resourceType: 'finance-settlement-reconciliation-match-review',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/settlement-batches$/,
    resourceType: 'finance-settlement-reconciliation-batches-list',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/settlement-batches\/[^/]+$/i,
    resourceType: 'finance-settlement-reconciliation-batch-detail',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'POST',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/settlement-batches\/[^/]+\/propose$/i,
    resourceType: 'finance-settlement-reconciliation-batch-propose',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'POST',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/settlement-batches\/[^/]+\/review$/i,
    resourceType: 'finance-settlement-reconciliation-batch-review',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/return-dispute-cases$/,
    resourceType: 'finance-settlement-reconciliation-cases-list',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'GET',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/return-dispute-cases\/[^/]+$/i,
    resourceType: 'finance-settlement-reconciliation-case-detail',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'POST',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/return-dispute-cases\/[^/]+\/propose$/i,
    resourceType: 'finance-settlement-reconciliation-case-propose',
    requiredFunctions: ['ledger.view'],
  },
  {
    method: 'POST',
    pattern:
      /^\/api\/v1\/internal\/finance-operations\/settlement-reconciliation\/return-dispute-cases\/[^/]+\/review$/i,
    resourceType: 'finance-settlement-reconciliation-case-review',
    requiredFunctions: ['ledger.view'],
  },
];

/**
 * REPORT-32 H-01 — the one internal read that keeps SUPPORT reach by explicit product decision.
 *
 * `GET /api/v1/internal/audit` is the generic audit listing. `OperationsController` intentionally
 * does not gate it behind `audit.view`, because a genuine SUPPORT workforce session is a proven,
 * pre-existing consumer (a22-admin-foundation "Audit reads via workforce and no sensitive fields"),
 * SUPPORT is not a catalogue-governed principal type, and withdrawing that capability would be an
 * unapproved reduction of SUPPORT's approved scope. The remediation decision (recorded in the
 * Report 32 remediation report) is to keep the capability but make it an explicit, documented
 * policy rather than an accident of the generic catch-all, so the reachable principal set for
 * audit is stated in one auditable place and cannot silently widen.
 *
 * The narrower `notification.provider.view` restriction on provider-configuration audit rows is
 * still enforced inside the controller, unchanged.
 */
const INTERNAL_AUDIT_READ = {
  resourceType: 'internal-audit-read',
  // REPORT-34 H-01-R2 — the approved SUPPORT exception is SUPPORT-only. It never implied that
  // every other workforce principal may read the audit trail: the catalogue assigns `audit.view`
  // to SUPER_ADMIN and FINANCE_AUDITOR, and deliberately not to OPERATIONS. So the route now
  // requires `audit.view` from every catalogue-governed workforce principal (OPERATOR, SERVICE,
  // PRIVILEGED) and exempts only the non-catalogue SUPPORT principal, whose read capability is
  // the expressly approved exception (UAT-SEC-005/UAT-ADMIN-011 scope plus a proven, pre-existing
  // consumer in a22-admin-foundation). Denial for CUSTOMER/AGENT/AGGREGATOR is unchanged.
  allowedPrincipalTypes: ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED'] as const,
  requiredFunctions: ['audit.view'] as const,
  requiredFunctionsExemptPrincipalTypes: ['SUPPORT'] as const,
};

// INTEGRATION (integration/main-backend-frontend-20261030) — constructs carried over from
// main (39a9e504, phase 16-20 production readiness). Two of main's four registry additions are
// deliberately NOT carried over; see docs/integration/20261030 for the recorded rationale.

/**
 * Customer credential exchange. Matched with an exact route shape so that no other
 * `/customers/:id/*` route is affected. The handler is responsible for credential verification,
 * generic failure responses and account lockout.
 */
const CUSTOMER_AUTHENTICATION_ROUTE =
  /^\/api\/v1\/customers\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/authenticate$/i;

/**
 * Fastify decodes percent-encoded static path segments before matching routes, but request.url
 * retains their encoded spelling. Decode each segment separately so an encoded `preferences`
 * (or `api`/`customers`) cannot fall through to a broader customer policy. Keep encoded slashes
 * inside their original segment, matching the router rather than inventing new path separators.
 */
function preferencePathCustomerId(path: string): string | undefined {
  const segments = path.split('/');
  if (segments.length < 6 || segments[0] !== '') return undefined;
  try {
    const [api, version, customers, id, preferences] = segments.slice(1, 6).map(decodeURIComponent);
    if (
      api === 'api' &&
      version === 'v1' &&
      customers === 'customers' &&
      id &&
      preferences === 'preferences'
    ) {
      return id;
    }
  } catch {
    // Malformed encodings cannot match a valid Fastify route; never manufacture an ID.
  }
  return undefined;
}

// INTEGRATION NOTE (integration/main-backend-frontend-20261030) — main's
// `CUSTOMER_SELF_SERVICE_ROUTES` / `CUSTOMER_REACHABLE_PRINCIPALS` / `INTERNAL_ACCESS_SCOPE`
// constructs are deliberately NOT carried into this registry. They made GET/POST
// /deposits, /withdrawals, /transfers and /wallets customer-reachable with
// `customerAccess: 'SELF'`, but on collection routes there is no resource customer id for the
// guard's SELF check to compare against, so customer scoping depends entirely on the controller
// calling main's `customerSelfId()` + `*ForCustomer()` service methods. The integrated V1
// financial controllers (Lineage A) do the opposite: they disable the generic command endpoints
// outright and gate reads behind catalogue function codes for workforce principals. Carrying
// main's registry entries without main's controllers would therefore have exposed unscoped
// collection reads to customer principals — a cross-customer disclosure gap, not a protection.
// Both halves of main's design are left dormant together and the choice is escalated: see
// docs/integration/20261030-CONTROLLED-INTEGRATION-REPORT.md (open item OI-01).

@Injectable()
export class RoutePolicyRegistry {
  resolve(input: RoutePolicyInput): RoutePolicyResolution {
    const method = input.method.toUpperCase();
    // REPORT-34 H-01-R1 — HTTP method normalization for policy resolution.
    //
    // The runtime adapter is Fastify, which (by default `exposeHeadRoutes: true`) answers a `HEAD`
    // request with the matching GET handler. Route policies, however, are keyed by an exact
    // `"<METHOD> <path>"` string, and only GET entries exist. Before this normalization a
    // `HEAD /api/v1/internal/readiness` (and every other GET-backed internal operational route)
    // matched no policy at all and fell through to the generic `/api/v1/internal/*` branch — which
    // admits SUPPORT and declares no function/role/scope gate. The handler still ran (Fastify
    // suppresses only the body, not the side effects), so SUPPORT could invoke readiness/
    // deployment/configuration/version handlers through HEAD while the GET path denied it. The
    // same alias gap applied to any other GET-backed route in the application.
    //
    // Resolving HEAD through the GET policy closes the alias globally, in one place, for every
    // current and future route: HEAD can never reach a policy broader than the one its GET
    // counterpart is given. This is a pure restriction — no route gains reach — and `action`
    // keeps the real request method so audit records stay accurate. Fastify never serves HEAD for
    // a POST/PUT/PATCH/DELETE-only handler, so this normalization has no effect there. Every
    // matching condition below (including the read-versus-write discrimination inside the
    // agents/classes, outlets/terminals and aggregator branches) uses `lookedUpMethod`, so a HEAD
    // request can only ever receive the policy its GET counterpart receives — never a write
    // policy, never a broader one.
    const lookedUpMethod = method === 'HEAD' ? 'GET' : method;
    const path = input.url.split('?', 1)[0] ?? input.url;
    if (PUBLIC_ROUTES.has(`${lookedUpMethod} ${path}`)) {
      return { public: true, resourceType: 'public-route' };
    }

    if (lookedUpMethod === 'POST' && path === '/api/v1/internal/a2/workforce/sessions') {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_ASSERTION',
        resourceType: 'a2-workforce-session-exchange',
      };
    }
    // V1-ADMIN-LOCAL-LOGIN-01 — LOCAL DEVELOPMENT ONLY real username/password front door for
    // Admin Web. Uses the identical authentication mode as the real OIDC exchange above
    // (unauthenticated at the HTTP layer, hard-gated on A2_WORKFORCE_ENABLED=true by
    // RuntimeAccessGuard); LocalAdminAuthenticationService then independently refuses outside
    // NODE_ENV=development/test regardless of this route ever being reachable.
    if (
      lookedUpMethod === 'POST' &&
      path === '/api/v1/internal/a2/workforce/local-admin-sessions'
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_ASSERTION',
        resourceType: 'a2-workforce-local-admin-login',
      };
    }
    if (path.startsWith('/api/v1/internal/a2/workforce/')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'a2-workforce-administration',
      };
    }

    // ------------------------------------------------------------------ ARENA 3D banking
    // Provider webhook ingress. Authentication is the provider's HMAC over the exact received
    // bytes, verified before anything is persisted; there is no bearer session to check and no
    // workforce principal involved. Nothing here may be acknowledged before its record is durable,
    // which is why this is registered as a provider callback rather than as a public route: public
    // routes bypass the guard entirely, and this one must still reach a controlled handler that can
    // refuse and answer 401.
    if (lookedUpMethod === 'POST' && path === '/api/v1/webhooks/monnify') {
      return {
        public: false,
        authenticationMode: 'PROVIDER_CALLBACK',
        resourceType: 'banking-provider-webhook',
        policy: {
          resourceType: 'banking-provider-webhook',
          action: 'banking:webhook:receive',
          allowedPrincipalTypes: ['SERVICE'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Administrative banking surface. Every route is listed explicitly and none is left to the
    // generic `/internal/` fall-through: that branch authenticates a caller without constraining
    // what they may do, so an unregistered banking route would be reachable by any workforce
    // principal. Each entry names its own resource type so an audit record identifies the concern.
    const bankingAdmin = BANKING_ADMIN_ROUTE_POLICIES.find(
      (route) => route.method === lookedUpMethod && route.pattern.test(path),
    );
    if (bankingAdmin) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: bankingAdmin.resourceType,
        policy: {
          resourceType: bankingAdmin.resourceType,
          action: `${method}:${path}`,
          // Approval of a banking provider *credential* is the one banking route where the
          // capability is not enough: the catalogue grants `banking.provider.approve` to
          // FINANCE_CONTROLLER, and a Super Admin who both proposes and approves would complete
          // both halves of a two-person control alone. Narrowed here as well as in the service, so
          // the refusal happens before the handler runs.
          allowedPrincipalTypes: [...bankingAdmin.allowedPrincipalTypes],
          requiredFunctions: [...bankingAdmin.requiredFunctions],
          ...(bankingAdmin.resourceType === 'banking-credential-approval'
            ? { requiredRoles: ['FINANCE_CONTROLLER'] }
            : {}),
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Fail closed under the credential-profile prefix. Every route in this surface is listed above;
    // anything else beneath it (a typo, an unlisted sub-path, a future route someone forgot to
    // register) must refuse rather than inherit the generic internal branch, which authenticates a
    // caller without constraining what they may do. This is a denial, never a widening.
    if (
      path === '/api/v1/internal/banking/credential-profiles' ||
      path.startsWith('/api/v1/internal/banking/credential-profiles/')
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'banking-credential-profile-unlisted',
        policy: {
          resourceType: 'banking-credential-profile-unlisted',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['PRIVILEGED'],
          // No catalogue function can satisfy this: the route is not implemented.
          requiredFunctions: ['banking.credential-profile.unlisted-route'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Admin Web Finance Operations. Registered explicitly (with a function gate) rather than left
    // to the generic `/internal/` branch, which authenticates a caller without constraining what
    // they may read. Denials here are audited as denied workforce functions.
    const financeOperations = FINANCE_OPERATIONS_ROUTE_POLICIES.find(
      (route) => route.method === lookedUpMethod && route.pattern.test(path),
    );
    if (financeOperations) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: financeOperations.resourceType,
        policy: {
          resourceType: financeOperations.resourceType,
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [...financeOperations.requiredFunctions],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Platform Funds vs. Bank Balance. Registered explicitly like the Finance Operations table:
    // function gate `ledger.view`, denials audited as denied workforce functions. Every pattern is
    // listed — none falls through to the generic `/internal/` branch, which authenticates without
    // constraining what the caller may do.
    const platformFunds = PLATFORM_FUNDS_ROUTE_POLICIES.find(
      (route) => route.method === lookedUpMethod && route.pattern.test(path),
    );
    if (platformFunds) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: platformFunds.resourceType,
        policy: {
          resourceType: platformFunds.resourceType,
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [...platformFunds.requiredFunctions],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    const settlementReconciliation = SETTLEMENT_RECONCILIATION_ROUTE_POLICIES.find(
      (route) => route.method === lookedUpMethod && route.pattern.test(path),
    );
    if (settlementReconciliation) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: settlementReconciliation.resourceType,
        policy: {
          resourceType: settlementReconciliation.resourceType,
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [...settlementReconciliation.requiredFunctions],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    if (lookedUpMethod === 'POST' && path === '/api/v1/internal/partner-callbacks/nibss-nip') {
      return {
        public: false,
        authenticationMode: 'PROVIDER_CALLBACK',
        resourceType: 'external-partner-callback',
        policy: {
          resourceType: 'external-partner-callback',
          action: 'partner:callback:receive',
          allowedPrincipalTypes: ['SERVICE'],
          customerAccess: 'NONE',
        },
      };
    }

    // Customer App — login is unauthenticated (CUSTOMER_LOGIN)
    if (
      lookedUpMethod === 'POST' &&
      (path === '/api/v1/customers/sessions' || path === '/api/v1/customers/login')
    ) {
      return {
        public: false,
        authenticationMode: 'CUSTOMER_LOGIN',
        resourceType: 'customer-session',
      };
    }

    // Customer initial-credential rotation (V1-CUSTOMER-CREDENTIALS-01) — unauthenticated
    // like login: the customer proves the temporary password and receives its first session
    // only AFTER rotation completes inside this handler. No bearer token exists yet.
    if (lookedUpMethod === 'POST' && path === '/api/v1/customers/credentials/rotate') {
      return {
        public: false,
        authenticationMode: 'CUSTOMER_LOGIN',
        resourceType: 'customer-credential-rotation',
      };
    }
    // Mission 25G: preferences include security/biometric settings and their history. No
    // approved workforce preference capability exists: `customer.view` covers profile/KYC tier,
    // not this data. Apply CUSTOMER SELF to every method and descendant, before even the `me`
    // catch-all: `/customers/me/preferences` is not a supported self-service alias.
    const preferenceCustomerId = preferencePathCustomerId(path);
    if (preferenceCustomerId !== undefined) {
      const customerId = input.params?.id;
      // AuthorizationService's general SELF check deliberately skips absent resource IDs.
      // Here, an absent or inconsistent router parameter must instead deny every principal.
      const boundToPath = Boolean(customerId && customerId === preferenceCustomerId);
      return {
        public: false,
        resourceType: 'customer-preference',
        resourceId: customerId,
        customerId,
        policy: {
          resourceType: 'customer-preference',
          action: `${method}:${path}`,
          allowedPrincipalTypes: boundToPath ? ['CUSTOMER'] : [],
          customerAccess: 'SELF',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Customer App — self routes are strictly CUSTOMER SELF (A23). Must be before generic customers check.
    if (path === '/api/v1/customers/me' || path.startsWith('/api/v1/customers/me/')) {
      return {
        public: false,
        resourceType: 'customer',
        policy: {
          resourceType: 'customer',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['CUSTOMER'],
          customerAccess: 'SELF',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }
    // Customer lifecycle transitions (PATCH /customers/:id) are privileged workforce
    // operations (S-FIX-01, audit contradiction C-3). UpdateCustomerDto carries lifecycle
    // status only: a CUSTOMER SELF principal must not self-activate / self-unsuspend /
    // self-close merely by supplying its own customer id. Workforce session required;
    // Customer/Agent bearer tokens are denied (authenticated principal cross-check).
    // SUPPORT is excluded from this branch (UAT-DEFECT-001 fix): per the authoritative
    // V1 UAT catalogue (UAT-SEC-005 / UAT-ADMIN-011) the SUPPORT scope is
    // "read + funding-maker + support-queue only" — lifecycle transitions are
    // OPERATOR/SERVICE/PRIVILEGED only, mirroring the agent-lifecycle branch's
    // SUPPORT-exclusion recorded below (V1-003 decision).
    // Self-service remains available under /customers/me/* (checked above).
    if (lookedUpMethod === 'PATCH' && /^\/api\/v1\/customers\/(?!me(?:\/|$))[^/]+$/.test(path)) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'customer-lifecycle',
        policy: {
          resourceType: 'customer-lifecycle',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }
    // Bare /customers list + create (no :id segment). This is the same admin/back-office
    // customer-servicing surface as the generic `/customers/:id` branch below (same
    // allowedPrincipalTypes, already declared there) but listing/creating customers never
    // targets an existing customerId, so there is no "self" resource to scope against —
    // `customerAccess: 'NONE'` is accurate rather than a functional restriction (the
    // customer-scope check only ever engages when a resource customerId is present).
    // V1-ADMIN-FULL-SURFACE-AUDIT-01: this exact path previously had no dedicated branch at
    // all and fell to the final catch-all below, whose `requiredScopes: ['internal:access']`
    // is never granted to any principal — meaning the bare list/create endpoints were
    // unreachable by design for everyone, not just workforce principals.
    // SUPPORT is deliberately excluded from both branches below (not just CUSTOMER/OPERATOR/
    // SERVICE/PRIVILEGED as previously declared). Per the authoritative V1 UAT catalogue
    // (UAT-SEC-005 / UAT-ADMIN-011, see the lifecycle-PATCH comment above) SUPPORT's scope is
    // "read + funding-maker + support-queue only" — it must not read or write arbitrary
    // customer PII/records through this general-purpose customer domain surface at all, only
    // through its own dedicated, narrowly-scoped controllers (support tickets, phone
    // verification, etc. under /internal/customers and /customers/me/support). This was
    // previously an inert over-grant (the guard bug made the whole branch unreachable by any
    // workforce/SUPPORT principal, so it never mattered); it is corrected here in the same
    // change that fixes guard reachability, per the explicit real-HTTP regression test in
    // test/v1-harden-01-support-adversarial.integration.spec.ts ("a real SUPPORT bearer token
    // cannot read or modify an arbitrary customer record via the customer API" — written in
    // advance against exactly this guard fallback fix).
    if (path === '/api/v1/customers') {
      return {
        public: false,
        resourceType: 'customer',
        policy: {
          resourceType: 'customer',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['CUSTOMER', 'OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
        },
      };
    }

    // Compliance cases are highly restricted workforce records, not customer self-service.
    // The class-level case guard checks the applicable database-backed function/access type;
    // the service also scopes every case and child record to its customer and category.
    if (/^\/api\/v1\/customers\/[^/]+\/compliance-cases(?:\/.*)?$/.test(path)) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'customer-compliance-case',
        resourceId: input.params?.caseId,
        customerId: input.params?.id,
        policy: {
          resourceType: 'customer-compliance-case',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
          customerAccess: 'SELF',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Secure Proof of Address documents are workforce-only and never inherit the customer
    // self-service policy. The controller additionally requires the dedicated catalogue
    // function for each metadata, upload, content, withdrawal, and archive operation.
    if (/^\/api\/v1\/customers\/[^/]+\/proof-of-address(?:\/.*)?$/.test(path)) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'customer-proof-of-address',
        resourceId: input.params?.submissionId,
        customerId: input.params?.customerId,
        policy: {
          resourceType: 'customer-proof-of-address',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          // Workforce principals do not carry customerAccess=ANY; SELF is the established
          // workforce route scope here (the principal-type allowlist excludes customer self-service).
          // The controller also requires a dedicated PoA function and the service scopes every row
          // by both customerId and submissionId.
          customerAccess: 'SELF',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // INTEGRATION: main's phase 16-20 customer credential exchange. Marked public because the
    // caller has no session yet; the handler (CustomerSessionController.authenticate) performs
    // the credential verification, generic failure responses, account lockout and the bounded
    // per-client-address / per-account rate limiting. Without this entry the route falls to the
    // generic `/customers/:id` branch below, whose customerAccess:'SELF' policy demands a bearer
    // token and makes the login route unreachable.
    if (lookedUpMethod === 'POST' && CUSTOMER_AUTHENTICATION_ROUTE.test(path)) {
      return { public: true, resourceType: 'customer-authentication' };
    }

    if (lookedUpMethod === 'POST' && /^\/api\/v1\/customers\/[^/]+\/kyc-assessment$/.test(path)) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'customer-kyc-assessment',
        policy: {
          resourceType: 'customer-kyc-assessment',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Customer risk-profile reads contain sensitive risk assessments, but the generic customer
    // route authenticates workforce sessions without checking a catalogue capability. Require
    // the implemented `compliance.manage_risk_profile` function on these two exact read routes;
    // its catalogue grants are limited to SUPER_ADMIN and COMPLIANCE. This function-backed
    // policy is deliberately GET-only so profile writes and neighboring customer routes retain
    // their existing behavior. AuthorizationService evaluates the workforce allowlist and
    // function together before either handler can return profile or history data.
    if (
      lookedUpMethod === 'GET' &&
      /^\/api\/v1\/customers\/[^/]+\/risk-profile(?:\/history)?$/.test(path)
    ) {
      const riskProfileCustomerId = input.params?.id;
      return {
        public: false,
        resourceType: 'customer-risk-profile',
        resourceId: riskProfileCustomerId,
        customerId: riskProfileCustomerId,
        policy: {
          resourceType: 'customer-risk-profile',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['compliance.manage_risk_profile'],
          // SELF is the established policy value for a workforce identity to access a
          // customer-addressed administrative resource; the principal allowlist above excludes
          // CUSTOMER, and only the required function grants this cross-customer capability.
          customerAccess: 'SELF',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    const customerId = input.params?.id;
    if (path.startsWith('/api/v1/customers/')) {
      return {
        public: false,
        resourceType: 'customer',
        resourceId: customerId,
        customerId,
        policy: {
          resourceType: 'customer',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['CUSTOMER', 'OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'SELF',
        },
      };
    }

    // Agent authentication HTTP surface (A7) — Agent-owned routes
    // Login is unauthenticated (AGENT_LOGIN) and must not require a bearer token.
    if (lookedUpMethod === 'POST' && path === '/api/v1/agents/sessions') {
      return {
        public: false,
        authenticationMode: 'AGENT_LOGIN',
        resourceType: 'agent-session',
      };
    }
    if (lookedUpMethod === 'POST' && path === '/api/v1/agents/login') {
      return {
        public: false,
        authenticationMode: 'AGENT_LOGIN',
        resourceType: 'agent-session',
      };
    }

    // Agent initial-credential rotation (V1-AGENT-CREDENTIALS-01) — unauthenticated like
    // login: the Agent proves the temporary password and receives its first session only
    // AFTER rotation completes inside this handler. No bearer token exists yet.
    if (lookedUpMethod === 'POST' && path === '/api/v1/agents/credentials/rotate') {
      return {
        public: false,
        authenticationMode: 'AGENT_LOGIN',
        resourceType: 'agent-credential-rotation',
      };
    }

    // Recipient resolution — A9: typed CUSTOMER vs AGENT resolution by receiving number / phone
    // Preserve Customer phone + MonieNaija resolution; block PENDING/rejected/deleted/terminated at service layer.
    if (path.startsWith('/api/v1/recipients/')) {
      return {
        public: false,
        resourceType: 'recipient-resolution',
        policy: {
          resourceType: 'recipient-resolution',
          action: `${method}:${path}`,
          allowedPrincipalTypes: [
            'CUSTOMER',
            'AGENT',
            'SUPPORT',
            'OPERATOR',
            'SERVICE',
            'PRIVILEGED',
          ],
          customerAccess: 'ANY',
          agentAccess: 'ANY',
        },
      };
    }

    // A8 application creation remains public. Subsequent applicant access uses the one-time
    // capability returned at creation; workforce review uses its own catalogue function.
    if (lookedUpMethod === 'POST' && path === '/api/v1/agents/applications') {
      return {
        public: false,
        authenticationMode: 'AGENT_LOGIN',
        resourceType: 'agent-application',
      };
    }
    if (path.startsWith('/api/v1/agents/applications/')) {
      return {
        public: false,
        authenticationMode: 'APPLICATION_ACCESS',
        resourceType: 'agent-application',
      };
    }

    // Outlets & Terminals via Aggregator — internal privileged (A20)
    // Must be checked before generic aggregator block; Aggregator context is via A18 relationship
    if (
      (lookedUpMethod === 'POST' &&
        /^\/api\/v1\/internal\/aggregators\/[^/]+\/agents\/[^/]+\/outlets$/.test(path)) ||
      (lookedUpMethod === 'POST' &&
        /^\/api\/v1\/internal\/aggregators\/[^/]+\/agents\/[^/]+\/terminals$/.test(path))
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: path.includes('/terminals') ? 'agent-terminal' : 'agent-outlet',
        policy: {
          resourceType: path.includes('/terminals') ? 'agent-terminal' : 'agent-outlet',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['agent.manage_outlets_terminals'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Aggregator management — internal privileged (A18 foundation). No public aggregator creation.
    // Inactive/terminated aggregators cannot perform restricted operations (checked in service layer).
    // Aggregator as a principal type is distinct from Agent/Customer; do not grant AGENT SELF.
    if (path.startsWith('/api/v1/internal/aggregators')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'aggregator',
        policy: {
          resourceType: 'aggregator',
          action: `${method}:${path}`,
          allowedPrincipalTypes:
            lookedUpMethod === 'GET'
              ? ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED']
              : ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          ...(lookedUpMethod === 'GET' ? {} : { requiredFunctions: ['aggregator.manage'] }),
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Aggregator self routes (if later authentication is introduced) would be handled here.
    // A18 does not expose aggregator login; foundation only. See AggregatorService docs.

    // Arena 14 — institutional KYC tier-limit policy has its own authorization contract. It is
    // nested under /institutions, but proposal and checker writes are limit.modify operations, not
    // institution.manage operations. Keep this before the broader institution branch so the menu's
    // FINANCE_PREPARER and FINANCE_CONTROLLER paths reach the service's matching function/role/MFA
    // checks without widening general institution administration.
    if (
      /^\/api\/v1\/internal\/institutions\/[^/]+\/kyc-tier-limit-policy(?:\/proposals(?:\/[^/]+\/(?:approve|reject))?|\/proposed-nigeria-mobile-money-defaults)?$/.test(
        path,
      )
    ) {
      const isRead = lookedUpMethod === 'GET';
      const isDecision = /\/proposals\/[^/]+\/(?:approve|reject)$/.test(path);
      // Who may propose follows the ticked function, checked by the service itself.
      const requiredRole = isDecision ? 'FINANCE_CONTROLLER' : undefined;
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'institution-kyc-tier-limit-policy',
        policy: {
          resourceType: 'institution-kyc-tier-limit-policy',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
          requiredFunctions: [isRead ? 'limit.view' : 'limit.modify'],
          ...(requiredRole ? { requiredRoles: [requiredRole] } : {}),
          ...(isRead ? {} : { minimumAssurance: 'MFA' as const }),
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // ARENA 4 Phase 1 — institutional foundation. Registered governed actions
    // INSTITUTION_AGENT_AFFILIATION_CHANGE / FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE are executed
    // through these routes, so the guard binds each write to the same catalogue function the
    // controller enforces (defense in depth, exactly like the agent routes below). Reads require
    // `institution.view`; the cross-institution attribution report requires the explicit
    // platform marker `institution.attribution.view`. Institution *scope* itself is resolved at
    // request time inside the controller/service, never from the token.
    if (
      path === '/api/v1/internal/institutions' ||
      path.startsWith('/api/v1/internal/institutions/')
    ) {
      const isRead = lookedUpMethod === 'GET' || lookedUpMethod === 'HEAD';
      let requiredFunction = 'institution.view';
      if (isRead) {
        requiredFunction = path.startsWith('/api/v1/internal/institutions/attribution-gaps')
          ? 'institution.attribution.view'
          : /\/enrolments\/customer-options$/.test(path)
            ? 'institution.enrolment.prepare'
            : /\/wallet-attributions\/options$/.test(path)
              ? 'institution.attribution.prepare'
              : 'institution.view';
      } else if (/\/workforce(?:\/|$)/.test(path)) {
        requiredFunction = 'institution.workforce.assign';
      } else if (/\/lifecycle\/request$/.test(path)) {
        requiredFunction = 'institution.lifecycle.prepare';
      } else if (/\/lifecycle$/.test(path)) {
        requiredFunction = 'institution.lifecycle.approve';
      } else if (/\/enrolments\/execute$/.test(path)) {
        // ARENA 4 Phase 2 — enrolment checker step.
        requiredFunction = 'institution.enrolment.approve';
      } else if (/\/enrolments$/.test(path)) {
        requiredFunction = 'institution.enrolment.prepare';
      } else if (/\/wallet-attributions\/execute$/.test(path)) {
        // ARENA 4 Phase 2 — attribution checker step.
        requiredFunction = 'institution.attribution.approve';
      } else if (/\/wallet-attributions$/.test(path)) {
        requiredFunction = 'institution.attribution.prepare';
      } else if (/\/ledger-accounts$/.test(path)) {
        requiredFunction = 'institution.manage';
      } else {
        requiredFunction = 'institution.manage';
      }
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'financial-institution',
        policy: {
          resourceType: 'financial-institution',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [requiredFunction],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // ARENA 4 Phase 2 — institutional financial ownership support routes. Platform-level ledger
    // administration, cross-entity enrolment/attribution reads and the financial-context probe all
    // require the explicit platform markers; institution-scoped writes stay on the routes above.
    // ARENA 4 Phase 3 — console read: the cross-agent affiliation directory answers questions
    // about every institution's agents (and about unaffiliated agents), so it stays behind the
    // explicit platform marker.
    if (
      path === '/api/v1/internal/institution-agent-directory' ||
      path.startsWith('/api/v1/internal/institution-agent-directory/')
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'institution-agent-directory',
        policy: {
          resourceType: 'institution-agent-directory',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['institution.attribution.view'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    if (
      path === '/api/v1/internal/institution-ledger' ||
      path.startsWith('/api/v1/internal/institution-ledger/')
    ) {
      const isRead = lookedUpMethod === 'GET' || lookedUpMethod === 'HEAD';
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'institutional-ledger',
        policy: {
          resourceType: 'institutional-ledger',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [isRead ? 'institution.attribution.view' : 'institution.manage'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    if (
      path === '/api/v1/internal/institution-enrolments' ||
      path.startsWith('/api/v1/internal/institution-enrolments/')
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'customer-institution-enrolment',
        policy: {
          resourceType: 'customer-institution-enrolment',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['institution.attribution.view'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    if (
      path === '/api/v1/internal/financial-context' ||
      path.startsWith('/api/v1/internal/financial-context/')
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'financial-context',
        policy: {
          resourceType: 'financial-context',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['institution.attribution.view'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    if (
      path === '/api/v1/internal/agent-affiliations' ||
      path.startsWith('/api/v1/internal/agent-affiliations/')
    ) {
      const requiredFunction =
        lookedUpMethod === 'GET' || lookedUpMethod === 'HEAD'
          ? 'institution.attribution.view'
          : path.endsWith('/request')
            ? 'institution.affiliation.prepare'
            : 'institution.affiliation.approve';
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'agent-institution-affiliation',
        policy: {
          resourceType: 'agent-institution-affiliation',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [requiredFunction],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // V1-SPRINT3-AGENT-HISTORY-API-01 (ARENA 3): workforce read of an Agent's unified
    // transaction history (AdminAgentController). The payload is transaction data, so this
    // route requires BOTH catalogue functions (all-of requiredFunctions): agent.view AND
    // transaction.view. Holding only one is denied 403 FUNCTION_MISSING in the guard,
    // before the controller reads any history. SUPPORT is excluded (it holds no
    // agent-domain functions by policy). Declared here for defense in depth; the
    // controller enforces the identical all-of gate via requireFunction.
    if (
      lookedUpMethod === 'GET' &&
      /^\/api\/v1\/internal\/agents\/[^/]+\/transactions$/.test(path)
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'agent-transaction-history',
        policy: {
          resourceType: 'agent-transaction-history',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['agent.view', 'transaction.view'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // V1-SPRINT2-AUTHZ-01 (ARENA 3): internal Agent receiving-number reads.
    // docs/V1/V1-PHASE1-AGENT-SECURITY-IMPLEMENTATION-01.md §"Applications and function
    // permissions": "Internal receiving-number reads require agent.view." Previously this
    // route fell through to the generic /api/v1/internal/ branch below, which admits ANY
    // workforce principal type (including SUPPORT) with no catalogue function at all —
    // insufficient authorization for an Agent funding-identifier read. SUPPORT is excluded
    // here (it holds no agent-domain functions by policy, see
    // support-authentication.service.ts principalFor) and the read is bound to the
    // agent.view catalogue function, matching the classes GET gate below.
    if (
      lookedUpMethod === 'GET' &&
      /^\/api\/v1\/internal\/agents\/[^/]+\/receiving-number$/.test(path)
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'agent-receiving-number',
        policy: {
          resourceType: 'agent-receiving-number',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['agent.view'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // V1-AGENT-CLASS-LIFECYCLE-01 — governed Agent class lifecycle.
    //
    // MUST precede three separate generic branches further down this method:
    //   1. the agents-detail GET branch (`/internal/agents/:id`), which would otherwise treat
    //      `/internal/agents/<uuid>/class` as a detail read;
    //   2. `/internal/agents/classes` (the class CATALOGUE), which any `:id`-less `classes`
    //      pattern could otherwise absorb;
    //   3. the catch-all `/api/v1/internal/` fallback, which allows SUPPORT/OPERATOR/SERVICE/
    //      PRIVILEGED with NO required function — a governed reclassification must never be
    //      reachable without `agent.manage_classes`.
    //
    // Reads (readiness, history, impact preview, current class) are investigations: `agent.view`
    // with SUPPORT included. The switch is a mutation and requires `agent.manage_classes`; the
    // controller additionally refuses a read-only principal. `auditDeniedWorkforceFunction` records
    // guard-level denials, matching the customer-class branch.
    if (
      /^\/api\/v1\/internal\/agents\/[^/]+\/class(?:\/(?:history|readiness|impact-preview))?$/.test(
        path,
      )
    ) {
      const read = lookedUpMethod === 'GET';
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'agent-class-transition',
        auditDeniedWorkforceFunction: true,
        policy: {
          resourceType: 'agent-class-transition',
          action: `${method}:${path}`,
          allowedPrincipalTypes: read
            ? ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED']
            : ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [read ? 'agent.view' : 'agent.manage_classes'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Onboarding default lookup for the class catalogue. Read-only and required to answer "is there
    // an approved default?" without the console keeping its own copy of the rule. Declared here so
    // the literal `classes/default` path cannot be absorbed by the `classes/:id` catalogue read.
    if (path === '/api/v1/internal/agents/classes/default') {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'agent-class-default',
        auditDeniedWorkforceFunction: true,
        policy: {
          resourceType: 'agent-class-default',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['agent.view'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Customer class governance is distinct from generic customer inspection routes.
    // auditDeniedWorkforceFunction ensures guard-level 403 denials record an audit event.
    if (
      /^\/api\/v1\/internal\/customer-classes(?:\/tier-defaults\/proposals(?:\/[^/]+\/execute)?|\/[^/]+)?$/.test(
        path,
      ) ||
      /^\/api\/v1\/internal\/customers\/[^/]+\/class(?:\/history)?$/.test(path)
    ) {
      const read = lookedUpMethod === 'GET';
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'customer-class',
        auditDeniedWorkforceFunction: true,
        policy: {
          resourceType: 'customer-class',
          action: `${method}:${path}`,
          allowedPrincipalTypes: read
            ? ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED']
            : ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [read ? 'customer.view' : 'customer.manage_classes'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    if (/^\/api\/v1\/internal\/agents\/classes(?:\/[^/]+)?$/.test(path)) {
      const functionCode = lookedUpMethod === 'GET' ? 'agent.view' : 'agent.manage_classes';
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'agent-class',
        policy: {
          resourceType: 'agent-class',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [functionCode],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Agent funding maker commands. They create pending requests only; Decision 7's
    // AGENT_NETWORK_MANAGER/FINANCE_CONTROLLER governance is checked again by the controller
    // and the funding service before any journal can post.
    if (
      (lookedUpMethod === 'POST' &&
        /^\/api\/v1\/internal\/agents\/[^/]+\/(fund|defund|fund-request|defund-request)$/.test(
          path,
        )) ||
      (lookedUpMethod === 'POST' &&
        /^\/api\/v1\/internal\/aggregators\/[^/]+\/agents\/[^/]+\/(fund|defund)$/.test(path))
    ) {
      const functionCode =
        path.endsWith('/defund') || path.endsWith('/defund-request')
          ? 'agent.defund'
          : 'agent.fund';
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'agent-funding',
        policy: {
          resourceType: 'agent-funding',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [functionCode],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // V1-SPRINT2-FUNDING-INBOX-01 (ARENA 3): global checker inbox for Agent funding work.
    // Read-only cross-Agent discovery for the independent FINANCE_CONTROLLER checker side
    // of Decision 7 — mirrors the requiredRoles/requiredFunctions gate of the
    // execute/reject branches below and is re-checked inside AgentFundingService
    // (assertCheckerPrincipal). Deliberately does NOT require or confer agent.view or any
    // other Agent Network function; the maker's own requests are excluded server-side so
    // maker-checker independence is preserved.
    if (lookedUpMethod === 'GET' && path === '/api/v1/internal/agents/funding-requests') {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'agent-funding-request',
        policy: {
          resourceType: 'agent-funding-request',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredRoles: ['FINANCE_CONTROLLER'],
          requiredFunctions: ['agent.fund', 'agent.defund'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    if (
      lookedUpMethod === 'GET' &&
      /^\/api\/v1\/internal\/agents\/[^/]+\/funding-requests$/.test(path)
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'agent-funding-request',
        policy: {
          resourceType: 'agent-funding-request',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    if (
      lookedUpMethod === 'POST' &&
      /^\/api\/v1\/internal\/agents\/funding-requests\/[^/]+\/(execute|reject)$/.test(path)
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'agent-funding-request',
        policy: {
          resourceType: 'agent-funding-request',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredRoles: ['FINANCE_CONTROLLER'],
          requiredFunctions: ['agent.fund', 'agent.defund'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Agent outlets & terminals — internal privileged (A20)
    if (
      path.startsWith('/api/v1/internal/agents/') &&
      (path.includes('/outlets') || path.includes('/terminals'))
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: path.includes('/terminals') ? 'agent-terminal' : 'agent-outlet',
        policy: {
          resourceType: path.includes('/terminals') ? 'agent-terminal' : 'agent-outlet',
          action: `${method}:${path}`,
          allowedPrincipalTypes:
            lookedUpMethod === 'GET'
              ? ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED']
              : ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [
            lookedUpMethod === 'GET' ? 'agent.view' : 'agent.manage_outlets_terminals',
          ],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }
    if (
      path.startsWith('/api/v1/internal/outlets/') ||
      path.startsWith('/api/v1/internal/terminals/')
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType:
          path.includes('/terminals') || path.startsWith('/api/v1/internal/terminals/')
            ? 'agent-terminal'
            : 'agent-outlet',
        policy: {
          resourceType:
            path.includes('/terminals') || path.startsWith('/api/v1/internal/terminals/')
              ? 'agent-terminal'
              : 'agent-outlet',
          action: `${method}:${path}`,
          allowedPrincipalTypes:
            lookedUpMethod === 'GET'
              ? ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED']
              : ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [
            lookedUpMethod === 'GET' ? 'agent.view' : 'agent.manage_outlets_terminals',
          ],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // V1-003 Admin operational control plane — agent lifecycle (suspend/terminate/reactivate/activate)
    // Legacy routes /internal/agents/:id/{suspend,terminate,reactivate,activate} remain for compatibility but now restricted
    // New consolidated routes /internal/admin/agents/:id/{...} are authoritative admin surface
    // Both require OPERATOR/SERVICE/PRIVILEGED (SUPPORT denied) — documented V1-003 decision
    if (
      (lookedUpMethod === 'POST' &&
        /^\/api\/v1\/internal\/agents\/[^/]+\/(suspend|terminate|reactivate|activate)$/.test(
          path,
        )) ||
      (lookedUpMethod === 'POST' &&
        /^\/api\/v1\/internal\/agents\/applications\/[^/]+\/activate$/.test(path))
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: 'agent-lifecycle',
        policy: {
          resourceType: 'agent-lifecycle',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [`agent.${path.split('/').pop()}`],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }
    // Agent credential issuance/reissuance (V1-AGENT-CREDENTIALS-01) — internal privileged
    // workforce surface mirroring the agent-lifecycle actor vocabulary (controller enforces
    // OPERATOR/SERVICE/PRIVILEGED; SUPPORT denied there as with lifecycle actions).
    // Customer credential issuance/reissuance (V1-CUSTOMER-CREDENTIALS-01) — internal
    // privileged workforce surface mirroring the agent credential issuance vocabulary
    // (controller enforces OPERATOR/SERVICE/PRIVILEGED; SUPPORT denied there as well).
    if (
      lookedUpMethod === 'POST' &&
      /^\/api\/v1\/internal\/admin\/customers\/[^/]+\/credentials(\/reissue)?$/.test(path)
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'customer-credential-issuance',
        policy: {
          resourceType: 'customer-credential-issuance',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    if (
      lookedUpMethod === 'POST' &&
      /^\/api\/v1\/internal\/admin\/agents\/[^/]+\/(?:credentials(?:\/reissue)?|sessions\/revoke)$/.test(
        path,
      )
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: 'agent-credential-issuance',
        policy: {
          resourceType: 'agent-credential-issuance',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['agent.manage_credentials'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // SUPPORT workforce identity provisioning (V1-OPS-01) — mirrors the Agent/Customer
    // credential-issuance actor vocabulary exactly. SUPPORT must never be able to provision
    // itself or another SUPPORT identity, so it is explicitly excluded here (defense in
    // depth alongside AdminSupportCredentialsController's own check).
    if (
      lookedUpMethod === 'POST' &&
      /^\/api\/v1\/internal\/admin\/support\/workforce-users(\/[^/]+\/(disable|enable))?$/.test(
        path,
      )
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'support-workforce-provisioning',
        policy: {
          resourceType: 'support-workforce-provisioning',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // SUPPORT workforce login (V1-OPS-01) — unauthenticated, like /agents/sessions and
    // /customers/sessions. The Support user proves its own credential inside the handler;
    // no bearer token exists yet.
    if (lookedUpMethod === 'POST' && path === '/api/v1/internal/support/workforce-sessions') {
      return {
        public: false,
        authenticationMode: 'SUPPORT_LOGIN',
        resourceType: 'support-workforce-session',
      };
    }

    if (
      path.startsWith('/api/v1/internal/admin/agents/') &&
      lookedUpMethod === 'POST' &&
      (/^\/api\/v1\/internal\/admin\/agents\/[^/]+\/(suspend|terminate|reactivate|activate)$/.test(
        path,
      ) ||
        /^\/api\/v1\/internal\/admin\/agents\/applications\/[^/]+\/activate$/.test(path))
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: 'admin-agent-lifecycle',
        policy: {
          resourceType: 'admin-agent-lifecycle',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [`agent.${path.split('/').pop()}`],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Notification template/configuration governance is workforce-session only. Keep the
    // existing delivery-diagnostics route separate; its legacy callers are unaffected.
    if (
      path === '/api/v1/internal/notifications/events' ||
      path === '/api/v1/internal/notifications/templates' ||
      path.startsWith('/api/v1/internal/notifications/templates/') ||
      path === '/api/v1/internal/notifications/changes' ||
      path.startsWith('/api/v1/internal/notifications/changes/')
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'notification-registry',
        policy: {
          resourceType: 'notification-registry',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Staff customer allowance read — workforce-only, catalogue-gated, and institution-scoped
    // again in LimitOperationsController via assertCanAccessCustomerRecord. The customer id is a
    // path resource, never a filter that can widen the broad diagnostics list.
    if (
      lookedUpMethod === 'GET' &&
      /^\/api\/v1\/internal\/limit-allowances\/customer\/[0-9a-f-]{36}$/i.test(path)
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'customer-limit-allowance',
        policy: {
          resourceType: 'customer-limit-allowance',
          action: `${method}:${path}`,
          requiredFunctions: ['limit.view'],
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // V1-LIMIT-05 + audit F-03/P0-03 (docs/audit/20261028): limit DIAGNOSTICS reads are gated by
    // the catalogue function `limit.view` (FINANCE domain, READ sensitivity), AND-combined with the
    // workforce principal-type allowlist — the same function the Admin Web LimitAssignmentScreen
    // and navigation-access have always required client-side. Declared here so the RuntimeAccessGuard
    // V1-SPRINT3-GUARD-01 slice enforces it (403 Authorization denied: FUNCTION_MISSING) in addition
    // to the authoritative controller-level check in LimitOperationsController. This narrows access
    // only: roles holding limit.view (SUPER_ADMIN, FINANCE_PREPARER, FINANCE_CONTROLLER,
    // FINANCE_AUDITOR, AGENT_NETWORK_MANAGER) resolve to OPERATOR/PRIVILEGED and keep access;
    // workforce roles without the function are now denied where principal type alone previously
    // admitted them. Exact GET paths only — the mutation route
    // POST /api/v1/internal/limit-reservation-recovery/release stays under the generic prefix with
    // its separate stricter PRIVILEGED-only controller gate (reservation release is NOT conflated
    // with diagnostics reads).
    if (
      lookedUpMethod === 'GET' &&
      (path === '/api/v1/internal/limit-usages' || path === '/api/v1/internal/limit-reservations')
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'limit-catalogue',
        policy: {
          resourceType: 'limit-catalogue',
          action: `${method}:${path}`,
          requiredFunctions: ['limit.view'],
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Limit catalogue & assignment — workforce-only OPERATOR/SERVICE/PRIVILEGED (V1-LIMIT-01/02). Strict subset of generic internal.
    if (path.startsWith('/api/v1/internal/limit-')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'limit-catalogue',
        policy: {
          resourceType: 'limit-catalogue',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Commercial decision snapshots — workforce read-only evidence surface (V1-COMMERCIAL-DECISION-01).
    // Strict subset of generic internal; snapshots are immutable and written only internally.
    if (path.startsWith('/api/v1/internal/commercial-decision')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'commercial-decision-snapshot',
        policy: {
          resourceType: 'commercial-decision-snapshot',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Product catalogue — workforce configuration surface (V1-COMMERCIAL-02).
    // Strict subset of generic internal; the catalogue is the authoritative product identity.
    // Arena33 / Arena17 P2: enforce `product.modify` at RuntimeAccessGuard (before the global
    // ValidationPipe runs DTO validation on request bodies) for all four mutating routes so
    // non-entitled workforce principals cannot probe DTO validation before 403. Read routes
    // remain accessible to read-only roles (e.g. auditors holding `product.view`).
    if (path.startsWith('/api/v1/internal/products')) {
      const normalizedPath = path.replace(/\/+$/, '');
      const isMutation =
        (lookedUpMethod === 'POST' &&
          (normalizedPath === '/api/v1/internal/products' ||
            /^\/api\/v1\/internal\/products\/changes\/[^/]+\/execute-(?:create|modify)$/.test(
              normalizedPath,
            ))) ||
        (lookedUpMethod === 'PATCH' &&
          /^\/api\/v1\/internal\/products\/[^/]+$/.test(normalizedPath));
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'product-catalogue',
        ...(isMutation ? { auditDeniedWorkforceFunction: true } : {}),
        policy: {
          resourceType: 'product-catalogue',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          ...(isMutation ? { requiredFunctions: ['product.modify'] } : {}),
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Names behind staff login keys. Staff only; it never names a customer.
    if ((method === 'POST' || method === 'GET') && path === '/api/v1/internal/staff-names') {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'staff-names',
        policy: {
          resourceType: 'staff-names',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['SUPPORT', 'OPERATOR', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Messages staff write to customers. The controller checks the write or approve function.
    if (/^\/api\/v1\/internal\/customer-messages(?:\/|$)/.test(path)) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: 'customer-messages',
        policy: {
          resourceType: 'customer-messages',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['SUPPORT', 'OPERATOR', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Sign-out times and the first-day cap. Changes are maker/checker governed in the controller.
    if (path.startsWith('/api/v1/internal/security-settings')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'security-settings',
        policy: {
          resourceType: 'security-settings',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Fee rule registry — workforce configuration surface (V1-COMMERCIAL-03). Schema foundation:
    // manages fee rule DEFINITIONS only; no runtime charging exists.
    if (path.startsWith('/api/v1/internal/fee-rules')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'fee-rule-registry',
        policy: {
          resourceType: 'fee-rule-registry',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Commission rule registry — workforce configuration surface (V1-COMMISSION-01). Schema
    // foundation: manages commission rule DEFINITIONS and read-only resolution diagnostics only;
    // no runtime commission charging or posting exists and zero production rules are seeded.
    if (path.startsWith('/api/v1/internal/commission-rules')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'commission-rule-registry',
        policy: {
          resourceType: 'commission-rule-registry',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Arena 15 — reward proposal tracking (read-only). Workforce-only projection over the
    // approval ledger plus the execution-time outcome link. It grants no decision capability:
    // approving, rejecting and applying stay on the approvals and reward-rules routes.
    if (path.startsWith('/api/v1/internal/reward-proposals')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'reward-rule-registry',
        policy: {
          resourceType: 'reward-rule-registry',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Reward rule registry — workforce configuration surface (V1-REWARD-01). Schema
    // foundation: manages reward rule DEFINITIONS and read-only resolution diagnostics only;
    // no runtime reward crediting or posting exists and zero production rules are seeded.
    if (path.startsWith('/api/v1/internal/reward-rules')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'reward-rule-registry',
        policy: {
          resourceType: 'reward-rule-registry',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Commission rule registry — workforce configuration surface (V1-COMMISSION-01). Schema
    // foundation: manages commission rule DEFINITIONS + read-only resolution diagnostics only;
    // no runtime commission charging exists and no production rules are seeded.
    if (path.startsWith('/api/v1/internal/commission-rules')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'commission-rule-registry',
        policy: {
          resourceType: 'commission-rule-registry',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Reward rule registry — workforce configuration surface (V1-REWARD-01). Schema
    // foundation: manages reward rule DEFINITIONS + read-only resolution diagnostics only;
    // no runtime reward crediting exists and no production rules are seeded.
    if (path.startsWith('/api/v1/internal/reward-rules')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'reward-rule-registry',
        policy: {
          resourceType: 'reward-rule-registry',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Capability registry — internal workforce only (V1-CAPABILITY-REGISTRY-01), read-only
    if (path.startsWith('/api/v1/internal/capabilities')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'capability-registry',
        policy: {
          resourceType: 'capability-registry',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // REPORT-32 H-01 / M-01 — explicit capability gates for the internal operational read
    // surface. Must precede the generic `/api/v1/internal/` branch below, which declares no
    // function/role/scope gate and therefore only authenticated a caller. See
    // INTERNAL_OPERATIONAL_ROUTE_POLICIES and INTERNAL_AUDIT_READ at the top of this file.
    const operationalPolicy = INTERNAL_OPERATIONAL_ROUTE_POLICIES[`${lookedUpMethod} ${path}`];
    if (operationalPolicy) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: operationalPolicy.resourceType,
        policy: {
          resourceType: operationalPolicy.resourceType,
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: [...operationalPolicy.requiredFunctions],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // ---------------------------------------------------------------- ARENA 4 governance
    // Notification Operations (delivery status, failure diagnostics, per-attempt retry history).
    // Read-only by approved policy: no retry/replay route exists. Explicitly gated by the
    // catalogue function the controller also checks, so a valid session of any kind cannot reach
    // delivery diagnostics without it. SUPPORT keeps the same reach the delivery listing already
    // had (documented audit-read-style exception); it is exempt from the function gate only, never
    // from the principal-type allowlist.
    // NOTE: `GET /internal/notifications/deliveries` (the pre-existing listing) is deliberately
    // NOT listed here. It resolves through the generic internal branch and is authorized inside
    // `AdminNotificationController` against the `internal-notifications` resource type; shadowing
    // it here changed the resource type recorded on denial audit records, which is an existing
    // observable contract (SPRINT-1 F-02 asserts it). This family covers only the routes Arena 4
    // adds: the operations summary and the per-delivery detail.
    if (
      lookedUpMethod === 'GET' &&
      (path === '/api/v1/internal/notifications/operations/summary' ||
        /^\/api\/v1\/internal\/notifications\/deliveries\/[0-9a-f-]{36}$/i.test(path))
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'internal-notification-operations',
        auditDeniedWorkforceFunction: true,
        rejectNonWorkforcePrincipalWith401: true,
        policy: {
          resourceType: 'internal-notification-operations',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['notification.view_deliveries'],
          requiredFunctionsExemptPrincipalTypes: ['SUPPORT'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Workforce Administration visibility — read-only. `workforce.role.view` is an existing
    // catalogue function (SUPER_ADMIN, FINANCE_CONTROLLER, FINANCE_AUDITOR, ADMINISTRATOR). No
    // route in this surface can grant, revoke or elevate; the registry cannot widen that.
    if (
      lookedUpMethod === 'GET' &&
      (path === '/api/v1/internal/workforce/directory' ||
        /^\/api\/v1\/internal\/workforce\/directory\/[^/]{1,160}$/.test(path))
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'internal-workforce-directory',
        auditDeniedWorkforceFunction: true,
        policy: {
          resourceType: 'internal-workforce-directory',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
          requiredFunctions: ['workforce.role.view'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Operational Audit inspection — additive deeper read. Requires BOTH audit.view (read an
    // individual record) and audit.search (filter/search records), so it can never be broader
    // than the capabilities the catalogue already grants. The legacy `/internal/audit` route keeps
    // its documented SUPPORT exception above; this surface deliberately does not extend it.
    if (
      lookedUpMethod === 'GET' &&
      (path === '/api/v1/internal/audit/inspection' ||
        /^\/api\/v1\/internal\/audit\/inspection\/[0-9a-f-]{36}$/i.test(path))
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'internal-audit-inspection',
        auditDeniedWorkforceFunction: true,
        policy: {
          resourceType: 'internal-audit-inspection',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
          requiredFunctions: ['audit.view', 'audit.search'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // REPORT-32 H-01 — generic audit listing keeps SUPPORT reach by explicit product decision;
    // stated here so the reachable principal set is deliberate and auditable. See
    // INTERNAL_AUDIT_READ.
    if (lookedUpMethod === 'GET' && path === '/api/v1/internal/audit') {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: INTERNAL_AUDIT_READ.resourceType,
        policy: {
          resourceType: INTERNAL_AUDIT_READ.resourceType,
          action: `${method}:${path}`,
          allowedPrincipalTypes: [...INTERNAL_AUDIT_READ.allowedPrincipalTypes],
          requiredFunctions: [...INTERNAL_AUDIT_READ.requiredFunctions],
          requiredFunctionsExemptPrincipalTypes: [
            ...INTERNAL_AUDIT_READ.requiredFunctionsExemptPrincipalTypes,
          ],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Application review is distinct from activation. Public applicant capability routes
    // remain in APPLICATION_ACCESS above; these are the workforce-only review routes.
    if (
      (lookedUpMethod === 'GET' &&
        /^\/api\/v1\/internal\/agents\/applications(?:\/[^/]+)?$/.test(path)) ||
      (lookedUpMethod === 'POST' &&
        /^\/api\/v1\/internal\/agents\/applications\/[^/]+\/(review|approve|reject)$/.test(path))
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: 'agent-application',
        policy: {
          resourceType: 'agent-application',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
          requiredFunctions: ['agent.review_application'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Directory, detail and financial-position reads mirror AdminAgentController. More
    // specific classes, funding, receiving-number and history branches are matched above.
    if (
      lookedUpMethod === 'GET' &&
      /^\/api\/v1\/internal\/agents(?:\/[^/]+(?:\/(?:financial-position|phone-verification))?)?$/.test(
        path,
      )
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        rejectNonWorkforcePrincipalWith401: true,
        resourceType: 'internal-agents',
        policy: {
          resourceType: 'internal-agents',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['agent.view'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    if (
      lookedUpMethod === 'GET' &&
      (path === '/api/v1/internal/admin/transaction-history' ||
        path.startsWith('/api/v1/internal/admin/transaction-history/') ||
        path === '/api/v1/internal/admin/cash-to-cash/transfers' ||
        path === '/api/v1/internal/admin/cash-to-cash/expiry-status')
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: 'agent-cash-to-cash-operations',
        policy: {
          resourceType: 'agent-cash-to-cash-operations',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['transaction.view'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    if (
      path === '/api/v1/internal/kyc/providers' ||
      path.startsWith('/api/v1/internal/kyc/providers/') ||
      path === '/api/v1/internal/kyc/tier-reviews' ||
      path === '/api/v1/internal/kyc/tier-policies' ||
      path.startsWith('/api/v1/internal/kyc/tier-policies/') ||
      path === '/api/v1/internal/kyc/review-workspace' ||
      path.startsWith('/api/v1/internal/kyc/review-workspace/')
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'KYC_PROVIDER_CONFIGURATION',
        policy: {
          resourceType: 'KYC_PROVIDER_CONFIGURATION',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
          minimumAssurance: 'MFA',
          customerAccess: 'NONE',
        },
      };
    }

    if (
      path === '/api/v1/internal/compliance-cases' ||
      (lookedUpMethod === 'GET' && path === '/api/v1/internal/compliance-cases/customer-options')
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'customer-compliance-case',
        policy: {
          resourceType: 'customer-compliance-case',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
          minimumAssurance: 'MFA',
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Generic internal admin surface — workforce only (A22). Covers list/get for
    // agents, customers, aggregators (when not caught above), reconciliation,
    // audit, metrics, diagnostics, outbox, version (non-public), configuration,
    // readiness, deployment etc. Must be before the generic agents check.
    if (
      lookedUpMethod === 'GET' &&
      (path.startsWith('/api/v1/internal/reconciliation/cash-to-cash/') ||
        path.startsWith('/api/v1/internal/reconciliation/cash-out/'))
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: 'internal-reconciliation',
        policy: {
          resourceType: 'internal-reconciliation',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['reconciliation.view'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Arena 3 — Commercial Configuration Studio read surfaces (effective-configuration preview and
    // governed change history). Workforce-only, gated here on `limit.view` so a denial happens at
    // the guard (and is audited as a denied workforce function) rather than depending on controller
    // code staying correct. Must precede the generic `/api/v1/internal/` branch, which declares no
    // function gate at all and would otherwise only authenticate the caller.
    //
    // The per-action read function for change history (fee_rule.view / commission_rule.view /
    // reward_rule.view) is data-dependent on `actionType`, and a route policy is a pure function of
    // method+path. It is therefore resolved from the governed-action registry inside
    // `PrivilegedActionApprovalReadService`; this branch guarantees authentication, principal type
    // and `limit.view`, and the controller re-checks the action-specific function.
    if (path.startsWith('/api/v1/internal/commercial-configuration/effective-preview')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: 'commercial-configuration-preview',
        policy: {
          resourceType: 'commercial-configuration-preview',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['limit.view'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    if (path.startsWith('/api/v1/internal/commercial-configuration/change-history')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: 'commercial-configuration-change-history',
        policy: {
          resourceType: 'commercial-configuration-change-history',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['limit.view'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // ARENA 12 — retention maintenance.
    //
    // PREVIEW is registered explicitly, ahead of the `/internal/` catch-all, because falling
    // through would authenticate the caller without constraining the capability. It is gated on
    // `diagnostics.view` — a READ-sensitivity function — because preview computes counts in a
    // read-only transaction and mutates nothing. That is deliberately narrower than the
    // settlement-reviewer function an earlier revision borrowed for both routes.
    //
    // EXECUTE is registered explicitly too, and admits nobody: its policy declares no permitted
    // principal types, so `evaluate()` denies every principal that reaches it with
    // PRINCIPAL_TYPE_DENIED. The controller refuses independently with 503. Two barriers, either
    // one sufficient. The route is still declared rather than deleted so that it stays 401/403-
    // shaped for unauthenticated callers instead of becoming a 404, and so that no future
    // allow-list can silently widen it without editing this block.
    //
    // HEAD is intentionally not mapped: `resolve()` normalises HEAD to GET, so
    // `HEAD /internal/maintenance/execute` resolves to no policy at all and falls to the generic
    // branch, where Fastify cannot serve it (there is no GET handler on that path) — a pure
    // restriction, not a widening.
    if (lookedUpMethod === 'GET' && path === '/api/v1/internal/maintenance/preview') {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: 'internal-maintenance-preview',
        policy: {
          resourceType: 'internal-maintenance-preview',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
          requiredFunctions: ['diagnostics.view'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    if (lookedUpMethod === 'POST' && path === '/api/v1/internal/maintenance/execute') {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType: 'internal-maintenance-execute',
        policy: {
          resourceType: 'internal-maintenance-execute',
          action: `${method}:${path}`,
          // Execution is disabled pending an approved retention authority and an approved
          // archive-and-retrieval process. No principal type is admitted.
          allowedPrincipalTypes: [],
          requiredFunctions: [],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // Arena 21 — one-to-one Customer 360 notifications. Function gates are explicit here and
    // repeated by the controller through AuthorizationService.requireFunction(); the controller
    // also resolves InstitutionWorkforceScopeService on every history, preview, and confirmation
    // request. No internal-route catch-all or notification.test_send grant can authorize a send.
    const customerNotificationHistoryPath =
      /^\/api\/v1\/internal\/customers\/[^/]+\/notifications$/;
    const customerNotificationPreviewPath =
      /^\/api\/v1\/internal\/customers\/[^/]+\/notifications\/previews$/;
    const customerNotificationConfirmPath =
      /^\/api\/v1\/internal\/customers\/[^/]+\/notifications\/previews\/[^/]+\/confirm$/;
    if (
      (lookedUpMethod === 'GET' && customerNotificationHistoryPath.test(path)) ||
      (lookedUpMethod === 'POST' && customerNotificationPreviewPath.test(path)) ||
      (lookedUpMethod === 'POST' && customerNotificationConfirmPath.test(path))
    ) {
      const isHistory = lookedUpMethod === 'GET';
      const functionCode = isHistory
        ? 'notification.view_deliveries'
        : 'notification.customer_send';
      const resourceType = isHistory
        ? 'customer-notification-history'
        : lookedUpMethod === 'POST' && customerNotificationPreviewPath.test(path)
          ? 'customer-notification-preview'
          : 'customer-notification-send';
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        auditDeniedWorkforceFunction: true,
        resourceType,
        resourceId: input.params?.previewId ?? input.params?.customerId,
        customerId: input.params?.customerId,
        policy: {
          resourceType,
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
          requiredFunctions: [functionCode],
          // SELF is the workforce route sentinel: it does not require customer-owned identity
          // for OPERATOR/PRIVILEGED, while NONE would reject every resource carrying customerId.
          // The controller enforces the live institution assignment on every request.
          customerAccess: 'SELF',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    if (path.startsWith('/api/v1/internal/')) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'internal-route',
        policy: {
          resourceType: 'internal-route',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // V1-FULL-ADMIN-01 — Workforce observability for ledger & transaction rails
    // These routes previously fell to the final `internal:access` catch-all below
    // which is granted to no role (documented broken in
    // docs/V1/V1-ADMIN-AUTHORIZATION-AND-PORTAL-DECISION-01.md). They are legitimate
    // workforce reads/writes (ledger view/post/reverse, transfer/deposit/withdrawal
    // trace, wallet read, fee calc, limits) and must be reachable via workforce
    // session. Fine-grained denial (FINANCE_AUDITOR can view, not post/reverse)
    // is enforced inside each controller via AuthorizationService.requireFunction().
    if (
      path.startsWith('/api/v1/ledger') ||
      path.startsWith('/api/v1/transfers') ||
      path.startsWith('/api/v1/wallets') ||
      path.startsWith('/api/v1/deposits') ||
      path.startsWith('/api/v1/withdrawals') ||
      path.startsWith('/api/v1/fees') ||
      path.startsWith('/api/v1/limits') ||
      path.startsWith('/api/v1/quotes') ||
      path.startsWith('/api/v1/banks') ||
      path.startsWith('/api/v1/beneficiaries') ||
      path.startsWith('/api/v1/virtual-accounts')
    ) {
      return {
        public: false,
        authenticationMode: 'WORKFORCE_SESSION',
        resourceType: 'workforce-observability',
        policy: {
          resourceType: 'workforce-observability',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED'],
          customerAccess: 'NONE',
          agentAccess: 'NONE',
          aggregatorAccess: 'NONE',
        },
      };
    }

    // All other /api/v1/agents/* routes require an AGENT principal
    if (path.startsWith('/api/v1/agents/')) {
      // /agents/me and /agents/me/* are strictly AGENT SELF via agentAccess
      // No arbitrary agentId param is trusted; identity comes from session.
      //
      // V1-SPRINT2-AUTHZ-01 (ARENA 3): routes that DO address a specific Agent by path
      // parameter (today: GET /api/v1/agents/:id/receiving-number) must bind the SELF
      // policy to the *requested* Agent id, not to the caller's own id. Previously no
      // branch ever extracted an agentId, so RuntimeAccessGuard evaluated SELF against
      // `principal.agentId` — a comparison of the caller with itself that trivially
      // passed, letting any authenticated Agent read any other Agent's receiving number
      // (docs/V1/A21-AGENT-APP-CONTRACT.md:42-43 requires 403/404 when :id differs from
      // principal.agentId). Extracting `params.id` makes checkAgentScope compare the
      // session Agent against the resource Agent and deny cross-Agent reads.
      //
      // Extraction is deliberately restricted to non-`me` paths: under the literal
      // /agents/me/* subtree an `:id` parameter is NEVER an Agent id — e.g.
      // /agents/me/support/tickets/:id carries a TICKET id (support-agent.controller),
      // and binding it as the resource Agent would deny the legitimate owner (observed
      // as 404→403 drift in v1-007-support-ticket before this guard was added). The only
      // other parameterized non-me surface, /agents/applications/:id, is handled by its
      // own explicit branch above and never reaches here.
      const addressesAgentById = !!input.params?.id && !path.startsWith('/api/v1/agents/me');
      return {
        public: false,
        resourceType: 'agent',
        ...(addressesAgentById ? { agentId: input.params!.id } : {}),
        policy: {
          resourceType: 'agent',
          action: `${method}:${path}`,
          allowedPrincipalTypes: ['AGENT'],
          customerAccess: 'NONE',
          agentAccess: 'SELF',
        },
      };
    }

    return {
      public: false,
      resourceType: 'internal-route',
      policy: {
        resourceType: 'internal-route',
        action: `${method}:${path}`,
        requiredScopes: ['internal:access'],
        allowedPrincipalTypes: ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED'],
        customerAccess: 'NONE',
        agentAccess: 'NONE',
        aggregatorAccess: 'NONE',
      },
    };
  }

  isPublic(method: string, url: string): boolean {
    return this.resolve({ method, url }).public;
  }
}
