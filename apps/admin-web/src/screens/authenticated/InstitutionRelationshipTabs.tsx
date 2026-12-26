import { CustomerByPhone } from '../../components/CustomerByPhone';
import { PersonName } from '../../components/PersonName';
import { ApprovedRequestPicker } from '../../components/ApprovedRequestPicker';
import { RecordPicker } from '../../components/RecordPicker';
import { formatFinancialAmount } from '../../utils/financial-display';
import { newSixDigitNumber, shortReference } from '../../utils/short-reference';
import { plainWords } from '../../utils/plain-words';
import { RecordNumber } from '../../components/RecordNumber';
import React, { useEffect, useState } from 'react';

import { Alert, Button, Field, ScrollRegion, StatusBadge } from '../../design-system/primitives';
import { useAuthStore } from '../../store/auth-store';
import { Arena4OperationsApi } from '../../services/arena4-operations-api';
import {
  InstitutionAdminApi,
  type AffiliationChangeKind,
  type AffiliationEvidenceType,
  type AgentDirectoryRow,
  type AttributionEvidenceType,
  type AttributionRecord,
  type CustomerEnrolment,
  type EnrolmentStatus,
  type FinancialEligibility,
  type InstitutionAffiliation,
  type InstitutionLedgerAccount,
  type InstitutionSummary,
  type LedgerPurpose,
  type UnattributedAccount,
  type WorkforceAssignment,
} from '../../services/institution-admin-api';
import {
  AFFILIATION_TONES,
  ELIGIBILITY_TONES,
  ENROLMENT_TONES,
  INSTITUTION_FUNCTIONS,
  RELATIONSHIP_LABELS,
  describeError,
  formatTimestamp,
  hasAnyScope,
  shortId,
} from './institution-console-support';
import {
  approvedEnrolmentBlocker,
  approvedEnrolmentChange,
  enrolmentConsoleEntitlements,
  type ApprovedEnrolmentChange,
} from './institution-enrolment-console';
import type { ApprovalRecord } from '../../utils/approval-evaluation';
import { useConsoleData } from './institution-console-hooks';
import { EmptyState, LoadingState } from '../../design-system/workflow-states';

/**
 * ARENA 4 — institutional relationship tabs.
 *
 * Each tab has one subject: agent affiliations, workforce institution scope, customer enrolments,
 * or financial account attribution. All four keep the same governed shape (request → independent
 * approval → execution) and the same honesty rules:
 *   - an aggregator relationship is never presented as an institutional affiliation;
 *   - an enrolment is never presented as financial eligibility;
 *   - a wallet with posted ledger history cannot be re-attributed, and that is explained here
 *     rather than worked around.
 */

const CHANGE_KINDS: AffiliationChangeKind[] = [
  'ASSIGN',
  'TRANSFER',
  'SUSPEND',
  'REACTIVATE',
  'TERMINATE',
];

const AFFILIATION_EVIDENCE: AffiliationEvidenceType[] = [
  'INSTITUTION_APPROVAL_LETTER',
  'REGULATOR_RECORD',
  'OPERATIONAL_DIRECTIVE',
  'CONTRACT_REFERENCE',
  'AGGREGATOR_RELATIONSHIP',
];

const ATTRIBUTION_EVIDENCE: AttributionEvidenceType[] = [
  'INSTITUTION_AGREEMENT',
  'CUSTOMER_MANDATE',
  'REGULATOR_RECORD',
  'OPERATIONAL_DIRECTIVE',
  'SETTLEMENT_INSTRUCTION',
];

/** What each change does, said the way staff say it. */
const CHANGE_WORDS: Record<AffiliationChangeKind, string> = {
  ASSIGN: 'Link to this institution',
  TRANSFER: 'Move here from another institution',
  SUSPEND: 'Pause the link',
  REACTIVATE: 'Start the link again',
  TERMINATE: 'Unlink',
};

const paperWords = (type: string | null | undefined): string =>
  type === 'AGGREGATOR_RELATIONSHIP' ? 'Works under a group head' : plainWords(type ?? '');

/** The saved request, word for word, as the approver saw it. */
function approvedDetails(request?: ApprovalRecord): Record<string, string> {
  const details = request?.policy?.requestDetails;
  if (!details || typeof details !== 'object') return {};
  return Object.fromEntries(
    Object.entries(details as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

const NO_APPROVED_ATTRIBUTION = {
  approvalId: '',
  walletId: '',
  who: '',
  evidenceType: 'INSTITUTION_AGREEMENT' as AttributionEvidenceType,
  evidenceReference: '',
  reason: '',
};

/** Shows what was approved. Nothing here can be typed over. */
const ApprovedSummary: React.FC<{ rows: Array<[string, string | undefined]> }> = ({ rows }) => (
  <dl className="mn-inst__record">
    {rows.map(([label, value]) => (
      <div key={label}>
        <dt>{label}</dt>
        <dd>{value || '—'}</dd>
      </div>
    ))}
  </dl>
);

// ------------------------------------------------------------------------------ affiliations

export const InstitutionAgentsTab: React.FC<{ institution: InstitutionSummary }> = ({
  institution,
}) => {
  const { principal } = useAuthStore();
  const scopes = principal?.scopes ?? [];
  const canPrepare =
    hasAnyScope(scopes, INSTITUTION_FUNCTIONS.affiliationPrepare) && !principal?.readOnlyPrincipal;
  const canExecute =
    hasAnyScope(scopes, INSTITUTION_FUNCTIONS.affiliationApprove) && !principal?.readOnlyPrincipal;
  const canReadDirectory = hasAnyScope(scopes, INSTITUTION_FUNCTIONS.attributionView);

  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<'AFFILIATED' | 'UNAFFILIATED'>('AFFILIATED');
  const [historyAgent, setHistoryAgent] = useState<string | null>(null);

  const [requestForm, setRequestForm] = useState({
    agentId: '',
    changeKind: 'ASSIGN' as AffiliationChangeKind,
    evidenceType: 'INSTITUTION_APPROVAL_LETTER' as AffiliationEvidenceType,
    evidenceReference: '',
    reason: '',
  });
  const [executeForm, setExecuteForm] = useState({
    agentId: '',
    agentName: '',
    changeKind: 'ASSIGN' as AffiliationChangeKind,
    evidenceType: 'INSTITUTION_APPROVAL_LETTER' as AffiliationEvidenceType,
    evidenceReference: '',
    reason: '',
    approvalId: '',
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const affiliations = useConsoleData<InstitutionAffiliation[]>(
    () => InstitutionAdminApi.listInstitutionAffiliations(institution.id),
    [institution.id],
    'Agents could not be loaded.',
  );

  const directory = useConsoleData<AgentDirectoryRow[]>(
    () =>
      canReadDirectory
        ? InstitutionAdminApi.agentDirectory(
            mode === 'AFFILIATED'
              ? { institutionId: institution.id, limit: 200 }
              : { affiliation: 'UNAFFILIATED', limit: 200 },
          )
        : Promise.resolve([]),
    [institution.id, mode, canReadDirectory],
    'The list of agents could not be loaded.',
  );

  const history = useConsoleData<InstitutionAffiliation[]>(
    () =>
      historyAgent
        ? InstitutionAdminApi.agentAffiliationHistory(historyAgent)
        : Promise.resolve([]),
    [historyAgent],
    'The history could not be loaded.',
  );

  const reloadAll = () => {
    affiliations.reload();
    directory.reload();
    if (historyAgent) history.reload();
  };

  const submitRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canPrepare || busy) return;
    setError(null);
    setNotice(null);
    if (!requestForm.agentId.trim() || !requestForm.evidenceReference.trim()) {
      setError('Choose the agent and write down the paper you checked.');
      return;
    }
    if (requestForm.reason.trim().length < 10) {
      setError('Write a reason of at least 10 letters.');
      return;
    }
    setBusy(true);
    try {
      await InstitutionAdminApi.requestAffiliation(requestForm.agentId.trim(), {
        institutionId: institution.id,
        changeKind: requestForm.changeKind,
        evidenceType: requestForm.evidenceType,
        evidenceReference: requestForm.evidenceReference.trim(),
        reason: requestForm.reason.trim(),
      });
      setNotice(`Sent. Someone else now has to approve it.`);
      affiliations.reload();
    } catch (caught) {
      setError(describeError(caught, 'The request was refused.'));
    } finally {
      setBusy(false);
    }
  };

  const submitExecute = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canExecute || busy) return;
    setError(null);
    setNotice(null);
    if (!executeForm.agentId.trim() || !executeForm.approvalId.trim()) {
      setError('Choose the approved request.');
      return;
    }
    if (
      !window.confirm(
        `${CHANGE_WORDS[executeForm.changeKind]}: ${
          executeForm.agentName || `agent ${shortId(executeForm.agentId)}`
        }? It takes effect straight away.`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      await InstitutionAdminApi.executeAffiliation(executeForm.agentId.trim(), {
        institutionId: institution.id,
        changeKind: executeForm.changeKind,
        evidenceType: executeForm.evidenceType,
        evidenceReference: executeForm.evidenceReference.trim(),
        reason: executeForm.reason.trim(),
        approvalId: executeForm.approvalId.trim(),
      });
      setNotice('The change is in use now.');
      setExecuteForm({
        agentId: '',
        agentName: '',
        changeKind: 'ASSIGN',
        evidenceType: 'INSTITUTION_APPROVAL_LETTER',
        evidenceReference: '',
        reason: '',
        approvalId: '',
      });
      reloadAll();
    } catch (caught) {
      setError(describeError(caught, 'The change was refused.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mn-inst__stack">
      <Alert tone="info" title="How agents are linked">
        Linking an agent here lets this institution see and manage that agent. A group head is
        different: they only look after agents under them. An agent can have neither.
      </Alert>

      <section className="mn-inst__panel" aria-labelledby="mn-inst-affiliations">
        <div className="mn-inst__list-head">
          <h2 id="mn-inst-affiliations" className="mn-inst__panel-title">
            Agents linked to this institution
          </h2>
          <Button
            variant="quiet"
            size="sm"
            onClick={affiliations.reload}
            disabled={affiliations.loading}
          >
            Refresh
          </Button>
        </div>
        {affiliations.error ? (
          <Alert tone="danger" title="Agents could not be loaded">
            {affiliations.error}
          </Alert>
        ) : affiliations.loading && !affiliations.data ? (
          <LoadingState label="Loading agents…" rows={3} />
        ) : (affiliations.data ?? []).length === 0 ? (
          <EmptyState title="No agents yet" description="No agent is linked to this institution." />
        ) : (
          <ScrollRegion
            label="Agents at this institution"
            hint="Scroll sideways to see everything."
          >
            <table className="mn-inst__table">
              <thead>
                <tr>
                  <th scope="col">Agent</th>
                  <th scope="col">Status</th>
                  <th scope="col">Last change</th>
                  <th scope="col">Paper checked</th>
                  <th scope="col">Since</th>
                  <th scope="col">
                    <span className="mn-inst__sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(affiliations.data ?? []).map((row) => (
                  <tr key={row.affiliationId}>
                    <td>
                      <strong>{row.agentName || 'No name'}</strong>
                      <span className="mn-inst__secondary">
                        {row.agentReference || shortId(row.agentId)}
                      </span>
                    </td>
                    <td>
                      <StatusBadge tone={AFFILIATION_TONES[row.status]}>
                        {plainWords(row.status)}
                      </StatusBadge>
                    </td>
                    <td>{CHANGE_WORDS[row.changeKind] ?? '—'}</td>
                    <td>
                      <span className="mn-inst__secondary">
                        {paperWords(row.evidenceType) || '—'}
                      </span>
                      <span className="mn-inst__secondary">{row.evidenceReference}</span>
                    </td>
                    <td className="mn-inst__mono">
                      {formatTimestamp(row.effectiveFrom)}
                      {row.effectiveTo ? ` → ${formatTimestamp(row.effectiveTo)}` : ''}
                    </td>
                    <td>
                      <Button
                        size="sm"
                        variant="quiet"
                        onClick={() => setHistoryAgent(row.agentId)}
                      >
                        History
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </section>

      {historyAgent ? (
        <section className="mn-inst__panel" aria-labelledby="mn-inst-affiliation-history">
          <div className="mn-inst__list-head">
            <h2 id="mn-inst-affiliation-history" className="mn-inst__panel-title">
              History · {shortId(historyAgent)}
            </h2>
            <Button variant="quiet" size="sm" onClick={() => setHistoryAgent(null)}>
              Close
            </Button>
          </div>
          {history.error ? (
            <p className="mn-inst__hint">{history.error}</p>
          ) : history.loading && !history.data ? (
            <LoadingState label="Loading history…" rows={3} />
          ) : (history.data ?? []).length === 0 ? (
            <EmptyState
              title="No history"
              description="This agent has never been linked to an institution."
            />
          ) : (
            <ul className="mn-inst__timeline">
              {(history.data ?? []).map((row) => (
                <li key={`${row.affiliationId}-${row.executedAt}`}>
                  <span className="mn-inst__mono">{formatTimestamp(row.executedAt)}</span>{' '}
                  <strong>{CHANGE_WORDS[row.changeKind] ?? plainWords(row.changeKind)}</strong> →{' '}
                  {plainWords(row.status)} · institution{' '}
                  <span className="mn-inst__mono">{shortId(row.institutionId)}</span> · paper{' '}
                  {paperWords(row.evidenceType)} {row.evidenceReference}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <section className="mn-inst__panel" aria-labelledby="mn-inst-directory">
        <div className="mn-inst__list-head">
          <h2 id="mn-inst-directory" className="mn-inst__panel-title">
            All agents
          </h2>
          <div className="mn-inst__filters">
            <Field label="Show" htmlFor="inst-directory-mode" layout="inline">
              <select
                id="inst-directory-mode"
                className="mn-input"
                value={mode}
                onChange={(event) => setMode(event.target.value as 'AFFILIATED' | 'UNAFFILIATED')}
              >
                <option value="AFFILIATED">Linked here</option>
                <option value="UNAFFILIATED">Not linked to any institution</option>
              </select>
            </Field>
            <Field label="Name or agent number" htmlFor="inst-directory-search" layout="inline">
              <input
                id="inst-directory-search"
                className="mn-input"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </Field>
            <Button
              variant="quiet"
              size="sm"
              onClick={directory.reload}
              disabled={directory.loading}
            >
              Refresh
            </Button>
          </div>
        </div>
        {!canReadDirectory ? (
          <p className="mn-inst__hint">
            Your role cannot see every agent. You can still find one by name or phone number below.
          </p>
        ) : directory.error ? (
          <Alert tone="danger" title="List not available">
            {directory.error}
          </Alert>
        ) : directory.loading && !directory.data ? (
          <LoadingState label="Loading…" rows={3} />
        ) : (
          <ScrollRegion label="All agents" hint="Scroll sideways to see everything.">
            <table className="mn-inst__table">
              <thead>
                <tr>
                  <th scope="col">Agent</th>
                  <th scope="col">Agent status</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Institution</th>
                  <th scope="col">Group head</th>
                  <th scope="col">
                    <span className="mn-inst__sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(directory.data ?? [])
                  .filter((row) =>
                    search.trim()
                      ? `${row.agentReference} ${row.agentName ?? ''}`
                          .toLowerCase()
                          .includes(search.trim().toLowerCase())
                      : true,
                  )
                  .map((row) => (
                    <tr key={row.agentId}>
                      <td>
                        <strong>{row.agentName || 'No name'}</strong>
                        <span className="mn-inst__secondary">{row.agentReference}</span>
                      </td>
                      <td>{plainWords(row.agentStatus)}</td>
                      <td>
                        <StatusBadge
                          tone={
                            row.relationship === 'INSTITUTION_AFFILIATED'
                              ? 'success'
                              : row.relationship === 'AGGREGATOR_LINKED'
                                ? 'info'
                                : 'neutral'
                          }
                        >
                          {RELATIONSHIP_LABELS[row.relationship] ?? row.relationship}
                        </StatusBadge>
                      </td>
                      <td>
                        {row.affiliationStatus ? (
                          <>
                            <StatusBadge tone={AFFILIATION_TONES[row.affiliationStatus]}>
                              {plainWords(row.affiliationStatus)}
                            </StatusBadge>
                            <span className="mn-inst__secondary">
                              since {formatTimestamp(row.affiliationEffectiveFrom)}
                            </span>
                          </>
                        ) : (
                          <span className="mn-inst__secondary">Not linked now</span>
                        )}
                      </td>
                      <td>{row.aggregatorReference || '—'}</td>
                      <td>
                        {canPrepare ? (
                          <Button
                            size="sm"
                            variant="quiet"
                            onClick={() => {
                              setRequestForm((current) => ({ ...current, agentId: row.agentId }));
                              document
                                .getElementById('mn-inst-affiliate-request')
                                ?.scrollIntoView({ block: 'start' });
                            }}
                          >
                            Use this agent
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </section>

      {canPrepare ? (
        <section className="mn-inst__panel" aria-labelledby="mn-inst-affiliate-request">
          <h2 id="mn-inst-affiliate-request" className="mn-inst__panel-title">
            Link or unlink an agent
          </h2>
          <p className="mn-inst__panel-note">
            The document number is what the approver checks. Another person must approve before
            anything changes.
          </p>
          <form className="mn-inst__grid" onSubmit={submitRequest}>
            <RecordPicker
              kind="agent"
              label="Agent"
              id="inst-affiliate-agent"
              value={requestForm.agentId}
              onChange={(id) => setRequestForm({ ...requestForm, agentId: id })}
              required
            />
            <Field label="What should happen" htmlFor="inst-affiliate-kind">
              <select
                id="inst-affiliate-kind"
                className="mn-input"
                value={requestForm.changeKind}
                onChange={(event) =>
                  setRequestForm({
                    ...requestForm,
                    changeKind: event.target.value as AffiliationChangeKind,
                  })
                }
              >
                {CHANGE_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {CHANGE_WORDS[kind]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Which paper you checked" htmlFor="inst-affiliate-evidence-type">
              <select
                id="inst-affiliate-evidence-type"
                className="mn-input"
                value={requestForm.evidenceType}
                onChange={(event) =>
                  setRequestForm({
                    ...requestForm,
                    evidenceType: event.target.value as AffiliationEvidenceType,
                  })
                }
              >
                {AFFILIATION_EVIDENCE.map((type) => (
                  <option key={type} value={type}>
                    {paperWords(type)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Document number" htmlFor="inst-affiliate-evidence-ref">
              <input
                id="inst-affiliate-evidence-ref"
                className="mn-input"
                value={requestForm.evidenceReference}
                maxLength={160}
                onChange={(event) =>
                  setRequestForm({ ...requestForm, evidenceReference: event.target.value })
                }
                required
              />
            </Field>
            <Field label="Reason" htmlFor="inst-affiliate-reason" hint="At least 10 letters.">
              <textarea
                id="inst-affiliate-reason"
                className="mn-input"
                rows={3}
                maxLength={500}
                value={requestForm.reason}
                onChange={(event) => setRequestForm({ ...requestForm, reason: event.target.value })}
                required
              />
            </Field>
            <div className="mn-inst__form-actions">
              <Button type="submit" variant="primary" disabled={busy}>
                {busy ? 'Sending…' : 'Send for approval'}
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      {canExecute ? (
        <section className="mn-inst__panel" aria-labelledby="mn-inst-affiliate-execute">
          <h2 id="mn-inst-affiliate-execute" className="mn-inst__panel-title">
            Put an approved change into use
          </h2>
          <p className="mn-inst__panel-note">
            Choose the approved request. Check it, then put it into use.
          </p>
          <form className="mn-inst__grid" onSubmit={submitExecute}>
            <ApprovedRequestPicker
              actionType="INSTITUTION_AGENT_AFFILIATION_CHANGE"
              institutionId={institution.id}
              value={executeForm.approvalId}
              onChange={(approvalId, request) => {
                const details = approvedDetails(request);
                setExecuteForm({
                  approvalId,
                  agentId: details.agentId ?? request?.resourceId ?? '',
                  agentName: details.agentName ?? '',
                  changeKind: (details.changeKind ?? 'ASSIGN') as AffiliationChangeKind,
                  evidenceType: (details.evidenceType ??
                    'INSTITUTION_APPROVAL_LETTER') as AffiliationEvidenceType,
                  evidenceReference: details.evidenceReference ?? '',
                  reason: request?.reason ?? '',
                });
              }}
            />
            {executeForm.approvalId ? (
              <ApprovedSummary
                rows={[
                  ['Agent', executeForm.agentName || shortId(executeForm.agentId)],
                  ['What will happen', CHANGE_WORDS[executeForm.changeKind]],
                  ['Paper checked', paperWords(executeForm.evidenceType)],
                  ['Document number', executeForm.evidenceReference],
                  ['Reason', executeForm.reason],
                ]}
              />
            ) : null}
            <div className="mn-inst__form-actions">
              <Button type="submit" variant="primary" disabled={busy || !executeForm.approvalId}>
                {busy ? 'Working…' : 'Put into use'}
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      {error ? (
        <Alert tone="danger" title="Not done">
          {error}
        </Alert>
      ) : null}
      {notice ? (
        <Alert tone="success" title="Done">
          {notice}
        </Alert>
      ) : null}
    </div>
  );
};

// ---------------------------------------------------------------------------------- workforce

export const InstitutionWorkforceTab: React.FC<{ institution: InstitutionSummary }> = ({
  institution,
}) => {
  const { principal } = useAuthStore();
  const scopes = principal?.scopes ?? [];
  const canAssign =
    hasAnyScope(scopes, INSTITUTION_FUNCTIONS.workforceAssign) && !principal?.readOnlyPrincipal;
  const [principalId, setPrincipalId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const assignments = useConsoleData<WorkforceAssignment[]>(
    () => InstitutionAdminApi.listWorkforce(institution.id),
    [institution.id],
    'Staff could not be loaded.',
  );

  const grant = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canAssign || busy) return;
    setError(null);
    setNotice(null);
    if (!principalId.trim()) {
      setError('Choose a staff member.');
      return;
    }
    setBusy(true);
    try {
      await InstitutionAdminApi.grantWorkforce(institution.id, principalId.trim());
      setNotice(
        'Done. This person can now work on this institution. Their other permissions did not change.',
      );
      setPrincipalId('');
      assignments.reload();
    } catch (caught) {
      setError(describeError(caught, 'That did not work.'));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (assignment: WorkforceAssignment) => {
    if (!canAssign || busy) return;
    if (
      !window.confirm(
        `Remove ${shortId(assignment.principalId)} from this institution? They lose access straight away.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await InstitutionAdminApi.revokeWorkforce(institution.id, assignment.principalId);
      setNotice('Removed. The history is kept.');
      assignments.reload();
    } catch (caught) {
      setError(describeError(caught, 'That did not work.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mn-inst__stack">
      <Alert tone="info" title="Who can work on this institution">
        Adding someone here lets them work on this institution. It never gives them a new
        permission.
      </Alert>

      <section className="mn-inst__panel" aria-labelledby="mn-inst-workforce-list">
        <div className="mn-inst__list-head">
          <h2 id="mn-inst-workforce-list" className="mn-inst__panel-title">
            Staff at this institution
          </h2>
          <Button
            variant="quiet"
            size="sm"
            onClick={assignments.reload}
            disabled={assignments.loading}
          >
            Refresh
          </Button>
        </div>
        {assignments.error ? (
          <Alert tone="danger" title="The staff could not be loaded">
            {assignments.error}
          </Alert>
        ) : assignments.loading && !assignments.data ? (
          <LoadingState label="Loading…" rows={3} />
        ) : (assignments.data ?? []).length === 0 ? (
          <EmptyState
            title="Nobody added"
            description="Only head-office staff can work on this institution for now."
          />
        ) : (
          <ScrollRegion label="Staff at this institution" hint="Scroll sideways to see everything.">
            <table className="mn-inst__table">
              <thead>
                <tr>
                  <th scope="col">Staff member</th>
                  <th scope="col">Status</th>
                  <th scope="col">Added</th>
                  <th scope="col">Ended</th>
                  <th scope="col">
                    <span className="mn-inst__sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(assignments.data ?? []).map((row) => (
                  <tr key={row.id}>
                    <td>
                      <PersonName id={row.principalId} />
                    </td>
                    <td>
                      <StatusBadge tone={row.status === 'ACTIVE' ? 'success' : 'neutral'}>
                        {plainWords(row.status)}
                      </StatusBadge>
                    </td>
                    <td className="mn-inst__mono">
                      {formatTimestamp(row.grantedAt)}
                      <span className="mn-inst__secondary">
                        by <PersonName id={row.grantedBy} />
                      </span>
                    </td>
                    <td className="mn-inst__mono">
                      {row.revokedAt ? formatTimestamp(row.revokedAt) : '—'}
                      {row.revokedBy ? (
                        <span className="mn-inst__secondary">
                          by <PersonName id={row.revokedBy} />
                        </span>
                      ) : null}
                    </td>
                    <td>
                      {canAssign && row.status === 'ACTIVE' ? (
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={busy}
                          onClick={() => void revoke(row)}
                        >
                          End it
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </section>

      {canAssign ? (
        <section className="mn-inst__panel" aria-labelledby="mn-inst-workforce-grant">
          <h2 id="mn-inst-workforce-grant" className="mn-inst__panel-title">
            Add a staff member
          </h2>
          <form className="mn-inst__grid" onSubmit={grant}>
            <RecordPicker
              kind="staff"
              label="Staff member"
              id="inst-workforce-principal"
              value={principalId}
              onChange={(id) => setPrincipalId(id)}
              required
            />
            <div className="mn-inst__form-actions">
              <Button type="submit" variant="primary" disabled={busy}>
                {busy ? 'Assigning…' : 'Add'}
              </Button>
            </div>
          </form>
        </section>
      ) : (
        <p className="mn-inst__hint">Your role cannot add or remove staff here.</p>
      )}

      {error ? (
        <Alert tone="danger" title="Not done">
          {error}
        </Alert>
      ) : null}
      {notice ? (
        <Alert tone="success" title="Staff at this institution">
          {notice}
        </Alert>
      ) : null}
    </div>
  );
};

// --------------------------------------------------------------------------------- enrolments

const ENROLMENT_STATUSES: EnrolmentStatus[] = ['PENDING', 'ACTIVE', 'SUSPENDED', 'CLOSED'];
const ELIGIBILITIES: FinancialEligibility[] = ['PENDING_KYC', 'ELIGIBLE', 'RESTRICTED'];

interface EnrolmentPayloadFields {
  customerId: string;
  reference: string;
  targetStatus: EnrolmentStatus | '';
  financialEligibility: '' | FinancialEligibility;
  statusReason: string;
  kycEvidenceReference: string;
  kycConsentReference: string;
  kycPolicyReference: string;
}

type EnrolmentFormState = EnrolmentPayloadFields;

const EMPTY_ENROLMENT: EnrolmentFormState = {
  customerId: '',
  reference: '',
  targetStatus: 'PENDING',
  financialEligibility: '',
  statusReason: '',
  kycEvidenceReference: '',
  kycConsentReference: '',
  kycPolicyReference: '',
};

function enrolmentPayload(form: EnrolmentPayloadFields) {
  const kycFields = [
    form.kycEvidenceReference.trim(),
    form.kycConsentReference.trim(),
    form.kycPolicyReference.trim(),
  ];
  const filled = kycFields.filter(Boolean).length;
  if (filled > 0 && filled < 3) {
    throw new Error('To use KYC papers from before, fill in all three numbers or none of them.');
  }
  if (!form.targetStatus) {
    throw new Error('Choose what should happen.');
  }
  return {
    customerId: form.customerId.trim(),
    reference: form.reference.trim(),
    targetStatus: form.targetStatus,
    financialEligibility: form.financialEligibility || undefined,
    statusReason: form.statusReason.trim(),
    kycReuse:
      filled === 3
        ? {
            evidenceReference: kycFields[0],
            consentReference: kycFields[1],
            policyReference: kycFields[2],
          }
        : undefined,
  };
}

/**
 * ARENA 18 follow-up — the approved enrolment change the console is holding.
 *
 * `status` describes the authoritative read, not the operator's intent: the approval is re-read
 * from the server before anything is offered, and the change it carries is presented frozen.
 */
interface ApprovedEnrolmentState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  record: ApprovalRecord | null;
  change: ApprovedEnrolmentChange | null;
  error: string | null;
  /** Why this approved change cannot be executed, restated from the server's own rules. */
  blocker: string | null;
}

const IDLE_APPROVED_ENROLMENT: ApprovedEnrolmentState = {
  status: 'idle',
  record: null,
  change: null,
  error: null,
  blocker: null,
};

/**
 * The three KYC reuse references, which the approval deliberately does not carry.
 *
 * They are evidence pointers rather than approval metadata, so they are the ONE part of the
 * payload that cannot be frozen from the approval record. They are only offered when the approved
 * change declares a KYC reuse, and they are labelled as such.
 */
interface KycReuseReferences {
  evidenceReference: string;
  consentReference: string;
  policyReference: string;
}

const EMPTY_KYC_REUSE: KycReuseReferences = {
  evidenceReference: '',
  consentReference: '',
  policyReference: '',
};

export const InstitutionEnrolmentsTab: React.FC<{
  institution: InstitutionSummary;
  /**
   * ARENA 18 follow-up — the internal approval id of an approved enrolment change, handed over
   * from the approvals inbox.
   *
   * The id is never typed and never pasted: it arrives through the navigation context and is
   * used only to re-read the approval from the server. Whatever that read returns is the frozen
   * change that is executed.
   */
  approvedEnrolmentApprovalId?: string;
}> = ({ institution, approvedEnrolmentApprovalId }) => {
  const { principal } = useAuthStore();
  const scopes = principal?.scopes ?? [];
  // ARENA 18 — the execution half is reachable on the approving function alone. The checker does
  // not hold the preparer's function and must not need it to finish the change.
  const { canRequest, canExecute, canCrossRead } = enrolmentConsoleEntitlements(
    scopes,
    principal?.readOnlyPrincipal,
  );

  const [form, setForm] = useState<EnrolmentFormState>({ ...EMPTY_ENROLMENT });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [approved, setApproved] = useState<ApprovedEnrolmentState>(IDLE_APPROVED_ENROLMENT);
  const [kycReferences, setKycReferences] = useState<KycReuseReferences>({ ...EMPTY_KYC_REUSE });
  const [executionBusy, setExecutionBusy] = useState(false);
  const [executionError, setExecutionError] = useState<string | null>(null);
  const [executionNotice, setExecutionNotice] = useState<string | null>(null);
  const [lookupId, setLookupId] = useState('');
  const [lookup, setLookup] = useState<CustomerEnrolment[] | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const enrolments = useConsoleData<CustomerEnrolment[]>(
    () => InstitutionAdminApi.listEnrolments(institution.id),
    [institution.id],
    'Customers could not be loaded.',
  );

  const submitRequest = async () => {
    if (busy) return;
    setError(null);
    setNotice(null);
    let payload;
    try {
      // A customer already linked here keeps the number of that link; a new link gets its own.
      const known = (enrolments.data ?? []).find((row) => row.customerId === form.customerId);
      payload = enrolmentPayload({
        ...form,
        reference: known?.reference ?? newSixDigitNumber(),
        // The server reads an empty answer as "waiting for KYC", so what stands now is sent back.
        // Only an active link may hold money, so "Eligible" is not carried into any other status.
        financialEligibility:
          form.financialEligibility ||
          (known && (form.targetStatus === 'ACTIVE' || known.financialEligibility !== 'ELIGIBLE')
            ? known.financialEligibility
            : ''),
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Fill in the whole form.');
      return;
    }
    if (!payload.customerId || !payload.reference) {
      setError('Find the customer first.');
      return;
    }
    if (payload.statusReason.length < 10) {
      setError('Write a reason of at least 10 letters.');
      return;
    }
    setBusy(true);
    try {
      const receipt = await InstitutionAdminApi.requestEnrolment(institution.id, payload);
      setNotice(`Sent. Someone else now has to approve it. They will find it in Approvals.`);
    } catch (caught) {
      setError(describeError(caught, 'The change was refused.'));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Re-read the approved change the hand-off points at.
   *
   * The carried id is a pointer, never a payload. What is executed is whatever this read returns,
   * which is why the read is authoritative, scoped by the server, and repeated whenever the hand-off
   * changes: a stale approval, an approval that was already consumed, or an approval that was
   * rejected after the hand-off was created must never be executed from a cached screen.
   */
  useEffect(() => {
    if (!approvedEnrolmentApprovalId || !canExecute) {
      setApproved(IDLE_APPROVED_ENROLMENT);
      setKycReferences({ ...EMPTY_KYC_REUSE });
      return undefined;
    }
    let cancelled = false;
    setApproved({ ...IDLE_APPROVED_ENROLMENT, status: 'loading' });
    void Arena4OperationsApi.approval(approvedEnrolmentApprovalId)
      .then((record) => {
        if (cancelled) return;
        setApproved({
          status: 'ready',
          record,
          change: approvedEnrolmentChange(record),
          error: null,
          blocker: approvedEnrolmentBlocker(record),
        });
      })
      .catch((caught) => {
        if (cancelled) return;
        setApproved({
          status: 'error',
          record: null,
          change: null,
          error: describeError(caught, 'The approved change could not be read.'),
          blocker: null,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [approvedEnrolmentApprovalId, canExecute]);

  /**
   * Execute the frozen approved change.
   *
   * Nothing here is editable: the payload is the approval's own record of what was approved, and
   * the server replays it against the approval fingerprint. The only inputs are the three KYC
   * reuse references, which the approval does not carry, and only when the approved change
   * declares a KYC reuse.
   */
  const submitExecution = async () => {
    if (executionBusy) return;
    setExecutionError(null);
    setExecutionNotice(null);
    const change = approved.change;
    if (!change) {
      setExecutionError('Nothing is approved yet.');
      return;
    }
    if (approved.blocker) {
      setExecutionError(approved.blocker);
      return;
    }
    if (!change.customerId || !change.reference) {
      setExecutionError('The approved request does not say which customer.');
      return;
    }
    if (change.statusReason.length < 10) {
      setExecutionError('Write a reason of at least 10 letters.');
      return;
    }
    if (change.institutionId && change.institutionId !== institution.id) {
      setExecutionError('This change is for another institution.');
      return;
    }
    const kycFields = [
      kycReferences.evidenceReference.trim(),
      kycReferences.consentReference.trim(),
      kycReferences.policyReference.trim(),
    ];
    const kycFilled = kycFields.filter(Boolean).length;
    if (change.kycReuseAuthorized && kycFilled !== 3) {
      setExecutionError(
        'This change used KYC papers from before. Fill in all three numbers exactly as they were sent.',
      );
      return;
    }
    if (
      !window.confirm(
        `Add customer ${shortId(change.customerId)} to ${institution.reference} as approved?`,
      )
    ) {
      return;
    }
    setExecutionBusy(true);
    try {
      await InstitutionAdminApi.executeEnrolment(institution.id, {
        customerId: change.customerId,
        reference: change.reference,
        targetStatus: change.targetStatus as EnrolmentStatus,
        financialEligibility: change.financialEligibility || undefined,
        statusReason: change.statusReason,
        kycReuse:
          change.kycReuseAuthorized && kycFilled === 3
            ? {
                evidenceReference: kycFields[0],
                consentReference: kycFields[1],
                policyReference: kycFields[2],
              }
            : undefined,
        approvalId: change.approvalId,
      });
      setExecutionNotice(
        'Done. The customer is linked here. Whether they can hold money is decided separately.',
      );
      setApproved(IDLE_APPROVED_ENROLMENT);
      setKycReferences({ ...EMPTY_KYC_REUSE });
      enrolments.reload();
    } catch (caught) {
      setExecutionError(describeError(caught, 'The change was refused.'));
    } finally {
      setExecutionBusy(false);
    }
  };

  const runLookup = async () => {
    if (!canCrossRead || !lookupId.trim()) return;
    setLookupError(null);
    setLookup(null);
    try {
      const rows = await InstitutionAdminApi.customerEnrolments(lookupId.trim());
      setLookup(rows);
    } catch (caught) {
      setLookupError(describeError(caught, 'That did not work.'));
    }
  };

  return (
    <div className="mn-inst__stack">
      <Alert tone="info" title="Being linked is not the same as being allowed to hold money">
        Linking a customer here only records the relationship. Whether they can hold money here is
        decided separately (<code>waiting for KYC</code>, <code>ALLOWED</code>,{' '}
        <code>NOT ALLOWED</code>). It never makes a second account for the same person.
      </Alert>

      <section className="mn-inst__panel" aria-labelledby="mn-inst-enrolments">
        <div className="mn-inst__list-head">
          <h2 id="mn-inst-enrolments" className="mn-inst__panel-title">
            Customers at this institution
          </h2>
          <Button
            variant="quiet"
            size="sm"
            onClick={enrolments.reload}
            disabled={enrolments.loading}
          >
            Refresh
          </Button>
        </div>
        {enrolments.error ? (
          <Alert tone="danger" title="Customers could not be loaded">
            {enrolments.error}
          </Alert>
        ) : enrolments.loading && !enrolments.data ? (
          <LoadingState label="Loading customers…" rows={3} />
        ) : (enrolments.data ?? []).length === 0 ? (
          <EmptyState
            title="No customers yet"
            description="No customer is linked to this institution."
          />
        ) : (
          <ScrollRegion
            label="Customers at this institution"
            hint="Scroll sideways to see everything."
          >
            <table className="mn-inst__table">
              <thead>
                <tr>
                  <th scope="col">Number</th>
                  <th scope="col">Customer</th>
                  <th scope="col">Status</th>
                  <th scope="col">Can hold money</th>
                  <th scope="col">KYC papers used again</th>
                  <th scope="col">In use</th>
                  <th scope="col">Approval</th>
                </tr>
              </thead>
              <tbody>
                {(enrolments.data ?? []).map((row) => (
                  <tr key={row.id}>
                    <td className="mn-inst__mono">{row.reference}</td>
                    <td>{row.customerName ?? shortId(row.customerId)}</td>
                    <td>
                      <StatusBadge tone={ENROLMENT_TONES[row.status]}>
                        {plainWords(row.status)}
                      </StatusBadge>
                    </td>
                    <td>
                      <StatusBadge tone={ELIGIBILITY_TONES[row.financialEligibility] ?? 'neutral'}>
                        {plainWords(row.financialEligibility)}
                      </StatusBadge>
                    </td>
                    <td>
                      {row.kycReuseAuthorized ? (
                        <StatusBadge tone="info">Yes</StatusBadge>
                      ) : (
                        <span className="mn-inst__secondary">None</span>
                      )}
                    </td>
                    <td className="mn-inst__mono">
                      {formatTimestamp(row.effectiveFrom)}
                      {row.effectiveTo ? ` → ${formatTimestamp(row.effectiveTo)}` : ''}
                    </td>
                    <td className="mn-inst__mono">{shortId(row.approvalId)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </section>

      {canRequest ? (
        <section className="mn-inst__panel" aria-labelledby="mn-inst-enrolment-form">
          <h2 id="mn-inst-enrolment-form" className="mn-inst__panel-title">
            Link a customer
          </h2>
          <p className="mn-inst__panel-note">Nothing changes until someone else approves it.</p>
          <form
            className="mn-inst__grid"
            onSubmit={(event) => {
              event.preventDefault();
              void submitRequest();
            }}
          >
            <CustomerByPhone
              institutionId={institution.id}
              value={form.customerId}
              onChange={(id) => setForm((current) => ({ ...current, customerId: id }))}
            />
            <Field label="What should happen" htmlFor="inst-enrol-status">
              <select
                id="inst-enrol-status"
                className="mn-input"
                value={form.targetStatus}
                onChange={(event) =>
                  setForm({ ...form, targetStatus: event.target.value as EnrolmentStatus })
                }
              >
                {ENROLMENT_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {plainWords(status)}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Can hold money (optional)"
              htmlFor="inst-enrol-eligibility"
              hint="Decided separately. Only an active link can hold money."
            >
              <select
                id="inst-enrol-eligibility"
                className="mn-input"
                value={form.financialEligibility}
                onChange={(event) =>
                  setForm({
                    ...form,
                    financialEligibility: event.target.value as '' | FinancialEligibility,
                  })
                }
              >
                <option value="">Leave unchanged</option>
                {ELIGIBILITIES.map((value) => (
                  <option key={value} value={value}>
                    {plainWords(value)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Reason" htmlFor="inst-enrol-reason" hint="At least 10 letters.">
              <textarea
                id="inst-enrol-reason"
                className="mn-input"
                rows={3}
                maxLength={500}
                value={form.statusReason}
                onChange={(event) => setForm({ ...form, statusReason: event.target.value })}
                required
              />
            </Field>
            <Field label="KYC paper number (optional)" htmlFor="inst-enrol-kyc-evidence">
              <input
                id="inst-enrol-kyc-evidence"
                className="mn-input"
                value={form.kycEvidenceReference}
                maxLength={160}
                onChange={(event) => setForm({ ...form, kycEvidenceReference: event.target.value })}
              />
            </Field>
            <Field label="KYC permission number (optional)" htmlFor="inst-enrol-kyc-consent">
              <input
                id="inst-enrol-kyc-consent"
                className="mn-input"
                value={form.kycConsentReference}
                maxLength={160}
                onChange={(event) => setForm({ ...form, kycConsentReference: event.target.value })}
              />
            </Field>
            <Field
              label="KYC rule number (optional)"
              htmlFor="inst-enrol-kyc-policy"
              hint="Fill in all three or none."
            >
              <input
                id="inst-enrol-kyc-policy"
                className="mn-input"
                value={form.kycPolicyReference}
                maxLength={160}
                onChange={(event) => setForm({ ...form, kycPolicyReference: event.target.value })}
              />
            </Field>
            <div className="mn-inst__form-actions">
              <Button type="submit" variant="primary" disabled={busy}>
                {busy ? 'Working…' : 'Send for approval'}
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      {canExecute ? (
        <section className="mn-inst__panel" aria-labelledby="mn-inst-enrolment-execution">
          <h2 id="mn-inst-enrolment-execution" className="mn-inst__panel-title">
            Put an approved change into use
          </h2>
          <p className="mn-inst__panel-note">
            For the person who approves. Open the approved change from Approvals and it will show
            here, ready to use.
          </p>
          {executionNotice ? (
            <Alert tone="success" title="Done">
              {executionNotice}
            </Alert>
          ) : null}
          {executionError ? (
            <Alert tone="danger" title="The change was refused">
              {executionError}
            </Alert>
          ) : null}
          {!approvedEnrolmentApprovalId ? (
            <Alert tone="info" title="No approved change open">
              Open the approved change from (<code>Approvals</code>) and it will appear here.
            </Alert>
          ) : null}
          {approved.status === 'loading' ? (
            <div data-testid="approved-enrolment-loading">
              <LoadingState label="Reading the approved change…" rows={2} />
            </div>
          ) : null}
          {approved.status === 'error' ? (
            <Alert tone="danger" title="The approved change could not be opened">
              {approved.error}
            </Alert>
          ) : null}
          {approved.status === 'ready' && approved.change ? (
            <div data-testid="approved-enrolment-change">
              <h3 className="mn-inst__subtitle">The approved change</h3>
              <p className="mn-inst__panel-note">
                This is exactly what was approved. It cannot be changed here.
              </p>
              <dl className="mn-inst__record">
                <div>
                  <dt>Approval</dt>
                  <dd className="mn-inst__mono" data-testid="approved-enrolment-approval-id">
                    {<RecordNumber value={approved.change.approvalId} />}
                  </dd>
                </div>
                <div>
                  <dt>Customer</dt>
                  <dd className="mn-inst__mono" data-testid="approved-enrolment-customer">
                    {<RecordNumber value={approved.change.customerId} />}
                  </dd>
                </div>
                <div>
                  <dt>Number</dt>
                  <dd data-testid="approved-enrolment-reference">{approved.change.reference}</dd>
                </div>
                <div>
                  <dt>What should happen</dt>
                  <dd data-testid="approved-enrolment-status">
                    {plainWords(approved.change.targetStatus) || '—'}
                  </dd>
                </div>
                <div>
                  <dt>Can hold money</dt>
                  <dd data-testid="approved-enrolment-eligibility">
                    {approved.change.financialEligibility
                      ? plainWords(approved.change.financialEligibility)
                      : 'Leave unchanged'}
                  </dd>
                </div>
                <div>
                  <dt>Reason</dt>
                  <dd data-testid="approved-enrolment-reason">{approved.change.statusReason}</dd>
                </div>
                <div>
                  <dt>KYC papers used again</dt>
                  <dd data-testid="approved-enrolment-kyc-reuse">
                    {approved.change.kycReuseAuthorized
                      ? 'As written in the approved change'
                      : 'None'}
                  </dd>
                </div>
              </dl>
              {approved.change.kycReuseAuthorized ? (
                <>
                  <p className="mn-inst__panel-note">
                    This change reused KYC documents. Enter the three document numbers exactly as
                    they were sent.
                  </p>
                  <div className="mn-inst__grid">
                    <Field label="KYC paper number" htmlFor="inst-enrol-exec-kyc-evidence">
                      <input
                        id="inst-enrol-exec-kyc-evidence"
                        className="mn-input"
                        value={kycReferences.evidenceReference}
                        maxLength={160}
                        onChange={(event) =>
                          setKycReferences({
                            ...kycReferences,
                            evidenceReference: event.target.value,
                          })
                        }
                      />
                    </Field>
                    <Field label="KYC permission number" htmlFor="inst-enrol-exec-kyc-consent">
                      <input
                        id="inst-enrol-exec-kyc-consent"
                        className="mn-input"
                        value={kycReferences.consentReference}
                        maxLength={160}
                        onChange={(event) =>
                          setKycReferences({
                            ...kycReferences,
                            consentReference: event.target.value,
                          })
                        }
                      />
                    </Field>
                    <Field
                      label="KYC rule number"
                      htmlFor="inst-enrol-exec-kyc-policy"
                      hint="Fill in all three or none."
                    >
                      <input
                        id="inst-enrol-exec-kyc-policy"
                        className="mn-input"
                        value={kycReferences.policyReference}
                        maxLength={160}
                        onChange={(event) =>
                          setKycReferences({
                            ...kycReferences,
                            policyReference: event.target.value,
                          })
                        }
                      />
                    </Field>
                  </div>
                </>
              ) : null}
              {approved.blocker ? (
                <Alert tone="warning" title="Not ready yet">
                  {approved.blocker}
                </Alert>
              ) : null}
              <div className="mn-inst__form-actions">
                <Button
                  variant="danger"
                  disabled={executionBusy || Boolean(approved.blocker)}
                  data-testid="approved-enrolment-execute"
                  onClick={() => void submitExecution()}
                >
                  {executionBusy ? 'Working…' : 'Put it into use'}
                </Button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {canCrossRead ? (
        <section className="mn-inst__panel" aria-labelledby="mn-inst-enrolment-lookup">
          <h2 id="mn-inst-enrolment-lookup" className="mn-inst__panel-title">
            Which institutions is a customer linked to?
          </h2>
          <p className="mn-inst__panel-note">See every institution this customer is linked to.</p>
          <div className="mn-inst__execute-row">
            <RecordPicker
              kind="customer"
              label="Customer"
              id="inst-enrol-lookup"
              value={lookupId}
              onChange={(id) => setLookupId(id)}
              required
            />
            <Button onClick={() => void runLookup()} disabled={!lookupId.trim()}>
              Find
            </Button>
          </div>
          {lookupError ? <p className="mn-inst__hint">{lookupError}</p> : null}
          {lookup ? (
            lookup.length === 0 ? (
              <EmptyState
                title="Not linked to any institution"
                description="This customer is not linked to an institution."
              />
            ) : (
              <ul className="mn-inst__timeline">
                {lookup.map((row) => (
                  <li key={row.id}>
                    institution <span className="mn-inst__mono">{shortId(row.institutionId)}</span>{' '}
                    · {plainWords(row.status)} · {plainWords(row.financialEligibility)} · since{' '}
                    {formatTimestamp(row.effectiveFrom)}
                  </li>
                ))}
              </ul>
            )
          ) : null}
        </section>
      ) : null}

      {error ? (
        <Alert tone="danger" title="Not done">
          {error}
        </Alert>
      ) : null}
      {notice ? (
        <Alert tone="success" title="Link">
          {notice}
        </Alert>
      ) : null}
    </div>
  );
};

// ----------------------------------------------------------------------------------- accounts

const LEDGER_PURPOSES: LedgerPurpose[] = ['SETTLEMENT', 'SUSPENSE', 'CLEARING'];

export const InstitutionAccountsTab: React.FC<{ institution: InstitutionSummary }> = ({
  institution,
}) => {
  const { principal } = useAuthStore();
  const scopes = principal?.scopes ?? [];
  const canManage =
    hasAnyScope(scopes, INSTITUTION_FUNCTIONS.manage) && !principal?.readOnlyPrincipal;
  const canPrepare =
    hasAnyScope(scopes, INSTITUTION_FUNCTIONS.attributionPrepare) && !principal?.readOnlyPrincipal;
  const canExecute =
    hasAnyScope(scopes, INSTITUTION_FUNCTIONS.attributionApprove) && !principal?.readOnlyPrincipal;
  const canSeePlatform = hasAnyScope(scopes, INSTITUTION_FUNCTIONS.attributionView);

  const [accountForm, setAccountForm] = useState({
    code: newSixDigitNumber(),
    name: '',
    accountType: 'LIABILITY' as 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE',
    normalBalance: 'CREDIT' as 'DEBIT' | 'CREDIT',
    currency: 'NGN',
    purpose: 'SETTLEMENT' as LedgerPurpose,
  });
  const [attributionForm, setAttributionForm] = useState({
    walletId: '',
    evidenceType: 'INSTITUTION_AGREEMENT' as AttributionEvidenceType,
    evidenceReference: '',
    reason: '',
  });
  const [approvedAttribution, setApprovedAttribution] = useState(NO_APPROVED_ATTRIBUTION);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const accounts = useConsoleData<InstitutionLedgerAccount[]>(
    () => InstitutionAdminApi.listLedgerAccounts(institution.id),
    [institution.id],
    'The accounts could not be loaded.',
  );
  const attributions = useConsoleData<AttributionRecord[]>(
    () => InstitutionAdminApi.listAttributions(institution.id),
    [institution.id],
    'Wallets could not be loaded.',
  );
  const attributable = useConsoleData<
    Array<{ id: string; ownerClass: string; name: string | null; currency: string }>
  >(
    () =>
      canPrepare ? InstitutionAdminApi.attributableWallets(institution.id) : Promise.resolve([]),
    [institution.id, canPrepare],
    'The wallets could not be loaded.',
  );
  const unattributed = useConsoleData<UnattributedAccount[]>(
    () =>
      canSeePlatform
        ? InstitutionAdminApi.unattributedAccounts({ limit: 200 })
        : Promise.resolve([]),
    [canSeePlatform],
    'Accounts without an institution could not be loaded.',
  );

  const openAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManage || busy) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await InstitutionAdminApi.openLedgerAccount(institution.id, {
        code: accountForm.code.trim(),
        name: accountForm.name.trim(),
        accountType: accountForm.accountType,
        normalBalance: accountForm.normalBalance,
        currency: accountForm.currency.trim().toUpperCase(),
        purpose: accountForm.purpose,
      });
      setNotice('Account opened for this institution.');
      setAccountForm({
        code: newSixDigitNumber(),
        name: '',
        accountType: 'LIABILITY',
        normalBalance: 'CREDIT',
        currency: 'NGN',
        purpose: 'SETTLEMENT',
      });
      accounts.reload();
    } catch (caught) {
      setError(describeError(caught, 'The account could not be opened.'));
    } finally {
      setBusy(false);
    }
  };

  const submitAttribution = async (mode: 'request' | 'execute') => {
    if (busy) return;
    setError(null);
    setNotice(null);
    if (mode === 'execute' && !approvedAttribution.approvalId) {
      setError('Choose the approved request.');
      return;
    }
    // The approver never retypes anything: what was approved is what is sent.
    const form = mode === 'execute' ? approvedAttribution : attributionForm;
    if (!form.walletId.trim() || !form.evidenceReference.trim()) {
      setError('Choose the wallet and write down the paper you checked.');
      return;
    }
    if (form.reason.trim().length < 10) {
      setError('Write a reason of at least 10 letters.');
      return;
    }
    if (
      mode === 'execute' &&
      !window.confirm(
        `Give the wallet of ${approvedAttribution.who || shortId(approvedAttribution.walletId)} to ${institution.displayName ?? institution.reference}? It takes effect straight away.`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const payload = {
        walletId: form.walletId.trim(),
        evidenceType: form.evidenceType,
        evidenceReference: form.evidenceReference.trim(),
        reason: form.reason.trim(),
      };
      if (mode === 'request') {
        await InstitutionAdminApi.requestAttribution(institution.id, payload);
        setNotice(`Sent. Someone else must approve it. The wallet does not change until then.`);
        setAttributionForm((current) => ({
          ...current,
          walletId: '',
          evidenceReference: '',
          reason: '',
        }));
      } else {
        await InstitutionAdminApi.executeAttribution(institution.id, {
          ...payload,
          approvalId: approvedAttribution.approvalId,
        });
        setNotice('The wallet belongs to this institution now.');
        setApprovedAttribution(NO_APPROVED_ATTRIBUTION);
        attributions.reload();
        unattributed.reload();
      }
    } catch (caught) {
      setError(describeError(caught, 'The change was refused.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mn-inst__stack">
      <Alert tone="info" title="This moves no money">
        It only records which institution a wallet belongs to. The balance and history stay the
        same. A wallet that already has transactions cannot be moved to another institution.
      </Alert>

      <section className="mn-inst__panel" aria-labelledby="mn-inst-accounts">
        <div className="mn-inst__list-head">
          <h2 id="mn-inst-accounts" className="mn-inst__panel-title">
            Institution accounts
          </h2>
          <Button variant="quiet" size="sm" onClick={accounts.reload} disabled={accounts.loading}>
            Refresh
          </Button>
        </div>
        {accounts.error ? (
          <Alert tone="danger" title="The accounts could not be loaded">
            {accounts.error}
          </Alert>
        ) : accounts.loading && !accounts.data ? (
          <LoadingState label="Loading…" rows={3} />
        ) : (accounts.data ?? []).length === 0 ? (
          <EmptyState
            title="No accounts yet"
            description={
              canManage
                ? 'This institution has no accounts yet. You can open one here.'
                : 'This institution has no accounts yet.'
            }
          />
        ) : (
          <ScrollRegion label="Institution accounts" hint="Scroll sideways to see everything.">
            <table className="mn-inst__table">
              <thead>
                <tr>
                  <th scope="col">Code</th>
                  <th scope="col">Name</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Goes up with</th>
                  <th scope="col">Currency</th>
                  <th scope="col">Purpose</th>
                  <th scope="col">For</th>
                  <th scope="col">Active</th>
                </tr>
              </thead>
              <tbody>
                {(accounts.data ?? []).map((row) => (
                  <tr key={row.id}>
                    <td className="mn-inst__mono">{plainWords(row.code)}</td>
                    <td>{row.name.replace(/\s+[0-9a-f]{8}-[0-9a-f-]{27}$/i, '')}</td>
                    <td>{plainWords(row.accountType)}</td>
                    <td>{plainWords(row.normalBalance)}</td>
                    <td>{row.currency}</td>
                    <td>{plainWords(row.institutionalPurpose) ?? '—'}</td>
                    <td>
                      <StatusBadge
                        tone={row.institutionalScope === 'INSTITUTION' ? 'success' : 'neutral'}
                      >
                        {plainWords(row.institutionalScope)}
                      </StatusBadge>
                    </td>
                    <td>{row.isActive ? 'Yes' : 'No'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </section>

      {canManage ? (
        <section className="mn-inst__panel" aria-labelledby="mn-inst-open-account">
          <h2 id="mn-inst-open-account" className="mn-inst__panel-title">
            Open an account
          </h2>
          <form className="mn-inst__grid" onSubmit={openAccount}>
            <Field label="Code" htmlFor="inst-account-code" hint="3 to 100 letters or numbers.">
              <input
                id="inst-account-code"
                className="mn-input"
                value={accountForm.code}
                maxLength={100}
                onChange={(event) => setAccountForm({ ...accountForm, code: event.target.value })}
                required
              />
            </Field>
            <Field label="Name" htmlFor="inst-account-name">
              <input
                id="inst-account-name"
                className="mn-input"
                value={accountForm.name}
                maxLength={160}
                onChange={(event) => setAccountForm({ ...accountForm, name: event.target.value })}
                required
              />
            </Field>
            <Field label="Kind of account" htmlFor="inst-account-type">
              <select
                id="inst-account-type"
                className="mn-input"
                value={accountForm.accountType}
                onChange={(event) =>
                  setAccountForm({
                    ...accountForm,
                    accountType: event.target.value as typeof accountForm.accountType,
                    // The kind of account settles this, so staff are not asked.
                    normalBalance: ['ASSET', 'EXPENSE'].includes(event.target.value)
                      ? 'DEBIT'
                      : 'CREDIT',
                  })
                }
              >
                {['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'].map((type) => (
                  <option key={type} value={type}>
                    {plainWords(type)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Currency" htmlFor="inst-account-currency" hint="NGN is naira.">
              <input
                id="inst-account-currency"
                className="mn-input"
                value={accountForm.currency}
                maxLength={3}
                onChange={(event) =>
                  setAccountForm({ ...accountForm, currency: event.target.value })
                }
                required
              />
            </Field>
            <Field label="Purpose" htmlFor="inst-account-purpose">
              <select
                id="inst-account-purpose"
                className="mn-input"
                value={accountForm.purpose}
                onChange={(event) =>
                  setAccountForm({ ...accountForm, purpose: event.target.value as LedgerPurpose })
                }
              >
                {LEDGER_PURPOSES.map((purpose) => (
                  <option key={purpose} value={purpose}>
                    {plainWords(purpose)}
                  </option>
                ))}
              </select>
            </Field>
            <div className="mn-inst__form-actions">
              <Button type="submit" variant="primary" disabled={busy}>
                {busy ? 'Opening…' : 'Open account'}
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      <section className="mn-inst__panel" aria-labelledby="mn-inst-attributions">
        <div className="mn-inst__list-head">
          <h2 id="mn-inst-attributions" className="mn-inst__panel-title">
            Changes to which institution owns a wallet
          </h2>
          <Button
            variant="quiet"
            size="sm"
            onClick={attributions.reload}
            disabled={attributions.loading}
          >
            Refresh
          </Button>
        </div>
        {attributions.error ? (
          <Alert tone="danger" title="Wallets could not be loaded">
            {attributions.error}
          </Alert>
        ) : attributions.loading && !attributions.data ? (
          <LoadingState label="Loading…" rows={3} />
        ) : (attributions.data ?? []).length === 0 ? (
          <EmptyState title="No wallets yet" description="No wallet belongs to this institution." />
        ) : (
          <ScrollRegion
            label="Wallets at this institution"
            hint="Scroll sideways to see everything."
          >
            <table className="mn-inst__table">
              <thead>
                <tr>
                  <th scope="col">Wallet</th>
                  <th scope="col">Owner</th>
                  <th scope="col">Paper checked</th>
                  <th scope="col">Done</th>
                  <th scope="col">By</th>
                  <th scope="col">Approval</th>
                </tr>
              </thead>
              <tbody>
                {(attributions.data ?? []).map((row) => (
                  <tr key={row.attributionId}>
                    <td className="mn-inst__mono">{shortId(row.walletId)}</td>
                    <td>
                      {plainWords(row.ownerClass)}
                      <span className="mn-inst__secondary">{shortId(row.ownerReference)}</span>
                    </td>
                    <td>
                      <span className="mn-inst__secondary">{plainWords(row.evidenceType)}</span>
                      <span className="mn-inst__secondary">{row.evidenceReference}</span>
                    </td>
                    <td className="mn-inst__mono">{formatTimestamp(row.executedAt)}</td>
                    <td>
                      <PersonName id={row.executedBy} />
                    </td>
                    <td className="mn-inst__mono">{shortId(row.approvalId)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}

        {canPrepare ? (
          <form
            className="mn-inst__grid mn-inst__grid--spaced"
            onSubmit={(event) => {
              event.preventDefault();
              void submitAttribution('request');
            }}
          >
            <Field
              label="Wallet"
              htmlFor="inst-attr-wallet"
              hint={
                attributable.data?.length === 0
                  ? 'None right now. Only new wallets of customers and agents already linked here, with no transactions yet, can be chosen.'
                  : undefined
              }
            >
              <select
                id="inst-attr-wallet"
                className="mn-input"
                value={attributionForm.walletId}
                onChange={(event) =>
                  setAttributionForm({ ...attributionForm, walletId: event.target.value })
                }
                required
              >
                <option value="">Choose a wallet with no institution</option>
                {(attributable.data ?? []).map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name ?? 'No name'} · {plainWords(row.ownerClass)} · {row.currency}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Which paper you checked" htmlFor="inst-attr-evidence-type">
              <select
                id="inst-attr-evidence-type"
                className="mn-input"
                value={attributionForm.evidenceType}
                onChange={(event) =>
                  setAttributionForm({
                    ...attributionForm,
                    evidenceType: event.target.value as AttributionEvidenceType,
                  })
                }
              >
                {ATTRIBUTION_EVIDENCE.map((type) => (
                  <option key={type} value={type}>
                    {plainWords(type)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Document number" htmlFor="inst-attr-evidence-ref">
              <input
                id="inst-attr-evidence-ref"
                className="mn-input"
                value={attributionForm.evidenceReference}
                maxLength={160}
                onChange={(event) =>
                  setAttributionForm({ ...attributionForm, evidenceReference: event.target.value })
                }
                required
              />
            </Field>
            <Field label="Reason" htmlFor="inst-attr-reason" hint="At least 10 letters.">
              <textarea
                id="inst-attr-reason"
                className="mn-input"
                rows={3}
                maxLength={500}
                value={attributionForm.reason}
                onChange={(event) =>
                  setAttributionForm({ ...attributionForm, reason: event.target.value })
                }
                required
              />
            </Field>
            <div className="mn-inst__form-actions">
              <Button type="submit" variant="primary" disabled={busy}>
                {busy ? 'Working…' : 'Send for approval'}
              </Button>
            </div>
          </form>
        ) : null}

        {canExecute ? (
          <div className="mn-inst__execute-row">
            <ApprovedRequestPicker
              actionType="WALLET_INSTITUTION_ATTRIBUTION"
              institutionId={institution.id}
              value={approvedAttribution.approvalId}
              onChange={(approvalId, request) => {
                const details = approvedDetails(request);
                setApprovedAttribution({
                  approvalId,
                  walletId: details.walletId ?? request?.resourceId ?? '',
                  who: details.agentName ?? details.customerName ?? '',
                  evidenceType: (details.evidenceType ??
                    'INSTITUTION_AGREEMENT') as AttributionEvidenceType,
                  evidenceReference: details.evidenceReference ?? '',
                  reason: request?.reason ?? '',
                });
              }}
            />
            {approvedAttribution.approvalId ? (
              <ApprovedSummary
                rows={[
                  ['Wallet of', approvedAttribution.who || shortId(approvedAttribution.walletId)],
                  ['Goes to', institution.displayName ?? institution.reference],
                  ['Paper checked', plainWords(approvedAttribution.evidenceType)],
                  ['Document number', approvedAttribution.evidenceReference],
                  ['Reason', approvedAttribution.reason],
                ]}
              />
            ) : null}
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => void submitAttribution('execute')}
            >
              Put it into use
            </Button>
          </div>
        ) : null}
      </section>

      {canSeePlatform ? (
        <section className="mn-inst__panel" aria-labelledby="mn-inst-unattributed">
          <div className="mn-inst__list-head">
            <h2 id="mn-inst-unattributed" className="mn-inst__panel-title">
              Accounts without an institution
            </h2>
            <Button
              variant="quiet"
              size="sm"
              onClick={unattributed.reload}
              disabled={unattributed.loading}
            >
              Refresh
            </Button>
          </div>
          <p className="mn-inst__panel-note">
            Accounts that already have transactions are shown, but cannot be given to an institution
            here.
          </p>
          {unattributed.error ? (
            <p className="mn-inst__hint">{unattributed.error}</p>
          ) : unattributed.loading && !unattributed.data ? (
            <LoadingState label="Loading…" rows={3} />
          ) : (unattributed.data ?? []).length === 0 ? (
            <EmptyState title="None" description="Every account belongs to an institution." />
          ) : (
            <ScrollRegion
              label="Accounts without an institution"
              hint="Scroll sideways to see everything."
            >
              <table className="mn-inst__table">
                <thead>
                  <tr>
                    <th scope="col">What it is</th>
                    <th scope="col">Owner</th>
                    <th scope="col">Currency</th>
                    <th scope="col">Status</th>
                    <th scope="col">Payment lines</th>
                    <th scope="col">Balance</th>
                    <th scope="col">Can be given</th>
                  </tr>
                </thead>
                <tbody>
                  {(unattributed.data ?? []).map((row) => (
                    <tr key={`${row.entity}-${row.entityId}`}>
                      <td>{plainWords(row.entity)}</td>
                      <td>
                        {plainWords(row.ownerClass) ?? '—'}
                        <span className="mn-inst__secondary">
                          {shortReference(row.ownerReference)}
                        </span>
                      </td>
                      <td>{row.currency}</td>
                      <td>{plainWords(row.status)}</td>
                      <td className="mn-inst__mono">{row.ledgerLineCount}</td>
                      <td>{formatFinancialAmount(row.balanceMinor, row.currency)}</td>
                      <td>
                        {row.ledgerLineCount > 0 ? (
                          <StatusBadge tone="warning">Has transactions, cannot move</StatusBadge>
                        ) : (
                          <StatusBadge tone="info">Can be given, with approval</StatusBadge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollRegion>
          )}
        </section>
      ) : null}

      {error ? (
        <Alert tone="danger" title="Not done">
          {error}
        </Alert>
      ) : null}
      {notice ? (
        <Alert tone="success" title="Financial accounts">
          {notice}
        </Alert>
      ) : null}
    </div>
  );
};
