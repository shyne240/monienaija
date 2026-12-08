import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClient } from '../services/api-client';
import { Button } from '../design-system/primitives';

import { AppliedFeeCard, type AppliedFeeItem } from './AppliedFeeCard';
import { CommercialProposalCard } from './CommercialProposalCard';
import { applyActionLabel, proposalKind, proposalState } from './commercial-proposal-state';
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
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Open work = waiting on a checker, waiting on an apply, or lapsed before either happened.
  // Defaulting to REQUESTED alone hid expired proposals until someone changed the filter.
  const [statusFilter, setStatusFilter] = useState<string>('OPEN');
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
    setAppliedPage([]);
    try {
      if (feeHistory) {
        setItems([]);
        setTotal(0);
        const params = new URLSearchParams();
        if (offset) params.set('offset', String(offset));
        if (institutionFilter.trim()) params.set('institutionId', institutionFilter.trim());
        const qs = params.toString();
        const page = await ApiClient.get<{ items: AppliedFeeItem[]; total: number }>(
          `/internal/fee-rules/changes/applied${qs ? `?${qs}` : ''}`,
        );
        if (seq !== loadVersion.current) return;
        if (!Array.isArray(page?.items) || !Number.isSafeInteger(page.total))
          throw new Error('Applied fee rules could not be loaded. Refresh to try again.');
        setAppliedPage(page.items);
        setTotal(page.total);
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
      if (statusFilter && statusFilter !== 'OPEN') params.set('status', statusFilter);
      if (actionFilter.trim()) params.set('actionType', actionFilter.trim());
      if (resourceFilter.trim()) params.set('resourceType', resourceFilter.trim());
      if (institutionFilter.trim()) params.set('institutionId', institutionFilter.trim());
      const qs = params.toString();
      const res = await ApiClient.get<{ items?: PrivilegedApprovalItem[]; total?: number }>(
        `/internal/a2/workforce/approvals${qs ? `?${qs}` : ''}`,
      );
      if (seq !== loadVersion.current) return;
      const page = Array.isArray(res?.items) ? res.items : [];
      // The list endpoint filters by a single status, so the "Open" lens is applied here: open
      // means still waiting on a checker, still waiting on an apply, or lapsed before either
      // happened. Expired proposals must stay visible — hiding them is what made a lapsed
      // decision look like a vanished control.
      const visible =
        statusFilter === 'OPEN'
          ? page.filter((it) => {
              const st = proposalState(it);
              return st === 'awaiting_checker' || st === 'awaiting_apply' || st === 'expired';
            })
          : page;
      setItems(visible);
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
            <option value="OPEN">Open (awaiting checker, apply, or expired)</option>
            <option value="REQUESTED">Awaiting checker</option>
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
      {feeHistory && error ? null : feeHistory && appliedPage.length > 0 ? (
        <div className="fee-applied-list" aria-label="Applied fee rules" role="region">
          {appliedPage.map((item) => (
            <AppliedFeeCard key={item.id} item={item} />
          ))}
        </div>
      ) : feeHistory || items.length === 0 ? (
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
            const requestDetails = item.policy?.requestDetails;
            const create = item.actionType === 'FEE_RULE_CREATE';
            const commission = isCommissionAction(item.actionType);
            const reward = isRewardAction(item.actionType);
            const commissionCreate = item.actionType === 'COMMISSION_RULE_CREATE';
            // Applied-history rows lead to a fresh, authorized detail read; do not prefetch a list of result IDs.
            const historySummary = create && item.status === 'CONSUMED' && !focusId;
            // Which action this operator may take, and why they may not. The authority rule is the
            // server's: a checker who proposed the change cannot decide it, and applying needs the
            // approving checker or a privileged:execute session with the workflow's own function.
            const executionTarget = isApproved ? resolveCommercialExecutionTarget(item) : null;
            const canExecuteItem =
              Boolean(executionTarget) &&
              canWrite &&
              !isSelf &&
              (scopes.length === 0 ||
                scopes.includes(executionTarget!.requiredFunction) ||
                scopes.includes('privileged:execute')) &&
              (item.approvedBy === currentPrincipalId || scopes.includes('privileged:execute'));
            const applyBlockedReason = !isApproved || canExecuteItem
              ? null
              : isSelf
                ? 'You proposed this change, so a second person must apply it.'
                : !canWrite
                  ? 'This session is read-only.'
                  : `Execution requires the approving checker or a privileged:execute session with ${executionTarget?.requiredFunction}.`;
            const kind = proposalKind(item.actionType);
            const state = proposalState(item);
            const appliedState = state === 'applied';
            const renderCard = (
              info?: { names: FeeNames & CommissionNames; result: string; ruleId?: string },
              message?: string,
            ) => (
              <div key={item.id} data-approval-id={item.id}>
                <CommercialProposalCard
                  item={item}
                  currentPrincipalId={currentPrincipalId}
                  scopes={scopes}
                  names={info?.names ?? productNames}
                  applying={busyId === item.id}
                  deciding={busyId === item.id}
                  applyBlockedReason={applyBlockedReason}
                  showReference
                  savedRuleNote={
                    // Only a created-and-applied fee proposal can have a saved rule to point at.
                    // When the presentation did not confirm one, say so instead of showing nothing.
                    info && appliedState && create && info.result !== 'AVAILABLE'
                      ? info.result === 'RESTRICTED'
                        ? 'Your account cannot open the saved fee rule.'
                        : 'No verified saved-rule link is available for this proposal.'
                      : null
                  }
                  // No expired message here: the card's own deadline note already says the server
                  // refuses late decisions and late applies, and saying it twice reads as two
                  // separate refusals.
                  message={message}
                  onApprove={
                    isPending && !disabled && (!(isFeeAction(item.actionType) || commission) || Boolean(requestDetails))
                      ? () => void handleDecision(item, 'approve')
                      : undefined
                  }
                  onReject={
                    isPending && !disabled && (!(isFeeAction(item.actionType) || commission) || Boolean(requestDetails))
                      ? () => void handleDecision(item, 'reject')
                      : undefined
                  }
                  onApply={
                    isApproved && executionTarget
                      ? () => void handleExecute(item)
                      : undefined
                  }
                />
                {isApproved && !executionTarget && (
                  <p style={{ fontSize: 12, margin: '4px 0 0', color: '#475569' }}>
                    No execution route is available to this session for a {kind} proposal, so it
                    cannot be applied here. Nothing has been applied.
                  </p>
                )}
                {isApproved && executionTarget && !canExecuteItem && (
                  <p style={{ fontSize: 12, margin: '4px 0 0', color: '#475569' }}>
                    {applyBlockedReason ?? `Execution requires ${applyActionLabel(kind)} authority.`}
                  </p>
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
      {!focusId && (offset > 0 || total > 50) && (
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
