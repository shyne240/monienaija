import { PersonName } from './PersonName';
import { plainWords } from '../utils/plain-words';
import { shortReference } from '../utils/short-reference';
import { RecordNumber } from './RecordNumber';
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
import { lagosDateTime } from '../utils/display-time';
import { formatFinancialAmount } from '../utils/financial-display';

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
  /** For a change: the rule as it is now, so the approver sees what is being changed. */
  changing?: Record<string, unknown> | null;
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
    case 'SECURITY_SETTINGS_CHANGE':
      return {
        path: `/internal/security-settings/changes/${encodeURIComponent(item.id)}/execute`,
        body: { ...details },
        requiredFunction: 'workforce.role.modify',
      };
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
  if (status === 'CONSUMED' || consumedAt) return 'In use';
  if (status === 'APPROVED') return 'Approved, not in use yet';
  if (status === 'REQUESTED') return 'Waiting for approval';
  return status;
}

/** A saved value in words: names stay names, codes become plain words, nothing is left as code. */
function readableDetail(field: string, value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.map((entry) => readableDetail(field, entry)).join(', ');
  if (value && typeof value === 'object')
    return Object.entries(value)
      .filter(([, entry]) => entry !== null && entry !== undefined)
      .map(
        ([key, entry]) =>
          `${plainWords(key.replace(/([A-Z])/g, '_$1'))} ${readableDetail(key, entry)}`,
      )
      .join(', ');
  const text = String(value);
  if (/Minor$/.test(field) && /^\d+$/.test(text)) return formatFinancialAmount(text, 'NGN');
  if (/^[0-9a-f-]{36}$/i.test(text)) return shortReference(text);
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return lagosDateTime(text);
  return /^[A-Z0-9_]+$/.test(text) && /[A-Z]/.test(text) ? plainWords(text) : text;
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
            `You cannot see this ${focusCommissionId ? 'commission' : 'fee'} request.`,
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
        throw new Error('The requests could not be checked. Press Refresh.');
      setItems(verifiedItems);
      setTotal(verifiedTotal);
    } catch (err) {
      if (seq === loadVersion.current) {
        setItems([]);
        setTotal(null);
        setLoadError(err instanceof Error ? err.message : 'The requests could not be loaded');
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
            `Decision not confirmed: ${result?.reason ?? 'refresh this request before you try again'}`,
          );
        if (decision === 'approve') {
          // All three rule registries execute through this same card, so all three must land on
          // the approved-not-applied view. A reward used to fall through to the generic branch,
          // which left the filter on REQUESTED: the card vanished and its execute control was
          // unreachable until the operator changed the filter by hand.
          setNotice('Approved, but not in use yet. Press Put into use to start it.');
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
          ? 'Fee request refused.'
          : decision === 'approve'
            ? `Request ${shortReference(item.id)} approved.`
            : `Request ${shortReference(item.id)} refused.`,
      );
      await loadInbox();
      // A rejection also moves the record to a decided group, and the generic branch records a
      // real decision too, so both need the same re-read.
      onDecided?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : `Could not ${plainWords(decision)} this request`,
      );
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
            'We could not confirm it was saved. Refresh the list before you try again.',
          );
        setApplied({ id: item.id, action: item.actionType, rule: result });
      }
      setNotice(
        isFeeAction(item.actionType)
          ? item.actionType === 'FEE_RULE_CREATE'
            ? 'Fee saved. You can also find it under Fees in use.'
            : 'Fee changed. It is now in use.'
          : isCommissionAction(item.actionType)
            ? 'Commission saved. No money has moved.'
            : `${shortReference(item.id)} is now in use.`,
      );
      await loadInbox();
      // The execution consumed the approval, so the evaluation inbox is now stale: tell the
      // parent to re-read it. This runs only after a confirmed Apply, so a refusal above
      // (thrown before this line) never marks the proposal decided. The receipt and its saved-rule
      // link are component state and survive the re-read untouched.
      onDecided?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'It could not be put into use');
    } finally {
      setBusyId(null);
    }
  };

  if (!canApprove) {
    return (
      <section
        className="mn-surface-card"
        aria-label="Requests for price changes"
        style={{ marginTop: '20px', padding: '20px' }}
      >
        <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>Requests for price changes</h2>
        <DeniedState
          title="Your role cannot approve price changes"
          description="Your role cannot approve these."
        />
      </section>
    );
  }

  return (
    <section
      className="mn-surface-card"
      aria-label="Requests for price changes"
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
            Requests for price changes
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '13px', opacity: 0.78 }}>
            {total === null ? 'We could not count them.' : `${total} found.`}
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
            Fees put into use
          </Button>
          <small>
            {feeHistory
              ? 'Choose a request to find what was saved.'
              : 'Find the saved one, even after you close this.'}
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
            <option value="REQUESTED">Waiting for approval</option>
            <option value="APPROVED">Approved, not in use yet</option>
            <option value="REJECTED">Refused</option>
            <option value="CONSUMED">Done</option>
            <option value="EXPIRED">Expired</option>
            <option value="">All statuses</option>
          </select>
          <details className="fee-technical">
            <summary>More ways to search</summary>
            <input
              type="text"
              aria-label="Filter by action"
              placeholder="Kind of change"
              value={actionFilter}
              onChange={(e) => {
                setOffset(0);
                setActionFilter(e.target.value);
              }}
            />
            <input
              type="text"
              aria-label="Filter by resource"
              placeholder="What it changes"
              value={resourceFilter}
              onChange={(e) => {
                setOffset(0);
                setResourceFilter(e.target.value);
              }}
            />
            <input
              type="text"
              aria-label="Filter by institution"
              placeholder="Institution"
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
          title="The requests could not be loaded"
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
        <section className="fee-readback" aria-label="Commission in use">
          <p className="commercial-kicker">IN USE</p>
          <h3>Commission · version {String(applied.rule.version)}</h3>
          <CommissionTerms terms={applied.rule} />
          <CommissionBoundary />
          <div className="fee-steps">
            <a
              href={commissionRef('rule', String(applied.rule.id))}
              target="_blank"
              rel="noreferrer"
            >
              Open the commission
            </a>
            <a href={commissionRef('proposal', applied.id)} target="_blank" rel="noreferrer">
              Open the request
            </a>
            <Button size="sm" onClick={() => setApplied(null)}>
              Close
            </Button>
          </div>
        </section>
      )}
      {applied && isFeeAction(applied.action) && (
        <section className="fee-readback" aria-label="Fee in use">
          <p className="commercial-kicker">IN USE</p>
          <h3>
            {feeActionLabel(applied.action)} · In use · version {String(applied.rule.version)}
          </h3>
          <FeeTerms terms={applied.rule} />
          <div className="fee-steps">
            <a href={feeRef('rule', String(applied.rule.id))} target="_blank" rel="noreferrer">
              Open the fee
            </a>
            <a href={feeRef('proposal', applied.id)} target="_blank" rel="noreferrer">
              Open the request
            </a>
            <Button size="sm" onClick={() => setApplied(null)}>
              Close
            </Button>
          </div>
        </section>
      )}
      {loadError ? null : feeHistory && appliedPage.length > 0 ? (
        <div className="fee-applied-list" aria-label="Fees put into use" role="region">
          {appliedPage.map((item) => (
            <AppliedFeeCard key={item.id} item={item} />
          ))}
        </div>
      ) : feeHistory || items.length === 0 ? (
        loading || total === null ? (
          <LoadingState label="Loading requests…" />
        ) : (
          <EmptyState
            title="Nothing waiting for you."
            description="Nothing matches what you chose."
            appliedFilters={[
              ...(statusFilter ? [`Status: ${plainWords(statusFilter)}`] : []),
              ...(actionFilter.trim()
                ? [`Kind of change: ${plainWords(actionFilter.trim())}`]
                : []),
              ...(resourceFilter.trim()
                ? [`What it changes: ${plainWords(resourceFilter.trim())}`]
                : []),
              ...(institutionFilter.trim() ? ['One institution only'] : []),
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
                          ? 'New commission'
                          : 'Change a commission'
                        : plainWords(item.actionType)}
                  </strong>
                  <span style={{ fontSize: '12px', fontWeight: 600 }}>
                    {isFeeAction(item.actionType) || commission
                      ? feeState(item.status)
                      : statusStateLabel(item.status, item.consumedAt)}{' '}
                    · {isFeeAction(item.actionType) || commission ? 'request version ' : 'version '}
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
                  <p>Your role cannot see the fee details.</p>
                )}
                {item.actionType === 'FEE_RULE_MODIFY' &&
                  item.resourceId &&
                  scopes.includes('fee_rule.view') && (
                    <a href={feeRef('rule', item.resourceId)} target="_blank" rel="noreferrer">
                      Open the fee as it is now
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
                  <p>Your role cannot see the commission details.</p>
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
                      <strong>What will change:</strong>{' '}
                      {Object.entries(requestDetails)
                        .filter(([k, v]) => k !== 'reason' && v !== null && v !== undefined)
                        .map(
                          ([k, v]) =>
                            `${plainWords(k.replace(/([A-Z])/g, '_$1'))}: ${readableDetail(k, v)}`,
                        )
                        .join(' · ')}
                    </div>
                  )}
                {commission ? (
                  <>
                    {!focusId && (
                      <a href={commissionRef('proposal', item.id)} target="_blank" rel="noreferrer">
                        Open the request
                      </a>
                    )}
                    {commissionCreate &&
                      item.status === 'CONSUMED' &&
                      info &&
                      (info.result === 'AVAILABLE' && info.ruleId ? (
                        <a href={commissionRef('rule', info.ruleId)}>Open the commission</a>
                      ) : (
                        <p>Your login cannot open what was saved.</p>
                      ))}
                    {!commissionCreate &&
                      item.resourceId &&
                      scopes.includes('commission_rule.view') && (
                        <a href={commissionRef('rule', item.resourceId)}>
                          Open the commission as it is now
                        </a>
                      )}
                    <details className="fee-technical">
                      <summary>Request number</summary>
                      <code>{<RecordNumber value={item.id} />}</code>
                    </details>
                  </>
                ) : isFeeAction(item.actionType) ? (
                  <>
                    {!focusId && (
                      <a href={feeRef('proposal', item.id)} target="_blank" rel="noreferrer">
                        Open the request
                      </a>
                    )}
                    {create &&
                      focusFeeId &&
                      item.status === 'CONSUMED' &&
                      info &&
                      (info.result === 'AVAILABLE' && info.ruleId ? (
                        <p>
                          <a href={feeRef('rule', info.ruleId)}>Open the fee</a>
                        </p>
                      ) : (
                        <p>
                          {info.result === 'RESTRICTED'
                            ? 'Your role cannot see the saved fee.'
                            : 'We could not find what was saved for this request.'}
                        </p>
                      ))}
                    <small>
                      Sent {lagosDateTime(item.requestedAt)}
                      {item.consumedAt && ` · In use since ${lagosDateTime(item.consumedAt)}`}
                    </small>
                    <details className="fee-technical">
                      <summary>Request number</summary>
                      <p>
                        Request number <code>{<RecordNumber value={item.id} />}</code> ·{' '}
                        <code>{plainWords(item.actionType)}</code>
                        {item.resourceId && (
                          <>
                            {' '}
                            · Number <code>{<RecordNumber value={item.resourceId} />}</code>
                          </>
                        )}
                      </p>
                    </details>
                  </>
                ) : (
                  <>
                    <div style={{ fontSize: '12px', opacity: 0.72 }}>
                      Request number <code>{<RecordNumber value={item.id} />}</code> · Asked by{' '}
                      <PersonName id={item.requesterPrincipalId} /> · Sent{' '}
                      {lagosDateTime(item.requestedAt)} · Ends {lagosDateTime(item.expiresAt)}
                    </div>
                    {(item.approvedBy || item.approvedAt || item.rejectedAt || item.consumedAt) && (
                      <div style={{ fontSize: '12px', opacity: 0.78 }}>
                        {item.approvedBy && (
                          <>
                            Decided by <PersonName id={item.approvedBy} />{' '}
                          </>
                        )}
                        {item.approvedAt && <>· Approved {lagosDateTime(item.approvedAt)} </>}
                        {item.rejectedAt && <>· Refused {lagosDateTime(item.rejectedAt)} </>}
                        {item.consumedAt && <>· Done {lagosDateTime(item.consumedAt)}</>}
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
                      aria-label="Why you decided this"
                      placeholder="Why you decided this"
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
                      Refuse
                    </Button>
                    {isSelf && (
                      <span style={{ fontSize: '12px', color: '#991B1B' }}>
                        You sent this, so someone else must decide it.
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
                      {busyId === item.id ? 'Saving…' : 'Put into use'}
                    </Button>
                    {!canExecuteItem && (
                      <span style={{ fontSize: '12px', opacity: 0.78 }}>
                        This has to be put into use by the person who approved it, or by someone who
                        can put approved changes into use.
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
            Previous requests
          </Button>
          <span>
            {offset + 1}–{Math.min(offset + 50, total)} of {total}
          </span>
          <Button disabled={loading || offset + 50 >= total} onClick={() => setOffset(offset + 50)}>
            Next requests
          </Button>
        </nav>
      )}
    </section>
  );
};
