import type { EntityManager } from 'typeorm';
import type {
  AuthorizationDecision,
  AuthorizationDenialReason,
  AuthorizationPolicy,
  AuthorizationPrincipal,
  AuthorizationResource,
} from './authorization.types';
import type { PrivilegedActionApprovalStatus } from './privileged-action-approval.enums';

export interface RequestPrivilegedActionCommand {
  /** Optional caller-selected UUID so a domain request and its approval can share one identity. */
  id?: string;
  principal: AuthorizationPrincipal;
  policy: AuthorizationPolicy;
  resource: AuthorizationResource;
  actionFingerprint: string;
  reason: string;
  /** Internal callback, never sourced from HTTP or persisted. Its locks last through the approval insert. */
  validateTargets?: (manager: EntityManager) => Promise<void>;
  /** Redacted immutable business details shown to an independent checker. */
  requestDetails?: Record<string, unknown>;
  /**
   * Top-level `requestDetails` keys that are entity identifiers rather than secrets and must survive
   * redaction verbatim (a product `code`, for example). Callers opt in per action; omitting it leaves
   * the default redaction untouched.
   */
  requestDetailsIdentityKeys?: readonly string[];
  actor?: string;
  approvalScope?: string;
  expiresInSeconds?: number;
  now?: Date;
}

export interface DecidePrivilegedActionCommand {
  principal: AuthorizationPrincipal;
  approvalId: string;
  comment?: string;
  expectedVersion?: number;
  now?: Date;
}

export interface ListPrivilegedApprovalsQuery {
  principal: AuthorizationPrincipal;
  /**
   * Narrow the SAME visibility-scoped read to one approval id. Used by the single-approval read
   * (`GET /internal/a2/workforce/approvals/:id`) so a checker can re-read one authoritative
   * decision instead of enumerating the ledger. It never widens visibility: the id filter is
   * applied on top of every scope/MFA/role/SUPER_ADMIN exclusion `listApprovals` already applies.
   */
  approvalId?: string;
  status?: PrivilegedActionApprovalStatus;
  actionType?: string;
  resourceType?: string;
  institutionId?: string;
  limit?: number;
  offset?: number;
}

export interface ListPrivilegedApprovalsResult {
  items: PrivilegedActionApprovalView[];
  total: number;
}

export interface ConsumePrivilegedActionCommand {
  principal: AuthorizationPrincipal;
  approvalId: string;
  actionType: string;
  resource: AuthorizationResource;
  actionFingerprint: string;
  now?: Date;
}

export interface EmergencyAccessCommand {
  principal: AuthorizationPrincipal;
  resourceType: string;
  resourceId?: string;
  reason: string;
  expiresInSeconds?: number;
  now?: Date;
}

export interface PrivilegedActionApprovalView {
  id: string;
  actionType: string;
  resourceType: string;
  resourceId: string | null;
  customerId: string | null;
  actionFingerprint: string;
  requesterPrincipalId: string;
  approvedBy: string | null;
  reason?: string;
  approvalScope: string;
  requiredAssurance: string;
  policy: Readonly<Record<string, unknown>>;
  status: PrivilegedActionApprovalStatus;
  isEmergency: boolean;
  requestedAt: Date;
  expiresAt: Date;
  approvedAt: Date | null;
  rejectedAt: Date | null;
  cancelledAt: Date | null;
  consumedAt: Date | null;
  version: number;
}

export interface PrivilegedActionDecision {
  approved: boolean;
  approval?: PrivilegedActionApprovalView;
  authorization?: AuthorizationDecision;
  reason?:
    | AuthorizationDenialReason
    | 'REQUESTED'
    | 'APPROVED'
    | 'REJECTED'
    | 'CANCELLED'
    | 'CONSUMED'
    | 'EXPIRED'
    | 'NOT_FOUND'
    | 'SELF_APPROVAL_FORBIDDEN'
    | 'SUPER_ADMIN_NOT_ALLOWED'
    | 'MFA_REQUIRED'
    | 'APPROVAL_SCOPE_MISSING'
    | 'STALE_VERSION'
    | 'ACTION_MISMATCH'
    | 'RESOURCE_MISMATCH'
    | 'FINGERPRINT_MISMATCH'
    | 'INVALID_EMERGENCY_ACCESS'
    | 'SESSION_REQUIRED';
}
