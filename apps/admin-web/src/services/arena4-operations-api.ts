import { ApiClient } from './api-client';
import type { ApprovalRecord, ApprovalRecordPage } from '../utils/approval-evaluation';

/**
 * ARENA 4 — administrative operations API adapters.
 *
 * Read-only. Every endpoint behind these helpers is a GET; there is deliberately no
 * retry/grant/revoke helper here. Notification delivery retry is out of the approved V1 scope, and
 * workforce grants remain on the existing maker/checker routes in the Workforce and Role
 * Governance workspaces.
 */

export interface NotificationOperationsSummary {
  /** When the aggregates were computed — a figure without this is undated, not current. */
  generatedAt?: string;
  window: { hours: number; from: string; to?: string };
  filters?: { channel: string | null };
  totals: { deliveries: number; byStatus: Array<{ status: string; count: number }> };
  retryBacklog: {
    pending: number;
    failedAwaitingRetry: number;
    dead: number;
    unknown: number;
    oldestPendingAt: string | null;
    nextScheduledRetryAt: string | null;
  };
  failureDiagnostics: Array<{ errorCode: string; count: number; lastSeenAt: string | null }>;
  /** Outbox consumer checkpoints, counted independently of delivery status. */
  outboxReceipts?: Array<{ status: string; count: number }>;
  provider: {
    projectionScope: 'FULL' | 'MINIMAL';
    channels: Array<{ channel: string; available: boolean; provider?: string }>;
  };
  retryPolicy: {
    manualRetrySupported: false;
    manualRetryPolicyReference: string;
    automaticRetry: {
      maxAttempts: number | null;
      baseDelaySeconds: number | null;
      visibility: 'FULL' | 'MINIMAL';
    };
  };
}

export interface NotificationDeliveryPage {
  data: Array<Record<string, unknown>>;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  /**
   * The interval the server actually applied, with the bound it used. `toExclusive` is how a drill-down
   * from the dashboard asks for the card's own half-open window; an ordinary visit keeps the historical
   * inclusive bound, and this field is what lets the screen say which of the two produced the count.
   */
  window?: {
    from: string | null;
    to: string | null;
    upperBound: 'exclusive' | 'inclusive' | 'none';
    boundary: string;
  };
}

/**
 * The upstream outbox event a delivery is the materialization of, plus the notification consumer's
 * receipt for it. Three availabilities are kept distinct on purpose: `FOUND` (read), `NOT_FOUND`
 * (nothing addressable — purged or pre-linkage), `UNAVAILABLE` (could not be read). The last two are
 * statements about the read, never evidence that the event was healthy.
 */
export interface NotificationRelatedEvent {
  availability: 'FOUND' | 'NOT_FOUND' | 'UNAVAILABLE';
  checkedAt: string;
  source: string;
  reason?: string;
  id?: string;
  eventType?: string;
  status?: string;
  attempts?: number;
  occurredAt?: string | null;
  publishedAt?: string | null;
  availableAt?: string | null;
  eventHasError?: boolean;
  receipt?: {
    status: string;
    reason: string | null;
    attempts: number;
    nextAttemptAt: string | null;
    updatedAt: string | null;
  } | null;
}

export interface NotificationProviderReceiptTrace {
  availability: 'AVAILABLE' | 'NONE_RECORDED' | 'UNAVAILABLE';
  checkedAt: string;
  source: string;
  reason?: string;
  limit: number;
  returned: number;
  items: Array<{
    id: string;
    kind: string;
    verification: 'SIGNED' | 'SHARED_SECRET' | 'UNVERIFIED';
    providerCode: string | null;
    occurredAt: string;
    receivedAt: string;
  }>;
}

export interface NotificationDeliveryDetail {
  delivery: Record<string, unknown> & {
    id: string;
    eventType: string;
    eventKey: string;
    recipientType: string;
    /** Redacted server-side; the display form is the only form this surface ever receives. */
    recipientId: string;
    channel: string;
    status: string;
    attempts: number;
    correlationId: string | null;
    causationId: string | null;
    errorCode: string | null;
    nextAttemptAt: string | null;
    createdAt: string;
    updatedAt: string;
    sentAt: string | null;
    failedAt: string | null;
  };
  attempts: Array<{
    attemptNumber: number;
    status: string;
    reason: string | null;
    claimedAt: string | null;
    finishedAt: string | null;
  }>;
  idempotency: {
    eventKey: string;
    uniqueOn: string;
    materialization: string;
  };
  retry: {
    manualRetrySupported: false;
    manualRetryPolicyReference: string;
    automaticRetryState: string;
    automaticRetry: {
      maxAttempts: number | null;
      baseDelaySeconds: number | null;
      visibility: 'FULL' | 'MINIMAL';
    };
  };
  provider: { projectionScope: string; channel: string; available: boolean; provider?: string };
  relatedEvent: NotificationRelatedEvent;
  providerReceipts: NotificationProviderReceiptTrace;
}

export interface WorkforceDirectoryPage {
  data: Array<{
    principalId: string;
    displayName?: string;
    principalType: string;
    accountStatus: string;
    roles: Array<{ roleKey: string; status: string; readOnly: boolean }>;
    readOnlyPrincipal: boolean;
    institutionScope: {
      mode: string;
      platformFunctionGranted: boolean;
      active: Array<{
        institutionId: string;
        institutionName: string | null;
        code?: string | null;
      }>;
      revokedCount: number;
    };
    activeSessionCount: number;
    lastSeenAt: string | null;
    permissionCount: number;
    privilegedPermissionCount: number;
  }>;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNextPage?: boolean;
  accessMode: 'READ_ONLY';
}

export interface WorkforcePrincipalDetail {
  principalId: string;
  displayName?: string;
  principalType: string;
  accountStatus: string;
  roles: Array<{
    roleKey: string;
    status: string;
    readOnly: boolean;
    effectiveFrom?: string;
    effectiveTo?: string;
    assignedBy?: string;
    assignedAt?: string;
    revokedAt?: string | null;
  }>;
  /** True when every held role is revoked or read-only — the projection never widens this. */
  readOnlyPrincipal?: boolean;
  institutionScope: {
    mode: string;
    platformFunctionGranted: boolean;
    active: Array<{ institutionId: string; institutionName: string | null; code?: string | null }>;
    revokedCount: number;
  };
  sessions: Array<{
    id: string;
    status: string;
    assuranceLevel: string | null;
    audience: string;
    lastSeenAt: string | null;
    expiresAt: string | null;
    revokedAt: string | null;
  }>;
  effectivePermissions: Array<{
    functionCode: string;
    accessType: string;
    domain: string;
    name: string;
    sensitivity: string;
  }>;
  administrativeAuthorizations: Array<{ functionCode: string; domain: string; name: string }>;
  boundaries: { readOnly: true; note: string };
}

/**
 * Governed-change approvals (B9). Both reads go through the existing
 * `A2WorkforceAdministrationController` approval routes: the collection is already scoped to the
 * caller's approval scope, MFA assurance and approving roles by
 * `PrivilegedActionApprovalService.listApprovals`, and the single read re-uses that exact
 * predicate with an id filter. There is no unscoped read helper here, by design.
 */
export type ApprovalInboxPage = ApprovalRecordPage;

export interface AuditInspectionPage {
  data: Array<{
    id: string;
    actor: string;
    actorName?: string | null;
    aboutName?: string | null;
    action: string;
    entityType: string;
    entityId: string;
    outcome: string;
    institutionId: string | null;
    occurredAt: string;
  }>;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  accessMode: 'READ_ONLY';
  excludedCategories: string[];
}

export interface AuditInspectionDetail {
  event: Record<string, unknown> & {
    id: string;
    actor: string;
    action: string;
    entityType: string;
  };
  approvalHistory: Array<{
    id: string;
    actionType: string;
    status: string;
    requesterPrincipalId: string;
    approvedBy: string | null;
    requestedAt: string;
    approvedAt: string | null;
    rejectedAt: string | null;
  }>;
  relatedEvents: Array<{
    id: string;
    actor: string;
    action: string;
    outcome: string;
    occurredAt: string;
  }>;
  accessMode: 'READ_ONLY';
  excludedCategories: string[];
}

export function describeHttpError(error: unknown, fallback: string): string {
  const status = (error as { status?: number })?.status;
  if (status === 401) return 'Your session is not authorized for this operational surface.';
  if (status === 403)
    return 'Forbidden: your role does not hold the required authorization function.';
  if (status === 404) return 'Record not found or excluded from this read surface.';
  if (status === 400) return 'The request filters were rejected as invalid.';
  return fallback;
}

const queryString = (params: Record<string, string | number | undefined>): string => {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  return query.toString();
};

/** ARENA B9 — configurable workforce roles (governed role definitions). */
export interface RoleDefinitionFunctionOption {
  functionCode: string;
  name: string;
  domain: string;
  sensitivity: string;
  v1Status: string;
  financeClassRestricted: boolean;
}

export interface RoleDefinitionRole {
  roleKey: string;
  displayName: string;
  description: string;
  readOnly: boolean;
  isActive: boolean;
  isSystemSeeded: boolean;
  definitionVersion: number;
  functionGrants: Array<{ functionCode: string; accessType: string }>;
}

export interface RoleDefinitionProposal {
  id: string;
  proposalType: 'CREATE' | 'MODIFY';
  targetRoleKey: string;
  proposedDisplayName: string;
  proposedDescription: string;
  proposedReadOnly: boolean;
  proposedFunctionGrants: Array<{ functionCode: string; accessType: string }>;
  priorSnapshot?: {
    isSystemSeeded: boolean;
    functionGrants: Array<{ functionCode: string; accessType: string }>;
  } | null;
  deactivate: boolean;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'APPLIED' | 'EXPIRED' | 'FAILED';
  approvalId: string | null;
  appliedRoleId: string | null;
  reason: string;
  decisionReason: string | null;
  requestedAt: string;
  expiresAt: string;
}

export interface RoleChangeApproval {
  approvalId: string;
  action: 'FINANCE_ROLE_ASSIGN' | 'FINANCE_ROLE_REVOKE';
  status: string;
  actionFingerprint: string;
  resourceType: string;
  resourceId: string;
  expiresAt: string;
}

/**
 * Verified-state boundary for the workforce directory (W10). These reads were
 * unchecked casts: a malformed page/detail could crash the screen, hide
 * institution assignments behind a contradictory scope mode, inflate counts
 * with duplicate rows, or present a different staff member's record than the
 * one requested. Anything unverified fails the read closed instead.
 */
const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isNonBlankText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;
const isTextOrNull = (value: unknown): boolean => value === null || typeof value === 'string';
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isDateText = (value: unknown): boolean =>
  typeof value === 'string' && value.trim().length > 0 && Number.isFinite(Date.parse(value));
const isDateOrNull = (value: unknown): boolean => value === null || isDateText(value);
const uniqueBy = (items: unknown[], key: (item: never) => string): boolean =>
  new Set(items.map((item) => key(item as never))).size === items.length;

function validWorkforceRoles(value: unknown, withWindow: boolean): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (role) =>
        isPlainRecord(role) &&
        isNonBlankText(role.roleKey) &&
        isNonBlankText(role.status) &&
        typeof role.readOnly === 'boolean' &&
        (!withWindow ||
          ((role.effectiveFrom === undefined || isDateText(role.effectiveFrom)) &&
            (role.effectiveTo === undefined || isDateText(role.effectiveTo)) &&
            (role.assignedBy === undefined || typeof role.assignedBy === 'string') &&
            (role.assignedAt === undefined || isDateText(role.assignedAt)) &&
            (role.revokedAt === undefined || isDateOrNull(role.revokedAt)) &&
            (typeof role.effectiveFrom !== 'string' ||
              typeof role.effectiveTo !== 'string' ||
              Date.parse(role.effectiveFrom) <= Date.parse(role.effectiveTo)))),
    ) &&
    uniqueBy(value, (role: { roleKey: string; status: string }) => `${role.roleKey}|${role.status}`)
  );
}

function validInstitutionScope(value: unknown): boolean {
  if (!isPlainRecord(value)) return false;
  if (
    !isNonBlankText(value.mode) ||
    typeof value.platformFunctionGranted !== 'boolean' ||
    !Array.isArray(value.active) ||
    !isCount(value.revokedCount)
  )
    return false;
  // The screen reads any non-INSTITUTIONS mode as "no active assignment", so
  // active assignments under another mode would be hidden, and an
  // INSTITUTIONS mode with none would claim a scope that does not exist.
  if (value.mode === 'INSTITUTIONS' ? value.active.length === 0 : value.active.length > 0)
    return false;
  return (
    value.active.every(
      (assignment) =>
        isPlainRecord(assignment) &&
        isNonBlankText(assignment.institutionId) &&
        isTextOrNull(assignment.institutionName) &&
        (assignment.code === undefined || isTextOrNull(assignment.code)),
    ) && uniqueBy(value.active, (a: { institutionId: string }) => a.institutionId)
  );
}

function validWorkforceIdentity(value: Record<string, unknown>): boolean {
  return (
    isNonBlankText(value.principalId) &&
    (value.displayName === undefined || typeof value.displayName === 'string') &&
    isNonBlankText(value.principalType) &&
    isNonBlankText(value.accountStatus) &&
    validInstitutionScope(value.institutionScope)
  );
}

export function validWorkforceDirectoryPage(
  value: unknown,
  requestedPage: number,
  requestedLimit: number,
): value is WorkforceDirectoryPage {
  if (!isPlainRecord(value) || value.accessMode !== 'READ_ONLY') return false;
  const { data, total, page, limit, totalPages, hasNextPage } = value;
  if (
    !Array.isArray(data) ||
    !isCount(total) ||
    !isCount(page) ||
    page < 1 ||
    !isCount(limit) ||
    limit < 1 ||
    !isCount(totalPages) ||
    page !== requestedPage ||
    limit !== requestedLimit ||
    data.length > limit ||
    data.length > total ||
    (total === 0 && (data.length > 0 || totalPages > 1)) ||
    (total > 0 && (totalPages < 1 || page > totalPages)) ||
    (hasNextPage !== undefined &&
      (typeof hasNextPage !== 'boolean' || hasNextPage !== page < totalPages))
  )
    return false;
  return (
    data.every(
      (row) =>
        isPlainRecord(row) &&
        validWorkforceIdentity(row) &&
        validWorkforceRoles(row.roles, false) &&
        typeof row.readOnlyPrincipal === 'boolean' &&
        isCount(row.activeSessionCount) &&
        isDateOrNull(row.lastSeenAt) &&
        isCount(row.permissionCount) &&
        isCount(row.privilegedPermissionCount) &&
        (row.privilegedPermissionCount as number) <= (row.permissionCount as number),
    ) && uniqueBy(data, (row: { principalId: string }) => row.principalId)
  );
}

export function validWorkforcePrincipalDetail(
  value: unknown,
  principalId: string,
): value is WorkforcePrincipalDetail {
  if (!isPlainRecord(value) || value.principalId !== principalId) return false;
  if (
    !validWorkforceIdentity(value) ||
    !validWorkforceRoles(value.roles, true) ||
    (value.readOnlyPrincipal !== undefined && typeof value.readOnlyPrincipal !== 'boolean') ||
    !Array.isArray(value.sessions) ||
    !Array.isArray(value.effectivePermissions) ||
    !Array.isArray(value.administrativeAuthorizations) ||
    !isPlainRecord(value.boundaries) ||
    value.boundaries.readOnly !== true ||
    !isNonBlankText(value.boundaries.note)
  )
    return false;
  const sessionsOk =
    value.sessions.every(
      (session) =>
        isPlainRecord(session) &&
        isNonBlankText(session.id) &&
        isNonBlankText(session.status) &&
        isTextOrNull(session.assuranceLevel) &&
        isNonBlankText(session.audience) &&
        isDateOrNull(session.lastSeenAt) &&
        isDateOrNull(session.expiresAt) &&
        isDateOrNull(session.revokedAt),
    ) && uniqueBy(value.sessions, (s: { id: string }) => s.id);
  const permissionsOk =
    value.effectivePermissions.every(
      (permission) =>
        isPlainRecord(permission) &&
        isNonBlankText(permission.functionCode) &&
        isNonBlankText(permission.accessType) &&
        isNonBlankText(permission.domain) &&
        isNonBlankText(permission.name) &&
        isNonBlankText(permission.sensitivity),
    ) &&
    uniqueBy(
      value.effectivePermissions,
      (p: { functionCode: string; accessType: string }) => `${p.functionCode}|${p.accessType}`,
    );
  const authorizationsOk =
    value.administrativeAuthorizations.every(
      (item) =>
        isPlainRecord(item) &&
        isNonBlankText(item.functionCode) &&
        isNonBlankText(item.domain) &&
        isNonBlankText(item.name),
    ) &&
    uniqueBy(value.administrativeAuthorizations, (a: { functionCode: string }) => a.functionCode);
  return sessionsOk && permissionsOk && authorizationsOk;
}

export const Arena4OperationsApi = {
  notificationSummary(hours = 24): Promise<NotificationOperationsSummary> {
    return ApiClient.get<NotificationOperationsSummary>(
      `/internal/notifications/operations/summary?${queryString({ hours })}`,
    );
  },

  notificationDeliveries(filters: {
    status?: string;
    channel?: string;
    search?: string;
    from?: string;
    to?: string;
    /** Use `created_at < to` instead of the historical `<=`, to match a half-open aggregate. */
    toExclusive?: boolean;
    page?: number;
    limit?: number;
  }): Promise<NotificationDeliveryPage> {
    // The bound flag is a query string, so it is spelled out rather than relying on a boolean coercing.
    const { toExclusive, ...rest } = filters;
    return ApiClient.get<NotificationDeliveryPage>(
      `/internal/notifications/deliveries?${queryString({
        ...rest,
        ...(toExclusive ? { toExclusive: 'true' } : {}),
        page: filters.page ?? 1,
        limit: filters.limit ?? 20,
      })}`,
    );
  },

  notificationDelivery(id: string): Promise<NotificationDeliveryDetail> {
    return ApiClient.get<NotificationDeliveryDetail>(
      `/internal/notifications/deliveries/${encodeURIComponent(id)}`,
    );
  },

  // ---------------------------------------------------------------------------------------
  // ARENA B9 — configurable workforce roles.
  //
  // `roleDefinitionFunctions` returns exactly the catalogue functions the apply path accepts, so
  // the editor cannot offer a grant the server will refuse. `prepareRoleChangeApproval` asks the
  // server for the approval a governed role change consumes — the fingerprint is computed there,
  // so an operator never types an approval id they could not have derived.
  // ---------------------------------------------------------------------------------------
  roleDefinitionFunctions(): Promise<RoleDefinitionFunctionOption[]> {
    return ApiClient.get<RoleDefinitionFunctionOption[]>(
      '/internal/a2/workforce/role-definitions/functions',
    );
  },

  roleDefinitions(): Promise<RoleDefinitionRole[]> {
    return ApiClient.get<RoleDefinitionRole[]>('/internal/a2/workforce/role-definitions/roles');
  },

  roleDefinitionProposals(
    filters: { status?: string; roleKey?: string } = {},
  ): Promise<RoleDefinitionProposal[]> {
    return ApiClient.get<RoleDefinitionProposal[]>(
      `/internal/a2/workforce/role-definitions/proposals?${queryString(filters)}`,
    );
  },

  submitRoleDefinition(body: {
    proposalType: 'CREATE' | 'MODIFY';
    roleKey: string;
    displayName: string;
    description: string;
    readOnly?: boolean;
    functionGrants: Array<{ functionCode: string; accessType: string }>;
    expectedDefinitionVersion?: number;
    reason: string;
  }): Promise<{ success: boolean; proposal: RoleDefinitionProposal; reason?: string }> {
    return ApiClient.post('/internal/a2/workforce/role-definitions/proposals', body);
  },

  decideRoleDefinition(
    id: string,
    decision: 'approve' | 'reject',
    comment?: string,
  ): Promise<{ success: boolean; proposal: RoleDefinitionProposal; reason?: string }> {
    return ApiClient.post(
      `/internal/a2/workforce/role-definitions/proposals/${encodeURIComponent(id)}/${decision}`,
      comment ? { comment } : {},
    );
  },

  applyRoleDefinition(
    id: string,
  ): Promise<{ success: boolean; proposal: RoleDefinitionProposal; reason?: string }> {
    return ApiClient.post(
      `/internal/a2/workforce/role-definitions/proposals/${encodeURIComponent(id)}/apply`,
    );
  },

  prepareRoleChangeApproval(body: {
    operation: 'ASSIGN' | 'REVOKE';
    targetPrincipalId: string;
    roleKey: string;
    effectiveFrom: string;
    effectiveTo: string;
    expectedVersion?: number;
    reason: string;
  }): Promise<RoleChangeApproval> {
    return ApiClient.post<RoleChangeApproval>(
      '/internal/a2/workforce/roles/approval-requests',
      body,
    );
  },

  async workforceDirectory(filters: {
    search?: string;
    roleKey?: string;
    status?: string;
    principalType?: string;
    page?: number;
    limit?: number;
  }): Promise<WorkforceDirectoryPage> {
    const page = filters.page ?? 1;
    const limit = filters.limit ?? 20;
    const data = await ApiClient.get<unknown>(
      `/internal/workforce/directory?${queryString({ ...filters, page, limit })}`,
    );
    if (!validWorkforceDirectoryPage(data, page, limit))
      throw new Error('Invalid workforce directory response.');
    return data;
  },

  async workforcePrincipal(principalId: string): Promise<WorkforcePrincipalDetail> {
    const data = await ApiClient.get<unknown>(
      `/internal/workforce/directory/${encodeURIComponent(principalId)}`,
    );
    if (!validWorkforcePrincipalDetail(data, principalId))
      throw new Error('Invalid workforce principal response.');
    return data;
  },

  /**
   * Approval inbox, as visible to the signed-in checker. `status`, `actionType` and
   * `resourceType` are the server's own filters; nothing is filtered only in the browser.
   */
  approvals(filters: {
    status?: string;
    actionType?: string;
    resourceType?: string;
    limit?: number;
    offset?: number;
  }): Promise<ApprovalInboxPage> {
    return ApiClient.get<ApprovalInboxPage>(
      `/internal/a2/workforce/approvals?${queryString({
        ...filters,
        limit: filters.limit ?? 25,
        offset: filters.offset ?? 0,
      })}`,
    );
  },

  /** Authoritative re-read of ONE approval (404 when it is outside the caller's visibility). */
  approval(id: string): Promise<ApprovalRecord> {
    return ApiClient.get<ApprovalRecord>(
      `/internal/a2/workforce/approvals/${encodeURIComponent(id)}`,
    );
  },

  auditInspection(filters: {
    actor?: string;
    action?: string;
    entityType?: string;
    entityId?: string;
    correlationId?: string;
    outcome?: string;
    institutionId?: string;
    from?: string;
    to?: string;
    page?: number;
    person?: string;
    actionsOnly?: string;
    limit?: number;
  }): Promise<AuditInspectionPage> {
    return ApiClient.get<AuditInspectionPage>(
      `/internal/audit/inspection?${queryString({ ...filters, page: filters.page ?? 1, limit: filters.limit ?? 25 })}`,
    );
  },

  auditInspectionDetail(id: string): Promise<AuditInspectionDetail> {
    return ApiClient.get<AuditInspectionDetail>(
      `/internal/audit/inspection/${encodeURIComponent(id)}`,
    );
  },
};
