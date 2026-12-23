import React, { useEffect, useMemo, useState } from 'react';

import {
  Alert,
  Button,
  Field,
  PageHeader,
  ScrollRegion,
  StatusBadge,
} from '../../design-system/primitives';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import {
  InstitutionAdminApi,
  type AttributionGapSummaryRow,
  type AttributionGap,
  type AuditEventRow,
  type InstitutionCoverage,
  type InstitutionSummary,
  type PendingApproval,
} from '../../services/institution-admin-api';
import {
  ACTION_LABELS,
  APPROVING_FUNCTION_BY_ACTION,
  APPROVING_ROLE_BY_ACTION,
  INSTITUTION_FUNCTIONS,
  STATUS_TONES,
  describeError,
  formatTimestamp,
  hasAnyScope,
  shortId,
} from './institution-console-support';
import { useConsoleData } from './institution-console-hooks';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  UnavailableState,
} from '../../design-system/workflow-states';
import { institutionLifecycleGuidance } from './InstitutionDirectoryScreen';
import {
  InstitutionAccountsTab,
  InstitutionAgentsTab,
  InstitutionEnrolmentsTab,
  InstitutionWorkforceTab,
} from './InstitutionRelationshipTabs';
import '../../design-system/tokens.css';
import './institution-console.css';

/**
 * ARENA 4 — institutional workspace.
 *
 * One screen per institution with task-oriented sections. Every governed operation keeps the
 * existing shape: a *maker* records an intent (reason + evidence) through the institution module,
 * an independent *checker* approves it through the privileged-approval infrastructure, and the
 * maker's exact payload is then executed. The console never executes without an approval id and
 * never presents an approval as authority on its own.
 */

type TabKey =
  | 'overview'
  | 'lifecycle'
  | 'agents'
  | 'workforce'
  | 'enrolments'
  | 'accounts'
  | 'kycLimits'
  | 'activity';

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'lifecycle', label: 'Lifecycle & approvals' },
  { key: 'agents', label: 'Agents & affiliations' },
  { key: 'workforce', label: 'Workforce access' },
  { key: 'enrolments', label: 'Customer enrolments' },
  { key: 'accounts', label: 'Accounts & attribution' },
  { key: 'kycLimits', label: 'KYC tier-limit policy' },
  { key: 'activity', label: 'Activity' },
];

interface InstitutionWorkspaceScreenProps {
  institutionId?: string;
  /**
   * ARENA 18 follow-up — the internal approval id of an approved enrolment change handed over from
   * the approvals inbox. The workspace opens the enrolments tab and the console re-reads the
   * approval from the server; the id itself authorises nothing.
   */
  enrolmentApprovalId?: string;
  /**
   * C08 — the Customer 360 "Manage enrolment" action opens the workspace directly on the
   * Customer enrolments tab. The tab is a view preference; the console still re-reads every
   * record from the server and every write still requires its own grant.
   */
  initialTab?: TabKey;
  onBackToDirectory: () => void;
}

export const InstitutionWorkspaceScreen: React.FC<InstitutionWorkspaceScreenProps> = ({
  institutionId,
  enrolmentApprovalId,
  initialTab,
  onBackToDirectory,
}) => {
  const { principal } = useAuthStore();
  const scopes = principal?.scopes ?? [];
  const [tab, setTab] = useState<TabKey>(initialTab ?? 'overview');

  // A hand-off opens the enrolments tab directly: the operator asked to apply an approved
  // enrolment change, so they must land on the surface that shows it.
  useEffect(() => {
    if (enrolmentApprovalId) setTab('enrolments');
  }, [enrolmentApprovalId]);

  const detail = useConsoleData<InstitutionSummary | null>(
    () =>
      institutionId ? InstitutionAdminApi.getInstitution(institutionId) : Promise.resolve(null),
    [institutionId],
    'The institution could not be loaded.',
  );

  const tabRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const institution = detail.data ?? null;

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const next = TABS[(index + delta + TABS.length) % TABS.length];
    setTab(next.key);
    tabRefs.current[next.key]?.focus();
  };

  if (!institutionId) {
    return (
      <div className="mn-inst">
        <PageHeader
          title="Institution workspace"
          description="Institutional administration"
          actions={<Button onClick={onBackToDirectory}>Institution directory</Button>}
        />
        <EmptyState
          title="No institution selected"
          description="Select an institution from the directory to open its workspace."
          action={
            <Button variant="primary" onClick={onBackToDirectory}>
              Go to the directory
            </Button>
          }
        />
      </div>
    );
  }

  if (detail.loading && !institution) {
    return (
      <div className="mn-inst">
        <LoadingState label="Loading institution…" rows={6} />
      </div>
    );
  }

  if (detail.error || !institution) {
    return (
      <div className="mn-inst">
        <PageHeader
          title="Institution workspace"
          description="Institutional administration"
          actions={<Button onClick={onBackToDirectory}>Institution directory</Button>}
        />
        <ErrorState
          title="Institution unavailable"
          description={
            detail.error ??
            'This institution is not in your authorized scope, or it no longer exists.'
          }
          onRetry={detail.reload}
          retryLabel="Retry loading institution"
        />
        <p className="mn-inst__hint">
          An institution outside your workforce scope is answered as not found; nothing about it is
          disclosed.
        </p>
      </div>
    );
  }

  return (
    <div className="mn-inst">
      <PageHeader
        title={institution.displayName || institution.legalName}
        description={`${institution.reference} · ${institution.code} · ${institution.institutionType.replace(
          /_/g,
          ' ',
        )}`}
        actions={
          <div className="mn-inst__head-actions">
            <StatusBadge tone={STATUS_TONES[institution.status]}>
              {institution.status.replace(/_/g, ' ')}
            </StatusBadge>
            <Button onClick={onBackToDirectory}>Directory</Button>
          </div>
        }
      />

      {institution.status !== 'APPROVED' ? (
        <Alert tone="warning" title="No financial authority">
          This institution is not operationally approved. It cannot back an institutional financial
          relationship until an independent checker approves its lifecycle.
        </Alert>
      ) : null}

      <div className="mn-inst__tabs" role="tablist" aria-label="Institution workspace sections">
        {TABS.map((item, index) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            id={`mn-inst-tab-${item.key}`}
            aria-controls="mn-inst-panel"
            aria-selected={tab === item.key}
            tabIndex={tab === item.key ? 0 : -1}
            className={`mn-inst__tab${tab === item.key ? ' is-selected' : ''}`}
            ref={(element) => {
              tabRefs.current[item.key] = element;
            }}
            onClick={() => setTab(item.key)}
            onKeyDown={(event) => onTabKeyDown(event, index)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div
        className="mn-inst__panel-body"
        id="mn-inst-panel"
        role="tabpanel"
        aria-labelledby={`mn-inst-tab-${tab}`}
      >
        {tab === 'overview' ? <OverviewTab institution={institution} /> : null}
        {tab === 'lifecycle' ? (
          <LifecycleTab institution={institution} onInstitutionChanged={detail.reload} />
        ) : null}
        {tab === 'agents' ? <InstitutionAgentsTab institution={institution} /> : null}
        {tab === 'workforce' ? <InstitutionWorkforceTab institution={institution} /> : null}
        {tab === 'enrolments' ? (
          <InstitutionEnrolmentsTab
            institution={institution}
            approvedEnrolmentApprovalId={enrolmentApprovalId}
          />
        ) : null}
        {tab === 'accounts' ? <InstitutionAccountsTab institution={institution} /> : null}
        {tab === 'kycLimits' ? (
          <InstitutionKycLimitPolicyTab institution={institution} scopes={scopes} />
        ) : null}
        {tab === 'activity' ? <ActivityTab institution={institution} scopes={scopes} /> : null}
      </div>
    </div>
  );
};

// --------------------------------------------------------------------------------- overview

const OverviewTab: React.FC<{ institution: InstitutionSummary }> = ({ institution }) => {
  const { principal } = useAuthStore();
  const scopes = principal?.scopes ?? [];
  const canSeeAttribution = hasAnyScope(scopes, INSTITUTION_FUNCTIONS.attributionView);
  const canSeePending = hasAnyScope(scopes, INSTITUTION_FUNCTIONS.view);

  const coverage = useConsoleData<InstitutionCoverage | null>(
    () =>
      InstitutionAdminApi.coverage().then(
        (rows) => rows.find((row) => row.institutionId === institution.id) ?? null,
      ),
    [institution.id],
    'Institutional coverage could not be loaded.',
  );

  const pending = useConsoleData<PendingApproval[]>(
    () =>
      canSeePending ? InstitutionAdminApi.pendingApprovals(institution.id) : Promise.resolve([]),
    [institution.id, canSeePending],
    'Pending governed actions could not be loaded.',
  );

  const gaps = useConsoleData<AttributionGap[]>(
    () =>
      canSeeAttribution
        ? InstitutionAdminApi.attributionGaps(200).then((rows) =>
            rows.filter((row) => row.institutionId === institution.id),
          )
        : Promise.resolve([]),
    [institution.id, canSeeAttribution],
    'Attribution gaps could not be loaded.',
  );

  const gapSummary = useConsoleData<AttributionGapSummaryRow[]>(
    () => (canSeeAttribution ? InstitutionAdminApi.attributionGapSummary() : Promise.resolve([])),
    [canSeeAttribution],
    'Attribution-gap summary could not be loaded.',
  );

  const openActions = (pending.data ?? []).filter((item) => item.awaitingChecker).length;
  const platformGaps = (gapSummary.data ?? []).reduce((total, row) => total + row.agentCount, 0);

  return (
    <div className="mn-inst__stack">
      <section className="mn-inst__panel" aria-labelledby="mn-inst-identity">
        <h2 id="mn-inst-identity" className="mn-inst__panel-title">
          Identity and evidence
        </h2>
        <dl className="mn-inst__record">
          <div>
            <dt>Legal name</dt>
            <dd>{institution.legalName}</dd>
          </div>
          <div>
            <dt>Reference / code</dt>
            <dd className="mn-inst__mono">
              {institution.reference} · {institution.code}
            </dd>
          </div>
          <div>
            <dt>Type</dt>
            <dd>{institution.institutionType.replace(/_/g, ' ')}</dd>
          </div>
          <div>
            <dt>Lifecycle status</dt>
            <dd>
              <StatusBadge tone={STATUS_TONES[institution.status]}>
                {institution.status.replace(/_/g, ' ')}
              </StatusBadge>
              {institution.statusReason ? (
                <span className="mn-inst__secondary"> {institution.statusReason}</span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>Financial authority</dt>
            <dd>
              {institution.operationalAuthority
                ? `Operational authority since ${formatTimestamp(institution.operationalApprovedAt)}`
                : 'None. Not operationally approved.'}
            </dd>
          </div>
          <div>
            <dt>Regulator recorded</dt>
            <dd>{institution.regulatorName || 'Not recorded'}</dd>
          </div>
          <div>
            <dt>Licence reference</dt>
            <dd>
              {institution.licenceReference || 'Not recorded'}
              <span className="mn-inst__secondary">
                {' '}
                — recorded evidence for verification, not a verified licence
              </span>
            </dd>
          </div>
          <div>
            <dt>Evidence reference</dt>
            <dd className="mn-inst__mono">{institution.evidenceReference || 'Not recorded'}</dd>
          </div>
          <div>
            <dt>Suspended / closed</dt>
            <dd>
              {institution.suspendedAt
                ? `Suspended ${formatTimestamp(institution.suspendedAt)}`
                : '—'}
              {institution.closedAt ? ` · Closed ${formatTimestamp(institution.closedAt)}` : ''}
            </dd>
          </div>
          <div>
            <dt>Record version</dt>
            <dd className="mn-inst__mono">v{institution.version}</dd>
          </div>
          <div>
            <dt>Created / updated</dt>
            <dd className="mn-inst__mono">
              {formatTimestamp(institution.createdAt)} · {formatTimestamp(institution.updatedAt)}
            </dd>
          </div>
        </dl>
      </section>

      <section className="mn-inst__panel" aria-labelledby="mn-inst-coverage">
        <h2 id="mn-inst-coverage" className="mn-inst__panel-title">
          Operational footprint
        </h2>
        <p className="mn-inst__panel-note">
          Counts come from the institutional coverage view (active enrolments, active affiliations,
          attributed wallets and institutional ledger accounts). A missing row means nothing is
          recorded yet, not zero risk.
        </p>
        {coverage.error ? (
          <ErrorState
            title="Operational footprint could not be loaded"
            description={coverage.error}
            onRetry={coverage.reload}
            retryLabel="Retry loading coverage"
          />
        ) : coverage.loading && !coverage.data ? (
          <LoadingState label="Loading coverage…" rows={2} />
        ) : !coverage.data ? (
          <UnavailableState
            title="No coverage row is recorded for this institution"
            description="The coverage read succeeded but returned no row for this institution, so its affiliation, enrolment, wallet and ledger-account counts are unknown. They must not be read as zero, and a missing row is not evidence of zero risk."
          />
        ) : (
          <dl className="mn-inst__stats">
            <div>
              <dt>Active affiliations</dt>
              <dd>{coverage.data.activeAffiliations}</dd>
            </div>
            <div>
              <dt>Active enrolments</dt>
              <dd>{coverage.data.activeEnrolments}</dd>
            </div>
            <div>
              <dt>Attributed wallets</dt>
              <dd>{coverage.data.attributedWallets}</dd>
            </div>
            <div>
              <dt>Institutional ledger accounts</dt>
              <dd>{coverage.data.institutionalLedgerAccounts}</dd>
            </div>
          </dl>
        )}
      </section>

      <section className="mn-inst__panel" aria-labelledby="mn-inst-attention">
        <h2 id="mn-inst-attention" className="mn-inst__panel-title">
          Needs attention
        </h2>
        <ul className="mn-inst__attention">
          <li>
            <span>Governed actions awaiting an independent checker</span>
            <StatusBadge
              tone={canSeePending && !pending.error && openActions > 0 ? 'warning' : 'neutral'}
            >
              {!canSeePending
                ? 'not visible to this role'
                : pending.error
                  ? 'unavailable'
                  : pending.loading && !pending.data
                    ? 'loading…'
                    : openActions}
            </StatusBadge>
          </li>
          <li>
            <span>Unresolved attribution gaps for this institution</span>
            <StatusBadge
              tone={
                canSeeAttribution && !gaps.error && (gaps.data?.length ?? 0) > 0
                  ? 'warning'
                  : 'neutral'
              }
            >
              {!canSeeAttribution || gaps.error
                ? 'not visible to this role'
                : gaps.loading && !gaps.data
                  ? 'loading…'
                  : (gaps.data?.length ?? 0)}
            </StatusBadge>
          </li>
          <li>
            <span>Platform-wide unresolved gaps reported by the resolver</span>
            <StatusBadge
              tone={
                canSeeAttribution && !gapSummary.error && platformGaps > 0 ? 'warning' : 'neutral'
              }
            >
              {!canSeeAttribution || gapSummary.error
                ? 'not visible to this role'
                : gapSummary.loading && !gapSummary.data
                  ? 'loading…'
                  : platformGaps}
            </StatusBadge>
          </li>
        </ul>
        {platformGaps > 0 && !gapSummary.error ? (
          <p className="mn-inst__hint">
            {(gapSummary.data ?? [])
              .map((row) => `${row.gapReason.replace(/_/g, ' ')}: ${row.agentCount}`)
              .join(' · ')}
          </p>
        ) : null}
        <p className="mn-inst__hint">
          Gaps are reported, never filled: an agent is never attributed to the institution with the
          most activity, the nearest reference or an aggregator relationship.
        </p>
      </section>
    </div>
  );
};

// -------------------------------------------------------------------------------- lifecycle

const LIFECYCLE_TARGETS: Array<'APPROVED' | 'SUSPENDED' | 'CLOSED'> = [
  'APPROVED',
  'SUSPENDED',
  'CLOSED',
];

const LifecycleTab: React.FC<{
  institution: InstitutionSummary;
  onInstitutionChanged: () => void;
}> = ({ institution, onInstitutionChanged }) => {
  const { principal } = useAuthStore();
  const scopes = principal?.scopes ?? [];
  const canManage =
    hasAnyScope(scopes, INSTITUTION_FUNCTIONS.manage) && !principal?.readOnlyPrincipal;
  const canRequest =
    hasAnyScope(scopes, INSTITUTION_FUNCTIONS.lifecyclePrepare) && !principal?.readOnlyPrincipal;
  const canExecute =
    hasAnyScope(scopes, INSTITUTION_FUNCTIONS.lifecycleApprove) && !principal?.readOnlyPrincipal;
  const canCheck =
    hasAnyScope(scopes, INSTITUTION_FUNCTIONS.privilegedApprove) &&
    !principal?.readOnlyPrincipal &&
    principal?.assuranceLevel === 'MFA';

  const [evidence, setEvidence] = useState({
    evidenceReference: '',
    regulatorName: '',
    licenceReference: '',
  });
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [evidenceMessage, setEvidenceMessage] = useState<{
    tone: 'success' | 'danger';
    text: string;
  } | null>(null);

  const [requestForm, setRequestForm] = useState<{
    targetStatus: 'APPROVED' | 'SUSPENDED' | 'CLOSED';
    reason: string;
  }>({ targetStatus: 'APPROVED', reason: '' });
  const [requestBusy, setRequestBusy] = useState(false);
  const [requestMessage, setRequestMessage] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);

  const [executeForm, setExecuteForm] = useState<{
    approvalId: string;
    targetStatus: 'APPROVED' | 'SUSPENDED' | 'CLOSED';
    reason: string;
  }>({ approvalId: '', targetStatus: 'APPROVED', reason: '' });
  const [executeBusy, setExecuteBusy] = useState(false);
  const [executeMessage, setExecuteMessage] = useState<string | null>(null);
  const [executeError, setExecuteError] = useState<string | null>(null);

  const [approvalBusy, setApprovalBusy] = useState<string | null>(null);
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [approvalNotice, setApprovalNotice] = useState<string | null>(null);

  const pending = useConsoleData<PendingApproval[]>(
    () => InstitutionAdminApi.pendingApprovals(institution.id),
    [institution.id],
    'Pending governed actions could not be loaded.',
  );

  const lifecycleActions = (pending.data ?? []).filter(
    (item) => item.actionType === 'FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE',
  );

  // I03/I04 — execution selects from the pending approvals this tab already fetched; the
  // approval id is never typed. Only a lifecycle change a checker has already approved is
  // executable, so REQUESTED / awaiting-checker items and other action types are excluded.
  // PendingApproval carries no target status, so that field stays an explicit operator
  // choice and the server still refuses any payload that differs from the approved request.
  const executableApprovals = lifecycleActions
    .filter((item) => item.status === 'APPROVED' && !item.awaitingChecker)
    .sort((left, right) => right.requestedAt.localeCompare(left.requestedAt));
  const selectedApprovalIsExecutable = executableApprovals.some(
    (item) => item.approvalId === executeForm.approvalId,
  );

  /**
   * What this status means for AUTHORITY and who must act next.
   *
   * The single most consequential confusion in this console is treating "registered" or
   * "evidence submitted" as if it granted anything, or assuming the operator who registered an
   * institution may also approve it. Both are stated here, per status, from one shared helper.
   */
  const guidance = institutionLifecycleGuidance(institution.status);
  const authorityNote =
    institution.operationalAuthority === (guidance.authority === 'GRANTED')
      ? null
      : `The recorded status and the operational-authority flag disagree (status ${institution.status}, operationalAuthority ${String(institution.operationalAuthority)}). Treat the institution as holding NO authority and investigate before acting.`;

  const submitEvidence = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManage || evidenceBusy) return;
    setEvidenceMessage(null);
    if (!evidence.evidenceReference.trim()) {
      setEvidenceMessage({ tone: 'danger', text: 'An evidence reference is required.' });
      return;
    }
    setEvidenceBusy(true);
    try {
      await InstitutionAdminApi.recordEvidence(institution.id, {
        evidenceReference: evidence.evidenceReference.trim(),
        regulatorName: evidence.regulatorName.trim() || undefined,
        licenceReference: evidence.licenceReference.trim() || undefined,
      });
      setEvidence({ evidenceReference: '', regulatorName: '', licenceReference: '' });
      setEvidenceMessage({
        tone: 'success',
        text: 'Evidence recorded. The institution still holds no financial authority until its lifecycle is approved.',
      });
      onInstitutionChanged();
    } catch (error) {
      setEvidenceMessage({
        tone: 'danger',
        text: describeError(error, 'Evidence could not be recorded.'),
      });
    } finally {
      setEvidenceBusy(false);
    }
  };

  const submitRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canRequest || requestBusy) return;
    setRequestError(null);
    setRequestMessage(null);
    if (requestForm.reason.trim().length < 10) {
      setRequestError('A reason of at least 10 characters is required.');
      return;
    }
    setRequestBusy(true);
    try {
      const receipt = await InstitutionAdminApi.requestLifecycle(institution.id, {
        targetStatus: requestForm.targetStatus,
        reason: requestForm.reason.trim(),
      });
      setRequestMessage(
        `Request recorded. Approval ${receipt.approvalId} must be decided by a different principal holding the approving function. It expires ${formatTimestamp(
          receipt.expiresAt,
        )}.`,
      );
      setExecuteForm((current) => ({
        ...current,
        approvalId: receipt.approvalId,
        targetStatus: requestForm.targetStatus,
        reason: requestForm.reason.trim(),
      }));
      pending.reload();
    } catch (error) {
      setRequestError(describeError(error, 'The lifecycle request was refused.'));
    } finally {
      setRequestBusy(false);
    }
  };

  const submitExecute = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canExecute || executeBusy) return;
    setExecuteError(null);
    setExecuteMessage(null);
    if (!executeForm.approvalId.trim()) {
      setExecuteError('Select an approved lifecycle change to execute.');
      return;
    }
    if (!selectedApprovalIsExecutable) {
      setExecuteError(
        'That approval is not an approved lifecycle change in the pending list. Refresh pending actions and select an approved change.',
      );
      return;
    }
    if (executeForm.reason.trim().length < 10) {
      setExecuteError('The reason must match the approved request (at least 10 characters).');
      return;
    }
    if (
      !window.confirm(
        `Apply ${executeForm.targetStatus} to ${institution.reference}? This changes the institution's financial authority and is audited.`,
      )
    ) {
      return;
    }
    setExecuteBusy(true);
    try {
      const updated = await InstitutionAdminApi.executeLifecycle(institution.id, {
        approvalId: executeForm.approvalId.trim(),
        targetStatus: executeForm.targetStatus,
        reason: executeForm.reason.trim(),
      });
      setExecuteMessage(`Lifecycle change applied. The institution is now ${updated.status}.`);
      setExecuteForm({ approvalId: '', targetStatus: 'APPROVED', reason: '' });
      onInstitutionChanged();
      pending.reload();
    } catch (error) {
      setExecuteError(describeError(error, 'The lifecycle change was refused.'));
    } finally {
      setExecuteBusy(false);
    }
  };

  const approve = async (item: PendingApproval) => {
    if (!canCheck) return;
    if (
      !window.confirm(
        `Approve ${ACTION_LABELS[item.actionType] ?? item.actionType} requested by ${shortId(
          item.requesterPrincipalId,
        )}? You become the accountable checker; the requester cannot approve their own request.`,
      )
    ) {
      return;
    }
    setApprovalBusy(item.approvalId);
    setApprovalError(null);
    setApprovalNotice(null);
    try {
      await InstitutionAdminApi.approveApproval(item.approvalId);
      setApprovalNotice(`Approval ${item.approvalId} recorded. The requester may now execute it.`);
      pending.reload();
    } catch (error) {
      setApprovalError(describeError(error, 'The approval was not recorded.'));
    } finally {
      setApprovalBusy(null);
    }
  };

  return (
    <div className="mn-inst__stack">
      {/* Status → authority → next action, in that order. An operator should never have to infer
          from a badge whether this institution can transact right now. */}
      <section
        className="mn-inst__panel"
        aria-labelledby="mn-inst-lifecycle-guidance"
        data-testid="institution-lifecycle-guidance"
      >
        <h2 id="mn-inst-lifecycle-guidance" className="mn-inst__panel-title">
          What this status means
        </h2>
        <p className="mn-inst__panel-note">
          <StatusBadge tone={STATUS_TONES[institution.status]}>
            {institution.status.replace(/_/g, ' ')}
          </StatusBadge>{' '}
          {guidance.summary}
        </p>
        <p className="mn-inst__hint" data-testid="institution-next-action">
          <strong>Next:</strong> {guidance.nextAction}
        </p>
        <p className="mn-inst__hint">
          <strong>Financial authority:</strong>{' '}
          {guidance.authority === 'GRANTED'
            ? 'held — this institution may be attributed to wallets and affiliations.'
            : 'not held — nothing may be attributed to this institution yet.'}
        </p>
        {authorityNote ? (
          <Alert tone="warning" title="Authority flag disagrees with status">
            {authorityNote}
          </Alert>
        ) : null}
        {institution.status !== 'APPROVED' && canRequest ? (
          <p className="mn-inst__hint">
            Approval is a governed change: request it here, then a principal other than you must
            decide it. Your own request can never be self-approved.
          </p>
        ) : null}
      </section>

      <section className="mn-inst__panel" aria-labelledby="mn-inst-pending">
        <div className="mn-inst__list-head">
          <h2 id="mn-inst-pending" className="mn-inst__panel-title">
            Pending governed actions
          </h2>
          <Button variant="quiet" size="sm" onClick={pending.reload} disabled={pending.loading}>
            Refresh
          </Button>
        </div>
        <p className="mn-inst__panel-note">
          Requests whose payload carries this institution. Requester and checker must be different
          principals, the checker must hold the approving function, and the approval is bound to the
          request payload — execution with a different payload is refused.
        </p>
        {!canCheck ? (
          <p className="mn-inst__hint">
            Approving requires <code>privileged:approve</code>, the action's approving function, the
            configured checker role and an MFA-authenticated session — and the checker must not be
            the requester.
          </p>
        ) : null}
        {pending.error ? (
          <Alert tone="danger" title="Pending actions unavailable">
            {pending.error}
          </Alert>
        ) : pending.loading && !pending.data ? (
          <LoadingState label="Loading pending actions…" rows={3} />
        ) : (pending.data ?? []).length === 0 ? (
          <EmptyState
            title="No pending governed actions"
            description="The pending-actions read completed successfully. No governed action with this institution as its subject is open."
          />
        ) : (
          <ScrollRegion
            label="Pending governed actions"
            hint="Scroll horizontally for all columns."
          >
            <table className="mn-inst__table">
              <thead>
                <tr>
                  <th scope="col">Action</th>
                  <th scope="col">Status</th>
                  <th scope="col">Requester</th>
                  <th scope="col">Reason</th>
                  <th scope="col">Requested</th>
                  <th scope="col">Expires</th>
                  <th scope="col">
                    <span className="mn-inst__sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {lifecycleActions.length === 0 && (pending.data ?? []).length > 0 ? (
                  <tr>
                    <td colSpan={7} className="mn-inst__hint">
                      These actions belong to other sections (affiliation, enrolment or
                      attribution).
                    </td>
                  </tr>
                ) : null}
                {[...(pending.data ?? [])]
                  .sort((left, right) => right.requestedAt.localeCompare(left.requestedAt))
                  .map((item) => {
                    const checkerRole = APPROVING_ROLE_BY_ACTION[item.actionType];
                    const checkerReady =
                      canCheck &&
                      item.awaitingChecker &&
                      item.requesterPrincipalId !== principal?.principalId &&
                      Boolean(checkerRole && principal?.roles.includes(checkerRole)) &&
                      hasAnyScope(scopes, APPROVING_FUNCTION_BY_ACTION[item.actionType] ?? '');
                    return (
                      <tr key={item.approvalId}>
                        <td>
                          <span className="mn-inst__primary">
                            {ACTION_LABELS[item.actionType] ?? item.actionType}
                          </span>
                          <span className="mn-inst__mono">{item.approvalId}</span>
                        </td>
                        <td>
                          <StatusBadge tone={item.awaitingChecker ? 'warning' : 'success'}>
                            {item.awaitingChecker ? 'Awaiting checker' : 'Approved'}
                          </StatusBadge>
                        </td>
                        <td className="mn-inst__mono">{shortId(item.requesterPrincipalId)}</td>
                        <td className="mn-inst__reason">{item.reason}</td>
                        <td className="mn-inst__mono">{formatTimestamp(item.requestedAt)}</td>
                        <td className="mn-inst__mono">{formatTimestamp(item.expiresAt)}</td>
                        <td>
                          {item.awaitingChecker ? (
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={!checkerReady || approvalBusy === item.approvalId}
                              title={
                                checkerReady
                                  ? 'Approve as the independent checker'
                                  : 'Only a different, MFA-authenticated principal holding the approving function may approve'
                              }
                              onClick={() => void approve(item)}
                            >
                              {approvalBusy === item.approvalId ? 'Approving…' : 'Approve'}
                            </Button>
                          ) : item.actionType === 'FINANCIAL_INSTITUTION_LIFECYCLE_CHANGE' &&
                            item.status === 'APPROVED' ? (
                            <Button
                              size="sm"
                              onClick={() => {
                                setExecuteForm((current) => ({
                                  ...current,
                                  approvalId: item.approvalId,
                                  reason: item.reason,
                                }));
                              }}
                            >
                              Use for execution
                            </Button>
                          ) : (
                            <span className="mn-inst__secondary">
                              Executed from its own section
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </ScrollRegion>
        )}
        {approvalError ? (
          <Alert tone="danger" title="Approval not recorded">
            {approvalError}
          </Alert>
        ) : null}
        {approvalNotice ? (
          <Alert tone="success" title="Approval recorded">
            {approvalNotice}
          </Alert>
        ) : null}
      </section>

      {canManage ? (
        <section className="mn-inst__panel" aria-labelledby="mn-inst-evidence">
          <h2 id="mn-inst-evidence" className="mn-inst__panel-title">
            Record regulatory evidence
          </h2>
          <p className="mn-inst__panel-note">
            Records the reference supplied for verification. Recording evidence moves the
            institution no further than <strong>EVIDENCE_SUBMITTED</strong> and grants no authority.
          </p>
          <form className="mn-inst__grid" onSubmit={submitEvidence}>
            <Field label="Evidence reference" htmlFor="inst-evidence-ref">
              <input
                id="inst-evidence-ref"
                className="mn-input"
                value={evidence.evidenceReference}
                maxLength={160}
                onChange={(event) =>
                  setEvidence({ ...evidence, evidenceReference: event.target.value })
                }
                required
              />
            </Field>
            <Field label="Regulator (optional)" htmlFor="inst-evidence-regulator">
              <input
                id="inst-evidence-regulator"
                className="mn-input"
                value={evidence.regulatorName}
                maxLength={160}
                onChange={(event) =>
                  setEvidence({ ...evidence, regulatorName: event.target.value })
                }
              />
            </Field>
            <Field label="Licence reference (optional)" htmlFor="inst-evidence-licence">
              <input
                id="inst-evidence-licence"
                className="mn-input"
                value={evidence.licenceReference}
                maxLength={120}
                onChange={(event) =>
                  setEvidence({ ...evidence, licenceReference: event.target.value })
                }
              />
            </Field>
            <div className="mn-inst__form-actions">
              <Button type="submit" variant="primary" disabled={evidenceBusy}>
                {evidenceBusy ? 'Recording…' : 'Record evidence'}
              </Button>
            </div>
          </form>
          {evidenceMessage ? (
            <Alert tone={evidenceMessage.tone} title="Evidence">
              {evidenceMessage.text}
            </Alert>
          ) : null}
        </section>
      ) : null}

      {canRequest ? (
        <section className="mn-inst__panel" aria-labelledby="mn-inst-request">
          <h2 id="mn-inst-request" className="mn-inst__panel-title">
            Request a lifecycle change
          </h2>
          <p className="mn-inst__panel-note">
            Creates a governed request. Nothing changes until an independent checker approves it and
            the approved payload is executed.
          </p>
          <form className="mn-inst__grid" onSubmit={submitRequest}>
            <Field label="Target status" htmlFor="inst-request-target">
              <select
                id="inst-request-target"
                className="mn-input"
                value={requestForm.targetStatus}
                onChange={(event) =>
                  setRequestForm({
                    ...requestForm,
                    targetStatus: event.target.value as 'APPROVED' | 'SUSPENDED' | 'CLOSED',
                  })
                }
              >
                {LIFECYCLE_TARGETS.map((target) => (
                  <option key={target} value={target}>
                    {target}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Reason"
              htmlFor="inst-request-reason"
              hint="At least 10 characters; stored on the approval."
            >
              <textarea
                id="inst-request-reason"
                className="mn-input"
                rows={3}
                maxLength={500}
                value={requestForm.reason}
                onChange={(event) => setRequestForm({ ...requestForm, reason: event.target.value })}
                required
              />
            </Field>
            <div className="mn-inst__form-actions">
              <Button type="submit" variant="primary" disabled={requestBusy}>
                {requestBusy ? 'Requesting…' : 'Request change'}
              </Button>
            </div>
          </form>
          {requestError ? (
            <Alert tone="danger" title="Request refused">
              {requestError}
            </Alert>
          ) : null}
          {requestMessage ? (
            <Alert tone="success" title="Request recorded">
              {requestMessage}
            </Alert>
          ) : null}
        </section>
      ) : null}

      {canExecute ? (
        <section className="mn-inst__panel" aria-labelledby="mn-inst-execute">
          <h2 id="mn-inst-execute" className="mn-inst__panel-title">
            Execute an approved change
          </h2>
          <p className="mn-inst__panel-note">
            The target status and reason must match the approved request exactly. The approval is
            bound to the request payload, so any difference is refused with <code>403</code> rather
            than silently applied.
          </p>
          <form className="mn-inst__grid" onSubmit={submitExecute}>
            <Field
              label="Approval id"
              htmlFor="inst-execute-approval"
              hint="Approved lifecycle changes from the pending list above. Refresh that list if a checker has just approved one."
            >
              <select
                id="inst-execute-approval"
                className="mn-input"
                value={executeForm.approvalId}
                onChange={(event) => {
                  const selected = executableApprovals.find(
                    (item) => item.approvalId === event.target.value,
                  );
                  setExecuteForm({
                    ...executeForm,
                    approvalId: event.target.value,
                    // The approved reason is carried over verbatim so execution cannot drift
                    // from the payload the checker approved; it remains editable and the
                    // server refuses any difference.
                    reason: selected ? selected.reason : executeForm.reason,
                  });
                }}
                required
              >
                <option value="">Select an approved lifecycle change</option>
                {executeForm.approvalId && !selectedApprovalIsExecutable ? (
                  <option value={executeForm.approvalId}>
                    {shortId(executeForm.approvalId)} · not an approved lifecycle change in the
                    pending list
                  </option>
                ) : null}
                {executableApprovals.map((item) => (
                  <option key={item.approvalId} value={item.approvalId}>
                    {shortId(item.approvalId)} · {item.reason} · expires{' '}
                    {formatTimestamp(item.expiresAt)}
                  </option>
                ))}
              </select>
            </Field>
            {pending.loading && !pending.data ? (
              <LoadingState label="Loading approved lifecycle changes…" rows={1} />
            ) : pending.error ? (
              <p className="mn-inst__hint">
                Pending actions could not be loaded, so no approved change can be selected. Refresh
                pending actions before executing.
              </p>
            ) : executableApprovals.length === 0 ? (
              <p className="mn-inst__hint">
                No approved lifecycle change is available to execute. A requested change appears
                here only after an independent checker approves it.
              </p>
            ) : null}
            <Field label="Target status" htmlFor="inst-execute-target">
              <select
                id="inst-execute-target"
                className="mn-input"
                value={executeForm.targetStatus}
                onChange={(event) =>
                  setExecuteForm({
                    ...executeForm,
                    targetStatus: event.target.value as 'APPROVED' | 'SUSPENDED' | 'CLOSED',
                  })
                }
              >
                {LIFECYCLE_TARGETS.map((target) => (
                  <option key={target} value={target}>
                    {target}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Reason (as approved)" htmlFor="inst-execute-reason">
              <textarea
                id="inst-execute-reason"
                className="mn-input"
                rows={3}
                maxLength={500}
                value={executeForm.reason}
                onChange={(event) => setExecuteForm({ ...executeForm, reason: event.target.value })}
                required
              />
            </Field>
            <div className="mn-inst__form-actions">
              <Button type="submit" variant="danger" disabled={executeBusy}>
                {executeBusy ? 'Executing…' : 'Execute approved change'}
              </Button>
            </div>
          </form>
          {executeError ? (
            <Alert tone="danger" title="Not executed">
              {executeError}
            </Alert>
          ) : null}
          {executeMessage ? (
            <Alert tone="success" title="Executed">
              {executeMessage}
            </Alert>
          ) : null}
        </section>
      ) : null}
    </div>
  );
};

// --------------------------------------------------------------------------------- activity

const ActivityTab: React.FC<{ institution: InstitutionSummary; scopes: readonly string[] }> = ({
  institution,
  scopes,
}) => {
  const canRead = hasAnyScope(scopes, INSTITUTION_FUNCTIONS.auditSearch);
  const events = useConsoleData<AuditEventRow[]>(
    () =>
      canRead
        ? InstitutionAdminApi.auditEvents('FINANCIAL_INSTITUTION', institution.id)
        : Promise.resolve([]),
    [institution.id, canRead],
    'Audit history could not be loaded.',
  );

  const columns = useMemo(() => {
    const keys = new Set<string>();
    (events.data ?? []).slice(0, 25).forEach((row) => {
      Object.keys(row).forEach((key) => {
        if (typeof row[key] !== 'object') keys.add(key);
      });
    });
    return Array.from(keys).slice(0, 7);
  }, [events.data]);

  if (!canRead) {
    return (
      <div className="mn-inst__stack">
        <Alert tone="info" title="Audit history is not available to this role">
          Reading audit events requires <code>audit.search</code>. The institution's governed
          actions remain visible in the approval queue with their requester, checker and timestamps.
        </Alert>
      </div>
    );
  }

  return (
    <div className="mn-inst__stack">
      <section className="mn-inst__panel" aria-labelledby="mn-inst-activity-title">
        <div className="mn-inst__list-head">
          <h2 id="mn-inst-activity-title" className="mn-inst__panel-title">
            Activity for this institution
          </h2>
          <Button variant="quiet" size="sm" onClick={events.reload} disabled={events.loading}>
            Refresh
          </Button>
        </div>
        <p className="mn-inst__panel-note">
          Audit reads are anchored to this entity id; the audit surface is not a free-text search.
          Registration, evidence, lifecycle, affiliation, enrolment and attribution executions
          appear here as they are written.
        </p>
        {events.error ? (
          <Alert tone="danger" title="Audit history unavailable">
            {events.error}
          </Alert>
        ) : events.loading && !events.data ? (
          <LoadingState label="Loading audit events…" rows={4} />
        ) : (events.data ?? []).length === 0 ? (
          <EmptyState
            title="No audit events"
            description="The audit read completed successfully. No audit events recorded for this institution yet."
          />
        ) : (
          <ScrollRegion
            label="Institution audit events"
            hint="Scroll horizontally for all columns."
          >
            <table className="mn-inst__table">
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column} scope="col">
                      {column.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(events.data ?? []).map((row, index) => (
                  <tr key={String(row.id ?? row.eventId ?? index)}>
                    {columns.map((column) => (
                      <td key={column} className="mn-inst__cell">
                        {String(row[column] ?? '—')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </section>
    </div>
  );
};

// ----------------------------------------------------------------- kyc tier-limit policy

type InstitutionKycTier = 'LEVEL_1' | 'LEVEL_2' | 'LEVEL_3';

type InstitutionKycPolicyMapping = {
  product: string;
  currency: string;
  serviceClass: string | null;
  tier: InstitutionKycTier;
  disposition: 'PROFILE' | 'NOT_APPLICABLE';
  profileCode: string | null;
  profileDigest: string | null;
};

type InstitutionKycPolicyVersion = {
  version: number;
  definition: {
    schemaVersion: 1;
    enabled: boolean;
    effectiveFrom: string;
    effectiveUntil: string | null;
    mappings: InstitutionKycPolicyMapping[];
  };
  approved_at: string;
  maker_id: string;
  checker_id: string;
};

type InstitutionKycPolicyProposal = {
  id: string;
  request_id: string;
  expected_version: number;
  definition: InstitutionKycPolicyVersion['definition'];
  state: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  maker_id: string;
  checker_id: string | null;
  reason: string;
  created_at: string;
  expires_at: string;
  decided_at?: string | null;
};

type EligibleLimitRule = {
  limitProfileCode: string;
  product: string;
  direction: string | null;
  currency: string;
  dimension: string;
  limitValueMinor: string | null;
  limitValueCount: number | null;
  isUnlimited: boolean;
  isActive: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
};

type EligibleLimitProfile = {
  code: string;
  name: string;
  kind: 'CUSTOMER' | 'UNIVERSAL';
  rules: EligibleLimitRule[];
};

type LimitCatalogPage = {
  data: unknown[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
};

type InstitutionKycPolicyView = {
  institutionId: string;
  currentVersion: number;
  enforcementActivationEnabled: boolean;
  versions: InstitutionKycPolicyVersion[];
  proposals: InstitutionKycPolicyProposal[];
};

type ProposedNigeriaMobileMoneyDefaultsResponse = {
  institutionId: string;
  deploymentState: 'NOT_DEPLOYED' | 'NOT_SEEDED_IN_THIS_ENVIRONMENT' | 'SEEDED_PROPOSED';
  template: null | {
    template_code: string;
    version: number;
    status: 'PROPOSED';
    jurisdiction: string;
    currency: string;
    definition: {
      templateCode: string;
      version: number;
      status: 'PROPOSED';
      jurisdiction: string;
      currency: string;
      source: {
        circular: { reference: string; title: string; url: string };
        reaffirmingGuidelines: { title: string; section: string; url: string };
        listingUrl: string;
      };
      scope: { productLicensingConfirmed: boolean; statement: string };
      tiers: Array<{
        tier: InstitutionKycTier;
        label: string;
        dailyCumulativeOutflowMinor: string;
        cumulativeBalanceMinor: string | null;
        balanceUnlimited: boolean;
      }>;
      customerWalletDebitRoutes: Array<{
        product: string;
        movement: string;
        codeEvidence: string[];
        testEvidence: string[];
        proposedTreatment: string;
        decisionRequired: string;
        aliases?: string[];
      }>;
      customerWalletCreditRoutes: Array<{
        product: string;
        movement: string;
        codeEvidence: string[];
        policyTreatment: string;
      }>;
      openDecisions: string[];
      safety: { recordKind: string };
    };
    created_by: string;
    created_at: string;
  };
};

const TIER_ORDER: InstitutionKycTier[] = ['LEVEL_1', 'LEVEL_2', 'LEVEL_3'];
const PROFILE_PAGE_SIZE = 100;

function validCatalogPage(value: unknown): value is LimitCatalogPage {
  if (!value || typeof value !== 'object') return false;
  const page = value as Partial<LimitCatalogPage>;
  return (
    Array.isArray(page.data) &&
    page.page === 1 &&
    page.limit === PROFILE_PAGE_SIZE &&
    Number.isSafeInteger(page.total) &&
    Number(page.total) >= 0 &&
    Number.isSafeInteger(page.totalPages) &&
    page.totalPages === Math.ceil(Number(page.total) / PROFILE_PAGE_SIZE) &&
    page.hasNextPage === page.page < page.totalPages &&
    page.data.length <= PROFILE_PAGE_SIZE &&
    page.data.length <= Number(page.total)
  );
}

function safeDate(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatProfileRuleValue(rule: EligibleLimitRule): string {
  if (rule.isUnlimited) return 'Unlimited';
  if (rule.limitValueMinor !== null) {
    if (!/^\d+$/.test(rule.limitValueMinor)) return 'Unverified amount';
    const minor = BigInt(rule.limitValueMinor);
    const whole = (minor / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const fraction = (minor % 100n).toString().padStart(2, '0');
    return `${rule.currency === 'NGN' ? '₦' : `${rule.currency} `}${whole}.${fraction}`;
  }
  return rule.limitValueCount === null
    ? 'Unverified value'
    : `${rule.limitValueCount} transactions`;
}

function profileRuleLabel(rule: EligibleLimitRule): string {
  return `${rule.direction ?? 'ANY'} ${rule.dimension}: ${formatProfileRuleValue(rule)} · active ${rule.effectiveFrom}${rule.effectiveTo ? ` until ${rule.effectiveTo}` : ' with no scheduled end'}`;
}

async function loadEligibleLimitProfiles(
  product: string,
  currency: string,
  effectiveFrom: string,
): Promise<EligibleLimitProfile[]> {
  const normalizedProduct = product.trim().toUpperCase();
  const normalizedCurrency = currency.trim().toUpperCase();
  const effectiveAt = safeDate(effectiveFrom);
  if (!normalizedProduct || !/^[A-Z]{3}$/.test(normalizedCurrency) || effectiveAt === null)
    return [];

  const [customerProfilesResponse, universalProfilesResponse, ruleResponse] = await Promise.all([
    ApiClient.get(
      `/internal/limit-profiles?page=1&limit=${PROFILE_PAGE_SIZE}&kind=CUSTOMER&status=ACTIVE&enabled=true&configurationStatus=CONFIGURED`,
    ),
    ApiClient.get(
      `/internal/limit-profiles?page=1&limit=${PROFILE_PAGE_SIZE}&kind=UNIVERSAL&status=ACTIVE&enabled=true&configurationStatus=CONFIGURED`,
    ),
    ApiClient.get(
      `/internal/limit-rules?page=1&limit=${PROFILE_PAGE_SIZE}&product=${encodeURIComponent(normalizedProduct)}&currency=${encodeURIComponent(normalizedCurrency)}&isActive=true`,
    ),
  ]);
  if (
    !validCatalogPage(customerProfilesResponse) ||
    !validCatalogPage(universalProfilesResponse) ||
    !validCatalogPage(ruleResponse)
  )
    throw new Error('The configured limit-profile catalogue returned an invalid page.');
  if (
    customerProfilesResponse.hasNextPage ||
    universalProfilesResponse.hasNextPage ||
    ruleResponse.hasNextPage
  )
    throw new Error(
      'The matching limit-profile catalogue exceeds 100 rows; contact an administrator.',
    );

  const profileRows = [
    ...customerProfilesResponse.data.map((row) => ({ row, expectedKind: 'CUSTOMER' as const })),
    ...universalProfilesResponse.data.map((row) => ({ row, expectedKind: 'UNIVERSAL' as const })),
  ];
  const profiles = profileRows.map(({ row, expectedKind }): Omit<EligibleLimitProfile, 'rules'> => {
    if (!row || typeof row !== 'object')
      throw new Error('The configured limit-profile catalogue contains an invalid profile.');
    const profile = row as {
      code?: unknown;
      name?: unknown;
      kind?: unknown;
      status?: unknown;
      enabled?: unknown;
      configurationStatus?: unknown;
    };
    if (
      typeof profile.code !== 'string' ||
      !/^[A-Z0-9_]{3,80}$/.test(profile.code) ||
      typeof profile.name !== 'string' ||
      !profile.name.trim() ||
      profile.kind !== expectedKind ||
      profile.status !== 'ACTIVE' ||
      profile.enabled !== true ||
      profile.configurationStatus !== 'CONFIGURED'
    )
      throw new Error('The configured limit-profile catalogue contains an invalid profile.');
    return {
      code: profile.code,
      name: profile.name.trim(),
      kind: expectedKind,
    };
  });
  const profilesByCode = new Map(profiles.map((profile) => [profile.code, profile]));
  const rulesByCode = new Map<string, EligibleLimitRule[]>();
  for (const row of ruleResponse.data) {
    if (!row || typeof row !== 'object')
      throw new Error('The configured limit-rule catalogue contains an invalid rule.');
    const rule = row as Partial<EligibleLimitRule>;
    if (typeof rule.limitProfileCode !== 'string')
      throw new Error('The configured limit-rule catalogue contains an invalid rule.');
    // Rules for AGENT or SYSTEM profiles are expected in this shared product/currency listing;
    // only CUSTOMER and UNIVERSAL profiles are candidates for a customer KYC-tier mapping.
    if (!profilesByCode.has(rule.limitProfileCode)) continue;
    const ruleStart = safeDate(rule.effectiveFrom);
    const ruleEnd = rule.effectiveTo === null ? null : safeDate(rule.effectiveTo);
    if (
      rule.product !== normalizedProduct ||
      rule.currency !== normalizedCurrency ||
      typeof rule.dimension !== 'string' ||
      (rule.direction !== null && typeof rule.direction !== 'string') ||
      typeof rule.isUnlimited !== 'boolean' ||
      (rule.limitValueMinor !== null &&
        (typeof rule.limitValueMinor !== 'string' || !/^\d+$/.test(rule.limitValueMinor))) ||
      (rule.limitValueCount !== null &&
        (!Number.isSafeInteger(rule.limitValueCount) || Number(rule.limitValueCount) < 0)) ||
      ruleStart === null ||
      (rule.effectiveTo !== null && ruleEnd === null)
    )
      throw new Error('The configured limit-rule catalogue contains an invalid rule.');
    if (
      rule.isActive !== true ||
      ruleStart > effectiveAt ||
      (ruleEnd !== null && ruleEnd <= effectiveAt)
    )
      continue;
    const existing = rulesByCode.get(rule.limitProfileCode) ?? [];
    existing.push(rule as EligibleLimitRule);
    rulesByCode.set(rule.limitProfileCode, existing);
  }
  return profiles.flatMap((profile) => {
    const rules = rulesByCode.get(profile.code);
    return rules?.length ? [{ ...profile, rules }] : [];
  });
}

function formatNairaMinorUnits(value: string | null, unlimited: boolean): string {
  if (unlimited) return 'Unlimited';
  if (value === null || !/^\d+$/.test(value)) return '—';
  const minor = BigInt(value);
  const whole = (minor / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = (minor % 100n).toString().padStart(2, '0');
  return `₦${whole}.${fraction}`;
}

function newPolicyRequestId(): string {
  const randomUUID = globalThis.crypto?.randomUUID;
  if (typeof randomUUID === 'function') return randomUUID.call(globalThis.crypto);
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (letter) => {
    const random = Math.floor(Math.random() * 16);
    return (letter === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
}

const InstitutionKycLimitPolicyTab: React.FC<{
  institution: InstitutionSummary;
  scopes: string[];
}> = ({ institution, scopes }) => {
  const { principal } = useAuthStore();
  const canView = scopes.includes('limit.view');
  const canPropose =
    scopes.includes('limit.modify') &&
    principal?.roles?.includes('FINANCE_PREPARER') === true &&
    principal?.assuranceLevel === 'MFA' &&
    principal?.readOnlyPrincipal !== true;
  const canDecide =
    scopes.includes('limit.modify') &&
    scopes.includes('privileged:approve') &&
    principal?.roles?.includes('FINANCE_CONTROLLER') === true &&
    principal?.assuranceLevel === 'MFA' &&
    principal?.readOnlyPrincipal !== true;

  const basePath = `/internal/institutions/${encodeURIComponent(institution.id)}/kyc-tier-limit-policy`;
  const policyState = useConsoleData<InstitutionKycPolicyView | null>(
    () => (canView ? ApiClient.get(basePath) : Promise.resolve(null)),
    [basePath, canView],
    'Institutional KYC tier-limit policy could not be loaded.',
  );

  const proposalsState = useConsoleData<InstitutionKycPolicyProposal[]>(
    () => (canView ? ApiClient.get(`${basePath}/proposals`) : Promise.resolve([])),
    [basePath, canView],
    'Institutional KYC tier-limit policy proposals could not be loaded.',
  );

  const proposedDefaultsState = useConsoleData<ProposedNigeriaMobileMoneyDefaultsResponse | null>(
    () =>
      canView
        ? ApiClient.get(`${basePath}/proposed-nigeria-mobile-money-defaults`)
        : Promise.resolve(null),
    [basePath, canView],
    'Proposed Nigeria mobile-money reference defaults could not be loaded.',
  );

  const [product, setProduct] = useState('WALLET_TRANSFER');
  const [currency, setCurrency] = useState('NGN');
  const [level1Profile, setLevel1Profile] = useState('');
  const [level2Profile, setLevel2Profile] = useState('');
  const [level3Profile, setLevel3Profile] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(() => new Date().toISOString());
  const [effectiveUntil, setEffectiveUntil] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const limitProfilesState = useConsoleData(
    () => loadEligibleLimitProfiles(product, currency, effectiveFrom),
    [product, currency, effectiveFrom],
    'Eligible limit profiles could not be loaded.',
  );

  const policyData = policyState.data;
  const policyHead =
    policyData?.versions.find((version) => version.version === policyData.currentVersion) ?? null;
  const now = Date.now();
  const effectivePolicy =
    policyData?.versions
      .filter((version) => {
        const from = Date.parse(version.definition.effectiveFrom);
        const until = version.definition.effectiveUntil
          ? Date.parse(version.definition.effectiveUntil)
          : Number.POSITIVE_INFINITY;
        return Number.isFinite(from) && from <= now && until > now;
      })
      .sort((left, right) => right.version - left.version)[0] ?? null;
  const policyForEditing = policyHead ?? effectivePolicy;
  const currentVersion = policyData?.currentVersion ?? 0;
  const pendingProposalExists = (proposalsState.data ?? []).some(
    (proposal) => proposal.state === 'REQUESTED' && Date.parse(proposal.expires_at) > now,
  );
  const institutionApprovedForRuntime =
    institution.status === 'APPROVED' && institution.operationalAuthority === true;
  const institutionPolicyRuntimeStatus = !policyData
    ? 'POLICY STATE UNAVAILABLE'
    : currentVersion === 0
      ? pendingProposalExists
        ? 'PROPOSED — AWAITING CHECKER; NOT ACTIVE'
        : 'NO APPROVED INSTITUTION POLICY'
      : !effectivePolicy
        ? 'APPROVED — NO EFFECTIVE VERSION; NOT ACTIVE'
        : !effectivePolicy.definition.enabled
          ? 'APPROVED — EFFECTIVE VERSION DISABLED; NOT ACTIVE'
          : !policyData.enforcementActivationEnabled
            ? 'APPROVED — RUNTIME ACTIVATION OFF; NOT ACTIVE'
            : !institutionApprovedForRuntime
              ? 'APPROVED — INSTITUTION HAS NO OPERATIONAL AUTHORITY; NOT ACTIVE'
              : 'ACTIVE FOR ITS APPROVED PRODUCT / TIER MAPPINGS';
  const currentMappings = policyForEditing?.definition.mappings ?? [];

  const existingProfileFor = (tier: InstitutionKycTier) =>
    currentMappings.find(
      (mapping) =>
        mapping.product === product.trim().toUpperCase() &&
        mapping.currency === currency.trim().toUpperCase() &&
        mapping.serviceClass === null &&
        mapping.tier === tier &&
        mapping.disposition === 'PROFILE',
    )?.profileCode ?? '';
  const selectedProfileFor = (tier: InstitutionKycTier, edited: string) =>
    (edited || existingProfileFor(tier)).trim().toUpperCase();
  const selectedProfileByTier: Record<InstitutionKycTier, string> = {
    LEVEL_1: selectedProfileFor('LEVEL_1', level1Profile),
    LEVEL_2: selectedProfileFor('LEVEL_2', level2Profile),
    LEVEL_3: selectedProfileFor('LEVEL_3', level3Profile),
  };
  const eligibleProfiles = limitProfilesState.data ?? [];
  const eligibleProfileCodes = new Set(eligibleProfiles.map((profile) => profile.code));
  const allSelectedProfilesEligible = TIER_ORDER.every((tier) =>
    eligibleProfileCodes.has(selectedProfileByTier[tier]),
  );
  const profileForTier = (tier: InstitutionKycTier) =>
    eligibleProfiles.find((profile) => profile.code === selectedProfileByTier[tier]);
  const policyCanBeProposed =
    canPropose &&
    canView &&
    policyState.data !== undefined &&
    policyState.data !== null &&
    !policyState.loading &&
    !policyState.error;

  const submitProposal = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !policyCanBeProposed ||
      busy ||
      limitProfilesState.loading ||
      Boolean(limitProfilesState.error) ||
      !allSelectedProfilesEligible
    )
      return;
    setBusy(true);
    setErr(null);
    setMessage(null);
    try {
      const selectedProduct = product.trim().toUpperCase();
      const selectedCurrency = currency.trim().toUpperCase();
      const selectedProfiles = selectedProfileByTier;
      const selectedKey = `${selectedProduct}|${selectedCurrency}|<NULL>`;
      const mappings = [
        ...currentMappings
          .filter(
            (mapping) =>
              `${mapping.product}|${mapping.currency}|${mapping.serviceClass ?? '<NULL>'}` !==
              selectedKey,
          )
          // profileDigest is an output of the approved-policy API. Proposal input deliberately
          // omits it so the service can recompute and bind every retained mapping at this interval.
          .map((mapping) => ({
            product: mapping.product,
            currency: mapping.currency,
            serviceClass: mapping.serviceClass,
            tier: mapping.tier,
            disposition: mapping.disposition,
            profileCode: mapping.profileCode,
          })),
        ...TIER_ORDER.map((tier) => ({
          product: selectedProduct,
          currency: selectedCurrency,
          serviceClass: null,
          tier,
          disposition: 'PROFILE' as const,
          profileCode: selectedProfiles[tier],
        })),
      ];
      await ApiClient.post(`${basePath}/proposals`, {
        requestId: newPolicyRequestId(),
        expectedVersion: currentVersion,
        reason: reason.trim(),
        definition: {
          schemaVersion: 1,
          enabled: policyForEditing?.definition.enabled ?? true,
          effectiveFrom: effectiveFrom.trim(),
          effectiveUntil: effectiveUntil.trim() || null,
          mappings,
        },
      });
      setMessage(
        'Policy proposal submitted. A different Finance Controller must approve it; approval does not override its effective dates or the separate runtime-enforcement setting.',
      );
      setReason('');
      policyState.reload();
      proposalsState.reload();
    } catch (error) {
      setErr(describeError(error, 'Could not submit KYC tier-limit policy proposal.'));
    } finally {
      setBusy(false);
    }
  };

  const decideProposal = async (proposalId: string, action: 'approve' | 'reject') => {
    if (!canDecide || busy) return;
    setBusy(true);
    setErr(null);
    setMessage(null);
    try {
      await ApiClient.post(`${basePath}/proposals/${encodeURIComponent(proposalId)}/${action}`, {});
      setMessage(
        action === 'approve'
          ? `Proposal ${proposalId} approved. Its limits apply only within the approved effective interval and when runtime enforcement is enabled.`
          : `Proposal ${proposalId} rejected.`,
      );
      policyState.reload();
      proposalsState.reload();
    } catch (error) {
      setErr(describeError(error, `Could not ${action} proposal.`));
    } finally {
      setBusy(false);
    }
  };

  const renderProfileOptions = () =>
    eligibleProfiles.map((profile) => (
      <option key={profile.code} value={profile.code}>
        {profile.code} — {profile.name}
      </option>
    ));
  const renderSelectedProfileRules = (tier: InstitutionKycTier) => {
    const profile = profileForTier(tier);
    if (!profile) return null;
    return (
      <ul aria-label={`${tier} selected profile rules`}>
        {profile.rules.map((rule) => (
          <li
            key={`${rule.product}|${rule.direction ?? 'ANY'}|${rule.dimension}|${rule.effectiveFrom}`}
          >
            {profileRuleLabel(rule)}
          </li>
        ))}
      </ul>
    );
  };

  return (
    <div className="mn-inst__stack">
      <section className="mn-inst__card" aria-label="Institutional KYC tier-limit policy">
        <h3 className="mn-inst__card-title">Institutional KYC tier-limit policy</h3>
        <p className="mn-inst__hint">
          Maps verified customer KYC tiers (<code>LEVEL_1</code>, <code>LEVEL_2</code>,{' '}
          <code>LEVEL_3</code>) to institution-specific limit profiles. When active, these rules are
          checked alongside rules from the existing resolved limit profile; this mapping does not
          itself enable runtime enforcement.
        </p>
        <p data-testid="institution-kyc-limit-lifecycle">
          <strong>Institution policy lifecycle:</strong> {institutionPolicyRuntimeStatus}.
          {pendingProposalExists && currentVersion > 0
            ? ' A new proposal is pending separately from the latest approved version.'
            : ''}
        </p>
        {err && (
          <Alert tone="danger" title="Policy operation failed">
            {err}
          </Alert>
        )}
        {message && (
          <Alert tone="success" title="Policy updated">
            {message}
          </Alert>
        )}
        {policyState.loading && <LoadingState label="Loading approved policy versions…" rows={2} />}
        {policyState.error && (
          <Alert tone="danger" title="Policy state unavailable">
            {policyState.error}
          </Alert>
        )}
        {policyData && !policyState.loading && !policyState.error && (
          <>
            <p>
              <strong>Latest approved version:</strong>{' '}
              {currentVersion > 0 ? `v${currentVersion}` : 'None'} ·{' '}
              <strong>Runtime enforcement:</strong>{' '}
              {policyData.enforcementActivationEnabled
                ? 'Enabled by deployment configuration'
                : 'Inactive by deployment configuration'}
            </p>
            {effectivePolicy ? (
              <>
                <p>
                  <strong>Effective dated version:</strong> v{effectivePolicy.version} ·{' '}
                  {effectivePolicy.definition.enabled ? 'policy enabled' : 'policy disabled'} ·{' '}
                  {effectivePolicy.definition.effectiveFrom}
                  {effectivePolicy.definition.effectiveUntil
                    ? ` until ${effectivePolicy.definition.effectiveUntil}`
                    : ' with no scheduled end'}
                  .
                </p>
                <p className="mn-inst__hint">
                  An approved version is usable only during its effective interval. A mapping does
                  not switch runtime enforcement on; that remains a separate deployment setting.
                </p>
                {effectivePolicy.definition.mappings.length > 0 && (
                  <ul aria-label="Effective tier profile mappings">
                    {effectivePolicy.definition.mappings.map((mapping) => (
                      <li
                        key={`${mapping.product}|${mapping.currency}|${mapping.serviceClass ?? '<NULL>'}|${mapping.tier}`}
                      >
                        {mapping.product} · {mapping.currency} ·{' '}
                        {mapping.serviceClass ?? 'all service classes'} · {mapping.tier}:{' '}
                        {mapping.disposition === 'PROFILE'
                          ? mapping.profileCode
                          : 'explicitly not applicable'}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <p className="mn-inst__hint">
                {currentVersion === 0
                  ? 'No approved policy version exists yet. Proposals remain subject to a separate checker approval.'
                  : 'No approved version is effective now. Check the latest version’s effective dates before relying on a tier mapping.'}
              </p>
            )}
          </>
        )}
      </section>

      <section className="mn-inst__card" aria-label="Proposed Nigeria mobile-money defaults">
        <h3 className="mn-inst__card-title">Proposed Nigeria mobile-money defaults</h3>
        <p className="mn-inst__hint">
          This is a read-only, unassignable reference template—not an institution proposal, an
          approved policy, or an active runtime mapping. Approval and activation remain separate.
        </p>
        {proposedDefaultsState.loading && (
          <LoadingState label="Loading proposed reference defaults…" rows={2} />
        )}
        {proposedDefaultsState.error && (
          <Alert tone="danger" title="Proposed defaults unavailable">
            {proposedDefaultsState.error}
          </Alert>
        )}
        {proposedDefaultsState.data &&
          !proposedDefaultsState.loading &&
          !proposedDefaultsState.error &&
          !proposedDefaultsState.data.template && (
            <p data-testid="proposed-mobile-money-template-status" className="mn-inst__hint">
              Template state: {proposedDefaultsState.data.deploymentState}. No proposed monetary
              values are seeded in this environment.
            </p>
          )}
        {proposedDefaultsState.data?.template && !proposedDefaultsState.loading && (
          <>
            <p data-testid="proposed-mobile-money-template-status">
              <strong>
                Template state: PROPOSED · v{proposedDefaultsState.data.template.version}.
              </strong>{' '}
              It is seeded in this deployment, has no maker/checker approval, creates no limit
              assignment, and cannot govern a transaction.
            </p>
            <p className="mn-inst__hint">
              {proposedDefaultsState.data.template.definition.scope.statement} The figures are
              historical source-backed references, not confirmation that today’s licensed product
              must use them.
            </p>
            <table className="mn-inst__table" aria-label="Proposed mobile-money tier amounts">
              <thead>
                <tr>
                  <th scope="col">Tier</th>
                  <th scope="col">Daily cumulative outflow</th>
                  <th scope="col">Cumulative wallet balance</th>
                  <th scope="col">Template status</th>
                </tr>
              </thead>
              <tbody>
                {proposedDefaultsState.data.template.definition.tiers.map((tier) => (
                  <tr key={tier.tier}>
                    <td>{tier.label}</td>
                    <td>{formatNairaMinorUnits(tier.dailyCumulativeOutflowMinor, false)}</td>
                    <td>
                      {formatNairaMinorUnits(tier.cumulativeBalanceMinor, tier.balanceUnlimited)}
                    </td>
                    <td>PROPOSED · NOT ACTIVE</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              <strong>Daily-outflow route candidates — policy decision required:</strong> the
              current catalogue reserves limits by product. These separate route candidates do not
              aggregate into one wallet-wide daily counter.
            </p>
            <ul aria-label="Proposed outflow route candidates">
              {proposedDefaultsState.data.template.definition.customerWalletDebitRoutes.map(
                (route) => (
                  <li key={route.product}>
                    <strong>{route.product}</strong>
                    {route.aliases?.length ? ` (legacy aliases: ${route.aliases.join(', ')})` : ''}
                    {' — '}
                    {route.movement} {route.proposedTreatment} {route.decisionRequired}{' '}
                    <span className="mn-inst__hint">
                      Code: {route.codeEvidence.join(', ')}. Tests: {route.testEvidence.join(', ')}.
                    </span>
                  </li>
                ),
              )}
            </ul>
            <details>
              <summary>Balance-ceiling candidates, source links, and open decisions</summary>
              <ul aria-label="Proposed balance-ceiling route candidates">
                {proposedDefaultsState.data.template.definition.customerWalletCreditRoutes.map(
                  (route) => (
                    <li key={route.product}>
                      <strong>{route.product}</strong> — {route.movement} {route.policyTreatment}{' '}
                      <span className="mn-inst__hint">Code: {route.codeEvidence.join(', ')}.</span>
                    </li>
                  ),
                )}
              </ul>
              <p>
                <a
                  href={proposedDefaultsState.data.template.definition.source.circular.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  CBN {proposedDefaultsState.data.template.definition.source.circular.reference}{' '}
                  circular
                </a>
                {' · '}
                <a
                  href={
                    proposedDefaultsState.data.template.definition.source.reaffirmingGuidelines.url
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  CBN July 2021 mobile-money guidelines, section 16
                </a>
                {' · '}
                <a
                  href={proposedDefaultsState.data.template.definition.source.listingUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  CBN circulars index
                </a>
              </p>
              <ul aria-label="Open mobile-money policy decisions">
                {proposedDefaultsState.data.template.definition.openDecisions.map((decision) => (
                  <li key={decision}>{decision}</li>
                ))}
              </ul>
            </details>
          </>
        )}
      </section>

      {proposedDefaultsState.data?.template && !proposedDefaultsState.loading ? (
        <Alert tone="warning" title="Reference values cannot be submitted directly">
          This policy form maps existing profiles; it does not convert reference amounts into
          profiles. The populated selectors show only active, configured profiles with active rules
          for the selected product, currency, and effective date. Review each profile's rule values
          before submitting; the proposal binds to the profile digest. The reference template itself
          creates no profiles, assignments, or policy, and staff cannot create a profile from this
          form.
        </Alert>
      ) : null}

      <section className="mn-inst__card" aria-label="Propose KYC tier-limit policy">
        <h3 className="mn-inst__card-title">Propose tier-limit mapping</h3>
        {limitProfilesState.loading && (
          <LoadingState label="Loading active configured limit profiles…" rows={2} />
        )}
        {limitProfilesState.error && (
          <Alert tone="danger" title="Limit profiles unavailable">
            {limitProfilesState.error}
          </Alert>
        )}
        {!limitProfilesState.loading &&
          !limitProfilesState.error &&
          eligibleProfiles.length === 0 && (
            <p role="status">
              No active configured profiles have effective rules for {product.trim().toUpperCase()}/
              {currency.trim().toUpperCase()} at {effectiveFrom}. The proposal remains blocked until
              deployment setup supplies eligible profiles.
            </p>
          )}
        {!limitProfilesState.loading &&
          !limitProfilesState.error &&
          eligibleProfiles.length > 0 && (
            <p data-testid="eligible-tier-limit-profiles">
              {eligibleProfiles.length} active configured profiles with matching effective rules are
              available from the deployment catalogue. Select existing profiles; no profile codes
              are manually entered here.
            </p>
          )}
        <form onSubmit={submitProposal} className="mn-inst__form">
          <Field label="Product code" htmlFor="kyc-limit-product">
            <input
              id="kyc-limit-product"
              aria-label="Tier policy product code"
              value={product}
              onChange={(e) => {
                setProduct(e.target.value);
                setLevel1Profile('');
                setLevel2Profile('');
                setLevel3Profile('');
              }}
              disabled={!policyCanBeProposed || busy}
              required
            />
          </Field>
          <Field label="Currency" htmlFor="kyc-limit-currency">
            <input
              id="kyc-limit-currency"
              aria-label="Tier policy currency"
              value={currency}
              onChange={(e) => {
                setCurrency(e.target.value);
                setLevel1Profile('');
                setLevel2Profile('');
                setLevel3Profile('');
              }}
              disabled={!policyCanBeProposed || busy}
              required
            />
          </Field>
          <Field label="LEVEL_1 limit profile" htmlFor="kyc-limit-l1">
            <select
              id="kyc-limit-l1"
              aria-label="LEVEL_1 limit profile code"
              value={selectedProfileByTier.LEVEL_1}
              onChange={(e) => setLevel1Profile(e.target.value)}
              disabled={
                !policyCanBeProposed ||
                busy ||
                limitProfilesState.loading ||
                eligibleProfiles.length === 0
              }
              required
            >
              <option value="">Select an active configured profile</option>
              {renderProfileOptions()}
            </select>
            {renderSelectedProfileRules('LEVEL_1')}
          </Field>
          <Field label="LEVEL_2 limit profile" htmlFor="kyc-limit-l2">
            <select
              id="kyc-limit-l2"
              aria-label="LEVEL_2 limit profile code"
              value={selectedProfileByTier.LEVEL_2}
              onChange={(e) => setLevel2Profile(e.target.value)}
              disabled={
                !policyCanBeProposed ||
                busy ||
                limitProfilesState.loading ||
                eligibleProfiles.length === 0
              }
              required
            >
              <option value="">Select an active configured profile</option>
              {renderProfileOptions()}
            </select>
            {renderSelectedProfileRules('LEVEL_2')}
          </Field>
          <Field label="LEVEL_3 limit profile" htmlFor="kyc-limit-l3">
            <select
              id="kyc-limit-l3"
              aria-label="LEVEL_3 limit profile code"
              value={selectedProfileByTier.LEVEL_3}
              onChange={(e) => setLevel3Profile(e.target.value)}
              disabled={
                !policyCanBeProposed ||
                busy ||
                limitProfilesState.loading ||
                eligibleProfiles.length === 0
              }
              required
            >
              <option value="">Select an active configured profile</option>
              {renderProfileOptions()}
            </select>
            {renderSelectedProfileRules('LEVEL_3')}
          </Field>
          <Field label="Effective from (canonical ISO-8601)" htmlFor="kyc-limit-effective">
            <input
              id="kyc-limit-effective"
              aria-label="Tier policy effective from"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
              disabled={!policyCanBeProposed || busy}
              required
            />
          </Field>
          <Field label="Effective until (optional ISO-8601)" htmlFor="kyc-limit-effective-until">
            <input
              id="kyc-limit-effective-until"
              aria-label="Tier policy effective until"
              value={effectiveUntil}
              onChange={(e) => setEffectiveUntil(e.target.value)}
              disabled={!policyCanBeProposed || busy}
            />
          </Field>
          <Field label="Reason" htmlFor="kyc-limit-reason">
            <input
              id="kyc-limit-reason"
              aria-label="Tier policy reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={!policyCanBeProposed || busy}
              required
            />
          </Field>
          <Button
            type="submit"
            variant="primary"
            disabled={
              !policyCanBeProposed ||
              busy ||
              limitProfilesState.loading ||
              Boolean(limitProfilesState.error) ||
              !reason.trim() ||
              !allSelectedProfilesEligible
            }
          >
            {busy ? 'Submitting…' : 'Propose tier-limit policy'}
          </Button>
        </form>
      </section>

      <section className="mn-inst__card" aria-label="KYC tier-limit proposals">
        <h3 className="mn-inst__card-title">Policy proposals</h3>
        {proposalsState.loading && <LoadingState label="Loading policy proposals…" rows={2} />}
        {proposalsState.error && (
          <Alert tone="danger" title="Policy proposals unavailable">
            {proposalsState.error}
          </Alert>
        )}
        {!proposalsState.loading &&
          !proposalsState.error &&
          (proposalsState.data ?? []).length === 0 && (
            <EmptyState
              title="No policy proposals"
              description="The proposals read completed successfully. No KYC tier-limit policy proposals."
            />
          )}
        {!proposalsState.loading &&
          !proposalsState.error &&
          (proposalsState.data ?? []).length > 0 && (
            <ul>
              {(proposalsState.data ?? []).map((p) => {
                const isSelf = p.maker_id === principal?.principalId;
                const expiresAt = Date.parse(p.expires_at);
                const isLive =
                  p.state === 'REQUESTED' && Number.isFinite(expiresAt) && expiresAt > Date.now();
                return (
                  <li key={p.id} data-testid={`kyc-policy-proposal-${p.id}`}>
                    <strong>
                      Proposed v{p.expected_version + 1} · {p.state}
                    </strong>{' '}
                    — {p.reason} (prepared by <code>{p.maker_id}</code>; checker:{' '}
                    <code>{p.checker_id ?? 'not decided'}</code>; expires {p.expires_at}).{' '}
                    <p>
                      Policy {p.definition.enabled ? 'enabled' : 'disabled'} · effective from{' '}
                      {p.definition.effectiveFrom} · effective until{' '}
                      {p.definition.effectiveUntil ?? 'no scheduled end'}.
                      {p.decided_at ? ` Decision recorded ${p.decided_at}.` : ''}
                    </p>
                    <ul aria-label={`Proposal ${p.id} tier mappings`}>
                      {p.definition.mappings.map((mapping) => {
                        const profile = eligibleProfiles.find(
                          (candidate) => candidate.code === mapping.profileCode,
                        );
                        return (
                          <li
                            key={`${mapping.product}|${mapping.currency}|${mapping.serviceClass ?? '<NULL>'}|${mapping.tier}`}
                          >
                            {mapping.product} · {mapping.currency} · {mapping.tier}:{' '}
                            {mapping.disposition === 'PROFILE' ? (
                              <>
                                <code>{mapping.profileCode}</code>
                                {profile ? ` — ${profile.name}` : ''}
                                {profile && (
                                  <ul>
                                    {profile.rules.map((rule) => (
                                      <li
                                        key={`${rule.product}|${rule.direction ?? 'ANY'}|${rule.dimension}|${rule.effectiveFrom}`}
                                      >
                                        {profileRuleLabel(rule)}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </>
                            ) : (
                              'explicitly not applicable'
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    {p.state === 'REQUESTED' && !isLive && (
                      <span>
                        Decision unavailable: proposal is expired or has an invalid expiry.
                      </span>
                    )}
                    {isLive && canDecide && (
                      <>
                        <Button
                          size="sm"
                          disabled={busy || isSelf}
                          onClick={() => void decideProposal(p.id, 'approve')}
                        >
                          Approve proposal
                        </Button>{' '}
                        <Button
                          size="sm"
                          disabled={busy || isSelf}
                          onClick={() => void decideProposal(p.id, 'reject')}
                        >
                          Reject proposal
                        </Button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
      </section>
    </div>
  );
};
