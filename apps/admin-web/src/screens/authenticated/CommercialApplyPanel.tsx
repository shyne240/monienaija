import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClient } from '../../services/api-client';
import {
  resolveCommercialExecutionTarget,
  type PrivilegedApprovalItem,
} from '../../components/CommercialApprovalInbox';
import { EmptyState, ErrorState, LoadingState } from '../../design-system/workflow-states';
import './commercial-apply.css';

/**
 * Pricing workflow: apply an approved commercial change (approved frames P06 and P07).
 *
 * Uses the same execution target as the Approvals inbox (`resolveCommercialExecutionTarget`), so the
 * server still enforces the approval, the payload fingerprint and the version check. This panel adds
 * no authority of its own: the Apply control is shown only where the target's required function is held.
 *
 * Outcome is confirmed by re-reading the approval. A refused or unconfirmed POST is never shown as
 * "applied" unless the re-read shows the approval consumed.
 */
interface CommercialApplyPanelProps {
  scopes: string[];
  readOnly: boolean;
  /** The signed-in principal. Same rule as the Approvals inbox: the requester never applies, and the approver applies. */
  currentPrincipalId?: string;
  /** Called after an applied change so the registries below reload the newly applied rule. */
  onApplied?: () => void;
}

const WAT = (value: string | null | undefined): string => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return `${d.toLocaleString('en-GB', {
    timeZone: 'Africa/Lagos',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })} WAT`;
};

const effectiveFromOf = (item: PrivilegedApprovalItem | null): string | null => {
  const details = item?.policy?.requestDetails as Record<string, unknown> | undefined;
  const value = details?.effectiveFrom;
  return typeof value === 'string' && value ? value : null;
};

const approvedEffectOf = (item: PrivilegedApprovalItem): string => {
  const details = (item.policy?.requestDetails ?? {}) as Record<string, unknown>;
  const parts: string[] = [];
  if (details.flatFeeMinor != null) parts.push(`flat ${String(details.flatFeeMinor)} minor`);
  if (details.percentageBps != null) parts.push(`rate ${Number(details.percentageBps) / 100}%`);
  if (details.commissionTerms != null) parts.push(String(details.commissionTerms));
  return parts.length ? parts.join('; ') : item.actionType;
};

export const CommercialApplyPanel: React.FC<CommercialApplyPanelProps> = ({
  scopes,
  readOnly,
  currentPrincipalId,
  onApplied,
}) => {
  const [items, setItems] = useState<PrivilegedApprovalItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const loadSequence = useRef(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [applied, setApplied] = useState<PrivilegedApprovalItem | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await ApiClient.get<{ items?: PrivilegedApprovalItem[] }>(
        '/internal/a2/workforce/approvals?status=APPROVED',
      );
      if (sequence !== loadSequence.current) return;
      if (
        !res ||
        !Array.isArray(res.items) ||
        !res.items.every(
          (item) =>
            item &&
            typeof item.id === 'string' &&
            Boolean(item.id.trim()) &&
            typeof item.actionType === 'string',
        )
      ) {
        throw new Error('Approved changes could not be verified. Reload to try again.');
      }
      const commercial = res.items.filter(
        (item) => resolveCommercialExecutionTarget(item) !== null,
      );
      setItems(commercial);
      setLoaded(true);
      setSelectedId((cur) =>
        cur && commercial.some((item) => item.id === cur) ? cur : (commercial[0]?.id ?? null),
      );
    } catch (e: any) {
      if (sequence !== loadSequence.current) return;
      setItems([]);
      setLoaded(false);
      setSelectedId(null);
      setLoadError(e?.message || 'Approved changes could not be loaded.');
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = items.find((item) => item.id === selectedId) ?? null;
  // After an application the approval leaves the approved list; keep showing it as the result.
  const shown = selected ?? applied;
  const target = selected ? resolveCommercialExecutionTarget(selected) : null;
  const holdsFunction = !!target && scopes.includes(target.requiredFunction);
  const isRequester =
    !!selected && !!currentPrincipalId && selected.requesterPrincipalId === currentPrincipalId;
  const isApprover =
    !!selected &&
    !!currentPrincipalId &&
    (selected.approvedBy === currentPrincipalId || scopes.includes('privileged:execute'));
  const canApply =
    holdsFunction && isApprover && !isRequester && !readOnly && !busy && !unconfirmed;
  const effectiveFrom = effectiveFromOf(shown);
  const scheduled = effectiveFrom ? new Date(effectiveFrom).getTime() > Date.now() : false;

  const apply = async () => {
    if (!selected || !target || !canApply) return;
    setBusy(true);
    setRefusal(null);
    setApplied(null);
    let posted = true;
    try {
      await ApiClient.post(target.path, target.body);
    } catch {
      posted = false;
    }
    try {
      // Confirm the outcome from the approval record, whatever the POST reported.
      const fresh = await ApiClient.get<PrivilegedApprovalItem>(
        `/internal/a2/workforce/approvals/${encodeURIComponent(selected.id)}`,
      );
      if (!fresh || fresh.id !== selected.id) throw new Error('Approval record did not match.');
      if (fresh.status === 'CONSUMED' || fresh.consumedAt) {
        setApplied(fresh);
        setUnconfirmed(false);
        onApplied?.();
      } else if (!posted) {
        // Refused and still approved: the server did not apply it. Keep the proposal, do not retry blindly.
        setRefusal(
          'The server refused this application (for example, the record changed since approval). The approval is still open. Reload the record and obtain matching approval for a changed payload.',
        );
      } else {
        setUnconfirmed(true);
        setRefusal(
          'Application outcome not confirmed. Reload approved changes before any further action.',
        );
      }
    } catch {
      setUnconfirmed(true);
      setRefusal(
        'Application outcome could not be confirmed. Reload approved changes before any further action.',
      );
    } finally {
      setBusy(false);
    }
    await load();
  };

  // Approving now puts a change into use, so this panel shows only what is left over.
  if (!loadError && items.length === 0 && !applied) return null;
  return (
    <section className="commercial-apply" aria-label="Apply approved commercial change">
      <div className="commercial-apply__head">
        <strong>Approved, but not in use yet</strong>
        <button
          type="button"
          className="commercial-apply__btn"
          onClick={() => void load()}
          disabled={loading || busy}
        >
          {loading ? 'Loading…' : 'Refresh approved changes'}
        </button>
      </div>
      {loadError && (
        <ErrorState
          title="Approved changes could not be loaded"
          description={loadError}
          onRetry={() => void load()}
          retryLabel="Reload approved changes"
        />
      )}
      {loading && !loaded && !loadError && !applied && (
        <LoadingState label="Loading approved commercial changes…" rows={3} />
      )}
      {!loadError && loaded && !loading && items.length === 0 && !applied && (
        <EmptyState
          title="No approved commercial change is waiting to be applied."
          description="The approved-changes read succeeded and returned no commercial change awaiting application."
        />
      )}
      {(items.length > 0 || applied) && (
        <div className="commercial-apply__body">
          <div className="commercial-apply__main">
            <ul className="commercial-apply__list" aria-label="Approved commercial changes">
              {items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`commercial-apply__pick${item.id === selectedId ? ' commercial-apply__pick--on' : ''}`}
                    aria-pressed={item.id === selectedId}
                    onClick={() => {
                      setSelectedId(item.id);
                      setRefusal(null);
                      setApplied(null);
                    }}
                  >
                    <span>{item.actionType}</span>
                    <code>{item.id.slice(0, 8)}</code>
                  </button>
                </li>
              ))}
            </ul>
            {shown && (
              <div className="commercial-apply__card" data-testid="commercial-apply-card">
                <h3>{applied ? 'Commercial change applied' : 'Approved change'}</h3>
                <dl className="commercial-apply__facts">
                  <div>
                    <dt>Reference</dt>
                    <dd>
                      <code>{shown.id}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>Target</dt>
                    <dd>
                      {shown.resourceType}
                      {shown.resourceId ? ` · ${shown.resourceId}` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt>Approved effect</dt>
                    <dd>{approvedEffectOf(shown)}</dd>
                  </div>
                  <div>
                    <dt>Effective from</dt>
                    <dd>{WAT(effectiveFrom)}</dd>
                  </div>
                  <div>
                    <dt>Application</dt>
                    <dd>
                      {applied ? (
                        <span className="commercial-apply__badge">Applied</span>
                      ) : (
                        <span className="commercial-apply__badge commercial-apply__badge--pending">
                          Approved, not applied
                        </span>
                      )}
                    </dd>
                  </div>
                </dl>
                {!applied && (
                  <div className="commercial-apply__callout" role="note">
                    <strong>Version conflict stops application</strong>
                    <p>
                      Retain the proposal, reload the record and obtain matching approval for a
                      changed payload.
                    </p>
                  </div>
                )}
                {refusal && (
                  <div data-testid="commercial-apply-refusal">
                    <ErrorState
                      title="Application not confirmed as applied"
                      description={refusal}
                    />
                  </div>
                )}
                {!applied && (
                  <div className="commercial-apply__actions">
                    <span className="commercial-apply__muted">
                      {!target
                        ? 'This change has no execution path in this session.'
                        : holdsFunction
                          ? readOnly
                            ? 'Read-only session: applying is not available.'
                            : 'Design preview · the server re-checks approval and version'
                          : `Requires ${target.requiredFunction}.`}
                    </span>
                    <button
                      type="button"
                      className="commercial-apply__btn commercial-apply__btn--primary"
                      disabled={!canApply}
                      onClick={() => void apply()}
                    >
                      {busy ? 'Applying…' : 'Apply approved change'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
          {shown && (
            <aside className="commercial-apply__aside" aria-label="After application">
              <h3>{applied ? 'Saved version' : 'Next result'}</h3>
              {applied ? (
                <dl className="commercial-apply__facts commercial-apply__facts--stack">
                  <div>
                    <dt>Change</dt>
                    <dd>
                      <code>{applied.id.slice(0, 8)}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>Applied at</dt>
                    <dd>{WAT(applied.consumedAt)}</dd>
                  </div>
                  <div>
                    <dt>Current clock</dt>
                    <dd>
                      {WAT(new Date().toISOString())}
                      {effectiveFrom
                        ? scheduled
                          ? ' · scheduled, not yet effective'
                          : ' · effective'
                        : ''}
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="commercial-apply__muted">
                  Server-confirmed saved version and effective instant appear here after
                  application. Nothing is shown as applied until the approval record confirms it.
                </p>
              )}
              {applied && (
                <p className="commercial-apply__muted">
                  Refresh the registry and selected rule. A saved future version does not replace
                  today's effective rule.
                </p>
              )}
            </aside>
          )}
        </div>
      )}
    </section>
  );
};
