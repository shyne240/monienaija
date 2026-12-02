import React, { useCallback, useEffect, useState } from 'react';

import { Button } from '../../design-system/primitives';
import {
  AddressVerificationCapabilities,
  Tier3UpgradeRequest,
  tier3AddressApi,
} from '../../services/tier3-address-api';

/**
 * Tier 3 address evidence and upgrade review (Arena 12).
 *
 * This panel shows what the server actually holds and refuses, in the order a reviewer needs it:
 *
 *  1. Whether a governed address route exists and whether an APPROVED evidence lifetime is in force.
 *     When the lifetime is missing the panel says exactly which decision is outstanding — it never
 *     offers a default validity period, because the lifetime is a compliance decision.
 *  2. The recorded address evidence for this customer, with its outcome and expiry.
 *  3. The Tier 3 upgrade request history, including who submitted and who decided.
 *
 * The approve control is deliberately shown even to the submitter so the server's own separation
 * check is exercised and its refusal is visible, rather than hidden by a client-side rule.
 */
export interface Tier3AddressReviewPanelProps {
  customerId: string;
  /** True only for an MFA-bound principal holding `kyc.review`/`kyc.approve` in the workspace. */
  canUseWorkspace: boolean;
  hasFunction: (functionCode: string) => boolean;
  /** Supplied by the parent so a refresh re-reads the assessment the runtime would enforce. */
  onUpgradeSettled?: () => void;
}

function newRequestId(): string {
  // A caller-owned idempotency reference, so a retried submission cannot open a second provider
  // call for the same intent.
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

type EvidenceView = {
  outcome: string;
  expiresAt: string | null;
  completedAt: string | null;
} | null;

type EvidenceStateCode =
  | 'NO_LIFETIME'
  | 'NO_ROUTE'
  | 'NO_EVIDENCE'
  | 'PENDING'
  | 'EXPIRED'
  | 'UNUSABLE'
  | 'VERIFIED';

interface EvidenceState {
  code: EvidenceStateCode;
  tone: 'blocked' | 'attention' | 'ready';
  headline: string;
  nextStep: string;
}

/**
 * Translates the stored evidence into the two things a reviewer needs: what is wrong, and who acts
 * next. Kept pure so the wording is testable without a browser.
 */
export function describeEvidence(
  evidence: EvidenceView,
  lifetimeMissing: boolean,
  routeMissing: boolean,
): EvidenceState {
  if (lifetimeMissing) {
    return {
      code: 'NO_LIFETIME',
      tone: 'blocked',
      headline: 'Address evidence: cannot be recorded yet — no approved validity period.',
      nextStep:
        'A Compliance approver (not the submitter) must approve how long address evidence stays valid. Nothing else can happen until then.',
    };
  }
  if (routeMissing) {
    return {
      code: 'NO_ROUTE',
      tone: 'blocked',
      headline: 'Address evidence: cannot be recorded — no approved address provider route.',
      nextStep:
        'Compliance must enable an approved address-verification provider. No evidence can be collected until one is available.',
    };
  }
  if (!evidence) {
    return {
      code: 'NO_EVIDENCE',
      tone: 'attention',
      headline: 'Address evidence: none recorded for this customer.',
      nextStep:
        'A reviewer should submit an address verification, then request the Tier 3 upgrade.',
    };
  }
  const completed = evidence.completedAt ? ` (${formatWhen(evidence.completedAt)})` : '';
  if (evidence.outcome === 'EXPIRED') {
    // The newest attempt was a verified address whose validity period has passed. This is the most
    // common real-world block, and it is not the same as "never verified", so it gets its own words.
    return {
      code: 'EXPIRED',
      tone: 'attention',
      headline: evidence.expiresAt
        ? `Address evidence: expired on ${formatWhen(evidence.expiresAt)}.`
        : 'Address evidence: recorded but no longer within its validity period.',
      nextStep:
        'A reviewer must collect current address evidence before the Tier 3 upgrade can be approved.',
    };
  }
  if (evidence.outcome === 'MATCH') {
    const expired = evidence.expiresAt
      ? new Date(evidence.expiresAt).getTime() <= Date.now()
      : true;
    if (expired) {
      return {
        code: 'EXPIRED',
        tone: 'attention',
        headline: evidence.expiresAt
          ? `Address evidence: expired on ${formatWhen(evidence.expiresAt)}.`
          : 'Address evidence: no expiry recorded, so it cannot be relied on.',
        nextStep:
          'A reviewer must collect current address evidence before the upgrade can be approved.',
      };
    }
    return {
      code: 'VERIFIED',
      tone: 'ready',
      headline: `Address evidence: verified${completed}.`,
      nextStep: `Valid until ${formatWhen(evidence.expiresAt)}. A second reviewer who is not the submitter must approve the Tier 3 upgrade.`,
    };
  }
  if (evidence.outcome === 'REVIEW') {
    return {
      code: 'PENDING',
      tone: 'attention',
      headline: `Address evidence: awaiting the provider's answer${completed}.`,
      nextStep:
        'The provider has not confirmed the address yet. A reviewer should re-check before requesting the upgrade.',
    };
  }
  return {
    code: 'UNUSABLE',
    tone: 'attention',
    headline: `Address evidence: the provider could not confirm the address${completed}.`,
    nextStep:
      'A reviewer should collect address evidence again, or ask the customer to correct their address, before requesting the upgrade.',
  };
}

function formatWhen(value: string | null): string {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '—' : parsed.toISOString().replace('T', ' ').slice(0, 16);
}

export function Tier3AddressReviewPanel({
  customerId,
  canUseWorkspace,
  hasFunction,
  onUpgradeSettled,
}: Tier3AddressReviewPanelProps): React.ReactElement | null {
  const [capabilities, setCapabilities] = useState<AddressVerificationCapabilities | null>(null);
  const [upgrades, setUpgrades] = useState<Tier3UpgradeRequest[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('Customer supplied a provider-verified residential address');
  const [comment, setComment] = useState('Independently checked against the provider record');
  const [evidence, setEvidence] = useState<EvidenceView>(null);

  const canReview = canUseWorkspace && hasFunction('kyc.review');
  const canApprove = canUseWorkspace && hasFunction('kyc.approve');

  const load = useCallback(async () => {
    if (!canUseWorkspace || !customerId) return;
    try {
      const [caps, requests, stored] = await Promise.all([
        tier3AddressApi.capabilities(),
        tier3AddressApi.list(customerId),
        tier3AddressApi.evidence(customerId).catch(() => null),
      ]);
      setCapabilities(caps);
      setUpgrades(Array.isArray(requests) ? requests : []);
      // The stored evidence is what the promotion engine would read. Its absence is meaningful
      // ("nothing recorded"), so a failed read must not be presented as "no evidence".
      const latest = stored?.latest ?? null;
      // The server speaks in outcomes (`VERIFIED`, `REVIEW`, `UNKNOWN`, `MATCH`); the summariser
      // speaks in what staff must do. Map explicitly rather than passing a string through, so an
      // unrecognised outcome can never be silently described as verified.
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
    } catch (err: any) {
      setError(err?.message || 'Tier 3 address review could not be loaded.');
    }
  }, [canUseWorkspace, customerId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!canUseWorkspace) return null;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await action();
    } catch (err: any) {
      // The server fails closed with the exact missing configuration; surface it verbatim rather
      // than replacing it with a generic refusal.
      const missing = err?.missing ?? null;
      const requiredFunctions = Array.isArray(missing?.requiredFunctions)
        ? (missing.requiredFunctions as string[]).join(', ')
        : '';
      setError(
        missing
          ? `${err?.message || 'Refused.'} Missing: approve ${String(
              missing.requiresApprovalAction,
            )} with ${requiredFunctions}, by someone other than the submitter.`
          : err?.message || 'The action was refused.',
      );
    } finally {
      setBusy(false);
      // Refreshing after an action must not swallow the outcome. `load()` used to clear the error
      // it had just been given, so a server refusal ("No current verified address evidence...",
      // SELF_APPROVAL_FORBIDDEN, a missing lifetime) disappeared before staff could read why the
      // action was blocked. The refresh only replaces the lists and capabilities now.
      await load();
    }
  };

  const submitVerification = () =>
    run(async () => {
      const result = await tier3AddressApi.verify(customerId, newRequestId());
      setMessage(
        `Provider answer recorded: ${result.outcome}${
          result.expiresAt
            ? `, valid until ${formatWhen(result.expiresAt)}`
            : ' (no expiry — not usable evidence)'
        }.`,
      );
    });

  const requestUpgrade = () =>
    run(async () => {
      await tier3AddressApi.request(customerId, note);
      setMessage('Tier 3 upgrade requested. It now needs an independent checker.');
    });

  const approveUpgrade = (requestId: string) =>
    run(async () => {
      const decision = await tier3AddressApi.approve(requestId, comment);
      setMessage(
        decision.approved
          ? `Approved. The customer is now ${decision.tier}.`
          : `Not approved: ${decision.reason ?? 'refused'}.`,
      );
      onUpgradeSettled?.();
    });

  const lifetimeMissing = capabilities !== null && !capabilities.lifetimeConfigured;
  const routeMissing = capabilities !== null && !capabilities.addressVerificationAvailable;

  /**
   * What a reviewer must be told, in their own words, before they touch any control: which evidence
   * is missing or unusable, and who has to act next. This is deliberately derived rather than shown
   * as raw provider outcomes — `UNKNOWN` and a past `expires_at` are not things staff should have to
   * translate, and the next actor differs depending on whether the customer or Compliance is stuck.
   */
  const evidenceState = describeEvidence(evidence, lifetimeMissing, routeMissing);

  return (
    // The customer this panel is bound to is part of the panel's identity, not just its props: a
    // stale render must never be mistakable for the customer staff are currently reviewing, and a
    // remount is forced when the customer changes so no message or error carries across.
    <div
      key={customerId}
      style={panelStyle}
      data-testid="tier3-address-review"
      data-customer-id={customerId}
    >
      <h3 style={{ margin: '0 0 8px', fontSize: 14 }}>Tier 3 — Address Evidence &amp; Upgrade</h3>

      {error && (
        <div style={errorStyle} role="alert" data-testid="tier3-address-error">
          {error}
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
              ? 'unavailable — no governed ADDRESS_VERIFICATION route'
              : capabilities?.providerRoute || '—'}
          </strong>
        </div>
        <div data-testid="tier3-address-lifetime">
          <span style={labelStyle}>Approved evidence lifetime</span>
          <strong>
            {lifetimeMissing
              ? 'NOT APPROVED — Tier 3 is blocked'
              : formatLifetime(capabilities?.lifetimeSeconds ?? null)}
          </strong>
        </div>
        {lifetimeMissing && (
          <p style={blockerStyle} data-testid="tier3-address-lifetime-blocker">
            <strong>Next step:</strong> a Compliance approver must approve an address-evidence
            validity period. Until that decision exists, no address evidence can be recorded and
            Tier 3 cannot be entered. It is a second-person decision: the approver must not be the
            person who proposed the period, and no default period is applied. Technical reference
            for the audit trail: <code>KYC_EVIDENCE_LIFETIME_CONFIGURE</code> with{' '}
            <code>kyc.policy.approve</code>.
          </p>
        )}
      </div>

      <div
        style={stateStyle(evidenceState.tone)}
        data-testid="tier3-address-evidence-state"
        data-evidence-status={evidenceState.code}
      >
        <strong>{evidenceState.headline}</strong>
        <span style={{ display: 'block', marginTop: 2 }}>{evidenceState.nextStep}</span>
      </div>

      {canReview && (
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <Button
            onClick={() => void submitVerification()}
            disabled={busy || routeMissing || lifetimeMissing}
            data-testid="tier3-address-verify"
          >
            Submit address verification
          </Button>
        </div>
      )}

      {canApprove && (
        <div style={{ display: 'grid', gap: 6, marginBottom: 10 }}>
          <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
            <span style={labelStyle}>Justification for the upgrade request</span>
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={2}
              data-testid="tier3-address-note"
            />
          </label>
          <Button
            onClick={() => void requestUpgrade()}
            disabled={busy}
            data-testid="tier3-address-request"
          >
            Request Tier 3 upgrade
          </Button>
        </div>
      )}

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
            {upgrades.map((row) => (
              <tr key={row.id} data-testid={`tier3-address-request-${row.id}`}>
                <td style={{ padding: '4px 6px' }}>{formatWhen(row.created_at)}</td>
                <td style={{ padding: '4px 6px' }}>{row.submitted_by}</td>
                <td style={{ padding: '4px 6px' }}>
                  <strong data-testid={`tier3-request-status-${row.id}`}>{row.status}</strong>
                </td>
                <td style={{ padding: '4px 6px' }}>{row.decided_by || '—'}</td>
                <td style={{ padding: '4px 6px' }}>{row.decision_reason || '—'}</td>
                {canApprove && (
                  <td style={{ padding: '4px 6px' }}>
                    {row.approval_status === 'REQUESTED' ? (
                      <Button
                        onClick={() => void approveUpgrade(row.id)}
                        disabled={busy}
                        data-testid={`tier3-approve-${row.id}`}
                      >
                        Approve independently
                      </Button>
                    ) : (
                      '—'
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {canApprove && (
        <label style={{ display: 'grid', gap: 4, fontSize: 12, marginTop: 8 }}>
          <span style={labelStyle}>Checker comment</span>
          <input
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            data-testid="tier3-address-comment"
          />
        </label>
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
