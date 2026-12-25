import { PersonName } from './PersonName';
import { plainWords } from '../utils/plain-words';
import { RecordNumber } from './RecordNumber';
import React, { useEffect, useRef, useState } from 'react';
import { WorkspaceDrawer } from '../design-system/WorkspaceDrawer';
import { EmptyState, ErrorState, LoadingState } from '../design-system/workflow-states';
import { ApiClient } from '../services/api-client';
import { CustomerComplianceCaseRow, validCustomerCase } from '../utils/compliance-case';
import { lagosDateTime } from '../utils/display-time';
import { RecordPicker } from './RecordPicker';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface CaseCommentItem {
  id: string;
  caseId: string;
  actor: string;
  comment: string;
  createdAt: string;
}

interface CaseEvidenceItem {
  id: string;
  caseId: string;
  documentName: string;
  documentType: string;
  reference: string;
  uploadedBy: string;
  createdAt: string;
}

interface CaseAssignmentItem {
  id: string;
  caseId: string;
  assignedTo: string;
  assignedBy: string;
  createdAt: string;
}

interface CaseHistoryItem {
  id: string;
  caseId: string;
  action: string;
  actor: string;
  fromStatus: string | null;
  toStatus: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

function fmtDate(val?: string | null): string {
  if (typeof val === 'string' && Number.isFinite(Date.parse(val))) {
    return lagosDateTime(val);
  }
  return 'Not recorded';
}

export function ComplianceCaseDrawer({
  record,
  onClose,
  canMutate = false,
  principalId,
  onCaseUpdated,
  onQueueChanged,
  onNavigateToCustomer,
  onNavigateToKycReview,
  onNavigateToSupport,
}: {
  record: CustomerComplianceCaseRow;
  onClose: () => void;
  canMutate?: boolean;
  principalId?: string;
  onQueueChanged?: () => void;
  onCaseUpdated?: (updated: CustomerComplianceCaseRow) => void;
  onNavigateToCustomer?: (customerId: string) => void;
  onNavigateToKycReview?: (customerId: string) => void;
  onNavigateToSupport?: (customerId: string) => void;
}) {
  const [activeRecord, setActiveRecord] = useState<CustomerComplianceCaseRow>(record);
  const [comments, setComments] = useState<CaseCommentItem[] | null>(null);
  const [evidence, setEvidence] = useState<CaseEvidenceItem[] | null>(null);
  const [assignments, setAssignments] = useState<CaseAssignmentItem[] | null>(null);
  const [history, setHistory] = useState<CaseHistoryItem[] | null>(null);
  const [detailError, setDetailError] = useState('');
  const [subresourceErrors, setSubresourceErrors] = useState<Record<string, string>>({});
  const [subresourceLoading, setSubresourceLoading] = useState(false);

  const [nextStatus, setNextStatus] = useState(record.status);
  const [resolution, setResolution] = useState(record.resolution ?? '');
  const [assigneeInput, setAssigneeInput] = useState(record.assignedTo ?? '');
  const [commentText, setCommentText] = useState('');
  const [docName, setDocName] = useState('');
  const [docType, setDocType] = useState('SCREENING_REPORT');
  const [docRef, setDocRef] = useState('');

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState('');
  const [actionErr, setActionErr] = useState('');
  const reqGen = useRef(0);

  const isPersistedUuidCase = UUID_RE.test(record.customerId) && UUID_RE.test(record.id);

  const loadSubresources = async (
    customerId: string,
    caseId: string,
    options?: { syncDraftFields?: boolean },
  ) => {
    if (!UUID_RE.test(customerId) || !UUID_RE.test(caseId)) return;
    const syncDraftFields = options?.syncDraftFields ?? true;
    const gen = ++reqGen.current;
    setSubresourceLoading(true);
    const base = `/customers/${encodeURIComponent(customerId)}/compliance-cases/${encodeURIComponent(caseId)}`;
    // Each subresource is an independent read. A failure is an error for
    // that section only — never "none recorded yet" — and a previous
    // case's rows are cleared before this read starts.
    setComments(null);
    setEvidence(null);
    setAssignments(null);
    setHistory(null);
    setDetailError('');
    setSubresourceErrors({});
    const read = async (path: string) => {
      try {
        return { value: await ApiClient.get(path), error: '' };
      } catch (err: any) {
        return { value: null, error: err?.message || 'This record could not be loaded.' };
      }
    };
    const verifiedList = <T extends { id: string; caseId: string }>(result: {
      value: unknown;
      error: string;
    }): { items: T[] | null; error: string } => {
      if (result.error) return { items: null, error: result.error };
      if (
        !Array.isArray(result.value) ||
        result.value.some(
          (item) =>
            !item ||
            typeof item !== 'object' ||
            typeof item.id !== 'string' ||
            !item.id ||
            item.caseId !== caseId,
        )
      ) {
        return { items: null, error: 'This record could not be verified. Try again.' };
      }
      return { items: result.value as T[], error: '' };
    };
    try {
      const [detailResult, commentsResult, evidenceResult, assignmentsResult, historyResult] =
        await Promise.all([
          read(base),
          read(`${base}/comments`),
          read(`${base}/evidence`),
          read(`${base}/assignments`),
          read(`${base}/history`),
        ]);
      if (gen !== reqGen.current) return;
      const detailRes = detailResult.value;
      if (
        validCustomerCase(detailRes, customerId) &&
        detailRes.id === caseId &&
        detailRes.category === record.category
      ) {
        const detail = detailRes;
        const mergedRecord: CustomerComplianceCaseRow = {
          ...record,
          ...detail,
          customerReference: detail.customerReference ?? record.customerReference,
          customerDisplayName: detail.customerDisplayName ?? record.customerDisplayName,
        };
        setActiveRecord((prev) => ({
          ...prev,
          ...detail,
          customerReference: prev.customerReference ?? record.customerReference,
          customerDisplayName: prev.customerDisplayName ?? record.customerDisplayName,
        }));
        onCaseUpdated?.(mergedRecord);
        if (syncDraftFields) {
          setNextStatus((prev) => (prev === record.status ? detail.status : prev));
          setResolution((prev) => prev || detail.resolution || '');
          setAssigneeInput((prev) => prev || detail.assignedTo || '');
        }
      } else {
        setActiveRecord((prev) => ({ ...prev, allowedNextStatuses: undefined }));
        setDetailError(
          detailResult.error ||
            'The case detail could not be verified, so allowed transitions are not shown.',
        );
      }
      const commentsList = verifiedList<CaseCommentItem>(commentsResult);
      const evidenceList = verifiedList<CaseEvidenceItem>(evidenceResult);
      const assignmentsList = verifiedList<CaseAssignmentItem>(assignmentsResult);
      const historyList = verifiedList<CaseHistoryItem>(historyResult);
      setComments(commentsList.items);
      setEvidence(evidenceList.items);
      setAssignments(assignmentsList.items);
      setHistory(historyList.items);
      setSubresourceErrors({
        comments: commentsList.error,
        evidence: evidenceList.error,
        assignments: assignmentsList.error,
        history: historyList.error,
      });
    } finally {
      if (gen === reqGen.current) setSubresourceLoading(false);
    }
  };

  useEffect(() => {
    setActiveRecord(record);
    setNextStatus(record.status);
    setResolution(record.resolution ?? '');
    setAssigneeInput(record.assignedTo ?? '');
    setActionMsg('');
    setActionErr('');
    setComments(null);
    setEvidence(null);
    setAssignments(null);
    setHistory(null);
    setDetailError('');
    setSubresourceErrors({});
    if (isPersistedUuidCase) {
      void loadSubresources(record.customerId, record.id);
    }
    return () => {
      reqGen.current += 1;
    };
  }, [record.customerId, record.id]);

  const isClosed = activeRecord.status === 'CLOSED';
  const allowCaseEdits = Boolean(canMutate && !isClosed);
  const basePath = `/customers/${encodeURIComponent(activeRecord.customerId)}/compliance-cases/${encodeURIComponent(activeRecord.id)}`;

  // The detail and PATCH receipt carry the same transition list used by the locked write.
  // A list row (or an older server) without this fact is not permission to guess transitions.
  const supplied = activeRecord.allowedNextStatuses;
  const transitions =
    Array.isArray(supplied) &&
    supplied.every((st) => typeof st === 'string' && st.trim() && st !== activeRecord.status)
      ? supplied
      : null;
  const statusAllowed =
    Array.isArray(transitions) &&
    (nextStatus === activeRecord.status
      ? Boolean(resolution.trim()) && resolution.trim() !== (activeRecord.resolution ?? '')
      : transitions.includes(nextStatus));

  const handleStatusUpdate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!allowCaseEdits || busyAction || !statusAllowed) return;
    setBusyAction('status');
    setActionErr('');
    setActionMsg('');
    try {
      const payload: Record<string, unknown> = { status: nextStatus };
      if (resolution.trim()) payload.resolution = resolution.trim();
      if (typeof activeRecord.version === 'number') payload.version = activeRecord.version;
      const updated = await ApiClient.patch<CustomerComplianceCaseRow>(basePath, payload);
      if (
        !validCustomerCase(updated, activeRecord.customerId) ||
        updated.id !== activeRecord.id ||
        updated.category !== activeRecord.category ||
        updated.status !== nextStatus ||
        (typeof activeRecord.version === 'number' && updated.version !== activeRecord.version + 1)
      ) {
        throw new Error('Case update response did not match the requested record.');
      }
      const next = {
        ...activeRecord,
        ...updated,
        allowedNextStatuses: updated.allowedNextStatuses,
      };
      setActiveRecord(next);
      setNextStatus(next.status);
      setResolution(next.resolution ?? '');
      onCaseUpdated?.(next);
      onQueueChanged?.();
      setActionMsg(`Case updated to ${plainWords(next.status)}.`);
      if (isPersistedUuidCase)
        await loadSubresources(next.customerId, next.id, { syncDraftFields: false });
    } catch (err: any) {
      setActionErr(err?.message || 'Failed to update compliance case.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAssign = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!allowCaseEdits || busyAction || !assigneeInput.trim()) return;
    setBusyAction('assign');
    setActionErr('');
    setActionMsg('');
    try {
      const receipt = await ApiClient.post<CaseAssignmentItem>(`${basePath}/assignment`, {
        assignedTo: assigneeInput.trim(),
      });
      if (receipt?.caseId !== activeRecord.id || receipt.assignedTo !== assigneeInput.trim())
        throw new Error('We could not confirm the assignment. Refresh and check.');
      const next = {
        ...activeRecord,
        assignedTo: assigneeInput.trim(),
        // Re-read the version after assignment instead of predicting a database revision.
        allowedNextStatuses: undefined,
      };
      setActiveRecord(next);
      onCaseUpdated?.(next);
      onQueueChanged?.();
      setActionMsg(`Assigned case to ${assigneeInput.trim()}.`);
      if (isPersistedUuidCase)
        await loadSubresources(activeRecord.customerId, activeRecord.id, {
          syncDraftFields: false,
        });
    } catch (err: any) {
      setActionErr(err?.message || 'Failed to assign compliance case.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddComment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!allowCaseEdits || busyAction || !commentText.trim()) return;
    setBusyAction('comment');
    setActionErr('');
    setActionMsg('');
    try {
      await ApiClient.post(`${basePath}/comment`, {
        comment: commentText.trim(),
      });
      setCommentText('');
      setActionMsg('Investigation comment recorded.');
      if (isPersistedUuidCase)
        await loadSubresources(activeRecord.customerId, activeRecord.id, {
          syncDraftFields: false,
        });
    } catch (err: any) {
      setActionErr(err?.message || 'Failed to record case comment.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddEvidence = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!allowCaseEdits || busyAction || !docName.trim() || !docRef.trim()) return;
    setBusyAction('evidence');
    setActionErr('');
    setActionMsg('');
    try {
      await ApiClient.post(`${basePath}/evidence`, {
        documentName: docName.trim(),
        documentType: docType.trim(),
        reference: docRef.trim(),
      });
      setDocName('');
      setDocRef('');
      setActionMsg('Case evidence attached.');
      if (isPersistedUuidCase)
        await loadSubresources(activeRecord.customerId, activeRecord.id, {
          syncDraftFields: false,
        });
    } catch (err: any) {
      setActionErr(err?.message || 'Failed to attach case evidence.');
    } finally {
      setBusyAction(null);
    }
  };

  const opened = fmtDate(activeRecord.openedAt);

  return (
    <WorkspaceDrawer label="Case details" className="compliance-case-drawer" onDismiss={onClose}>
      <header className="compliance-case-drawer__header">
        <div>
          <p className="compliance-workspace__eyebrow">AUTHORIZED CASE RECORD</p>
          <h2>Case investigation</h2>
          <p className="compliance-case-drawer__case-number">{activeRecord.caseNumber}</p>
        </div>
        <button type="button" className="compliance-case-detail" onClick={onClose}>
          Close
        </button>
      </header>
      <div className="compliance-case-drawer__body">
        <p>
          {canMutate
            ? isClosed
              ? 'This case is closed. It can be read but not changed.'
              : 'Authorized compliance case workspace — status transitions, assignment, evidence, comments, and history.'
            : 'Case details for this customer.'}
        </p>

        {(onNavigateToCustomer || onNavigateToKycReview || onNavigateToSupport) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            {onNavigateToCustomer && (
              <button
                type="button"
                className="compliance-case-detail"
                onClick={() => onNavigateToCustomer(activeRecord.customerId)}
              >
                Open customer
              </button>
            )}
            {onNavigateToKycReview && (
              <button
                type="button"
                className="compliance-case-detail"
                onClick={() => onNavigateToKycReview(activeRecord.customerId)}
              >
                Open KYC Review
              </button>
            )}
            {onNavigateToSupport && (
              <button
                type="button"
                className="compliance-case-detail"
                onClick={() => onNavigateToSupport(activeRecord.customerId)}
              >
                Open Support Tickets
              </button>
            )}
          </div>
        )}

        <section
          className="compliance-case-drawer__overview"
          aria-labelledby="case-overview-heading"
        >
          <h3 id="case-overview-heading">Case overview</h3>
          <dl>
            <div>
              <dt>Customer</dt>
              <dd>
                {activeRecord.customerDisplayName || activeRecord.customerReference || 'Customer'}
                <span className="compliance-case-drawer__fact-detail">
                  {<RecordNumber value={activeRecord.customerId} />}
                </span>
              </dd>
            </div>
            <div>
              <dt>Category</dt>
              <dd>{plainWords(activeRecord.category)}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>{plainWords(activeRecord.status)}</dd>
            </div>
            <div>
              <dt>Severity</dt>
              <dd>{plainWords(activeRecord.severity)}</dd>
            </div>
            <div>
              <dt>Assigned to</dt>
              <dd>
                <PersonName id={activeRecord.assignedTo} none="Nobody yet" />
              </dd>
            </div>
            <div>
              <dt>Resolution</dt>
              <dd>{activeRecord.resolution || 'Not recorded'}</dd>
            </div>
            <div>
              <dt>Opened</dt>
              <dd>{opened}</dd>
            </div>
            {activeRecord.closedAt && (
              <div>
                <dt>Closed</dt>
                <dd>{fmtDate(activeRecord.closedAt)}</dd>
              </div>
            )}
            <div>
              <dt>Case</dt>
              <dd className="compliance-case-drawer__identifier">
                {<RecordNumber value={activeRecord.id} />}
              </dd>
            </div>
          </dl>
        </section>

        {actionMsg && (
          <div
            className="compliance-workspace__state compliance-workspace__state--success"
            role="status"
            style={{ marginTop: 12 }}
          >
            {actionMsg}
          </div>
        )}
        {actionErr && (
          <div
            className="compliance-workspace__state compliance-workspace__state--error"
            role="alert"
            style={{ marginTop: 12 }}
          >
            {actionErr}
          </div>
        )}

        {detailError && isPersistedUuidCase && (
          <ErrorState
            title="Case detail could not be verified"
            description={detailError}
            onRetry={() => void loadSubresources(record.customerId, record.id)}
            retryLabel="Reload case detail"
          />
        )}

        <div className="compliance-case-drawer__workspace">
          {allowCaseEdits && (
            <section
              className="compliance-case-drawer__actions"
              aria-label="Permitted case actions"
            >
              <form
                onSubmit={handleStatusUpdate}
                style={cardStyle}
                aria-label="Update case status and resolution"
              >
                <h3 style={subheadStyle}>Status &amp; resolution</h3>
                <p style={mutedStyle}>
                  {transitions
                    ? `Only transitions allowed from ${plainWords(activeRecord.status)} are listed.`
                    : 'Allowed transitions have not been verified for this case.'}
                </p>
                <div style={{ display: 'grid', gap: 8 }}>
                  <label style={labelStyle}>
                    Case status
                    <select
                      aria-label="Case status"
                      value={nextStatus}
                      onChange={(e) => setNextStatus(e.target.value)}
                      disabled={Boolean(busyAction)}
                      style={fieldStyle}
                    >
                      {[activeRecord.status, ...(transitions ?? [])].map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label style={labelStyle}>
                    What was decided
                    <input
                      aria-label="Case resolution"
                      value={resolution}
                      onChange={(e) => setResolution(e.target.value)}
                      placeholder="Say what was decided and why"
                      disabled={Boolean(busyAction)}
                      style={fieldStyle}
                    />
                  </label>
                  <div>
                    <button
                      type="submit"
                      className="compliance-case-detail"
                      disabled={Boolean(busyAction) || !statusAllowed}
                    >
                      {busyAction === 'status' ? 'Updating…' : 'Save case status'}
                    </button>
                  </div>
                </div>
              </form>

              <form onSubmit={handleAssign} style={cardStyle} aria-label="Assign compliance case">
                <h3 style={subheadStyle}>Investigator assignment</h3>
                <p style={mutedStyle}>
                  Take the case yourself, or find a colleague by name or email.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
                  <div style={{ flex: '1 1 220px' }}>
                    <RecordPicker
                      kind="staff"
                      label="Investigator"
                      value={assigneeInput}
                      selectedLabel={
                        assigneeInput && assigneeInput === principalId ? 'You' : undefined
                      }
                      onChange={(id) => setAssigneeInput(id)}
                      disabled={Boolean(busyAction)}
                    />
                  </div>
                  {principalId && (
                    <button
                      type="button"
                      className="compliance-case-detail"
                      disabled={Boolean(busyAction)}
                      onClick={() => setAssigneeInput(principalId)}
                    >
                      Assign to me
                    </button>
                  )}
                  <button
                    type="submit"
                    className="compliance-case-detail"
                    disabled={Boolean(busyAction) || !assigneeInput.trim()}
                  >
                    {busyAction === 'assign' ? 'Assigning…' : 'Save assignment'}
                  </button>
                </div>
              </form>

              <form
                onSubmit={handleAddEvidence}
                style={cardStyle}
                aria-label="Attach case evidence"
              >
                <h3 style={subheadStyle}>Attach structured evidence</h3>
                <div style={{ display: 'grid', gap: 8 }}>
                  <label style={labelStyle}>
                    Document name
                    <input
                      aria-label="Evidence document name"
                      value={docName}
                      onChange={(e) => setDocName(e.target.value)}
                      placeholder="e.g. Sanctions screening hit packet"
                      disabled={Boolean(busyAction)}
                      style={fieldStyle}
                    />
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <label style={labelStyle}>
                      Document type
                      <select
                        aria-label="Evidence document type"
                        value={docType}
                        onChange={(e) => setDocType(e.target.value)}
                        disabled={Boolean(busyAction)}
                        style={fieldStyle}
                      >
                        <option value="SCREENING_REPORT">Name check report</option>
                        <option value="TRANSACTION_EXTRACT">List of transactions</option>
                        <option value="IDENTITY_ATTESTATION">Proof of identity</option>
                        <option value="ADDRESS_VERIFICATION">Address check</option>
                        <option value="CUSTOMER_STATEMENT">Customer’s statement</option>
                        <option value="REGULATORY_FILING">Report to a regulator</option>
                      </select>
                    </label>
                    <label style={labelStyle}>
                      Evidence reference
                      <input
                        aria-label="Evidence reference"
                        value={docRef}
                        onChange={(e) => setDocRef(e.target.value)}
                        placeholder="EVD-2026-001"
                        disabled={Boolean(busyAction)}
                        style={fieldStyle}
                      />
                    </label>
                  </div>
                  <div>
                    <button
                      type="submit"
                      className="compliance-case-detail"
                      disabled={Boolean(busyAction) || !docName.trim() || !docRef.trim()}
                    >
                      {busyAction === 'evidence' ? 'Attaching…' : 'Attach evidence'}
                    </button>
                  </div>
                </div>
              </form>

              <form
                onSubmit={handleAddComment}
                style={cardStyle}
                aria-label="Add investigation comment"
              >
                <h3 style={subheadStyle}>Add investigation comment</h3>
                <div style={{ display: 'grid', gap: 8 }}>
                  <label style={labelStyle}>
                    Investigation comment
                    <textarea
                      aria-label="Investigation comment"
                      rows={3}
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                      placeholder="Record factual review findings, screening analysis, or escalation context…"
                      disabled={Boolean(busyAction)}
                      style={fieldStyle}
                    />
                  </label>
                  <div>
                    <button
                      type="submit"
                      className="compliance-case-detail"
                      disabled={Boolean(busyAction) || !commentText.trim()}
                    >
                      {busyAction === 'comment' ? 'Posting…' : 'Post comment'}
                    </button>
                  </div>
                </div>
              </form>
            </section>
          )}

          {isPersistedUuidCase && (
            <aside
              className="compliance-case-drawer__activity"
              aria-label="Case evidence and activity"
            >
              {subresourceLoading && (
                <LoadingState label="Loading case activity & trail…" rows={3} />
              )}

              <section style={cardStyle} aria-label="Case evidence records">
                <h3 style={subheadStyle}>
                  Attached evidence{evidence ? ` (${evidence.length})` : ''}
                </h3>
                {subresourceErrors.evidence ? (
                  <ErrorState
                    title="Case evidence could not be loaded"
                    description={subresourceErrors.evidence}
                    onRetry={() => void loadSubresources(record.customerId, record.id)}
                    retryLabel="Reload case evidence"
                  />
                ) : evidence && evidence.length === 0 ? (
                  <EmptyState
                    title="No evidence references attached yet"
                    description="No evidence yet."
                  />
                ) : evidence ? (
                  <ul style={listStyle}>
                    {evidence.map((ev) => (
                      <li key={ev.id} style={itemStyle}>
                        <strong>{ev.documentName}</strong> ·{' '}
                        <code>{plainWords(ev.documentType)}</code> · Ref:{' '}
                        <code>{ev.reference}</code>
                        <div style={metaStyle}>
                          Uploaded by <PersonName id={ev.uploadedBy} /> · {fmtDate(ev.createdAt)}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>

              <section style={cardStyle} aria-label="Case investigation comments">
                <h3 style={subheadStyle}>
                  Investigation comments{comments ? ` (${comments.length})` : ''}
                </h3>
                {subresourceErrors.comments ? (
                  <ErrorState
                    title="Investigation comments could not be loaded"
                    description={subresourceErrors.comments}
                    onRetry={() => void loadSubresources(record.customerId, record.id)}
                    retryLabel="Reload investigation comments"
                  />
                ) : comments && comments.length === 0 ? (
                  <EmptyState
                    title="No investigation comments recorded yet"
                    description="No comments yet."
                  />
                ) : comments ? (
                  <ul style={listStyle}>
                    {comments.map((cm) => (
                      <li key={cm.id} style={itemStyle}>
                        <div>{cm.comment}</div>
                        <div style={metaStyle}>
                          <PersonName id={cm.actor} /> · {fmtDate(cm.createdAt)}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>

              <section style={cardStyle} aria-label="Case assignment log">
                <h3 style={subheadStyle}>
                  Assignment history{assignments ? ` (${assignments.length})` : ''}
                </h3>
                {subresourceErrors.assignments ? (
                  <ErrorState
                    title="Assignment history could not be loaded"
                    description={subresourceErrors.assignments}
                    onRetry={() => void loadSubresources(record.customerId, record.id)}
                    retryLabel="Reload assignment history"
                  />
                ) : assignments && assignments.length === 0 ? (
                  <EmptyState
                    title="No investigator assignments recorded yet"
                    description="Not assigned to anyone yet."
                  />
                ) : assignments ? (
                  <ul style={listStyle}>
                    {assignments.map((asgn) => (
                      <li key={asgn.id} style={itemStyle}>
                        Assigned to <PersonName id={asgn.assignedTo} /> by{' '}
                        <PersonName id={asgn.assignedBy} />
                        <div style={metaStyle}>{fmtDate(asgn.createdAt)}</div>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>

              <section style={cardStyle} aria-label="What happened, in order">
                <h3 style={subheadStyle}>History{history ? ` (${history.length})` : ''}</h3>
                {subresourceErrors.history ? (
                  <ErrorState
                    title="Case history could not be loaded"
                    description={subresourceErrors.history}
                    onRetry={() => void loadSubresources(record.customerId, record.id)}
                    retryLabel="Reload case history"
                  />
                ) : history && history.length === 0 ? (
                  <EmptyState title="No history yet" description="No history yet." />
                ) : history ? (
                  <ul style={listStyle}>
                    {history.map((h) => (
                      <li key={h.id} style={itemStyle}>
                        <strong>{plainWords(h.action)}</strong>
                        {h.fromStatus || h.toStatus
                          ? ` (${h.fromStatus ?? '—'} → ${h.toStatus ?? '—'})`
                          : ''}
                        <div style={metaStyle}>
                          By <PersonName id={h.actor} /> · {fmtDate(h.createdAt)}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>
            </aside>
          )}
        </div>
      </div>
    </WorkspaceDrawer>
  );
}

const cardStyle: React.CSSProperties = {
  border: '1px solid #E2E8F0',
  borderRadius: 8,
  padding: 12,
  background: '#F8FAFC',
};

const subheadStyle: React.CSSProperties = {
  margin: '0 0 8px',
  fontSize: 13,
  fontWeight: 600,
  color: '#0F172A',
};

const labelStyle: React.CSSProperties = {
  display: 'grid',
  gap: 4,
  fontSize: 12,
  fontWeight: 500,
  color: '#334155',
};

const fieldStyle: React.CSSProperties = {
  padding: '6px 8px',
  borderRadius: 6,
  border: '1px solid #CBD5E1',
  fontSize: 13,
  background: '#FFFFFF',
};

const listStyle: React.CSSProperties = {
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'grid',
  gap: 8,
};

const itemStyle: React.CSSProperties = {
  padding: '8px 10px',
  borderRadius: 6,
  background: '#FFFFFF',
  border: '1px solid #E2E8F0',
  fontSize: 13,
};

const metaStyle: React.CSSProperties = {
  fontSize: 11,
  color: '#64748B',
  marginTop: 4,
};

const mutedStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 12,
  color: '#64748B',
};
