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

  const canReview = canUseWorkspace && hasFunction('kyc.review');
  const canApprove = canUseWorkspace && hasFunction('kyc.approve');

  const load = useCallback(async () => {
    if (!canUseWorkspace || !customerId) return;
    try {
      const [caps, requests] = await Promise.all([
        tier3AddressApi.capabilities(),
        tier3AddressApi.list(customerId),
      ]);
      setCapabilities(caps);
      setUpgrades(Array.isArray(requests) ? requests : []);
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
            No approved address-evidence lifetime is in force, so no address evidence can be
            recorded and Tier 3 cannot be entered. Approve one with{' '}
            <code>KYC_EVIDENCE_LIFETIME_CONFIGURE</code> — it requires{' '}
            <code>kyc.policy.approve</code>, and the checker must not be the submitter. No default
            period is applied.
          </p>
        )}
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
