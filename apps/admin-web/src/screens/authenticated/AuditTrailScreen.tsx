import React, { useEffect, useRef, useState } from 'react';
import { Button, Field, PageHeader, ScrollRegion } from '../../design-system/primitives';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
  ValidationState,
} from '../../design-system/workflow-states';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { WorkspaceDrawer } from '../../design-system/WorkspaceDrawer';
import './audit-trail.css';
import { lagosDateTime } from '../../utils/display-time';

type AuditFilter = {
  entityId: string;
  entityType: string;
  correlationId: string;
  limitProfileCode: string;
};
const SEARCH_LIMIT = 100;
/**
 * `audit_events.entity_id` is a UUID column. A journal/statement reference typed here cannot match
 * any row, and used to fail server-side as a 500. The field is checked before the request so staff
 * get a clear instruction instead of a failed search, while UUID entity lookups are untouched.
 */
const ENTITY_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ENTITY_ID_MESSAGE =
  'Entity ID must be a UUID resource identifier. Journal, statement and other business references are not entity IDs — search them under Correlation ID instead.';
const emptyFilter = (): AuditFilter => ({
  entityId: '',
  entityType: '',
  correlationId: '',
  limitProfileCode: '',
});
function display(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value : '—';
}
type AuditRow = {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  actor: string;
  occurredAt: string;
};
function parseAuditRows(value: unknown, filters: AuditFilter): AuditRow[] | null {
  const rows = Array.isArray(value)
    ? value
    : value && typeof value === 'object'
      ? ((value as Record<string, unknown>).data ?? (value as Record<string, unknown>).items)
      : null;
  if (!Array.isArray(rows) || rows.length > SEARCH_LIMIT) return null;
  const seen = new Set<string>();
  const projected: AuditRow[] = [];
  for (const value of rows) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const row = value as Record<string, unknown>;
    if (
      ['id', 'entityType', 'entityId', 'action', 'actor', 'occurredAt'].some(
        (key) => typeof row[key] !== 'string' || !(row[key] as string).trim(),
      )
    )
      return null;
    const id = row.id as string,
      entityId = row.entityId as string,
      entityType = row.entityType as string,
      occurredAt = row.occurredAt as string;
    if (
      seen.has(id) ||
      Number.isNaN(Date.parse(occurredAt)) ||
      (filters.entityId && entityId.toLowerCase() !== filters.entityId.toLowerCase()) ||
      (filters.entityType && entityType !== filters.entityType)
    )
      return null;
    if (filters.limitProfileCode) {
      const values = row.newValues;
      if (
        entityType !== 'LIMIT_PROFILE' ||
        !values ||
        typeof values !== 'object' ||
        Array.isArray(values) ||
        (values as Record<string, unknown>).limitProfileCode !== filters.limitProfileCode
      )
        return null;
    }
    seen.add(id);
    projected.push({
      id,
      entityType,
      entityId,
      action: row.action as string,
      actor: row.actor as string,
      occurredAt,
    });
  }
  // Correlation identifiers are sanitized by the server, so their original query cannot be independently matched here.
  return projected;
}
function formatTime(value: unknown): string {
  if (typeof value !== 'string') return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unavailable' : lagosDateTime(date);
}

export const AuditTrailScreen: React.FC<{
  initialCustomerId?: string;
  /**
   * Set by a dashboard card or an operations screen that already knows which record is in question.
   * Applied as a search criterion, not as an authorization: the server decides what is readable.
   */
  initialEntityId?: string;
  initialEntityType?: string;
  initialCorrelationId?: string;
}> = (props) => {
  const principal = useAuthStore((state) => state.principal);
  const contextKey = JSON.stringify([
    principal?.principalId,
    principal?.sessionId,
    principal?.type,
    principal?.roles,
    principal?.scopes,
    principal?.assuranceLevel,
    principal?.customerAccess,
    principal?.readOnlyPrincipal,
  ]);
  return <AuditTrailWorkspace key={contextKey} {...props} />;
};
const AuditTrailWorkspace: React.FC<{
  initialCustomerId?: string;
  initialEntityId?: string;
  initialEntityType?: string;
  initialCorrelationId?: string;
}> = ({ initialCustomerId, initialEntityId, initialEntityType, initialCorrelationId }) => {
  const { principal } = useAuthStore();
  const canView = principal?.scopes.includes('audit.search') ?? false;
  const initialFilter = (): AuditFilter => ({
    ...emptyFilter(),
    entityId: initialEntityId || initialCustomerId || '',
    entityType: initialEntityType || '',
    correlationId: initialCorrelationId || '',
  });
  const [filter, setFilter] = useState<AuditFilter>(initialFilter);
  const [applied, setApplied] = useState<AuditFilter | null>(null);
  const [events, setEvents] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [validation, setValidation] = useState<{
    field: string;
    message: string;
    fieldId: string;
  } | null>(null);
  const [failedCriteria, setFailedCriteria] = useState<AuditFilter | null>(null);
  const [selected, setSelected] = useState<AuditRow | null>(null);
  const requestId = useRef(0);

  const fetchEvents = async (criteria = filter) => {
    if (!canView) return;
    const currentRequest = ++requestId.current;
    const submitted = {
      entityId: criteria.entityId.trim(),
      entityType: criteria.entityType.trim(),
      correlationId: criteria.correlationId.trim(),
      limitProfileCode: criteria.limitProfileCode.trim().toUpperCase(),
    };
    setLoading(true);
    setError('');
    setValidation(null);
    setFailedCriteria(null);
    setEvents([]);
    setApplied(null);
    setSelected(null);
    if (submitted.correlationId.length > 255) {
      setLoading(false);
      setValidation({
        field: 'Correlation ID',
        message: 'Correlation ID must be 255 characters or fewer.',
        fieldId: 'audit-correlation',
      });
      return;
    }
    if (submitted.entityId && !ENTITY_ID_PATTERN.test(submitted.entityId)) {
      setLoading(false);
      setValidation({ field: 'Entity ID', message: ENTITY_ID_MESSAGE, fieldId: 'audit-entity' });
      return;
    }
    if (submitted.limitProfileCode && !/^[A-Z0-9_]{3,80}$/.test(submitted.limitProfileCode)) {
      setLoading(false);
      setValidation({
        field: 'Limit profile code',
        message: 'Limit profile code must contain 3–80 letters, digits or underscores.',
        fieldId: 'audit-limit-profile',
      });
      return;
    }
    if (
      submitted.limitProfileCode &&
      (submitted.entityId || (submitted.entityType && submitted.entityType !== 'LIMIT_PROFILE'))
    ) {
      setLoading(false);
      setValidation({
        field: 'Limit profile code',
        message: 'Limit profile code cannot be combined with another entity ID or type.',
        fieldId: 'audit-limit-profile',
      });
      return;
    }
    try {
      const query = new URLSearchParams({ limit: String(SEARCH_LIMIT) });
      if (submitted.entityId) query.set('entityId', submitted.entityId);
      if (submitted.entityType) query.set('entityType', submitted.entityType);
      if (submitted.correlationId) query.set('correlationId', submitted.correlationId);
      if (submitted.limitProfileCode) query.set('limitProfileCode', submitted.limitProfileCode);
      const res: any = await ApiClient.get(`/internal/audit?${query.toString()}`);
      if (currentRequest !== requestId.current) return;
      const rows = parseAuditRows(res, submitted);
      if (!rows) throw new Error('Audit search response could not be verified.');
      setEvents(rows);
      setApplied(submitted);
    } catch (e: any) {
      if (currentRequest === requestId.current) {
        setError(e?.message || 'Failed to load audit trail');
        setFailedCriteria(submitted);
      }
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  };
  const invalidate = () => {
    setSelected(null);
    requestId.current += 1;
    setEvents([]);
    setApplied(null);
    setError('');
    setValidation(null);
    setFailedCriteria(null);
    setLoading(false);
  };
  const updateFilter = (key: keyof AuditFilter, value: string) => {
    invalidate();
    setFilter((prev) => ({ ...prev, [key]: value }));
  };
  useEffect(() => {
    const next = initialFilter();
    setFilter(next);
    const prefilled = Boolean(next.entityId || next.correlationId);
    if (prefilled && canView) void fetchEvents(next);
    else {
      setEvents([]);
      setApplied(null);
      setError('');
      setValidation(null);
      setFailedCriteria(null);
      setLoading(false);
    }
    return () => {
      requestId.current += 1;
    };
  }, [initialCustomerId, initialEntityId, initialEntityType, initialCorrelationId, canView]);

  if (!canView)
    return (
      <div className="mn-audit">
        <DeniedState
          title="Audit search is not available"
          description="Audit search requires the audit.search function. No audit records are shown here."
          requiredFunction="audit.search"
        />
      </div>
    );
  const activeFilters = applied
    ? [
        applied.entityId && `Entity: ${applied.entityId}`,
        applied.entityType && `Type: ${applied.entityType}`,
        applied.correlationId && `Correlation: ${applied.correlationId}`,
        applied.limitProfileCode && `Limit profile: ${applied.limitProfileCode}`,
      ].filter(Boolean)
    : [];
  return (
    <div className="mn-audit">
      <PageHeader
        breadcrumb={['Administration', 'Audit & Security Events']}
        eyebrow="System administration"
        title="Audit & Security Events"
        description="Search read-only audit records by entity, type or correlation identifier."
      />
      <div className="mn-audit__boundary" role="note">
        <strong>Read-only oversight</strong>
        <span>
          Results are subject to server-side access restrictions and show up to the {SEARCH_LIMIT}{' '}
          most recent matching events. This is not a complete event count or a paginated history.
          Missing records do not prove that no action occurred; access restrictions, historical gaps
          or late commits may affect results.
        </span>
      </div>
      <section className="mn-audit__panel" aria-labelledby="audit-search-heading">
        <div className="mn-audit__heading">
          <div>
            <p className="mn-audit__eyebrow">SEARCH CRITERIA</p>
            <h2 id="audit-search-heading">Find audit events</h2>
            <p>
              Leave fields empty to search across available events. Filters are exact matches;
              correlation identifiers are sanitized by the server. Limit profile code searches
              profile events only and cannot be combined with another entity ID or type.
            </p>
          </div>
        </div>
        <form
          className="mn-audit__form"
          onSubmit={(e) => {
            e.preventDefault();
            void fetchEvents();
          }}
        >
          <Field label="Entity ID (optional)" htmlFor="audit-entity" className="mn-audit__field">
            <input
              id="audit-entity"
              className="mn-audit__input"
              value={filter.entityId}
              onChange={(e) => updateFilter('entityId', e.target.value)}
              placeholder="e.g. customer or resource ID"
            />
          </Field>
          <Field label="Entity type (optional)" htmlFor="audit-type" className="mn-audit__field">
            <input
              id="audit-type"
              className="mn-audit__input"
              value={filter.entityType}
              onChange={(e) => updateFilter('entityType', e.target.value)}
              placeholder="e.g. CUSTOMER"
            />
          </Field>
          <Field
            label="Limit profile code (optional)"
            htmlFor="audit-limit-profile"
            className="mn-audit__field"
          >
            <input
              id="audit-limit-profile"
              className="mn-audit__input"
              value={filter.limitProfileCode}
              onChange={(e) => updateFilter('limitProfileCode', e.target.value)}
              maxLength={80}
              placeholder="e.g. AGENT_STANDARD"
            />
          </Field>
          <Field
            label="Correlation ID (optional)"
            htmlFor="audit-correlation"
            className="mn-audit__field"
          >
            <input
              id="audit-correlation"
              className="mn-audit__input"
              value={filter.correlationId}
              onChange={(e) => updateFilter('correlationId', e.target.value)}
              maxLength={255}
              placeholder="Correlation identifier"
            />
          </Field>
          <div className="mn-audit__actions">
            <Button type="submit" variant="primary" disabled={loading}>
              {loading ? 'Searching…' : 'Search'}
            </Button>
            <Button
              onClick={() => {
                invalidate();
                setFilter(emptyFilter());
              }}
            >
              Clear filters
            </Button>
          </div>
        </form>
        {initialCustomerId && (
          <p className="mn-audit__hint">Initially pre-filled from Customer 360°.</p>
        )}
      </section>
      <section
        className="mn-audit__panel mn-audit__results"
        aria-labelledby="audit-results-heading"
      >
        <div className="mn-audit__heading">
          <div>
            <p className="mn-audit__eyebrow">AUDIT RECORDS</p>
            <h2 id="audit-results-heading">Search results</h2>
          </div>
          {applied && (
            <span className="mn-audit__count" data-testid="audit-events-count">
              {events.length} returned
            </span>
          )}
        </div>
        {applied && (
          <div className="mn-audit__summary">
            <span>{activeFilters.length ? 'Submitted filters:' : 'All available events'}</span>
            {activeFilters.map((value) => (
              <span className="mn-audit__chip" key={value as string}>
                {value}
              </span>
            ))}
          </div>
        )}
        {validation && (
          <div data-testid="audit-events-error">
            <ValidationState issues={[validation]} />
          </div>
        )}
        {error && (
          <div data-testid="audit-events-error">
            <ErrorState
              title="Audit search failed"
              description={error}
              onRetry={failedCriteria ? () => void fetchEvents(failedCriteria) : undefined}
              retryLabel="Search again"
            />
          </div>
        )}
        {loading && <LoadingState label="Searching audit events…" rows={3} />}
        {!loading && !error && !validation && !applied && (
          <p className="mn-audit__state">Enter an entity ID or search all events.</p>
        )}
        {!loading && !error && !validation && applied && events.length === 0 && (
          <EmptyState
            title="No audit events returned for this search"
            description="The search succeeded and returned no events — try different filters or a global search. Missing events do not prove that no action occurred."
            appliedFilters={activeFilters as string[]}
          />
        )}
        {!loading && !error && !validation && applied && events.length >= SEARCH_LIMIT && (
          <p className="mn-audit__limit" role="note">
            The result limit was reached. More matching events may exist; refine the filters.
          </p>
        )}
        {!loading && !error && !validation && applied && events.length > 0 && (
          <ScrollRegion label="Audit events" hint="Scroll horizontally to see all columns.">
            <table className="mn-audit__table">
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Actor</th>
                  <th scope="col">Action</th>
                  <th scope="col">Entity</th>
                  <th scope="col">Entity ID</th>
                  <th scope="col">Details</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev, i) => (
                  <tr key={`${display(ev.id)}-${i}`}>
                    <td>{formatTime(ev.occurredAt)}</td>
                    <td>{display(ev.actor)}</td>
                    <td>{display(ev.action)}</td>
                    <td>{display(ev.entityType)}</td>
                    <td>{display(ev.entityId)}</td>
                    <td>
                      <button
                        type="button"
                        className="mn-audit__detail-trigger"
                        aria-label={`View audit event ${ev.id}`}
                        onClick={() => setSelected(ev)}
                      >
                        View details
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
      </section>
      {selected && (
        <WorkspaceDrawer
          label="Audit event details"
          className="mn-audit__drawer"
          onDismiss={() => setSelected(null)}
        >
          <header className="mn-audit__drawer-header">
            <div>
              <p className="mn-audit__eyebrow">AUDIT RECORD</p>
              <h2>Event details</h2>
            </div>
            <Button size="sm" onClick={() => setSelected(null)}>
              Close
            </Button>
          </header>
          <div className="mn-audit__drawer-body">
            <p>Read-only fields verified for this search result.</p>
            <dl>
              <dt>Event ID</dt>
              <dd>{display(selected.id)}</dd>
              <dt>Time</dt>
              <dd>{formatTime(selected.occurredAt)}</dd>
              <dt>Actor</dt>
              <dd>{display(selected.actor)}</dd>
              <dt>Action</dt>
              <dd>{display(selected.action)}</dd>
              <dt>Entity type</dt>
              <dd>{display(selected.entityType)}</dd>
              <dt>Entity ID</dt>
              <dd>{display(selected.entityId)}</dd>
            </dl>
            <p>Additional event payload is not exposed in this workspace.</p>
          </div>
        </WorkspaceDrawer>
      )}
    </div>
  );
};
