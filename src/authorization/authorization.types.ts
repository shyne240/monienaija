export type AuthorizationPrincipalType =
  | 'CUSTOMER'
  | 'AGENT'
  | 'AGGREGATOR'
  | 'SUPPORT'
  | 'OPERATOR'
  | 'SERVICE'
  | 'PRIVILEGED';

export type CustomerAccessScope = 'NONE' | 'SELF' | 'ASSIGNED' | 'ANY';
export type AgentAccessScope = 'NONE' | 'SELF' | 'ASSIGNED' | 'ANY';
export type AggregatorAccessScope = 'NONE' | 'SELF' | 'ASSIGNED' | 'ANY';
export type AssuranceLevel = 'PASSWORD' | 'MFA';

export interface AuthorizationPrincipal {
  type: AuthorizationPrincipalType;
  principalId: string;
  customerId?: string;
  agentId?: string;
  aggregatorId?: string;
  sessionId?: string;
  audience?: string;
  roles: readonly string[];
  scopes: readonly string[];
  customerAccess: CustomerAccessScope;
  agentAccess?: AgentAccessScope;
  aggregatorAccess?: AggregatorAccessScope;
  assignedCustomerIds?: readonly string[];
  assuranceLevel?: AssuranceLevel;
  /**
   * V1-ADMIN-AUTHORIZATION-RUNTIME-01. Set only by A2WorkforceSessionService: true when every
   * catalogue role actually held by this principal is flagged `read_only` in
   * `authorization_roles` (and at least one catalogue role was recognized). Generalizes the
   * "FINANCE_AUDITOR may never mutate" boundary as a reusable, catalogue-driven flag instead of
   * a role-name check, so RuntimeAccessGuard can deny unsafe HTTP methods for ANY read-only role,
   * not just a hardcoded one. Always false/undefined for non-workforce principal types.
   */
  readOnlyPrincipal?: boolean;
}

export interface AuthorizationResource {
  type: string;
  id?: string;
  customerId?: string;
  agentId?: string;
  aggregatorId?: string;
  scope?: string;
}

export interface AuthorizationPolicy {
  resourceType: string;
  action: string;
  requiredScopes?: readonly string[];
  /**
   * Scopes required from non-customer principals in addition to `requiredScopes`.
   *
   * Used by customer self-service routes: an authenticated customer reaches their own resource
   * without holding an internal scope, while workforce/service principals must still present the
   * existing internal scope (for example `internal:access`) exactly as they did before the route
   * became customer-reachable.
   */
  internalScopes?: readonly string[];
  requiredRoles?: readonly string[];
  /**
   * Roles of which the principal must hold **at least one**, in addition to `requiredRoles`.
   *
   * Exists so a governed action can name a set of equally-authorised roles (the KYC approver
   * roles `SUPER_ADMIN` and `COMPLIANCE`, both of which hold `kyc.approve` in the catalogue)
   * without `requiredRoles`' all-of semantics forcing a single operator to hold every one of
   * them. Omitting the field (the default) changes nothing: `requiredRoles` stays all-of, and an
   * empty array is treated exactly like an omitted one. The authority is still the function code
   * checked separately — this only decides which roles may exercise it.
   */
  requiredAnyRole?: readonly string[];
  /**
   * V1-ADMIN-AUTHORIZATION-RUNTIME-01. Function codes from the `authorization_functions`
   * catalogue (e.g. `workforce.role.assign`) that the principal must hold in `principal.scopes`
   * (populated by A2WorkforceSessionService from `authorization_role_functions`). Evaluated with
   * the same all-of semantics as `requiredScopes`/`requiredRoles`, and in addition to them — this
   * does not replace either, it is a separate, catalogue-sourced authority a route may require.
   */
  requiredFunctions?: readonly string[];
  /**
   * REPORT-34 H-01-R2. Principal types exempt from `requiredFunctions` on this route.
   *
   * Exists for exactly one approved case: `GET /api/v1/internal/audit` keeps its documented,
   * tested SUPPORT audit-read capability (SUPPORT is not a catalogue-governed principal type and
   * holds no catalogue function codes), while every catalogue-governed workforce principal must
   * still present `audit.view`. It is a narrow, per-route, per-type exemption — never a global
   * bypass — and it only ever relaxes the function gate, never `allowedPrincipalTypes`, scopes,
   * roles or customer/agent/aggregator scoping. Omitting the field (the default) means no
   * principal is exempt.
   */
  requiredFunctionsExemptPrincipalTypes?: readonly AuthorizationPrincipalType[];
  allowedPrincipalTypes?: readonly AuthorizationPrincipalType[];
  customerAccess?: CustomerAccessScope;
  agentAccess?: AgentAccessScope;
  aggregatorAccess?: AggregatorAccessScope;
  audience?: string;
  minimumAssurance?: AssuranceLevel;
}

export type AuthorizationDenialReason =
  | 'UNAUTHENTICATED'
  | 'INVALID_PRINCIPAL'
  | 'PRINCIPAL_TYPE_DENIED'
  | 'AUDIENCE_MISMATCH'
  | 'SCOPE_MISSING'
  | 'ROLE_MISSING'
  | 'FUNCTION_MISSING'
  | 'CUSTOMER_SCOPE_MISMATCH'
  | 'RESOURCE_SCOPE_MISSING'
  | 'MFA_REQUIRED'
  | 'RESOURCE_TYPE_MISMATCH'
  | 'POLICY_MISSING'
  | 'READ_ONLY_PRINCIPAL';

export interface AuthorizationDecision {
  allowed: boolean;
  reason?: AuthorizationDenialReason;
  principalType?: AuthorizationPrincipalType;
  principalId?: string;
  resourceType: string;
  resourceId?: string;
  customerId?: string;
  action: string;
  evaluatedAt: Date;
  requiredScopes: readonly string[];
  requiredRoles: readonly string[];
  /** Optional (unlike requiredScopes/requiredRoles) so pre-existing call sites that build an AuthorizationDecision-shaped object by hand (outside AuthorizationService.evaluate()) are not forced to add this field. */
  requiredFunctions?: readonly string[];
}

export interface AuthorizationRequest {
  authorizationPrincipal?: AuthorizationPrincipal;
  authorizationDecision?: AuthorizationDecision;
}
