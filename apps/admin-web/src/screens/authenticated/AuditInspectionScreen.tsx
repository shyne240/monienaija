import React, { useCallback, useEffect, useRef, useState } from 'react';

import { Button, Field, PageHeader } from '../../design-system/primitives';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../design-system/workflow-states';
import {
  StructuredColumn,
  StructuredKeyValueList,
  StructuredRecordTable,
} from '../../components/StructuredData';
import {
  Arena4OperationsApi,
  describeHttpError,
  type AuditInspectionDetail,
  type AuditInspectionPage,
} from '../../services/arena4-operations-api';
import { useAuthStore } from '../../store/auth-store';
import './arena4-operations.css';
import { ACTIVITY_KINDS, activityPerson, activityWords } from '../../utils/activity-words';
import { plainWords } from '../../utils/plain-words';
import { lagosDateTime } from '../../utils/display-time';

/**
 * ARENA 4 — Operational Audit inspection (read-only).
 *
 * Actor, action, resource, timestamp, outcome, institution scope and approval history over the
 * authoritative append-only audit store. The server already excludes customer-preference and
 * compliance-case records and provider-secret metadata by default, and masks credential-shaped
 * values; this screen displays that projection and cannot opt out of it.
 */

const AUDIT_COLUMNS: StructuredColumn[] = [
  { key: 'occurredAt', label: 'When' },
  {
    key: 'actor',
    label: 'Who',
    render: (value, row) => activityPerson(String(value ?? ''), row.actorName as string | null),
  },
  {
    key: 'action',
    label: 'What happened',
    render: (value, row) => activityWords(String(row.entityType ?? ''), String(value ?? '')),
  },
  {
    key: 'aboutName',
    label: 'Customer',
    render: (value) => (typeof value === 'string' && value ? value : '—'),
  },
];

const OUTCOME_OPTIONS = [
  { value: '', label: 'Any result' },
  { value: 'ALLOWED', label: 'Allowed' },
  { value: 'DENIED', label: 'Refused' },
  { value: 'RECORDED', label: 'Recorded' },
];

interface Filters {
  person: string;
  pageViews: boolean;
  actor: string;
  action: string;
  entityType: string;
  entityId: string;
  correlationId: string;
  outcome: string;
  institutionId: string;
  from: string;
  to: string;
}

const emptyFilters = (): Filters => ({
  person: '',
  pageViews: false,
  actor: '',
  action: '',
  entityType: '',
  entityId: '',
  correlationId: '',
  outcome: '',
  institutionId: '',
  from: '',
  to: '',
});

/**
 * Time-window shortcuts. A blank date pair means "no bound", which is not the same question as
 * "today" — so the presets write real timestamps instead of pretending to be a filter mode, and the
 * applied-filter line always shows what was actually sent.
 */
const rangeFor = (hours: number): { from: string; to: string } => {
  const to = new Date();
  const from = new Date(to.getTime() - hours * 60 * 60 * 1000);
  const local = (value: Date) =>
    new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  return { from: local(from), to: local(to) };
};

/**
 * A page the console cannot verify is reported as a failure, never as an empty result set.
 *
 * The distinction is the whole point of this check: `data: []` and `data: undefined` render
 * identically if nothing looks at them, and only one of them means "the audit store answered and
 * found nothing". Pagination is verified against the requested page and limit for the same reason the
 * delivery and receipt reads do it — a response echoed from a different query is not an answer to
 * this one, and a row without an id or timestamp cannot be opened or aged.
 */
const isVerifiedAuditPage = (
  value: unknown,
  limit: number,
  pageNumber: number,
): value is AuditInspectionPage => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  if (!Array.isArray(candidate.data)) return false;
  if (
    typeof candidate.total !== 'number' ||
    !Number.isSafeInteger(candidate.total) ||
    candidate.total < 0
  )
    return false;
  if (candidate.page !== pageNumber || candidate.limit !== limit) return false;
  if (typeof candidate.totalPages !== 'number' || !Number.isSafeInteger(candidate.totalPages))
    return false;
  if (candidate.data.length > limit) return false;
  // The page must be internally consistent: `total` is the whole result set, so the rows on this
  // page can never outnumber it, and the last page must account for what `total` claims.
  if (candidate.data.length > candidate.total) return false;
  if (typeof candidate.accessMode !== 'string' || !candidate.accessMode) return false;
  if (
    !Array.isArray(candidate.excludedCategories) ||
    candidate.excludedCategories.some((entry) => typeof entry !== 'string')
  )
    return false;
  const expectedPages = candidate.total === 0 ? 0 : Math.ceil(candidate.total / limit);
  if (candidate.totalPages !== expectedPages) return false;
  return candidate.data.every(
    (row) =>
      Boolean(row) &&
      typeof row === 'object' &&
      typeof (row as Record<string, unknown>).id === 'string' &&
      Boolean((row as Record<string, unknown>).id) &&
      typeof (row as Record<string, unknown>).occurredAt === 'string',
  );
};

export const AuditInspectionScreen: React.FC = () => {
  const scopes = useAuthStore((state) => state.principal?.scopes);
  const canView = (scopes?.includes('audit.view') && scopes?.includes('audit.search')) ?? false;
  return canView ? (
    <AuditInspectionWorkspace />
  ) : (
    <DeniedState
      title="Audit inspection unavailable"
      description="This workspace requires both the audit.view and audit.search authorization functions. No audit records are shown here."
      requiredFunction="audit.view"
    />
  );
};

const PAGE_LIMIT = 25;

const AuditInspectionWorkspace: React.FC = () => {
  const [page, setPage] = useState<AuditInspectionPage | null>(null);
  const [detail, setDetail] = useState<AuditInspectionDetail | null>(null);
  const [filters, setFilters] = useState<Filters>(emptyFilters());
  const [applied, setApplied] = useState<Filters>(emptyFilters());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [detailLoading, setDetailLoading] = useState(false);

  /**
   * Every list read and every detail read carries the sequence number it was issued under
   * (Arena 11A Group 2.2 — "prevent late responses from replacing newer results").
   *
   * Measured defect: results and detail from an earlier search stayed on screen after an empty
   * search and after a rejected one, and a slow response for an old search could land on top of
   * the newer search the operator had already run. A response is now applied only while it still
   * owns the newest read for its own kind, so a stale answer is dropped rather than rendered.
   */
  const listSequence = useRef(0);
  const detailSequence = useRef(0);

  const load = useCallback(async (criteria: Filters, pageNumber = 1) => {
    const sequence = listSequence.current + 1;
    listSequence.current = sequence;
    // A new search invalidates what is on screen *before* its own request is sent: previous rows
    // and the detail opened from them are never presented as this search's result.
    detailSequence.current += 1;
    setDetail(null);
    setDetailError('');
    setDetailLoading(false);
    setPage(null);
    setLoading(true);
    setError('');
    try {
      const next = await Arena4OperationsApi.auditInspection({
        actor: criteria.actor,
        action: criteria.action,
        entityType: criteria.entityType,
        entityId: criteria.entityId,
        correlationId: criteria.correlationId,
        outcome: criteria.outcome,
        institutionId: criteria.institutionId,
        from: criteria.from ? new Date(criteria.from).toISOString() : undefined,
        to: criteria.to ? new Date(criteria.to).toISOString() : undefined,
        person: criteria.person.trim() || undefined,
        // Page views stay out of the list until asked for, or until refusals or views are searched.
        actionsOnly: criteria.pageViews || criteria.outcome ? undefined : 'true',
        page: pageNumber,
        limit: PAGE_LIMIT,
      });
      if (listSequence.current !== sequence) return;
      if (!isVerifiedAuditPage(next, PAGE_LIMIT, pageNumber)) {
        // Stated separately from a transport failure on purpose: "the request worked and the answer is
        // unreadable" and "the request did not work" send the operator to different places.
        setError(
          'The audit response could not be verified against this request, so no records are shown. This is a read failure, not a search that found nothing.',
        );
        return;
      }
      setPage(next);
    } catch (loadError) {
      if (listSequence.current !== sequence) return;
      setError(describeHttpError(loadError, 'Audit records could not be loaded.'));
    } finally {
      if (listSequence.current === sequence) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(applied);
  }, [applied, load]);

  const openDetail = async (row: Record<string, unknown>) => {
    const id = typeof row.id === 'string' ? row.id : '';
    if (!id) return;
    const sequence = detailSequence.current + 1;
    detailSequence.current = sequence;
    setDetail(null);
    setDetailError('');
    setDetailLoading(true);
    try {
      const next = await Arena4OperationsApi.auditInspectionDetail(id);
      if (detailSequence.current !== sequence) return;
      if (
        !next ||
        next.event?.id !== id ||
        !Array.isArray(next.approvalHistory) ||
        !Array.isArray(next.relatedEvents)
      ) {
        setDetailError(
          'The audit detail did not match the selected record, so it was not displayed. Open the record again to retry.',
        );
        return;
      }
      setDetail(next);
    } catch (detailFailure) {
      if (detailSequence.current !== sequence) return;
      setDetail(null);
      setDetailError(describeHttpError(detailFailure, 'This audit record could not be inspected.'));
    } finally {
      if (detailSequence.current === sequence) setDetailLoading(false);
    }
  };

  const nameOf = (id: string) => page?.data.find((row) => row.actor === id)?.actorName;

  return (
    <section className="a4-ops" aria-label="Operational audit inspection">
      <PageHeader
        breadcrumb={['Settings', 'Activity log']}
        title="Activity log"
        description="Who did what, and when."
      />

      {error ? (
        <ErrorState
          title="The activity log could not be loaded"
          description={error}
          onRetry={() => void load(applied)}
          retryLabel="Try again"
        />
      ) : null}

      <form
        className="a4-ops__filters"
        onSubmit={(event) => {
          event.preventDefault();
          setApplied({ ...filters });
        }}
      >
        <Field label="Person" htmlFor="a4-audit-person">
          <input
            id="a4-audit-person"
            type="search"
            value={filters.person}
            placeholder="Phone number, customer or staff name"
            onChange={(event) => setFilters({ ...filters, person: event.target.value })}
          />
        </Field>
        <Field label="Kind of activity" htmlFor="a4-audit-kind">
          <select
            id="a4-audit-kind"
            value={
              ACTIVITY_KINDS.some((kind) => kind.value === filters.entityType)
                ? filters.entityType
                : ''
            }
            onChange={(event) => setFilters({ ...filters, entityType: event.target.value })}
          >
            {ACTIVITY_KINDS.map((kind) => (
              <option key={kind.value || 'ALL'} value={kind.value}>
                {kind.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="From" htmlFor="a4-audit-from">
          <input
            id="a4-audit-from"
            type="datetime-local"
            value={filters.from}
            onChange={(event) => setFilters({ ...filters, from: event.target.value })}
          />
        </Field>
        <Field label="To" htmlFor="a4-audit-to">
          <input
            id="a4-audit-to"
            type="datetime-local"
            value={filters.to}
            onChange={(event) => setFilters({ ...filters, to: event.target.value })}
          />
        </Field>
        <fieldset className="a4-ops__ranges">
          <legend>Quick dates</legend>
          <Button
            type="button"
            size="sm"
            onClick={() => setFilters({ ...filters, ...rangeFor(24) })}
          >
            Last 24 hours
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => setFilters({ ...filters, ...rangeFor(24 * 7) })}
          >
            Last 7 days
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => setFilters({ ...filters, from: '', to: '' })}
          >
            Any time
          </Button>
        </fieldset>
        <label className="a4-ops__check">
          <input
            type="checkbox"
            checked={filters.pageViews}
            onChange={(event) => setFilters({ ...filters, pageViews: event.target.checked })}
          />
          Also show every page staff opened
        </label>
        <details className="mn-more a4-ops__more">
          <summary>More filters</summary>
          <div className="a4-ops__filters">
            <Field label="Who (system ID)" htmlFor="a4-audit-actor">
              <input
                id="a4-audit-actor"
                value={filters.actor}
                onChange={(event) => setFilters({ ...filters, actor: event.target.value })}
              />
            </Field>
            <Field label="Event code" htmlFor="a4-audit-action">
              <input
                id="a4-audit-action"
                value={filters.action}
                onChange={(event) => setFilters({ ...filters, action: event.target.value })}
              />
            </Field>
            <Field label="Record type code" htmlFor="a4-audit-entity-type">
              <input
                id="a4-audit-entity-type"
                value={filters.entityType}
                placeholder="e.g. AUTHORIZATION_DECISION"
                onChange={(event) =>
                  setFilters({ ...filters, entityType: event.target.value.toUpperCase() })
                }
              />
            </Field>
            <Field label="Record ID" htmlFor="a4-audit-entity-id">
              <input
                id="a4-audit-entity-id"
                value={filters.entityId}
                placeholder="Optional"
                onChange={(event) => setFilters({ ...filters, entityId: event.target.value })}
              />
            </Field>
            <Field label="Request ID" htmlFor="a4-audit-correlation-id">
              <input
                id="a4-audit-correlation-id"
                value={filters.correlationId}
                placeholder="Optional"
                onChange={(event) => setFilters({ ...filters, correlationId: event.target.value })}
              />
            </Field>
            <Field label="Result" htmlFor="a4-audit-outcome">
              <select
                id="a4-audit-outcome"
                value={filters.outcome}
                onChange={(event) => setFilters({ ...filters, outcome: event.target.value })}
              >
                {OUTCOME_OPTIONS.map((option) => (
                  <option key={option.value || 'ALL'} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Institution (system ID)" htmlFor="a4-audit-institution">
              <input
                id="a4-audit-institution"
                value={filters.institutionId}
                onChange={(event) => setFilters({ ...filters, institutionId: event.target.value })}
              />
            </Field>
          </div>
        </details>
        <Button type="submit" variant="primary" disabled={loading}>
          Search
        </Button>
      </form>

      {loading ? (
        <div data-testid="a4-audit-loading">
          <LoadingState label="Loading audit records…" rows={3} />
        </div>
      ) : page ? (
        <section
          data-testid="a4-audit-results"
          data-row-count={page.data.length}
          data-total={page.total}
        >
          {page.data.length === 0 ? (
            <EmptyState
              title="Nothing found. Try other dates or a different person."
              description=""
            />
          ) : (
            <StructuredRecordTable
              rows={page.data}
              columns={AUDIT_COLUMNS}
              emptyMessage="No audit records match these filters."
              onViewDetails={(row) => {
                void openDetail(row);
              }}
            />
          )}
          <div className="a4-ops__pagination">
            <p className="a4-ops__muted">
              {page.total} found · Page {page.page} of {page.totalPages || 1}
            </p>
            <div className="a4-ops__pagination-actions">
              <Button
                type="button"
                variant="secondary"
                disabled={loading || page.page <= 1}
                onClick={() => void load(applied, page.page - 1)}
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={loading || page.page >= page.totalPages}
                onClick={() => void load(applied, page.page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </section>
      ) : error ? null : (
        <p className="a4-ops__muted" data-testid="a4-audit-no-results">
          Press Search to see activity.
        </p>
      )}

      {detailLoading ? <LoadingState label="Loading audit record detail…" rows={2} /> : null}
      {detailError ? (
        <ErrorState title="Audit detail unavailable" description={detailError} />
      ) : null}

      {detail ? (
        <section
          className="a4-ops__detail"
          aria-label="Audit record detail"
          data-testid="a4-audit-detail"
          data-event-id={detail.event.id}
        >
          <h3>{activityWords(detail.event.entityType, detail.event.action)}</h3>
          <p>
            {lagosDateTime(String(detail.event.occurredAt))} ·{' '}
            {activityPerson(
              detail.event.actor,
              page?.data.find((row) => row.id === detail.event.id)?.actorName,
            )}
          </p>
          <details className="mn-more">
            <summary>Full technical record</summary>
            <StructuredKeyValueList data={detail.event} />
          </details>

          <div>
            <h4>Approvals</h4>
            {detail.approvalHistory.length === 0 ? (
              <p className="a4-ops__muted">No approval was needed or recorded.</p>
            ) : (
              <table className="a4-ops__table">
                <thead>
                  <tr>
                    <th scope="col">Action</th>
                    <th scope="col">Status</th>
                    <th scope="col">Asked by</th>
                    <th scope="col">Approved by</th>
                    <th scope="col">Requested</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.approvalHistory.map((approval) => (
                    <tr key={approval.id}>
                      <td>{plainWords(approval.actionType)}</td>
                      <td>{plainWords(approval.status)}</td>
                      <td>
                        {activityPerson(
                          approval.requesterPrincipalId,
                          nameOf(approval.requesterPrincipalId),
                        )}
                      </td>
                      <td>
                        {approval.approvedBy
                          ? activityPerson(approval.approvedBy, nameOf(approval.approvedBy))
                          : '—'}
                      </td>
                      <td>{lagosDateTime(approval.requestedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div>
            <h4>What else happened with it</h4>
            {detail.relatedEvents.length === 0 ? (
              <p className="a4-ops__muted">Nothing else.</p>
            ) : (
              <ul>
                {detail.relatedEvents.map((event) => (
                  <li key={event.id}>
                    {lagosDateTime(event.occurredAt)} · {plainWords(event.action)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ) : null}
    </section>
  );
};
