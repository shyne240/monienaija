import type { EnrolmentStatus, FinancialEligibility } from '../../services/institution-admin-api';
import type { ApprovalRecord } from '../../utils/approval-evaluation';
import { INSTITUTION_FUNCTIONS, hasAnyScope } from './institution-console-support';

/**
 * ARENA 18 — customer institution enrolment console entitlements.
 *
 * The enrolment write is a two-person governed change: an AGENT_NETWORK_MANAGER prepares it and
 * an independent FINANCE_CONTROLLER approves and executes it. The two halves are different
 * permissions, so the console has to offer each of them to the principal that actually holds it.
 *
 * The defect this module exists to prevent: the execution control used to live inside the
 * prepare-scoped panel, so a checker who held `institution.enrolment.approve` but not
 * `institution.enrolment.prepare` saw no execution surface at all. The requester could not
 * execute their own request either (the server refuses self-consumption), so the change simply
 * had no way to be completed through the console.
 *
 * Presentation only. The backend remains the only authority on who may request, approve or
 * execute, on institution scope and on separation of duties.
 *
 * The follow-up closed the last gap in that surface: the approval id is an internal identifier,
 * and requiring a staff member to copy it out of one screen and paste it into another is how a
 * change gets executed against the wrong approval. The hand-off below carries the id between
 * screens instead, and the frozen change it resolves to is what the console executes.
 */

export const ENROLMENT_CHANGE_ACTION = 'CUSTOMER_INSTITUTION_ENROLMENT_CHANGE';

export interface EnrolmentConsoleEntitlements {
  /** May request a new enrolment change. Requires the preparer function. */
  canRequest: boolean;
  /** May execute an approved enrolment change. Requires the approving function. */
  canExecute: boolean;
  /** May run the platform-level customer-anchored lookup. */
  canCrossRead: boolean;
}

/**
 * Resolve what the signed-in principal may do with customer institution enrolments.
 *
 * `canExecute` is deliberately independent of `canRequest`: the checker reaches the execution
 * control on the strength of the approving function alone.
 */
export function enrolmentConsoleEntitlements(
  scopes: readonly string[] | undefined,
  readOnlyPrincipal = false,
): EnrolmentConsoleEntitlements {
  return {
    canRequest: hasAnyScope(scopes, INSTITUTION_FUNCTIONS.enrolmentPrepare) && !readOnlyPrincipal,
    canExecute: hasAnyScope(scopes, INSTITUTION_FUNCTIONS.enrolmentApprove) && !readOnlyPrincipal,
    canCrossRead: hasAnyScope(scopes, INSTITUTION_FUNCTIONS.attributionView),
  };
}

const ENROLMENT_STATUSES: readonly string[] = ['PENDING', 'ACTIVE', 'SUSPENDED', 'CLOSED'];
const ELIGIBILITIES: readonly string[] = ['PENDING_KYC', 'ELIGIBLE', 'RESTRICTED'];

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * ARENA 18 follow-up — the hand-off that carries an approved enrolment change from the approvals
 * inbox into the owning workflow.
 *
 * WHY A HAND-OFF EXISTS
 *   The approval id is an internal identifier. It is produced by the request, recorded on a row the
 *   operator never sees, and it is the only thing that binds an execution to an approved payload.
 *   Making a staff member copy it out of one screen and paste it into another is how a change gets
 *   executed against the wrong approval, or against an approval that was never approved at all.
 *
 *   So the id is carried internally: the inbox derives it from the approval the operator selected,
 *   the navigation context carries it to the institution workspace, and the enrolment console
 *   re-reads the approval from the server before offering to execute anything. The operator never
 *   types it, and the destination never trusts the carried id for anything except the re-read.
 *
 * The institution id travels with it because the institution workspace is contextual: the server
 * enforces the exact institution scope on both the approval read and the execution.
 */
export interface ApprovedEnrolmentHandoff {
  /** The internal approval id. Carried between screens; never typed by the operator. */
  approvalId: string;
  /** The institution the approved change belongs to. */
  institutionId: string;
}

/**
 * The approved change exactly as the approval records it.
 *
 * Every field here is frozen server-side: it was recorded when the maker requested the change and
 * it is what the server replays the execution against. It is presented read-only.
 */
export interface ApprovedEnrolmentChange {
  approvalId: string;
  institutionId: string;
  customerId: string;
  reference: string;
  targetStatus: EnrolmentStatus | '';
  financialEligibility: FinancialEligibility | '';
  statusReason: string;
  /** True when the approved change declared a reuse of existing KYC evidence. */
  kycReuseAuthorized: boolean;
}

const requestDetailsOf = (record: ApprovalRecord | null | undefined): Record<string, unknown> =>
  (record?.policy?.requestDetails ?? {}) as Record<string, unknown>;

/**
 * Derive the hand-off for an approval, or `null` when the approval is not an approved enrolment
 * change.
 *
 * Only an APPROVED enrolment change has a hand-off: a request still awaiting a decision has
 * nothing to execute, and a change that was already consumed has already been applied.
 */
export function approvedEnrolmentHandoff(
  record: ApprovalRecord | null | undefined,
): ApprovedEnrolmentHandoff | null {
  if (!record) return null;
  if (record.actionType !== ENROLMENT_CHANGE_ACTION) return null;
  if (record.status !== 'APPROVED') return null;
  const institutionId = asString(requestDetailsOf(record).institutionId);
  const approvalId = asString(record.id);
  if (!institutionId || !approvalId) return null;
  return { approvalId, institutionId };
}

/**
 * The frozen approved change, or `null` when the approval does not carry a complete one.
 *
 * The approval is the authority on what was approved: the identifiers, the target state and the
 * reason are all recorded on it, and the server binds the execution to exactly these values.
 */
export function approvedEnrolmentChange(
  record: ApprovalRecord | null | undefined,
): ApprovedEnrolmentChange | null {
  if (!record) return null;
  const details = requestDetailsOf(record);
  const rawStatus = asString(details.targetStatus);
  const rawEligibility = asString(details.financialEligibility);
  return {
    approvalId: asString(record.id),
    institutionId: asString(details.institutionId),
    customerId: asString(details.customerId),
    reference: asString(details.reference),
    targetStatus: ENROLMENT_STATUSES.includes(rawStatus) ? (rawStatus as EnrolmentStatus) : '',
    financialEligibility: ELIGIBILITIES.includes(rawEligibility)
      ? (rawEligibility as FinancialEligibility)
      : '',
    statusReason: asString(record.reason),
    kycReuseAuthorized: details.kycReuseAuthorized === true,
  };
}

/**
 * Why an approved enrolment change cannot be executed right now, or `null` when it can.
 *
 * The server is the authority on all of this; these are the conditions it enforces, restated so
 * the console can explain itself instead of offering an action that will be refused.
 */
export function approvedEnrolmentBlocker(
  record: ApprovalRecord | null | undefined,
  now: Date = new Date(),
): string | null {
  if (!record) return 'The approved change could not be read.';
  if (record.actionType !== ENROLMENT_CHANGE_ACTION) {
    return 'This approval does not govern a customer institution enrolment.';
  }
  if (record.status === 'CONSUMED') {
    return 'This approved change has already been applied.';
  }
  if (record.status !== 'APPROVED') {
    return `This approval is ${record.status}; the server refuses execution until an independent checker approves it.`;
  }
  if (record.requesterPrincipalId && record.approvedBy === record.requesterPrincipalId) {
    return 'The requester approved their own request; the server refuses that execution.';
  }
  const expiry = Date.parse(record.expiresAt);
  if (Number.isFinite(expiry) && expiry - now.getTime() <= 0) {
    return 'This approval has expired; the server refuses to consume it.';
  }
  return null;
}
