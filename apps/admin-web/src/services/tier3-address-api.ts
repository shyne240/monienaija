import { ApiClient } from './api-client';

/**
 * Tier 3 address verification and upgrade review (Arena 12).
 *
 * The workspace is deliberately thin: every rule lives on the server. This client only carries the
 * staff member's intent, and the server decides whether the evidence is current, whether an approved
 * lifetime exists, and whether this principal may request or approve the upgrade.
 */
export interface AddressVerificationCapabilities {
  /** True only when a governed provider route can actually answer an address check. */
  addressVerificationAvailable: boolean;
  providerRoute: string | null;
  /** False means no approved lifetime exists — Tier 3 stays blocked, and staff are told so. */
  lifetimeConfigured: boolean;
  lifetimeSeconds: number | null;
  tier3UpgradesEnabled: boolean;
  upgrade: {
    canRequestUpgrade: boolean;
    canApproveUpgrade: boolean;
    governedAction: string;
    minimumApprovals: number;
    selfApprovalProhibited: boolean;
  };
}

export interface AddressVerificationResult {
  attemptId: string;
  outcome: string;
  expiresAt: string | null;
  evidenceLifetimePolicyId: string | null;
}

export type Tier3UpgradeStatus = 'PENDING' | 'APPROVED' | 'REFUSED' | 'REJECTED' | string;

/** Exactly the projection the server returns; the panel renders no field it is not given. */
export interface Tier3UpgradeRequest {
  id: string;
  status: Tier3UpgradeStatus;
  target_level: string;
  note: string | null;
  submitted_by: string;
  decided_by: string | null;
  decision_reason: string | null;
  created_at: string;
  decided_at: string | null;
  approval_id: string;
  assessment_id: string | null;
  approval_status: string | null;
  approval_approved_by: string | null;
}

export const tier3AddressApi = {
  capabilities: () =>
    ApiClient.get<AddressVerificationCapabilities>(
      '/internal/kyc/review-workspace/address-verification/capabilities',
    ),
  /** Asks the governed provider route for a verified address; never promotes the customer. */
  verify: (customerId: string, requestId: string) =>
    ApiClient.post<AddressVerificationResult>(
      `/internal/kyc/review-workspace/customers/${encodeURIComponent(
        customerId,
      )}/address-verification`,
      { requestId },
    ),
  /** The stored address evidence the tier engine would read, and why it is or is not usable. */
  evidence: (customerId: string) =>
    ApiClient.get<{
      identityRevision: string | null;
      latest: {
        outcome: string;
        completedAt: string | null;
        expiresAt: string | null;
        expired: boolean;
      } | null;
      usable: boolean;
    }>(
      `/internal/kyc/review-workspace/customers/${encodeURIComponent(
        customerId,
      )}/address-verification/evidence`,
    ),
  list: (customerId: string) =>
    ApiClient.get<Tier3UpgradeRequest[]>(
      `/internal/kyc/review-workspace/customers/${encodeURIComponent(customerId)}/tier3-upgrades`,
    ),
  request: (customerId: string, note: string) =>
    ApiClient.post<{ requestId: string; approvalId: string; eligibleLevel: string }>(
      `/internal/kyc/review-workspace/customers/${encodeURIComponent(customerId)}/tier3-upgrades`,
      { note },
    ),
  approve: (requestId: string, comment: string) =>
    ApiClient.post<{
      approved: boolean;
      tier: string | null;
      assessmentId: string | null;
      reason?: string;
    }>(`/internal/kyc/review-workspace/tier3-upgrades/${encodeURIComponent(requestId)}/approve`, {
      comment,
    }),
};
