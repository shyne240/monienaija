import { lagosDateTime } from '../../utils/display-time';
import { shortReference } from '../../utils/short-reference';
import type { StatusTone } from '../../design-system/primitives';
import type {
  AffiliationStatus,
  EnrolmentStatus,
  InstitutionStatus,
} from '../../services/institution-admin-api';

/**
 * ARENA 4 Phase 3 — presentation helpers for the institutional administration console.
 *
 * Presentation only: function-code checks mirror the catalogue so the UI can hide actions the
 * backend would refuse, but the backend guard remains the only authority. Nothing here infers an
 * institutional affiliation, an eligibility or an approval outcome.
 */

export const INSTITUTION_FUNCTIONS = {
  view: 'institution.view',
  manage: 'institution.manage',
  lifecyclePrepare: 'institution.lifecycle.prepare',
  lifecycleApprove: 'institution.lifecycle.approve',
  affiliationPrepare: 'institution.affiliation.prepare',
  affiliationApprove: 'institution.affiliation.approve',
  workforceAssign: 'institution.workforce.assign',
  attributionView: 'institution.attribution.view',
  attributionPrepare: 'institution.attribution.prepare',
  attributionApprove: 'institution.attribution.approve',
  enrolmentPrepare: 'institution.enrolment.prepare',
  enrolmentApprove: 'institution.enrolment.approve',
  auditSearch: 'audit.search',
  privilegedApprove: 'privileged:approve',
} as const;

/** Approving function required by each governed action's independent checker step. */
export const APPROVING_FUNCTION_BY_ACTION: Record<string, string> = {
  FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE: INSTITUTION_FUNCTIONS.lifecycleApprove,
  INSTITUTION_AGENT_AFFILIATION_CHANGE: INSTITUTION_FUNCTIONS.affiliationApprove,
  WALLET_INSTITUTION_ATTRIBUTION: INSTITUTION_FUNCTIONS.attributionApprove,
  CUSTOMER_INSTITUTION_ENROLMENT_CHANGE: INSTITUTION_FUNCTIONS.enrolmentApprove,
};

/**
 * Checker role configured for each governed action in the backend registry
 * (`authorization/governed-action.registry.ts`). The approval endpoint authorizes on role AND
 * function AND assurance, so the console mirrors all three before offering the action.
 */
export const APPROVING_ROLE_BY_ACTION: Record<string, string> = {
  FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE: 'FINANCE_CONTROLLER',
  INSTITUTION_AGENT_AFFILIATION_CHANGE: 'FINANCE_CONTROLLER',
  WALLET_INSTITUTION_ATTRIBUTION: 'FINANCE_CONTROLLER',
  CUSTOMER_INSTITUTION_ENROLMENT_CHANGE: 'FINANCE_CONTROLLER',
};

export const ACTION_LABELS: Record<string, string> = {
  FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE: 'Change of institution status',
  INSTITUTION_AGENT_AFFILIATION_CHANGE: 'Link an agent to an institution',
  WALLET_INSTITUTION_ATTRIBUTION: 'Give a wallet to an institution',
  CUSTOMER_INSTITUTION_ENROLMENT_CHANGE: 'Link a customer to an institution',
};

export const STATUS_TONES: Record<InstitutionStatus, StatusTone> = {
  REGISTERED: 'neutral',
  EVIDENCE_SUBMITTED: 'info',
  APPROVED: 'success',
  SUSPENDED: 'warning',
  CLOSED: 'danger',
};

export const ENROLMENT_TONES: Record<EnrolmentStatus, StatusTone> = {
  PENDING: 'info',
  ACTIVE: 'success',
  SUSPENDED: 'warning',
  CLOSED: 'neutral',
};

export const ELIGIBILITY_TONES: Record<string, StatusTone> = {
  PENDING_KYC: 'warning',
  ELIGIBLE: 'success',
  RESTRICTED: 'danger',
};

export const AFFILIATION_TONES: Record<AffiliationStatus, StatusTone> = {
  ACTIVE: 'success',
  SUSPENDED: 'warning',
  TERMINATED: 'danger',
};

export const RELATIONSHIP_LABELS: Record<string, string> = {
  INSTITUTION_AFFILIATED: 'Linked to an institution',
  AGGREGATOR_LINKED: 'Under a group head, no institution',
  INDEPENDENT: 'No institution',
};

export function hasAnyScope(scopes: readonly string[] | undefined, ...codes: string[]): boolean {
  const granted = new Set(scopes ?? []);
  return codes.some((code) => granted.has(code));
}

/** Readable timestamp; keeps the raw value when it cannot be parsed rather than inventing one. */
export function formatTimestamp(value: string | null | undefined): string {
  if (!value) return '—';
  return lagosDateTime(value);
}

/** Actionable error text for a failed request; never claims success. */
export function describeError(error: unknown, fallback: string): string {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message ?? '')
      : '';
  const status =
    error && typeof error === 'object' && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : undefined;
  if (status === 401) return 'You have been signed out. Sign in again.';
  if (status === 403)
    // "Authorization denied: FUNCTION_MISSING" is for logs; the first sentence already says it.
    return /denied|FUNCTION_MISSING|[A-Z]{3,}_[A-Z]{3,}/.test(message)
      ? 'Your role cannot do this.'
      : `Your role cannot do this. ${message}`.trim();
  if (status === 404) return 'Not found.';
  if (status === 409) return `Refused: ${message || 'it has changed. Refresh and look again.'}`;
  if (status === 400) return `Not done: ${message || 'check what you typed.'}`;
  return message || fallback;
}

export function shortId(value: string): string {
  return shortReference(value);
}
