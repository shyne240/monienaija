/**
 * The Tier 3 panel must speak to a reviewer, not to an engineer.
 *
 * These tests pin the wording rules and panel controls for findings A1, D1, D2, E1, E2, and E3:
 *  - D1: one clear blocker explaining what is missing and who acts next, with machine codes in
 *        optional audit details rather than main staff copy.
 *  - D2: one confirmation when verified address evidence is recorded, including expiry & next step.
 *  - A1: plain-language refusals and decisions; machine codes in optional audit details.
 *  - E1: server-matched upgrade request prerequisites, preserving the distinction between being
 *        unable to run a new provider check and having current verified evidence already on file,
 *        plus replacing the request form with "Tier 3 already approved" after approval.
 *  - E2: blank checker comment placed beside an actionable pending request only.
 *  - E3: self-approval guidance when the signed-in officer submitted the pending request.
 */
import {
  describeEvidence,
  formatPrincipalLabel,
  formatTier3Refusal,
  formatUpgradeReason,
  formatUpgradeStatus,
} from '../src/screens/authenticated/Tier3AddressReviewPanel';

const future = new Date(Date.now() + 90 * 86_400_000).toISOString();
const past = new Date(Date.now() - 86_400_000).toISOString();

describe('Tier 3 address evidence wording', () => {
  it('says who must act when no lifetime has been approved, and keeps constants in auditRef only', () => {
    const state = describeEvidence(null, true, false);
    expect(state.code).toBe('NO_LIFETIME');
    expect(state.tone).toBe('blocked');
    expect(state.headline).toMatch(/no approved validity period/i);
    expect(state.nextStep).toMatch(/Compliance approver/i);
    expect(state.nextStep).toMatch(/not the submitter/i);
    expect(state.headline).not.toMatch(/KYC_|kyc\./);
    expect(state.nextStep).not.toMatch(/KYC_|kyc\./);
    expect(state.auditRef).toContain('KYC_EVIDENCE_LIFETIME_CONFIGURE');
  });

  it('distinguishes "never asked" from "the provider could not confirm"', () => {
    expect(describeEvidence(null, false, false)).toMatchObject({
      code: 'NO_EVIDENCE',
      tone: 'attention',
    });
    expect(
      describeEvidence({ outcome: 'UNKNOWN', expiresAt: null, completedAt: past }, false, false),
    ).toMatchObject({ code: 'UNUSABLE', tone: 'attention' });
    expect(
      describeEvidence({ outcome: 'REVIEW', expiresAt: null, completedAt: past }, false, false)
        .headline,
    ).toMatch(/awaiting the provider/i);
  });

  it('reports an expired verification as expired, with the date, not as a generic failure', () => {
    const state = describeEvidence(
      { outcome: 'EXPIRED', expiresAt: past, completedAt: past },
      false,
      false,
    );
    expect(state.code).toBe('EXPIRED');
    expect(state.headline).toMatch(/expired on/i);
    expect(state.nextStep).toMatch(/collect current address evidence/i);
  });

  it('tells staff the evidence is valid and that a second person must approve', () => {
    const state = describeEvidence(
      { outcome: 'MATCH', expiresAt: future, completedAt: past },
      false,
      false,
    );
    expect(state).toMatchObject({ code: 'VERIFIED', tone: 'ready' });
    expect(state.nextStep).toMatch(/second reviewer/i);
    expect(state.nextStep).toMatch(/not the submitter/i);
    expect(state.nextStep).toMatch(/Valid until/i);
  });

  it('preserves verified evidence on file even when a new provider check cannot run', () => {
    const noRouteState = describeEvidence(
      { outcome: 'VERIFIED', expiresAt: future, completedAt: past },
      false,
      true,
    );
    expect(noRouteState).toMatchObject({ code: 'VERIFIED', tone: 'ready' });
    expect(noRouteState.nextStep).toMatch(/Valid until/i);
    expect(noRouteState.nextStep).toMatch(/New provider checks are currently unavailable/i);
    expect(noRouteState.nextStep).toMatch(/verified evidence already on file remains current/i);

    const noLifetimeState = describeEvidence(
      { outcome: 'MATCH', expiresAt: future, completedAt: past },
      true,
      false,
    );
    expect(noLifetimeState).toMatchObject({ code: 'VERIFIED', tone: 'ready' });
    expect(noLifetimeState.auditRef).toContain('KYC_EVIDENCE_LIFETIME_CONFIGURE');
  });

  it('adjusts verified evidence next-step once pending or already approved at Tier 3', () => {
    const pendingState = describeEvidence(
      { outcome: 'MATCH', expiresAt: future, completedAt: past },
      false,
      false,
      { hasPendingUpgrade: true },
    );
    expect(pendingState.nextStep).toMatch(/pending Tier 3 upgrade request/i);

    const approvedState = describeEvidence(
      { outcome: 'MATCH', expiresAt: future, completedAt: past },
      false,
      false,
      { isTier3Approved: true },
    );
    expect(approvedState.nextStep).toMatch(/Tier 3 is already approved/i);
  });

  it('treats a recorded match with no expiry as unusable rather than valid forever', () => {
    const state = describeEvidence(
      { outcome: 'MATCH', expiresAt: null, completedAt: past },
      false,
      false,
    );
    expect(state.code).toBe('EXPIRED');
    expect(state.headline).toMatch(/no expiry recorded/i);
  });

  it('says a provider route is missing when no verified evidence is on file', () => {
    expect(describeEvidence(null, false, true)).toMatchObject({
      code: 'NO_ROUTE',
      tone: 'blocked',
    });
  });

  it('translates refusal and decision codes into plain language while keeping codes for audit details', () => {
    const selfRefusal = formatTier3Refusal({ reason: 'SELF_APPROVAL_FORBIDDEN' });
    expect(selfRefusal.summary).toMatch(/different Compliance reviewer must approve/i);
    expect(selfRefusal.summary).not.toMatch(/SELF_APPROVAL_FORBIDDEN/);
    expect(selfRefusal.auditDetails).toBe('SELF_APPROVAL_FORBIDDEN');

    const missingPolicyRefusal = formatTier3Refusal({
      missing: {
        requiresApprovalAction: 'KYC_EVIDENCE_LIFETIME_CONFIGURE',
        requiredFunctions: ['kyc.policy.approve'],
      },
    });
    expect(missingPolicyRefusal.summary).toMatch(/Compliance approver/i);
    expect(missingPolicyRefusal.summary).not.toMatch(/KYC_EVIDENCE_LIFETIME_CONFIGURE|kyc\.policy/);
    expect(missingPolicyRefusal.auditDetails).toContain('KYC_EVIDENCE_LIFETIME_CONFIGURE');

    expect(formatUpgradeStatus('REQUESTED')).toBe('Pending independent approval');
    expect(formatUpgradeStatus('APPROVED')).toBe('Approved');
    expect(formatUpgradeReason('APPROVED')).toMatch(/Independently approved/i);
    expect(formatUpgradeReason('SELF_APPROVAL_FORBIDDEN')).toMatch(/Self-approval is not allowed/i);
    expect(
      formatPrincipalLabel(
        'https://idp.example.com:local-admin-credential:99f6',
        'https://idp.example.com:local-admin-credential:99f6',
      ),
    ).toBe('You (signed-in reviewer)');
    expect(
      formatPrincipalLabel(
        'https://idp.example.com:local-admin-credential:abcd',
        'https://idp.example.com:local-admin-credential:99f6',
      ),
    ).toBe('Compliance reviewer');
  });
});
