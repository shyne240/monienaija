import React, { useCallback, useEffect, useState } from 'react';

import { Button } from '../../design-system/primitives';
import {
  AddressVerificationCapabilities,
  Tier3UpgradeRequest,
  tier3AddressApi,
} from '../../services/tier3-address-api';
import { useAuthStore } from '../../store/auth-store';

/**
 * Tier 3 address evidence and upgrade review (Arena 12).
 *
 * Shows the current server-enforced state in the order a Compliance reviewer needs it:
 *  1. One clear blocker or confirmation explaining what evidence exists, its expiry, and who acts next.
 *  2. Controls gated to match the server's exact prerequisites (distinguishing unable to run a new
 *     provider check from already holding current verified evidence on file).
 *  3. Upgrade request history in plain language, with an optional audit disclosure for machine codes
 *     and raw identifiers, a blank checker comment placed beside an actionable pending request, and
 *     self-approval guidance when the signed-in reviewer submitted the pending request.
 */
export interface Tier3AddressReviewPanelProps {
  customerId: string;
  /** True only for an MFA-bound principal holding `kyc.review`/`kyc.approve` in the workspace. */
  canUseWorkspace: boolean;
  hasFunction: (functionCode: string) => boolean;
  /** Signed-in workforce principal id, used to distinguish requester vs. independent checker. */
  currentPrincipalId?: string | null;
  /** Existing customer KYC level from the parent screen (`LEVEL_1`, `LEVEL_2`, `LEVEL_3`, ...). */
  customerKycLevel?: string | null;
  /** Existing customer KYC status from the parent screen (`APPROVED`, `PENDING`, ...). */
  customerKycStatus?: string | null;
  /** Supplied by the parent so a refresh re-reads the assessment the runtime would enforce. */
  onUpgradeSettled?: () => void;
}

function newRequestId(): string {
  const cryptoObject = typeof crypto !== 'undefined' ? crypto : undefined;
  if (cryptoObject && typeof cryptoObject.randomUUID === 'function')
    return cryptoObject.randomUUID();
  return `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, '0').slice(-12)}`;
}

function formatLifetime(seconds: number | null): string {
  if (seconds === null) return 'not approved';
  if (seconds % 86400 === 0) return `${seconds / 86400} days`;
  if (seconds % 3600 === 0) return `${seconds / 3600} hours`;
  return `${seconds} seconds`;
}

export type EvidenceView = {
  outcome: string;
  expiresAt: string | null;
  completedAt: string | null;
} | null;

export type EvidenceStateCode =
  | 'LOADING'
  | 'UNAVAILABLE'
  | 'NO_LIFETIME'
  | 'NO_ROUTE'
  | 'NO_EVIDENCE'
  | 'PENDING'
  | 'EXPIRED'
  | 'UNUSABLE'
  | 'VERIFIED';

export interface EvidenceState {
  code: EvidenceStateCode;
  tone: 'blocked' | 'attention' | 'ready';
  headline: string;
  nextStep: string;
  auditRef: string | null;
}

export interface DescribeEvidenceOptions {
  loading?: boolean;
  evidenceLoadError?: boolean;
  isTier3Approved?: boolean;
  hasPendingUpgrade?: boolean;
}

function isEvidenceVerifiedAndCurrent(evidence: EvidenceView): boolean {
  if (!evidence) return false;
  if (evidence.outcome !== 'MATCH' && evidence.outcome !== 'VERIFIED') return false;
  if (!evidence.expiresAt) return false;
  const parsed = new Date(evidence.expiresAt);
  return !Number.isNaN(parsed.getTime()) && parsed.getTime() > Date.now();
}

function formatWhen(value: string | null): string {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '—' : parsed.toISOString().replace('T', ' ').slice(0, 16);
}

/**
 * Translates the stored evidence and capability state into one plain-language status card:
 * what is present or missing, and who acts next. Machine identifiers go only to `auditRef`.
 */
export function describeEvidence(
  evidence: EvidenceView,
  lifetimeMissing: boolean,
  routeMissing: boolean,
  options: DescribeEvidenceOptions = {},
): EvidenceState {
  if (options.loading) {
    return {
      code: 'LOADING',
      tone: 'attention',
      headline: 'Checking address verification status…',
      nextStep: 'Loading approved provider availability, validity period, and recorded evidence.',
      auditRef: null,
    };
  }
  if (options.evidenceLoadError) {
    return {
      code: 'UNAVAILABLE',
      tone: 'blocked',
      headline: 'Address evidence could not be loaded.',
      nextStep:
        'Reload the customer dossier before recording verification or requesting an upgrade.',
      auditRef: null,
    };
  }

  const completed = evidence?.completedAt ? ` (${formatWhen(evidence.completedAt)})` : '';

  // Preserve the distinction between being unable to run a *new* provider check and already
  // holding valid, unexpired verified address evidence on file: the upgrade request depends on
  // stored verified evidence, not on whether a new provider call can be placed today.
  if (isEvidenceVerifiedAndCurrent(evidence)) {
    const expiryText = formatWhen(evidence!.expiresAt);
    let nextStep: string;
    if (options.isTier3Approved) {
      nextStep = `Valid until ${expiryText}. Tier 3 is already approved for this customer.`;
    } else if (options.hasPendingUpgrade) {
      nextStep = `Valid until ${expiryText}. A second reviewer who is not the submitter must approve the pending Tier 3 upgrade request below.`;
    } else {
      nextStep = `Valid until ${expiryText}. Next step: request the Tier 3 upgrade below; a second reviewer who is not the submitter must approve it.`;
    }

    if (lifetimeMissing || routeMissing) {
      const checkGap = routeMissing
        ? 'no approved address provider route is active'
        : 'no approved validity period is active';
      nextStep += ` New provider checks are currently unavailable (${checkGap}), while this verified evidence already on file remains current.`;
    }

    const auditParts: string[] = [];
    if (lifetimeMissing)
      auditParts.push('KYC_EVIDENCE_LIFETIME_CONFIGURE (requires kyc.policy.approve)');
    if (routeMissing) auditParts.push('ADDRESS_VERIFICATION route unavailable');

    return {
      code: 'VERIFIED',
      tone: 'ready',
      headline: `Address evidence: verified${completed}.`,
      nextStep,
      auditRef: auditParts.length > 0 ? auditParts.join(' · ') : null,
    };
  }

  if (lifetimeMissing) {
    return {
      code: 'NO_LIFETIME',
      tone: 'blocked',
      headline: 'Address verification is blocked — no approved validity period.',
      nextStep:
        'A Compliance approver (not the submitter) must approve how long address evidence stays valid. Until that decision exists, no new address check can run, no default period is applied, and Tier 3 cannot be entered.',
      auditRef: 'KYC_EVIDENCE_LIFETIME_CONFIGURE (requires kyc.policy.approve)',
    };
  }

  if (routeMissing) {
    return {
      code: 'NO_ROUTE',
      tone: 'blocked',
      headline: 'New address checks cannot run — no approved address provider route.',
      nextStep:
        'Compliance must enable an approved address-verification provider before a new check can be submitted. No current verified address evidence is on file.',
      auditRef: 'ADDRESS_VERIFICATION (no active governed provider route)',
    };
  }

  if (!evidence) {
    return {
      code: 'NO_EVIDENCE',
      tone: 'attention',
      headline: 'Address evidence: none recorded for this customer.',
      nextStep:
        'A reviewer should submit an address verification, then request the Tier 3 upgrade.',
      auditRef: null,
    };
  }

  if (
    evidence.outcome === 'EXPIRED' ||
    evidence.outcome === 'MATCH' ||
    evidence.outcome === 'VERIFIED'
  ) {
    const expiredAt = evidence.expiresAt ? new Date(evidence.expiresAt) : null;
    const hasValidExpiry = Boolean(expiredAt && !Number.isNaN(expiredAt.getTime()));
    return {
      code: 'EXPIRED',
      tone: 'attention',
      headline: hasValidExpiry
        ? `Address evidence: expired on ${formatWhen(evidence.expiresAt)}.`
        : 'Address evidence: no expiry recorded, so it cannot be relied on.',
      nextStep:
        'A reviewer must collect current address evidence before the Tier 3 upgrade can be requested or approved.',
      auditRef: null,
    };
  }

  if (evidence.outcome === 'REVIEW') {
    return {
      code: 'PENDING',
      tone: 'attention',
      headline: `Address evidence: awaiting the provider's answer${completed}.`,
      nextStep:
        'The provider has not confirmed the address yet. A reviewer must collect confirmed evidence before requesting the upgrade.',
      auditRef: null,
    };
  }

  return {
    code: 'UNUSABLE',
    tone: 'attention',
    headline: `Address evidence: the provider could not confirm the address${completed}.`,
    nextStep:
      'A reviewer must collect verified address evidence, or ask the customer to correct their address, before requesting the upgrade.',
    auditRef: null,
  };
}

export function formatUpgradeStatus(status: string | null | undefined): string {
  switch (status) {
    case 'REQUESTED':
    case 'PENDING':
      return 'Pending independent approval';
    case 'APPROVED':
      return 'Approved';
    case 'REFUSED':
    case 'REJECTED':
      return 'Refused';
    case 'CANCELLED':
      return 'Cancelled';
    default:
      return status ? status.replace(/_/g, ' ').toLowerCase() : '—';
  }
}

export function formatUpgradeReason(reason: string | null | undefined): string {
  if (!reason) return '—';
  switch (reason) {
    case 'APPROVED':
    case 'TIER3_ADDRESS_UPGRADE_APPROVED':
    case 'TIER_3_REQUIREMENTS_MET':
      return 'Independently approved for Tier 3';
    case 'SELF_APPROVAL_FORBIDDEN':
      return 'Self-approval is not allowed — a different reviewer must decide';
    case 'INSUFFICIENT_PRIVILEGES':
    case 'APPROVER_INELIGIBLE':
      return 'Reviewer is not authorized to approve Tier 3 upgrades';
    case 'EVIDENCE_MISSING':
    case 'NO_USABLE_EVIDENCE':
      return 'Current verified address evidence was missing or expired';
    case 'REFUSED':
    case 'REJECTED':
      return 'Refused by reviewer';
    default:
      if (/^[A-Z0-9_]+$/.test(reason)) {
        return reason
          .toLowerCase()
          .replace(/_/g, ' ')
          .replace(/^./, (c) => c.toUpperCase());
      }
      return reason;
  }
}

export function formatPrincipalLabel(
  actorId: string | null | undefined,
  currentPrincipalId: string | null | undefined,
): string {
  if (!actorId) return '—';
  if (currentPrincipalId && actorId === currentPrincipalId) return 'You (signed-in reviewer)';
  if (actorId.includes(':local-admin-credential:') || actorId.startsWith('https://')) {
    return 'Compliance reviewer';
  }
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(actorId)) {
    return `Reviewer (${actorId.slice(0, 8)}…)`;
  }
  return actorId;
}

export function formatTier3Refusal(err: {
  reason?: string | null;
  message?: string | null;
  code?: string | null;
  missing?: {
    requiresApprovalAction?: string;
    requiredFunctions?: string[];
  } | null;
}): { summary: string; auditDetails: string | null } {
  const missing = err?.missing ?? null;
  if (missing) {
    const requiredFunctions = Array.isArray(missing.requiredFunctions)
      ? missing.requiredFunctions.join(', ')
      : '';
    return {
      summary:
        'This action is blocked until a Compliance approver (different from the proposer) approves how long address evidence stays valid.',
      auditDetails:
        [
          missing.requiresApprovalAction ? `Action: ${missing.requiresApprovalAction}` : '',
          requiredFunctions ? `Required scope: ${requiredFunctions}` : '',
        ]
          .filter(Boolean)
          .join(' · ') || null,
    };
  }

  const rawCode = err?.reason || err?.code || null;
  if (
    rawCode === 'SELF_APPROVAL_FORBIDDEN' ||
    /SELF_APPROVAL_FORBIDDEN/i.test(err?.message || '')
  ) {
    return {
      summary:
        'Not approved: you submitted this upgrade request, so a different Compliance reviewer must approve it.',
      auditDetails: 'SELF_APPROVAL_FORBIDDEN',
    };
  }

  if (rawCode && /^[A-Z0-9_]+$/.test(rawCode)) {
    return {
      summary: `Not approved: ${formatUpgradeReason(rawCode)}.`,
      auditDetails: rawCode,
    };
  }

  const msg = (err?.message || '').trim();
  if (/Only an approved Level 2 customer/i.test(msg)) {
    return {
      summary: 'Upgrade unavailable: only an approved Tier 2 customer can be requested for Tier 3.',
      auditDetails: msg,
    };
  }

  return {
    summary: msg || 'The action was refused.',
    auditDetails: rawCode,
  };
}

function formatTierName(tier: string | null | undefined): string {
  if (tier === 'LEVEL_3') return 'Tier 3';
  if (tier === 'LEVEL_2') return 'Tier 2';
  if (tier === 'LEVEL_1') return 'Tier 1';
  return tier || 'the target tier';
}

type ErrorNotice = {
  summary: string;
  auditDetails: string | null;
};

export function Tier3AddressReviewPanel({
  customerId,
  canUseWorkspace,
  hasFunction,
  currentPrincipalId,
  customerKycLevel = null,
  customerKycStatus = null,
  onUpgradeSettled,
}: Tier3AddressReviewPanelProps): React.ReactElement | null {
  const storePrincipalId = useAuthStore((state) => state.principal?.principalId ?? null);
  const signedInPrincipalId =
    currentPrincipalId !== undefined ? currentPrincipalId : storePrincipalId;

  const [capabilities, setCapabilities] = useState<AddressVerificationCapabilities | null>(null);
  const [upgrades, setUpgrades] = useState<Tier3UpgradeRequest[]>([]);
  const [errorState, setErrorState] = useState<ErrorNotice | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadedCustomerId, setLoadedCustomerId] = useState<string | null>(null);
  const [evidenceLoadError, setEvidenceLoadError] = useState(false);
  const [note, setNote] = useState('Customer supplied a provider-verified residential address');
  const [commentsByRequestId, setCommentsByRequestId] = useState<Record<string, string>>({});
  const [evidence, setEvidence] = useState<EvidenceView>(null);
  const [settledTier, setSettledTier] = useState<string | null>(null);

  const canReview = canUseWorkspace && hasFunction('kyc.review');
  const canApprove = canUseWorkspace && hasFunction('kyc.approve');

  useEffect(() => {
    setSettledTier(null);
    setErrorState(null);
    setMessage(null);
    setCommentsByRequestId({});
    setLoadedCustomerId(null);
    setEvidenceLoadError(false);
  }, [customerId]);

  const load = useCallback(
    async (preserveError = false) => {
      if (!canUseWorkspace || !customerId) return;
      try {
        const [caps, requests, stored] = await Promise.all([
          tier3AddressApi.capabilities(),
          tier3AddressApi.list(customerId),
          tier3AddressApi
            .evidence(customerId)
            .then((result) => ({ ok: true as const, data: result }))
            .catch(() => ({ ok: false as const, data: null })),
        ]);
        setCapabilities(caps);
        setUpgrades(Array.isArray(requests) ? requests : []);
        if (!stored.ok) {
          setEvidenceLoadError(true);
          setEvidence(null);
        } else {
          setEvidenceLoadError(false);
          const latest = stored.data?.latest ?? null;
          setEvidence(
            latest
              ? {
                  outcome: latest.expired
                    ? 'EXPIRED'
                    : latest.outcome === 'VERIFIED' || latest.outcome === 'MATCH'
                      ? 'MATCH'
                      : latest.outcome,
                  expiresAt: latest.expiresAt,
                  completedAt: latest.completedAt,
                }
              : null,
          );
        }
        setLoadedCustomerId(customerId);
      } catch (err: any) {
        if (!preserveError) {
          setErrorState({
            summary: err?.message || 'Tier 3 address review could not be loaded.',
            auditDetails: null,
          });
        }
        setLoadedCustomerId(customerId);
      }
    },
    [canUseWorkspace, customerId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (!canUseWorkspace) return null;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setErrorState(null);
    setMessage(null);
    let failed = false;
    try {
      await action();
    } catch (err: any) {
      failed = true;
      setErrorState(formatTier3Refusal(err || {}));
    } finally {
      await load(failed);
      setBusy(false);
    }
  };

  const submitVerification = () =>
    run(async () => {
      await tier3AddressApi.verify(customerId, newRequestId());
      // Refresh renders the single updated confirmation or status card (`tier3-address-evidence-state`),
      // avoiding duplicate green banners on top of one another.
    });

  const requestUpgrade = () =>
    run(async () => {
      await tier3AddressApi.request(customerId, note);
      setMessage('Tier 3 upgrade requested. A different Compliance reviewer must approve it.');
    });

  const approveUpgrade = (requestId: string) =>
    run(async () => {
      const checkerComment = commentsByRequestId[requestId] ?? '';
      const decision = await tier3AddressApi.approve(requestId, checkerComment);
      if (decision.approved) {
        if (decision.tier) setSettledTier(decision.tier);
        setMessage(
          `Tier 3 upgrade approved. The customer is now ${formatTierName(decision.tier)}.`,
        );
        setCommentsByRequestId((prev) => {
          const next = { ...prev };
          delete next[requestId];
          return next;
        });
        onUpgradeSettled?.();
      } else {
        setErrorState(formatTier3Refusal({ reason: decision.reason ?? 'REFUSED' }));
      }
    });

  const capabilitiesLoaded =
    loadedCustomerId === customerId &&
    capabilities !== null &&
    typeof capabilities.lifetimeConfigured === 'boolean' &&
    typeof capabilities.addressVerificationAvailable === 'boolean';
  const lifetimeMissing = capabilitiesLoaded && !capabilities!.lifetimeConfigured;
  const routeMissing = capabilitiesLoaded && !capabilities!.addressVerificationAvailable;

  const effectiveKycLevel = settledTier ?? customerKycLevel;
  const effectiveKycStatus = settledTier === 'LEVEL_3' ? 'APPROVED' : customerKycStatus;
  const isTier3Approved =
    effectiveKycLevel === 'LEVEL_3' &&
    (effectiveKycStatus === null || effectiveKycStatus === 'APPROVED');

  const isEligibleLevel2Customer =
    effectiveKycLevel === null ||
    (effectiveKycLevel === 'LEVEL_2' &&
      (effectiveKycStatus === null || effectiveKycStatus === 'APPROVED'));

  const hasCurrentVerifiedEvidence = isEvidenceVerifiedAndCurrent(evidence);
  const openRequests = upgrades.filter(
    (row) => row.status === 'REQUESTED' || row.approval_status === 'REQUESTED',
  );
  const hasOpenRequest = openRequests.length > 0;

  const evidenceState = describeEvidence(evidence, lifetimeMissing, routeMissing, {
    loading: loadedCustomerId !== customerId,
    evidenceLoadError,
    isTier3Approved,
    hasPendingUpgrade: hasOpenRequest,
  });

  const canSubmitProviderCheck =
    !busy && canReview && capabilitiesLoaded && !routeMissing && !lifetimeMissing;

  const canRequestUpgradePermission =
    canApprove && capabilitiesLoaded && (capabilities?.upgrade?.canRequestUpgrade ?? true);
  const canApproveUpgradePermission =
    canApprove && capabilitiesLoaded && (capabilities?.upgrade?.canApproveUpgrade ?? true);

  const noteTrimmedLength = note.trim().length;
  const noteValid = noteTrimmedLength >= 10 && noteTrimmedLength <= 500;
  const canStartUpgradeRequest =
    canRequestUpgradePermission &&
    !isTier3Approved &&
    !hasOpenRequest &&
    isEligibleLevel2Customer &&
    hasCurrentVerifiedEvidence;
  const canSubmitUpgradeRequest = !busy && canStartUpgradeRequest && noteValid;

  let requestGuidance: string | null = null;
  if (!isTier3Approved && canApprove) {
    if (!capabilitiesLoaded) {
      requestGuidance = 'Checking Tier 3 upgrade prerequisites…';
    } else if (!canRequestUpgradePermission) {
      requestGuidance = 'Your current session cannot submit Tier 3 upgrade requests.';
    } else if (hasOpenRequest) {
      requestGuidance = 'A Tier 3 upgrade request is already pending independent review below.';
    } else if (!isEligibleLevel2Customer) {
      requestGuidance = 'Only an approved Tier 2 customer can be requested for a Tier 3 upgrade.';
    } else if (!hasCurrentVerifiedEvidence) {
      requestGuidance =
        'Requires current, verified address evidence before a Tier 3 upgrade can be requested.';
    } else if (!noteValid) {
      requestGuidance = 'Enter a justification between 10 and 500 characters.';
    }
  }

  return (
    <div
      key={customerId}
      style={panelStyle}
      data-testid="tier3-address-review"
      data-customer-id={customerId}
    >
      <h3 style={{ margin: '0 0 8px', fontSize: 14 }}>Tier 3 — Address Evidence &amp; Upgrade</h3>

      {errorState && (
        <div style={errorStyle} role="alert" data-testid="tier3-address-error">
          <div>{errorState.summary}</div>
          {errorState.auditDetails && (
            <details style={auditDetailsStyle} data-testid="tier3-address-error-audit">
              <summary style={auditSummaryStyle}>Audit details</summary>
              <code style={auditCodeStyle}>{errorState.auditDetails}</code>
            </details>
          )}
        </div>
      )}
      {message && (
        <div style={messageStyle} role="status" data-testid="tier3-address-message">
          {message}
        </div>
      )}

      <div style={{ display: 'grid', gap: 6, fontSize: 13, marginBottom: 10 }}>
        <div data-testid="tier3-address-route">
          <span style={labelStyle}>Address provider route</span>
          <strong>
            {routeMissing
              ? 'Unavailable — no active address verification provider'
              : capabilities?.providerRoute || (capabilitiesLoaded ? '—' : 'Checking…')}
          </strong>
        </div>
        <div data-testid="tier3-address-lifetime">
          <span style={labelStyle}>Approved evidence lifetime</span>
          <strong>
            {lifetimeMissing
              ? 'NOT APPROVED — new checks blocked'
              : capabilitiesLoaded
                ? formatLifetime(capabilities?.lifetimeSeconds ?? null)
                : 'Checking…'}
          </strong>
        </div>
      </div>

      <div
        style={stateStyle(evidenceState.tone)}
        data-testid="tier3-address-evidence-state"
        data-evidence-status={evidenceState.code}
      >
        <strong>{evidenceState.headline}</strong>
        <span style={{ display: 'block', marginTop: 2 }}>{evidenceState.nextStep}</span>
        {evidenceState.auditRef && (
          <details style={auditDetailsStyle} data-testid="tier3-address-audit-details">
            <summary style={auditSummaryStyle}>Audit details</summary>
            <code style={auditCodeStyle}>{evidenceState.auditRef}</code>
          </details>
        )}
      </div>

      {canReview && (
        <div style={{ display: 'grid', gap: 4, marginBottom: 10 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Button
              onClick={() => void submitVerification()}
              disabled={!canSubmitProviderCheck}
              data-testid="tier3-address-verify"
            >
              Submit address verification
            </Button>
            {(routeMissing || lifetimeMissing) && hasCurrentVerifiedEvidence && (
              <span
                style={{ fontSize: 12, color: '#475569' }}
                data-testid="tier3-address-new-check-note"
              >
                New provider checks are unavailable right now, while current verified evidence on
                file remains usable for Tier 3.
              </span>
            )}
          </div>
        </div>
      )}

      {canApprove &&
        (isTier3Approved ? (
          <div
            style={stateStyle('ready')}
            data-testid="tier3-address-already-approved"
            role="status"
          >
            <strong>Tier 3 already approved</strong>
            <span style={{ display: 'block', marginTop: 2 }}>
              This customer already holds approved Tier 3 status. No further upgrade request is
              needed.
            </span>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 6, marginBottom: 10 }}>
            <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
              <span style={labelStyle}>Justification for the upgrade request</span>
              <textarea
                value={note}
                onChange={(event) => setNote(event.target.value)}
                rows={2}
                disabled={busy || !canStartUpgradeRequest}
                data-testid="tier3-address-note"
              />
            </label>
            <Button
              onClick={() => void requestUpgrade()}
              disabled={!canSubmitUpgradeRequest}
              data-testid="tier3-address-request"
            >
              Request Tier 3 upgrade
            </Button>
            {requestGuidance && (
              <span
                style={{ fontSize: 12, color: '#64748B' }}
                data-testid="tier3-address-request-guidance"
              >
                {requestGuidance}
              </span>
            )}
          </div>
        ))}

      <h4 style={{ margin: '10px 0 6px', fontSize: 13 }}>Upgrade requests</h4>
      {upgrades.length === 0 && (
        <p style={{ margin: 0, fontSize: 12, color: '#64748B' }} data-testid="tier3-address-empty">
          No Tier 3 upgrade has been requested for this customer.
        </p>
      )}
      {upgrades.length > 0 && (
        <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left', color: '#64748B' }}>
              <th style={{ padding: '4px 6px' }}>Submitted</th>
              <th style={{ padding: '4px 6px' }}>By</th>
              <th style={{ padding: '4px 6px' }}>Status</th>
              <th style={{ padding: '4px 6px' }}>Decided by</th>
              <th style={{ padding: '4px 6px' }}>Reason</th>
              {canApprove && <th style={{ padding: '4px 6px' }}>Action</th>}
            </tr>
          </thead>
          <tbody data-testid="tier3-address-requests">
            {upgrades.map((row) => {
              const isPending = row.approval_status === 'REQUESTED' || row.status === 'REQUESTED';
              const isOwnSubmission = Boolean(
                signedInPrincipalId && row.submitted_by === signedInPrincipalId,
              );
              const canApproveRow = canApproveUpgradePermission && isPending && !isOwnSubmission;

              return (
                <tr key={row.id} data-testid={`tier3-address-request-${row.id}`}>
                  <td style={{ padding: '4px 6px', verticalAlign: 'top' }}>
                    {formatWhen(row.created_at)}
                  </td>
                  <td style={{ padding: '4px 6px', verticalAlign: 'top' }}>
                    {formatPrincipalLabel(row.submitted_by, signedInPrincipalId)}
                  </td>
                  <td style={{ padding: '4px 6px', verticalAlign: 'top' }}>
                    <strong data-testid={`tier3-request-status-${row.id}`}>
                      {formatUpgradeStatus(row.status)}
                    </strong>
                  </td>
                  <td style={{ padding: '4px 6px', verticalAlign: 'top' }}>
                    {formatPrincipalLabel(row.decided_by, signedInPrincipalId)}
                  </td>
                  <td style={{ padding: '4px 6px', verticalAlign: 'top' }}>
                    <div>{formatUpgradeReason(row.decision_reason)}</div>
                    <details style={auditDetailsStyle} data-testid={`tier3-row-audit-${row.id}`}>
                      <summary style={auditSummaryStyle}>Audit details</summary>
                      <div style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>
                        <div>Request: {row.id}</div>
                        <div>Approval: {row.approval_id}</div>
                        <div>Submitted by: {row.submitted_by}</div>
                        {row.decided_by && <div>Decided by: {row.decided_by}</div>}
                        {row.decision_reason && <div>Code: {row.decision_reason}</div>}
                      </div>
                    </details>
                  </td>
                  {canApprove && (
                    <td style={{ padding: '4px 6px', verticalAlign: 'top' }}>
                      {isPending ? (
                        isOwnSubmission ? (
                          <span
                            style={{ fontSize: 12, color: '#92400E', display: 'block' }}
                            data-testid={`tier3-self-approval-note-${row.id}`}
                          >
                            Submitted by you — a different Compliance reviewer must approve this
                            upgrade.
                          </span>
                        ) : canApproveRow ? (
                          <div
                            style={{
                              display: 'flex',
                              gap: 6,
                              alignItems: 'center',
                              flexWrap: 'wrap',
                            }}
                          >
                            <input
                              type="text"
                              value={commentsByRequestId[row.id] ?? ''}
                              onChange={(event) =>
                                setCommentsByRequestId((prev) => ({
                                  ...prev,
                                  [row.id]: event.target.value,
                                }))
                              }
                              placeholder="Checker comment (optional)"
                              aria-label="Checker comment"
                              disabled={busy}
                              style={commentInputStyle}
                              data-testid="tier3-address-comment"
                            />
                            <Button
                              onClick={() => void approveUpgrade(row.id)}
                              disabled={busy}
                              data-testid={`tier3-approve-${row.id}`}
                            >
                              Approve independently
                            </Button>
                          </div>
                        ) : (
                          <span style={{ fontSize: 12, color: '#64748B' }}>
                            Awaiting an authorized checker
                          </span>
                        )
                      ) : (
                        '—'
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

const panelStyle: React.CSSProperties = {
  border: '1px solid #E2E8F0',
  borderRadius: 8,
  padding: 12,
  background: '#FFFFFF',
  marginTop: 12,
};
const labelStyle: React.CSSProperties = {
  color: '#64748B',
  display: 'block',
  fontSize: 11,
};
const blockerStyle: React.CSSProperties = {
  margin: '2px 0 0',
  fontSize: 12,
  color: '#B45309',
  background: '#FFFBEB',
  border: '1px solid #FDE68A',
  borderRadius: 6,
  padding: '6px 8px',
};
function stateStyle(tone: EvidenceState['tone']): React.CSSProperties {
  if (tone === 'ready')
    return {
      ...blockerStyle,
      color: '#065F46',
      background: '#ECFDF5',
      borderColor: '#A7F3D0',
      marginBottom: 8,
    };
  if (tone === 'attention')
    return { ...blockerStyle, color: '#92400E', background: '#FFFBEB', marginBottom: 8 };
  return {
    ...blockerStyle,
    color: '#B91C1C',
    background: '#FEF2F2',
    borderColor: '#FECACA',
    marginBottom: 8,
  };
}
const errorStyle: React.CSSProperties = {
  ...blockerStyle,
  color: '#B91C1C',
  background: '#FEF2F2',
  borderColor: '#FECACA',
  marginBottom: 8,
};
const messageStyle: React.CSSProperties = {
  ...blockerStyle,
  color: '#065F46',
  background: '#ECFDF5',
  borderColor: '#A7F3D0',
  marginBottom: 8,
};
const auditDetailsStyle: React.CSSProperties = {
  marginTop: 4,
  fontSize: 11,
};
const auditSummaryStyle: React.CSSProperties = {
  cursor: 'pointer',
  color: '#64748B',
  fontSize: 11,
};
const auditCodeStyle: React.CSSProperties = {
  display: 'inline-block',
  marginTop: 2,
  fontSize: 11,
};
const commentInputStyle: React.CSSProperties = {
  minWidth: 190,
  padding: '6px 8px',
  border: '1px solid #CBD5E1',
  borderRadius: 6,
  fontSize: 12,
};
