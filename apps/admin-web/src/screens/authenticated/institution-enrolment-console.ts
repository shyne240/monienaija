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

/** The payload the server replays verbatim when the checker executes the approved change. */
export interface EnrolmentExecutionDraft {
  approvalId: string;
  customerId: string;
  reference: string;
  targetStatus: EnrolmentStatus | '';
  financialEligibility: FinancialEligibility | '';
  statusReason: string;
  kycEvidenceReference: string;
  kycConsentReference: string;
  kycPolicyReference: string;
}

export const EMPTY_ENROLMENT_EXECUTION: EnrolmentExecutionDraft = {
  approvalId: '',
  customerId: '',
  reference: '',
  targetStatus: '',
  financialEligibility: '',
  statusReason: '',
  kycEvidenceReference: '',
  kycConsentReference: '',
  kycPolicyReference: '',
};

export interface EnrolmentExecutionPrefill {
  draft: EnrolmentExecutionDraft;
  /** True when the approval reused KYC evidence, whose references are not stored on the approval. */
  kycReuseRequired: boolean;
  /** Plain statements about what the approval did and did not carry. */
  notes: string[];
}

const ENROLMENT_STATUSES: readonly string[] = ['PENDING', 'ACTIVE', 'SUSPENDED', 'CLOSED'];
const ELIGIBILITIES: readonly string[] = ['PENDING_KYC', 'ELIGIBLE', 'RESTRICTED'];

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Derive the execution form from the approval the checker is about to execute.
 *
 * The server binds an approval to the exact payload through a fingerprint, so the checker must
 * replay the requester's payload. The approval carries the identifiers and the status reason; the
 * three KYC reuse references are deliberately not stored on the approval (they are evidence
 * references, not approval metadata), so a request that reused KYC evidence must have them
 * re-entered by the checker.
 */
export function enrolmentExecutionPrefill(
  approval: ApprovalRecord | null | undefined,
  approvalId = '',
): EnrolmentExecutionPrefill {
  const details = (approval?.policy?.requestDetails ?? {}) as Record<string, unknown>;
  const customerId = asString(details.customerId);
  const reference = asString(details.reference);
  const rawStatus = asString(details.targetStatus);
  const rawEligibility = asString(details.financialEligibility);
  const statusReason = asString(approval?.reason);
  const kycReuseRequired = details.kycReuseAuthorized === true;
  const notes: string[] = [];

  if (!approval) {
    notes.push('No approval was loaded.');
  } else {
    if (approval.actionType !== ENROLMENT_CHANGE_ACTION) {
      notes.push('This approval does not govern a customer institution enrolment.');
    }
    if (approval.status !== 'APPROVED') {
      notes.push(
        `This approval is ${approval.status}; the server refuses execution until an independent checker approves it.`,
      );
    }
    if (approval.requesterPrincipalId && approval.approvedBy === approval.requesterPrincipalId) {
      notes.push('The requester approved their own request; the server refuses that execution.');
    }
    if (!customerId) {
      notes.push('The approval did not carry a customer id; enter it manually.');
    }
  }
  if (kycReuseRequired) {
    notes.push(
      'The approval reused KYC evidence. The three KYC reuse references are deliberately not stored on the approval, so re-enter them exactly as the requester submitted them.',
    );
  }

  return {
    draft: {
      approvalId: approvalId || approval?.id || '',
      customerId,
      reference,
      targetStatus: ENROLMENT_STATUSES.includes(rawStatus) ? (rawStatus as EnrolmentStatus) : '',
      financialEligibility: ELIGIBILITIES.includes(rawEligibility)
        ? (rawEligibility as FinancialEligibility)
        : '',
      statusReason,
      kycEvidenceReference: '',
      kycConsentReference: '',
      kycPolicyReference: '',
    },
    kycReuseRequired,
    notes,
  };
}
