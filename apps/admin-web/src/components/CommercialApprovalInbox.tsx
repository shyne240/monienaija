import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClient } from '../services/api-client';
import { Button } from '../design-system/primitives';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../design-system/workflow-states';

import { AppliedFeeCard, type AppliedFeeItem } from './AppliedFeeCard';
import { FeeProposalPresentation } from './FeeProposalPresentation';
import { FeeTerms, feeState, feeRef, isFeeAction, feeActionLabel, type FeeNames } from './FeeTerms';
import {
  commissionRef,
  isCommissionAction,
  isRewardAction,
  type CommissionNames,
} from '../screens/authenticated/commission-operator-form';
import { CommissionTerms, CommissionBoundary } from './CommissionTerms';
import { RewardTerms } from './RewardTerms';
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
  focusCommissionId?: string;
  /**
   * Called after this card changes a proposal's status on the server: once when a decision is
   * recorded (approve or reject) and once when an approved proposal is executed and consumed.
   *
   * Both actions move the record between the groups the evaluation inbox counts —
   * REQUESTED -> "Awaiting decision", APPROVED -> "Approved — not applied", CONSUMED ->
   * "Decided or closed". This component re-reads its own inbox, but the evaluation inbox is a
   * sibling, so the parent has to re-read it too. Without this the operator sees this card saying
   * "Approved — not applied" while the counters beside it still count the same proposal under
   * "Awaiting decision", and only a manual "Refresh from server" reconciles the two.
   *
   * Fired only after the server's response has been confirmed, never on a refusal (#92).
   */
  onDecided?: () => void;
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
  focusCommissionId,
  onDecided,
}) => {
  const focusId = focusFeeId ?? focusCommissionId;
  const loadVersion = useRef(0);
  const [applied, setApplied] = useState<{
    id: string;
    action: string;
    rule: Record<string, unknown>;
  } | null>(null);
  const [items, setItems] = useState<PrivilegedApprovalItem[]>([]);
  // null = no verified inbox read yet; 0 is only a successful empty read.
  const [total, setTotal] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('REQUESTED');
  const [actionFilter, setActionFilter] = useState<string>('');
  const [resourceFilter, setResourceFilter] = useState<string>('');
  const [institutionFilter, setInstitutionFilter] = useState<string>('');
  const [offset, setOffset] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Product names for reward cards. The approval payload carries the code (that is what was
  // fingerprinted), so the catalogue is read separately to show the same product an operator chose.
  const [productNames, setProductNames] = useState<Record<string, string>>({});
  const [commentById, setCommentById] = useState<Record<string, string>>({});

  const [appliedPage, setAppliedPage] = useState<AppliedFeeItem[]>([]);
  const feeHistory =
    !focusId &&
    actionFilter.trim() === 'FEE_RULE_CREATE' &&
    statusFilter === 'CONSUMED' &&
    (!resourceFilter.trim() || resourceFilter.trim() === 'FEE_RULE');

  const loadInbox = useCallback(async () => {
    const seq = ++loadVersion.current;
    if (!canApprove) return;
    setLoading(true);
    setError(null);
    setLoadError(null);
    setAppliedPage([]);
    try {
      if (feeHistory) {
        setItems([]);
        setTotal(null);
        const params = new URLSearchParams();
        if (offset) params.set('offset', String(offset));
        if (institutionFilter.trim()) params.set('institutionId', institutionFilter.trim());
        const qs = params.toString();
        const page = await ApiClient.get<{ items?: AppliedFeeItem[]; total?: number }>(
          `/internal/fee-rules/changes/applied${qs ? `?${qs}` : ''}`,
        );
        if (seq !== loadVersion.current) return;
        // Extract before validating: Number.isSafeInteger does not narrow `number | undefined`,
        // so the typeof check on the local is what proves a verified total to the compiler.
        const verifiedItems = page?.items;
        const verifiedTotal = page?.total;
        if (
          !Array.isArray(verifiedItems) ||
          typeof verifiedTotal !== 'number' ||
          !Number.isSafeInteger(verifiedTotal)
        )
          throw new Error('Applied fee rules could not be loaded. Refresh to try again.');
        setAppliedPage(verifiedItems);
        setTotal(verifiedTotal);
        return;
      }
      if (focusId) {
        const item = await ApiClient.get<PrivilegedApprovalItem>(
          `/internal/a2/workforce/approvals/${encodeURIComponent(focusId)}`,
        );
        if (
          item?.id !== focusId ||
          !(focusCommissionId ? isCommissionAction(item.actionType) : isFeeAction(item.actionType))
        )
          throw new Error(
            `This ${focusCommissionId ? 'commission' : 'fee'} proposal is not available in this session.`,
          );
        if (seq === loadVersion.current) {
          setItems([item]);
          setTotal(1);
        }
        return;
      }
      const params = new URLSearchParams();
      if (offset) params.set('offset', String(offset));
      if (statusFilter) params.set('status', statusFilter);
      if (actionFilter.trim()) params.set('actionType', actionFilter.trim());
      if (resourceFilter.trim()) params.set('resourceType', resourceFilter.trim());
      if (institutionFilter.trim()) params.set('institutionId', institutionFilter.trim());
      const qs = params.toString();
      const res = await ApiClient.get<{ items?: PrivilegedApprovalItem[]; total?: number }>(
        `/internal/a2/workforce/approvals${qs ? `?${qs}` : ''}`,
      );
      if (seq !== loadVersion.current) return;
      // Extract before validating: Number.isSafeInteger does not narrow `number | undefined`,
      // so the typeof check on the local is what proves a verified total to the compiler.
      // A malformed response still throws here and settles as unverified (total stays null),
      // never as a verified empty inbox.
      const verifiedItems = res?.items;
      const verifiedTotal = res?.total;
      if (
        !Array.isArray(verifiedItems) ||
        typeof verifiedTotal !== 'number' ||
        !Number.isSafeInteger(verifiedTotal) ||
        verifiedTotal < 0
      )
        throw new Error(
          'Commercial approval proposals could not be verified. Refresh to try again.',
        );
      setItems(verifiedItems);
      setTotal(verifiedTotal);
    } catch (err) {
      if (seq === loadVersion.current) {
        setItems([]);
        setTotal(null);
        setLoadError(err instanceof Error ? err.message : 'Failed to load commercial approvals');
      }
    } finally {
      if (seq === loadVersion.current) setLoading(false);
    }
  }, [
    canApprove,
    feeHistory,
    statusFilter,
    actionFilter,
    resourceFilter,
    institutionFilter,
    focusId,
    focusCommissionId,
    offset,
  ]);

  useEffect(() => {
    let active = true;
    if (!(scopes ?? []).includes('product.view')) return;
    (async () => {
      try {
        const map: Record<string, string> = {};
        for (let page = 1; ; page++) {
          const result = await ApiClient.get<{
            data: Array<{ code?: string; name?: string }>;
            hasNextPage: boolean;
          }>(`/internal/products?page=${page}&limit=100`);
          for (const row of result.data ?? [])
            if (typeof row.code === 'string' && typeof row.name === 'string')
              map[row.code] = row.name;
          if (!result.hasNextPage) break;
        }
        if (active) setProductNames(map);
      } catch {
        // Names are presentation only; a failure leaves the stored code visible.
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      if (
        isFeeAction(item.actionType) ||
        isCommissionAction(item.actionType) ||
        isRewardAction(item.actionType)
      ) {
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
          // All three rule registries execute through this same card, so all three must land on
          // the approved-not-applied view. A reward used to fall through to the generic branch,
          // which left the filter on REQUESTED: the card vanished and its execute control was
          // unreachable until the operator changed the filter by hand.
          setNotice(
            `Approved — not applied. Choose ${
              isRewardAction(item.actionType)
                ? 'Execute approved change'
                : `Apply approved ${isCommissionAction(item.actionType) ? 'commission' : 'fee'}`
            } to save the rule.`,
          );
          setOffset(0);
          setStatusFilter('APPROVED');
          if (statusFilter === 'APPROVED') await loadInbox();
          // The approval is recorded: the evaluation inbox still counts this proposal under
          // "Awaiting decision" until it re-reads (#92). Reached only after the guard above
          // confirmed the response, so a refused approval never lands here.
          onDecided?.();
          return;
        }
      }
      setNotice(
        isFeeAction(item.actionType)
          ? 'Fee proposal rejected.'
          : decision === 'approve'
            ? `Approval ${item.id} recorded as APPROVED.`
            : `Approval ${item.id} recorded as REJECTED.`,
      );
      await loadInbox();
      // A rejection also moves the record to a decided group, and the generic branch records a
      // real decision too, so both need the same re-read.
      onDecided?.();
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
      if (isFeeAction(item.actionType) || isCommissionAction(item.actionType)) {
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
        setApplied({ id: item.id, action: item.actionType, rule: result });
      }
      setNotice(
        isFeeAction(item.actionType)
          ? item.actionType === 'FEE_RULE_CREATE'
            ? 'Fee rule saved. You can also find this proposal under Applied fee rules.'
            : 'Fee rule change applied.'
          : isCommissionAction(item.actionType)
            ? 'Commission rule saved. No payment was initiated.'
            : `Approved change ${item.id} executed and consumed.`,
      );
      await loadInbox();
      // The execution consumed the approval, so the evaluation inbox is now stale: tell the
      // parent to re-read it. This runs only after a confirmed Apply, so a refusal above
      // (thrown before this line) never marks the proposal decided. The receipt and its saved-rule
      // link are component state and survive the re-read untouched.
      onDecided?.();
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
        <DeniedState
          title="Commercial approval review is not available"
          description="Your account does not currently hold the required checker authorization to review commercial or governance approval proposals. No proposal content is shown or requested in this session."
        />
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
            Permission-filtered maker-checker proposals (
            {total === null ? 'matching count unavailable' : `${total} matching`})
          </p>
        </div>
        <Button type="button" onClick={() => void loadInbox()} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </Button>
      </div>

      {!focusId && (
        <div className="fee-history-nav">
          <Button
            size="sm"
            aria-pressed={feeHistory}
            onClick={() => {
              setItems([]);
              setOffset(0);
              setActionFilter('FEE_RULE_CREATE');
              setStatusFilter('CONSUMED');
              setResourceFilter('');
              setInstitutionFilter('');
              setNotice(null);
              setApplied(null);
              if (
                actionFilter === 'FEE_RULE_CREATE' &&
                statusFilter === 'CONSUMED' &&
                !resourceFilter &&
                !institutionFilter &&
                offset === 0
              )
                void loadInbox();
            }}
          >
            Applied fee rules
          </Button>
          <small>
            {feeHistory
              ? 'Choose a proposal by its terms to find the saved rule.'
              : 'Find the saved rule, even after you close its receipt.'}
          </small>
        </div>
      )}
      {!focusId && (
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
            onChange={(e) => {
              setOffset(0);
              setStatusFilter(e.target.value);
            }}
          >
            <option value="REQUESTED">Awaiting review</option>
            <option value="APPROVED">Approved — not yet applied</option>
            <option value="REJECTED">Rejected proposals</option>
            <option value="CONSUMED">Applied / completed</option>
            <option value="EXPIRED">Expired proposals</option>
            <option value="">All statuses</option>
          </select>
          <details className="fee-technical">
            <summary>Technical filters</summary>
            <input
              type="text"
              aria-label="Filter by action"
              placeholder="Action (e.g. FEE_RULE_CREATE)"
              value={actionFilter}
              onChange={(e) => {
                setOffset(0);
                setActionFilter(e.target.value);
              }}
            />
            <input
              type="text"
              aria-label="Filter by resource"
              placeholder="Resource (e.g. FEE_RULE)"
              value={resourceFilter}
              onChange={(e) => {
                setOffset(0);
                setResourceFilter(e.target.value);
              }}
            />
            <input
              type="text"
              aria-label="Filter by institution"
              placeholder="Institution ID"
              value={institutionFilter}
              onChange={(e) => {
                setOffset(0);
                setInstitutionFilter(e.target.value);
              }}
            />
          </details>
        </div>
      )}

      {loadError && (
        <ErrorState
          title="Commercial approval proposals could not be loaded"
          description={loadError}
          onRetry={() => void loadInbox()}
        />
      )}
      {error && (
        <div role="alert" style={{ color: '#991B1B', marginBottom: '12px', fontSize: '13px' }}>
          {error}
        </div>
      )}
      {notice && (
        <div style={{ color: '#065F46', marginBottom: '12px', fontSize: '13px' }}>{notice}</div>
      )}

      {applied && isCommissionAction(applied.action) && (
        <section className="fee-readback" aria-label="Applied commission receipt">
          <p className="commercial-kicker">APPLICATION RECEIPT</p>
          <h3>Configured commission · rule v{String(applied.rule.version)}</h3>
          <CommissionTerms terms={applied.rule} />
          <CommissionBoundary />
          <div className="fee-steps">
            <a
              href={commissionRef('rule', String(applied.rule.id))}
              target="_blank"
              rel="noreferrer"
            >
              Open saved commission rule
            </a>
            <a href={commissionRef('proposal', applied.id)} target="_blank" rel="noreferrer">
              Open proposal
            </a>
            <Button size="sm" onClick={() => setApplied(null)}>
              Dismiss receipt
            </Button>
          </div>
        </section>
      )}
      {applied && isFeeAction(applied.action) && (
        <section className="fee-readback" aria-label="Applied fee receipt">
          <p className="commercial-kicker">APPLICATION RECEIPT</p>
          <h3>
            {feeActionLabel(applied.action)} · Applied · rule v{String(applied.rule.version)}
          </h3>
          <FeeTerms terms={applied.rule} />
          <div className="fee-steps">
            <a href={feeRef('rule', String(applied.rule.id))} target="_blank" rel="noreferrer">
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
      {loadError ? null : feeHistory && appliedPage.length > 0 ? (
        <div className="fee-applied-list" aria-label="Applied fee rules" role="region">
          {appliedPage.map((item) => (
            <AppliedFeeCard key={item.id} item={item} />
          ))}
        </div>
      ) : feeHistory || items.length === 0 ? (
        loading || total === null ? (
          <LoadingState label="Loading proposals…" />
        ) : (
          <EmptyState
            title="No matching approval proposals in your authorized scope."
            description="The approval inbox read succeeded and returned no proposals for the applied filters."
            appliedFilters={[
              ...(statusFilter ? [`Status: ${statusFilter}`] : []),
              ...(actionFilter.trim() ? [`Action: ${actionFilter.trim()}`] : []),
              ...(resourceFilter.trim() ? [`Resource: ${resourceFilter.trim()}`] : []),
              ...(institutionFilter.trim() ? ['Institution filter applied'] : []),
            ]}
          />
        )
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
            const create = item.actionType === 'FEE_RULE_CREATE';
            const commission = isCommissionAction(item.actionType);
            const reward = isRewardAction(item.actionType);
            const commissionCreate = item.actionType === 'COMMISSION_RULE_CREATE';
            // Applied-history rows lead to a fresh, authorized detail read; do not prefetch a list of result IDs.
            const historySummary = create && item.status === 'CONSUMED' && !focusId;
            const renderCard = (
              info?: { names: FeeNames & CommissionNames; result: string; ruleId?: string },
              message?: string,
            ) => (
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
                    {isFeeAction(item.actionType)
                      ? feeActionLabel(item.actionType)
                      : commission
                        ? commissionCreate
                          ? 'Create commission rule'
                          : 'Change commission rule'
                        : `${item.actionType} · ${item.resourceType}${item.resourceId ? ` (${item.resourceId})` : ''}`}
                  </strong>
                  <span style={{ fontSize: '12px', fontWeight: 600 }}>
                    {isFeeAction(item.actionType) || commission
                      ? feeState(item.status)
                      : statusStateLabel(item.status, item.consumedAt)}{' '}
                    · {isFeeAction(item.actionType) || commission ? 'proposal v' : 'v'}
                    {item.version}
                  </span>
                </div>
                {item.reason && <div style={{ fontSize: '13px', opacity: 0.9 }}>{item.reason}</div>}
                {message && <p role="status">{message}</p>}
                {isFeeAction(item.actionType) && requestDetails && (!create || info) && (
                  <FeeTerms
                    terms={requestDetails}
                    names={info?.names}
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
                {commission && requestDetails && (!commissionCreate || info) && (
                  <CommissionTerms
                    terms={requestDetails}
                    names={info?.names}
                    partial={!commissionCreate}
                  />
                )}
                {commission && !requestDetails && (
                  <p>Commission terms are unavailable for review in this session.</p>
                )}
                {reward && requestDetails && (
                  <RewardTerms
                    terms={requestDetails}
                    productName={
                      typeof requestDetails.productCode === 'string'
                        ? productNames[requestDetails.productCode]
                        : undefined
                    }
                    partial={item.actionType === 'REWARD_RULE_MODIFY'}
                  />
                )}
                {!commission &&
                  !reward &&
                  !isFeeAction(item.actionType) &&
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
                {commission ? (
                  <>
                    {!focusId && (
                      <a href={commissionRef('proposal', item.id)} target="_blank" rel="noreferrer">
                        Open commission proposal
                      </a>
                    )}
                    {commissionCreate &&
                      item.status === 'CONSUMED' &&
                      info &&
                      (info.result === 'AVAILABLE' && info.ruleId ? (
                        <a href={commissionRef('rule', info.ruleId)}>Open saved commission rule</a>
                      ) : (
                        <p>No verified saved-rule link available with your current access.</p>
                      ))}
                    {!commissionCreate &&
                      item.resourceId &&
                      scopes.includes('commission_rule.view') && (
                        <a href={commissionRef('rule', item.resourceId)}>
                          Open current commission rule
                        </a>
                      )}
                    <details className="fee-technical">
                      <summary>Approval reference</summary>
                      <code>{item.id}</code>
                    </details>
                  </>
                ) : isFeeAction(item.actionType) ? (
                  <>
                    {!focusId && (
                      <a href={feeRef('proposal', item.id)} target="_blank" rel="noreferrer">
                        Open fee proposal
                      </a>
                    )}
                    {create &&
                      focusFeeId &&
                      item.status === 'CONSUMED' &&
                      info &&
                      (info.result === 'AVAILABLE' && info.ruleId ? (
                        <p>
                          <a href={feeRef('rule', info.ruleId)}>Open saved fee rule</a>
                        </p>
                      ) : (
                        <p>
                          {info.result === 'RESTRICTED'
                            ? 'Your account cannot open the saved fee rule.'
                            : 'No verified saved-rule link is available for this proposal.'}
                        </p>
                      ))}
                    <small>
                      Submitted {new Date(item.requestedAt).toLocaleString()}
                      {item.consumedAt &&
                        ` · Applied ${new Date(item.consumedAt).toLocaleString()}`}
                    </small>
                    <details className="fee-technical">
                      <summary>Approval references</summary>
                      <p>
                        Approval ID <code>{item.id}</code> · <code>{item.actionType}</code>
                        {item.resourceId && (
                          <>
                            {' '}
                            · Rule ID <code>{item.resourceId}</code>
                          </>
                        )}
                      </p>
                    </details>
                  </>
                ) : (
                  <>
                    <div style={{ fontSize: '12px', opacity: 0.72 }}>
                      Approval ID <code>{item.id}</code> · Requested by{' '}
                      <code>{item.requesterPrincipalId}</code> · Created{' '}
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
                  </>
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
                      disabled={
                        disabled ||
                        ((isFeeAction(item.actionType) || commission) && !requestDetails) ||
                        ((create || commissionCreate) && !info)
                      }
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
                      disabled={
                        !canExecuteItem ||
                        busyId === item.id ||
                        ((create || commissionCreate) && !info)
                      }
                      onClick={() => void handleExecute(item)}
                    >
                      {busyId === item.id
                        ? 'Applying…'
                        : isFeeAction(item.actionType)
                          ? 'Apply approved fee'
                          : commission
                            ? 'Apply approved commission'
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
            return (commissionCreate || create) && requestDetails && !historySummary ? (
              <FeeProposalPresentation
                key={item.id}
                item={item}
                kind={commission ? 'commission' : 'fee'}
              >
                {renderCard}
              </FeeProposalPresentation>
            ) : (
              renderCard()
            );
          })}
        </div>
      )}
      {!focusId && total !== null && (offset > 0 || total > 50) && (
        <nav className="fee-history-nav" aria-label="Approval pages">
          <Button
            disabled={loading || offset === 0}
            onClick={() => setOffset(Math.max(0, offset - 50))}
          >
            Previous proposals
          </Button>
          <span>
            {offset + 1}–{Math.min(offset + 50, total)} of {total}
          </span>
          <Button disabled={loading || offset + 50 >= total} onClick={() => setOffset(offset + 50)}>
            Next proposals
          </Button>
        </nav>
      )}
    </section>
  );
};
