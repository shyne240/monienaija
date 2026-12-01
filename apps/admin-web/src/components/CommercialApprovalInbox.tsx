import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClient } from '../services/api-client';
import { Button } from '../design-system/primitives';

import { FeeTerms, feeState, feeRef, isFeeAction } from './FeeTerms';
import { RULE_ID } from '../screens/authenticated/commercial-registry-contract';

export interface PrivilegedApprovalItem {
  id: string;
  actionType: string;
  resourceType: string;
  resourceId: string | null;
  requesterPrincipalId: string;
  approvedBy: string | null;
  reason?: string;
  approvalScope: string;
  policy?: {
    requestDetails?: Record<string, unknown>;
    [key: string]: unknown;
  };
  status: string;
  requestedAt: string;
  expiresAt: string;
  approvedAt: string | null;
  rejectedAt: string | null;
  consumedAt: string | null;
  version: number;
}

interface CommercialApprovalInboxProps {
  currentPrincipalId?: string;
  canApprove: boolean;
  canWrite: boolean;
  scopes?: string[];
  /** An authenticated fee bookmark uses this same card/authority, not a second write flow. */
  focusFeeId?: string;
}

interface ExecutionTarget {
  path: string;
  body: Record<string, unknown>;
  requiredFunction: string;
}

export function resolveCommercialExecutionTarget(
  item: PrivilegedApprovalItem,
): ExecutionTarget | null {
  const details = item.policy?.requestDetails;
  if (!details || typeof details !== 'object') return null;

  switch (item.actionType) {
    case 'FEE_RULE_CREATE':
      return {
        path: `/internal/fee-rules/changes/${encodeURIComponent(item.id)}/execute-create`,
        body: { ...details },
        requiredFunction: 'fee_rule.create',
      };
    case 'FEE_RULE_MODIFY':
      return {
        path: `/internal/fee-rules/changes/${encodeURIComponent(item.id)}/execute-modify`,
        body: { ...details },
        requiredFunction: 'fee_rule.modify',
      };
    case 'COMMISSION_RULE_CREATE':
      return {
        path: `/internal/commission-rules/changes/${encodeURIComponent(item.id)}/execute-create`,
        body: { ...details },
        requiredFunction: 'commission_rule.create',
      };
    case 'COMMISSION_RULE_MODIFY':
      return {
        path: `/internal/commission-rules/changes/${encodeURIComponent(item.id)}/execute-modify`,
        body: { ...details },
        requiredFunction: 'commission_rule.modify',
      };
    case 'REWARD_RULE_CREATE':
      return {
        path: `/internal/reward-rules/changes/${encodeURIComponent(item.id)}/execute-create`,
        body: { ...details },
        requiredFunction: 'reward_rule.create',
      };
    case 'REWARD_RULE_MODIFY':
      return {
        path: `/internal/reward-rules/changes/${encodeURIComponent(item.id)}/execute-modify`,
        body: { ...details },
        requiredFunction: 'reward_rule.modify',
      };
    case 'PRODUCT_MODIFY': {
      const { productCode: preservedCode, ...restDetails } = details;
      const productBody =
        item.resourceId === null &&
        restDetails.code === '[REDACTED]' &&
        typeof preservedCode === 'string'
          ? { ...restDetails, code: preservedCode }
          : { ...details };
      return {
        path:
          item.resourceId === null
            ? `/internal/products/changes/${encodeURIComponent(item.id)}/execute-create`
            : `/internal/products/changes/${encodeURIComponent(item.id)}/execute-modify`,
        body: productBody,
        requiredFunction: 'product.modify',
      };
    }
    case 'LIMIT_RULE_CREATE': {
      const profileCode =
        typeof details.limitProfileCode === 'string' ? details.limitProfileCode.trim() : '';
      if (!profileCode) return null;
      const { limitProfileCode: _ignored, ...ruleBody } = details;
      return {
        path: `/internal/limit-profiles/${encodeURIComponent(profileCode)}/rules/changes/${encodeURIComponent(item.id)}/execute-create`,
        body: ruleBody,
        requiredFunction: 'limit.modify',
      };
    }
    case 'LIMIT_RULE_UPDATE': {
      const ruleId = item.resourceId?.trim();
      if (!ruleId) return null;
      return {
        path: `/internal/limit-rules/${encodeURIComponent(ruleId)}/changes/${encodeURIComponent(item.id)}/execute-update`,
        body: { ...details },
        requiredFunction: 'limit.modify',
      };
    }
    default:
      return null;
  }
}

function statusStateLabel(status: string, consumedAt: string | null): string {
  if (status === 'CONSUMED' || consumedAt) return 'EXECUTED (CONSUMED)';
  if (status === 'APPROVED') return 'APPROVED (Awaiting execution)';
  if (status === 'REQUESTED') return 'PENDING (Awaiting checker)';
  return status;
}

export const CommercialApprovalInbox: React.FC<CommercialApprovalInboxProps> = ({
  currentPrincipalId,
  canApprove,
  canWrite,
  scopes = [],
  focusFeeId,
}) => {
  const loadVersion = useRef(0);
  const [applied, setApplied] = useState<{ id: string; rule: Record<string, unknown> } | null>(
    null,
  );
  const [items, setItems] = useState<PrivilegedApprovalItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('REQUESTED');
  const [actionFilter, setActionFilter] = useState<string>('');
  const [resourceFilter, setResourceFilter] = useState<string>('');
  const [institutionFilter, setInstitutionFilter] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [commentById, setCommentById] = useState<Record<string, string>>({});

  const loadInbox = useCallback(async () => {
    const seq = ++loadVersion.current;
    if (!canApprove) return;
    setLoading(true);
    setError(null);
    try {
      if (focusFeeId) {
        const item = await ApiClient.get<PrivilegedApprovalItem>(
          `/internal/a2/workforce/approvals/${encodeURIComponent(focusFeeId)}`,
        );
        if (item?.id !== focusFeeId || !isFeeAction(item.actionType))
          throw new Error('This fee proposal is not available in this session.');
        if (seq === loadVersion.current) {
          setItems([item]);
          setTotal(1);
        }
        return;
      }
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      if (actionFilter.trim()) params.set('actionType', actionFilter.trim());
      if (resourceFilter.trim()) params.set('resourceType', resourceFilter.trim());
      if (institutionFilter.trim()) params.set('institutionId', institutionFilter.trim());
      const qs = params.toString();
      const res = await ApiClient.get<{ items?: PrivilegedApprovalItem[]; total?: number }>(
        `/internal/a2/workforce/approvals${qs ? `?${qs}` : ''}`,
      );
      if (seq !== loadVersion.current) return;
      setItems(Array.isArray(res?.items) ? res.items : []);
      setTotal(typeof res?.total === 'number' ? res.total : 0);
    } catch (err) {
      if (seq === loadVersion.current) {
        setItems([]);
        setTotal(0);
        setError(err instanceof Error ? err.message : 'Failed to load commercial approvals');
      }
    } finally {
      if (seq === loadVersion.current) setLoading(false);
    }
  }, [canApprove, statusFilter, actionFilter, resourceFilter, institutionFilter, focusFeeId]);

  useEffect(() => {
    void loadInbox();
    return () => {
      loadVersion.current++;
    };
  }, [loadInbox]);

  const handleDecision = async (item: PrivilegedApprovalItem, decision: 'approve' | 'reject') => {
    if (!canWrite || busyId) return;
    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      const result = await ApiClient.post<{
        approved?: boolean;
        reason?: string;
        approval?: PrivilegedApprovalItem;
      }>(`/internal/a2/workforce/approvals/${item.id}/${decision}`, {
        comment: commentById[item.id]?.trim() || undefined,
        expectedVersion: item.version,
      });
      if (isFeeAction(item.actionType)) {
        if (
          result?.approved !== (decision === 'approve') ||
          result.reason !== (decision === 'approve' ? 'APPROVED' : 'REJECTED') ||
          result.approval?.id !== item.id ||
          result.approval.status !== (decision === 'approve' ? 'APPROVED' : 'REJECTED')
        )
          throw new Error(
            `Decision not confirmed: ${result?.reason ?? 'refresh this proposal before retrying'}`,
          );
        if (decision === 'approve') {
          setNotice(
            `Approved — not applied. Proposal ${item.id} still requires a separate apply action.`,
          );
          setStatusFilter('APPROVED');
          if (statusFilter === 'APPROVED') await loadInbox();
          return;
        }
      }
      setNotice(
        decision === 'approve'
          ? `Approval ${item.id} recorded as APPROVED.`
          : `Approval ${item.id} recorded as REJECTED.`,
      );
      await loadInbox();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${decision} proposal`);
    } finally {
      setBusyId(null);
    }
  };

  const handleExecute = async (item: PrivilegedApprovalItem) => {
    if (!canWrite || busyId) return;
    const target = resolveCommercialExecutionTarget(item);
    if (!target) return;
    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      const result = await ApiClient.post<Record<string, unknown>>(target.path, target.body);
      if (isFeeAction(item.actionType)) {
        if (
          !result ||
          typeof result.id !== 'string' ||
          !RULE_ID.test(result.id) ||
          typeof result.version !== 'number' ||
          !Number.isSafeInteger(result.version) ||
          result.version < 1 ||
          (item.resourceId && result.id !== item.resourceId)
        )
          throw new Error(
            'Apply response did not identify the saved rule. Refresh the inbox before retrying.',
          );
        setApplied({ id: item.id, rule: result });
      }
      setNotice(`Approved change ${item.id} executed and consumed.`);
      await loadInbox();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to execute approved proposal');
    } finally {
      setBusyId(null);
    }
  };

  if (!canApprove) {
    return (
      <section
        className="mn-surface-card"
        aria-label="Commercial and Governance Approval Inbox"
        style={{ marginTop: '20px', padding: '20px' }}
      >
        <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>
          Commercial &amp; Governance Approval Inbox
        </h2>
        <p style={{ margin: '8px 0 0', fontSize: '13px', opacity: 0.78 }}>
          Your account does not currently hold the required checker authorization to review
          commercial or governance approval proposals.
        </p>
      </section>
    );
  }

  return (
    <section
      className="mn-surface-card"
      aria-label="Commercial and Governance Approval Inbox"
      style={{ marginTop: '20px', padding: '20px' }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          flexWrap: 'wrap',
          marginBottom: '16px',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>
            Commercial &amp; Governance Approval Inbox
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '13px', opacity: 0.78 }}>
            Permission-filtered maker-checker proposals ({total} matching)
          </p>
        </div>
        <Button type="button" onClick={() => void loadInbox()} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </Button>
      </div>

      {!focusFeeId && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
            gap: '10px',
            marginBottom: '16px',
          }}
        >
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="REQUESTED">REQUESTED</option>
            <option value="APPROVED">APPROVED</option>
            <option value="REJECTED">REJECTED</option>
            <option value="CONSUMED">CONSUMED</option>
            <option value="EXPIRED">EXPIRED</option>
            <option value="">ALL STATUSES</option>
          </select>
          <input
            type="text"
            aria-label="Filter by action"
            placeholder="Action (e.g. FEE_RULE_CREATE)"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
          />
          <input
            type="text"
            aria-label="Filter by resource"
            placeholder="Resource (e.g. FEE_RULE)"
            value={resourceFilter}
            onChange={(e) => setResourceFilter(e.target.value)}
          />
          <input
            type="text"
            aria-label="Filter by institution"
            placeholder="Institution ID"
            value={institutionFilter}
            onChange={(e) => setInstitutionFilter(e.target.value)}
          />
        </div>
      )}

      {error && (
        <div role="alert" style={{ color: '#991B1B', marginBottom: '12px', fontSize: '13px' }}>
          {error}
        </div>
      )}
      {notice && (
        <div style={{ color: '#065F46', marginBottom: '12px', fontSize: '13px' }}>{notice}</div>
      )}

      {applied && (
        <section className="fee-readback" aria-label="Applied fee receipt">
          <p className="commercial-kicker">APPLICATION RECEIPT</p>
          <h3>Applied · rule v{String(applied.rule.version)}</h3>
          <FeeTerms terms={applied.rule} />
          <div className="fee-steps">
            <a
              href={
                feeRef('rule', String(applied.rule.id)) +
                '?proposal=' +
                encodeURIComponent(applied.id)
              }
              target="_blank"
              rel="noreferrer"
            >
              Open saved fee rule
            </a>
            <a href={feeRef('proposal', applied.id)} target="_blank" rel="noreferrer">
              Open proposal
            </a>
            <Button size="sm" onClick={() => setApplied(null)}>
              Dismiss receipt
            </Button>
          </div>
        </section>
      )}
      {items.length === 0 ? (
        <p style={{ fontSize: '14px', opacity: 0.75 }}>
          {loading
            ? 'Loading proposals…'
            : 'No matching approval proposals in your authorized scope.'}
        </p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {items.map((item) => {
            const isSelf = item.requesterPrincipalId === currentPrincipalId;
            const isPending = item.status === 'REQUESTED';
            const isApproved = item.status === 'APPROVED' && !item.consumedAt;
            const disabled = !canWrite || !isPending || isSelf || busyId === item.id;
            const executionTarget = isApproved ? resolveCommercialExecutionTarget(item) : null;
            const canExecuteItem =
              Boolean(executionTarget) &&
              canWrite &&
              !isSelf &&
              (scopes.length === 0 ||
                scopes.includes(executionTarget!.requiredFunction) ||
                scopes.includes('privileged:execute')) &&
              (item.approvedBy === currentPrincipalId || scopes.includes('privileged:execute'));
            const requestDetails = item.policy?.requestDetails;
            return (
              <div
                key={item.id}
                data-approval-id={item.id}
                style={{
                  border: '1px solid var(--mn-border-subtle, #dde7e2)',
                  borderRadius: '8px',
                  padding: '14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '12px',
                    flexWrap: 'wrap',
                  }}
                >
                  <strong>
                    {item.actionType} · {item.resourceType}
                    {item.resourceId ? ` (${item.resourceId})` : ''}
                  </strong>
                  <span style={{ fontSize: '12px', fontWeight: 600 }}>
                    {isFeeAction(item.actionType)
                      ? feeState(item.status)
                      : statusStateLabel(item.status, item.consumedAt)}{' '}
                    · v{item.version}
                  </span>
                </div>
                {item.reason && <div style={{ fontSize: '13px', opacity: 0.9 }}>{item.reason}</div>}
                {isFeeAction(item.actionType) && requestDetails && (
                  <FeeTerms
                    terms={requestDetails}
                    partial={item.actionType === 'FEE_RULE_MODIFY'}
                  />
                )}
                {isFeeAction(item.actionType) && !requestDetails && (
                  <p>Fee terms are unavailable for review in this session.</p>
                )}
                {item.actionType === 'FEE_RULE_MODIFY' &&
                  item.resourceId &&
                  scopes.includes('fee_rule.view') && (
                    <a href={feeRef('rule', item.resourceId)} target="_blank" rel="noreferrer">
                      Open current fee rule
                    </a>
                  )}
                {!isFeeAction(item.actionType) &&
                  requestDetails &&
                  Object.keys(requestDetails).length > 0 && (
                    <div
                      style={{
                        fontSize: '12px',
                        background: 'var(--mn-surface-muted, #f6f9f7)',
                        padding: '8px 10px',
                        borderRadius: '6px',
                      }}
                    >
                      <strong>Proposed parameters:</strong>{' '}
                      {Object.entries(requestDetails)
                        .filter(([k, v]) => k !== 'reason' && v !== null && v !== undefined)
                        .map(
                          ([k, v]) =>
                            `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`,
                        )
                        .join(' · ')}
                    </div>
                  )}
                <div style={{ fontSize: '12px', opacity: 0.72 }}>
                  Approval ID{' '}
                  {isFeeAction(item.actionType) ? (
                    <a href={feeRef('proposal', item.id)} target="_blank" rel="noreferrer">
                      <code>{item.id}</code>
                    </a>
                  ) : (
                    <code>{item.id}</code>
                  )}{' '}
                  · Requested by <code>{item.requesterPrincipalId}</code> · Created{' '}
                  {new Date(item.requestedAt).toLocaleString()} · Expires{' '}
                  {new Date(item.expiresAt).toLocaleString()}
                </div>
                {(item.approvedBy || item.approvedAt || item.rejectedAt || item.consumedAt) && (
                  <div style={{ fontSize: '12px', opacity: 0.78 }}>
                    {item.approvedBy && (
                      <>
                        Decided by <code>{item.approvedBy}</code>{' '}
                      </>
                    )}
                    {item.approvedAt && (
                      <>· Approved {new Date(item.approvedAt).toLocaleString()} </>
                    )}
                    {item.rejectedAt && (
                      <>· Rejected {new Date(item.rejectedAt).toLocaleString()} </>
                    )}
                    {item.consumedAt && (
                      <>· Executed {new Date(item.consumedAt).toLocaleString()}</>
                    )}
                  </div>
                )}
                {isPending && (
                  <div
                    style={{
                      display: 'flex',
                      gap: '8px',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      marginTop: '4px',
                    }}
                  >
                    <input
                      type="text"
                      placeholder="Reviewer comment / rejection reason"
                      value={commentById[item.id] ?? ''}
                      onChange={(e) =>
                        setCommentById((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      style={{ flex: '1 1 220px', minWidth: '180px' }}
                    />
                    <Button
                      type="button"
                      disabled={disabled || (isFeeAction(item.actionType) && !requestDetails)}
                      onClick={() => void handleDecision(item, 'approve')}
                    >
                      Approve
                    </Button>
                    <Button
                      type="button"
                      disabled={disabled}
                      onClick={() => void handleDecision(item, 'reject')}
                    >
                      Reject
                    </Button>
                    {isSelf && (
                      <span style={{ fontSize: '12px', color: '#991B1B' }}>
                        Self-approval forbidden
                      </span>
                    )}
                  </div>
                )}
                {isApproved && executionTarget && (
                  <div
                    style={{
                      display: 'flex',
                      gap: '8px',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      marginTop: '4px',
                    }}
                  >
                    <Button
                      type="button"
                      disabled={!canExecuteItem || busyId === item.id}
                      onClick={() => void handleExecute(item)}
                    >
                      {busyId === item.id
                        ? 'Applying…'
                        : isFeeAction(item.actionType)
                          ? 'Apply approved fee'
                          : 'Execute approved change'}
                    </Button>
                    {!canExecuteItem && (
                      <span style={{ fontSize: '12px', opacity: 0.78 }}>
                        Execution requires the approving checker or a{' '}
                        <code>privileged:execute</code> session with{' '}
                        <code>{executionTarget.requiredFunction}</code>.
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
