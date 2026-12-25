import React, { useCallback, useEffect, useMemo, useState } from 'react';

import {
  Alert,
  Button,
  Field,
  PageHeader,
  ScrollRegion,
  StatusBadge,
} from '../../design-system/primitives';
import { useAuthStore } from '../../store/auth-store';
import './commercial-config.css';
import {
  InstitutionAdminApi,
  type AttributionGapSummaryRow,
  type InstitutionStatus,
  type InstitutionSummary,
  type InstitutionType,
} from '../../services/institution-admin-api';
import {
  INSTITUTION_FUNCTIONS,
  STATUS_TONES,
  describeError,
  formatTimestamp,
  hasAnyScope,
} from './institution-console-support';
import { EmptyState, ErrorState, LoadingState } from '../../design-system/workflow-states';
import '../../design-system/tokens.css';
import './institution-console.css';

/**
 * ARENA 4 — institutional directory.
 *
 * Lists the institutions the workforce principal may see (the backend scopes the listing) and
 * offers administrative registration. Two rules are stated in the UI because they are domain
 * invariants, not decoration:
 *   - a recorded licence reference is evidence supplied for verification, never proof of a licence;
 *   - only APPROVED confers financial authority, and approval happens through the governed
 *     lifecycle action decided by an independent checker.
 */

interface InstitutionDirectoryScreenProps {
  onOpenInstitution: (institutionId: string) => void;
}

/**
 * The ONE place that explains what an institution status means for authority and what has to happen
 * next. Used by the directory rows, the post-registration notice and the workspace banner so the
 * console cannot tell an operator two different stories about the same lifecycle.
 *
 * `nextAction` deliberately names WHO must act, because the single most common misunderstanding is
 * that the registering operator can approve their own institution — self-approval is refused by the
 * governed action definition, not merely discouraged by copy.
 */
export function institutionLifecycleGuidance(status: InstitutionStatus): {
  authority: 'NONE' | 'GRANTED' | 'WITHDRAWN';
  summary: string;
  nextAction: string;
} {
  switch (status) {
    case 'REGISTERED':
      return {
        authority: 'NONE',
        summary: 'Registered only. No financial authority and no operational surface.',
        nextAction:
          'Record regulatory evidence (licence reference / regulator record), then request an APPROVED lifecycle change for an independent checker to decide.',
      };
    case 'EVIDENCE_SUBMITTED':
      return {
        authority: 'NONE',
        summary: 'Evidence recorded. Still no financial authority until the lifecycle is approved.',
        nextAction:
          'Request an APPROVED lifecycle change. A principal other than the requester must decide it before authority exists.',
      };
    case 'APPROVED':
      return {
        authority: 'GRANTED',
        summary: 'Approved. The institution holds operational authority.',
        nextAction:
          'Affiliations, enrolments and attribution can now be used. Any suspension or closure is again a governed change.',
      };
    case 'SUSPENDED':
      return {
        authority: 'WITHDRAWN',
        summary: 'Suspended. Operational authority is withdrawn while the record is retained.',
        nextAction:
          'A governed REACTIVATE/APPROVED change decided by an independent checker restores authority.',
      };
    case 'CLOSED':
      return {
        authority: 'WITHDRAWN',
        summary: 'Closed. The record is retained for history; nothing may be attributed to it.',
        nextAction: 'No further lifecycle transition is available from CLOSED.',
      };
    default:
      return {
        authority: 'NONE',
        summary: `Unrecognised status ${String(status)} — treated as NO authority.`,
        nextAction: 'Investigate the institution record before taking any action.',
      };
  }
}

const STATUS_FILTERS: Array<{ value: 'ALL' | InstitutionStatus; label: string }> = [
  { value: 'ALL', label: 'All statuses' },
  { value: 'REGISTERED', label: 'Registered (no authority)' },
  { value: 'EVIDENCE_SUBMITTED', label: 'Evidence submitted (no authority)' },
  { value: 'APPROVED', label: 'Operationally approved' },
  { value: 'SUSPENDED', label: 'Suspended' },
  { value: 'CLOSED', label: 'Closed' },
];

const INSTITUTION_TYPES: InstitutionType[] = [
  'MMO',
  'COMMERCIAL_BANK',
  'MICROFINANCE_BANK',
  'PAYMENT_SERVICE_BANK',
  'PSP',
  'PARTNER',
];

const EMPTY_FORM = {
  reference: '',
  code: '',
  legalName: '',
  displayName: '',
  institutionType: 'MMO' as InstitutionType,
  regulatorName: '',
  licenceReference: '',
};

type InstitutionDirectoryFilters = {
  search: string;
  statusFilter: 'ALL' | InstitutionStatus;
};

/*
 * Layout unmounts the directory while an institution workspace is open. Keep only the local
 * search/status view state in memory so returning to the directory restores the operator's
 * context. Keep it on the in-memory principal object only, so it is neither persisted nor carried
 * into a different authenticated session.
 */
const directoryFiltersByPrincipal = new WeakMap<object, InstitutionDirectoryFilters>();

export const InstitutionDirectoryScreen: React.FC<InstitutionDirectoryScreenProps> = ({
  onOpenInstitution,
}) => {
  const { principal } = useAuthStore();
  const savedFilters = principal ? directoryFiltersByPrincipal.get(principal) : undefined;
  const scopes = principal?.scopes ?? [];
  const canView = hasAnyScope(scopes, INSTITUTION_FUNCTIONS.view);
  const canManage =
    hasAnyScope(scopes, INSTITUTION_FUNCTIONS.manage) && !principal?.readOnlyPrincipal;
  const canSeeGaps = hasAnyScope(scopes, INSTITUTION_FUNCTIONS.attributionView);

  const [rows, setRows] = useState<InstitutionSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState(savedFilters?.search ?? '');
  const [statusFilter, setStatusFilter] = useState<'ALL' | InstitutionStatus>(
    savedFilters?.statusFilter ?? 'ALL',
  );
  const [formOpen, setFormOpen] = useState(false);
  // I05 — registration is a two-step flow: enter details, then review the exact payload that
  // will be sent before anything is posted. `reviewing` never holds a copy of the values; the
  // review step renders from `form` itself so what is reviewed cannot drift from what is sent.
  const [reviewing, setReviewing] = useState(false);
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formNotice, setFormNotice] = useState<string | null>(null);
  const [gaps, setGaps] = useState<AttributionGapSummaryRow[] | null>(null);
  const [gapsError, setGapsError] = useState<string | null>(null);

  const updateDirectoryFilters = (patch: Partial<InstitutionDirectoryFilters>) => {
    const current = principal ? directoryFiltersByPrincipal.get(principal) : undefined;
    const next = { ...(current ?? { search, statusFilter }), ...patch };
    if (principal) directoryFiltersByPrincipal.set(principal, next);
    setSearch(next.search);
    setStatusFilter(next.statusFilter);
  };

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await InstitutionAdminApi.listInstitutions();
      setRows(data);
    } catch (error) {
      /*
       * Deliberately does NOT clear `rows`. Clearing them on a failed refresh destroys a list the
       * operator was already reading and replaces it with "could not be loaded", which is a worse
       * outcome than showing confirmed-but-possibly-stale rows with a label. `rows === null` is
       * therefore reserved for "no successful read has happened yet", and that is the only case
       * that renders the blocking error state.
       */
      setLoadError(describeError(error, 'Institutions could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!canView) return;
    void load();
  }, [canView, load]);

  useEffect(() => {
    if (!canSeeGaps) return;
    let cancelled = false;
    InstitutionAdminApi.attributionGapSummary()
      .then((data) => {
        if (!cancelled) setGaps(data);
      })
      .catch(() => {
        if (!cancelled) setGapsError('Attribution-gap summary is not available to this role.');
      });
    return () => {
      cancelled = true;
    };
  }, [canSeeGaps]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (rows ?? []).filter((row) => {
      if (statusFilter !== 'ALL' && row.status !== statusFilter) return false;
      if (!term) return true;
      return [
        row.reference,
        row.code,
        row.legalName,
        row.displayName ?? '',
        row.regulatorName ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(term);
    });
  }, [rows, search, statusFilter]);

  const totals = useMemo(() => {
    const list = rows ?? [];
    return {
      total: list.length,
      approved: list.filter((row) => row.status === 'APPROVED').length,
      withoutAuthority: list.filter((row) => !row.operationalAuthority).length,
      closed: list.filter((row) => row.status === 'CLOSED').length,
    };
  }, [rows]);

  // Step 1 (I05): validate locally and move to the review step. Nothing is posted here.
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManage || saving) return;
    setFormError(null);
    setFormNotice(null);
    if (!form.reference.trim() || !form.code.trim() || !form.legalName.trim()) {
      setFormError('Reference, code and legal name are required.');
      return;
    }
    setReviewing(true);
  };

  // Step 2 (I05): the only path that posts to POST /internal/institutions, with the same
  // payload construction the single-step form used. A failure stays on the review step so the
  // operator can go back and correct the values instead of re-entering them.
  const confirmRegister = async () => {
    if (!canManage || saving || !reviewing) return;
    setFormError(null);
    setFormNotice(null);
    setSaving(true);
    try {
      const created = await InstitutionAdminApi.registerInstitution({
        reference: form.reference.trim(),
        code: form.code.trim().toUpperCase(),
        legalName: form.legalName.trim(),
        displayName: form.displayName.trim() || undefined,
        institutionType: form.institutionType,
        regulatorName: form.regulatorName.trim() || undefined,
        licenceReference: form.licenceReference.trim() || undefined,
      });
      setForm({ ...EMPTY_FORM });
      setReviewing(false);
      setFormOpen(false);
      const guidance = institutionLifecycleGuidance(created.status);
      setFormNotice(
        `Registered ${created.reference}. ${guidance.summary} Next: ${guidance.nextAction}`,
      );
      await load();
    } catch (error) {
      setFormError(describeError(error, 'Registration failed.'));
    } finally {
      setSaving(false);
    }
  };

  if (!canView) {
    return (
      <div className="mn-inst">
        <PageHeader title="Institutions" description="Institutional administration" />
        <Alert tone="warning" title="Not available">
          Your workforce principal does not hold <code>institution.view</code>.
        </Alert>
      </div>
    );
  }

  return (
    <div className="mn-inst">
      {/*
        Approved frame I01 — crumb, title and lede. The frame's instruction is sequence again:
        "Choose the institution before reviewing relationships or configuration."
      */}
      <PageHeader
        breadcrumb={['Institutions', 'Institution directory']}
        title="Institution directory"
        description="Choose the institution before reviewing relationships or configuration."
        actions={
          canManage ? (
            <Button
              variant={formOpen ? 'secondary' : 'primary'}
              onClick={() => {
                setFormOpen((value) => !value);
                setReviewing(false);
                setFormError(null);
                setFormNotice(null);
              }}
            >
              {formOpen ? 'Close registration' : 'Register institution'}
            </Button>
          ) : undefined
        }
      />

      {/*
        Frame I01 asks for search and lifecycle controls plus a scope selector, and warns never to
        expose all institutions as a fallback. Both halves are honest here, but they are honest in
        DIFFERENT ways, and the note has to say which is which or it becomes a blanket caveat that
        is wrong in one direction.

        Scope is decided on the SERVER: `GET /internal/institutions` takes no parameters and derives
        the result set from the caller's own authority. Search and Status are then applied in the
        browser over that already-scoped page. So a search here can never reach an institution the
        principal may not see — which is the safety property the frame asks for — but it also cannot
        claim to search an estate-wide directory.
      */}
      <div className="mn-cfg__note" role="note">
        <strong>Directory integration</strong>
        <span>
          Scope is decided by the server, not the browser: the list endpoint derives what you
          receive from your own authority, so a principal without platform authority only ever loads
          the institutions it may see, and no search can reach past that. Search and Status then
          narrow that loaded set in this page — they are not estate-wide queries, and a match is
          never offered on an institution outside your scope.
        </span>
      </div>
      <Alert tone="info" title="Registration is not authorisation">
        A licence reference is evidence recorded for verification, never proof of a valid licence.
        Only an <strong>APPROVED</strong> institution can hold financial authority, and approval is
        a governed lifecycle change decided by a principal other than its requester.
      </Alert>

      {formNotice ? (
        <Alert tone="success" title="Registered — no financial authority yet">
          {formNotice}
        </Alert>
      ) : null}

      {formOpen && canManage ? (
        <section className="mn-inst__panel" aria-labelledby="mn-inst-register-title">
          <h2 id="mn-inst-register-title" className="mn-inst__panel-title">
            Register institution
          </h2>
          <p className="mn-inst__panel-note">
            Registration records the legal entity. It does not create accounts, affiliations or
            customer enrolments, and it grants no financial authority.
          </p>
          {reviewing ? (
            <div data-testid="institution-register-review">
              <h3 className="mn-inst__subtitle">Review registration</h3>
              <p className="mn-inst__panel-note">
                Check these details before registering. Nothing has been sent yet. Registering
                grants no financial authority: only an APPROVED lifecycle change decided by a
                principal other than the requester can do that, and a licence reference below is
                recorded as unverified evidence, never proof of a licence.
              </p>
              <dl className="mn-inst__record">
                <div>
                  <dt>Reference</dt>
                  <dd className="mn-inst__mono">{form.reference.trim()}</dd>
                </div>
                <div>
                  <dt>Code</dt>
                  <dd className="mn-inst__mono">{form.code.trim().toUpperCase()}</dd>
                </div>
                <div>
                  <dt>Legal name</dt>
                  <dd>{form.legalName.trim()}</dd>
                </div>
                <div>
                  <dt>Display name</dt>
                  <dd>{form.displayName.trim() || 'Not provided'}</dd>
                </div>
                <div>
                  <dt>Institution type</dt>
                  <dd>{form.institutionType.replace(/_/g, ' ')}</dd>
                </div>
                <div>
                  <dt>Regulator</dt>
                  <dd>{form.regulatorName.trim() || 'Not provided'}</dd>
                </div>
                <div>
                  <dt>Licence reference (unverified evidence)</dt>
                  <dd>{form.licenceReference.trim() || 'Not provided'}</dd>
                </div>
              </dl>
              <div className="mn-inst__form-actions">
                <Button
                  variant="secondary"
                  disabled={saving}
                  onClick={() => {
                    setReviewing(false);
                    setFormError(null);
                  }}
                >
                  Back to edit
                </Button>
                <Button variant="primary" disabled={saving} onClick={() => void confirmRegister()}>
                  {saving ? 'Registering…' : 'Confirm registration'}
                </Button>
              </div>
            </div>
          ) : (
            <form className="mn-inst__grid" onSubmit={submit}>
              <Field label="Reference" htmlFor="inst-reference">
                <input
                  id="inst-reference"
                  className="mn-input"
                  value={form.reference}
                  maxLength={64}
                  onChange={(event) => setForm({ ...form, reference: event.target.value })}
                  required
                />
              </Field>
              <Field label="Code" htmlFor="inst-code" hint="Uppercase short code, unique.">
                <input
                  id="inst-code"
                  className="mn-input"
                  value={form.code}
                  maxLength={32}
                  onChange={(event) => setForm({ ...form, code: event.target.value })}
                  required
                />
              </Field>
              <Field label="Legal name" htmlFor="inst-legal-name">
                <input
                  id="inst-legal-name"
                  className="mn-input"
                  value={form.legalName}
                  maxLength={200}
                  onChange={(event) => setForm({ ...form, legalName: event.target.value })}
                  required
                />
              </Field>
              <Field label="Display name (optional)" htmlFor="inst-display-name">
                <input
                  id="inst-display-name"
                  className="mn-input"
                  value={form.displayName}
                  maxLength={200}
                  onChange={(event) => setForm({ ...form, displayName: event.target.value })}
                />
              </Field>
              <Field label="Institution type" htmlFor="inst-type">
                <select
                  id="inst-type"
                  className="mn-input"
                  value={form.institutionType}
                  onChange={(event) =>
                    setForm({ ...form, institutionType: event.target.value as InstitutionType })
                  }
                >
                  {INSTITUTION_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Regulator (optional)" htmlFor="inst-regulator">
                <input
                  id="inst-regulator"
                  className="mn-input"
                  value={form.regulatorName}
                  maxLength={120}
                  onChange={(event) => setForm({ ...form, regulatorName: event.target.value })}
                />
              </Field>
              <Field
                label="Licence reference (optional)"
                htmlFor="inst-licence"
                hint="Recorded as unverified evidence. It never activates the institution."
              >
                <input
                  id="inst-licence"
                  className="mn-input"
                  value={form.licenceReference}
                  maxLength={120}
                  onChange={(event) => setForm({ ...form, licenceReference: event.target.value })}
                />
              </Field>
              <div className="mn-inst__form-actions">
                <Button type="submit" variant="primary" disabled={saving}>
                  Review registration
                </Button>
              </div>
            </form>
          )}
          {formError ? (
            <Alert tone="danger" title="Registration failed">
              {formError}
            </Alert>
          ) : null}
        </section>
      ) : null}

      <section className="mn-inst__panel" aria-labelledby="mn-inst-list-title">
        <div className="mn-inst__list-head">
          <h2 id="mn-inst-list-title" className="mn-inst__panel-title">
            Institutions
          </h2>
          <div className="mn-inst__filters">
            <Field label="Search" htmlFor="inst-search" layout="inline">
              <input
                id="inst-search"
                className="mn-input"
                placeholder="Reference, code, legal name"
                value={search}
                onChange={(event) => updateDirectoryFilters({ search: event.target.value })}
              />
            </Field>
            <Field label="Status" htmlFor="inst-status-filter" layout="inline">
              <select
                id="inst-status-filter"
                className="mn-input"
                value={statusFilter}
                onChange={(event) =>
                  updateDirectoryFilters({
                    statusFilter: event.target.value as 'ALL' | InstitutionStatus,
                  })
                }
              >
                {STATUS_FILTERS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </Field>
            <Button variant="quiet" onClick={() => void load()} disabled={loading}>
              Refresh
            </Button>
          </div>
        </div>

        {/* A failed load keeps its own component and its own words. The table below renders an
            empty body either way, so without this an outage and an empty scope look identical. */}
        {loadError && rows === null ? (
          <ErrorState
            title="Institutions could not be loaded"
            description={loadError}
            onRetry={() => void load()}
          />
        ) : loadError && rows !== null ? (
          <Alert tone="danger" title="Institution list unconfirmed">
            {/* The server message carries no trailing period, so the two sentences are rendered
                as separate blocks rather than concatenated into one run-on line. */}
            <span>{loadError}</span>
            <span>The institutions below are the last confirmed read and may be out of date.</span>
          </Alert>
        ) : null}

        {loading && rows === null ? (
          <LoadingState label="Loading institutions…" rows={6} />
        ) : rows && rows.length === 0 ? (
          <EmptyState
            title="No institutions in your scope"
            description="The directory read completed successfully. No institutions are registered in your scope yet."
            action={
              canManage ? (
                <Button variant="primary" onClick={() => setFormOpen(true)}>
                  Register the first institution
                </Button>
              ) : undefined
            }
          />
        ) : rows && filtered.length === 0 ? (
          <EmptyState
            title="No institution matches the current search and status filter"
            description={`The directory read completed successfully and returned ${rows.length} institution(s); the filters below narrowed that to none.`}
            appliedFilters={[
              search.trim() ? `Search: “${search.trim()}”` : null,
              statusFilter !== 'ALL' ? `Status: ${statusFilter.replace(/_/g, ' ')}` : null,
            ].filter((label): label is string => Boolean(label))}
            action={
              <Button
                variant="quiet"
                onClick={() => updateDirectoryFilters({ search: '', statusFilter: 'ALL' })}
              >
                Clear filters
              </Button>
            }
          />
        ) : loadError && rows === null ? null : (
          <ScrollRegion label="Institutions table" hint="Scroll horizontally for all columns.">
            <table className="mn-inst__table">
              <thead>
                <tr>
                  <th scope="col">Institution</th>
                  <th scope="col">Type</th>
                  <th scope="col">Lifecycle</th>
                  <th scope="col">Financial authority</th>
                  <th scope="col">Regulator / evidence</th>
                  <th scope="col">Updated</th>
                  <th scope="col">
                    <span className="mn-inst__sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <span className="mn-inst__primary">{row.displayName || row.legalName}</span>
                      <span className="mn-inst__secondary">
                        {row.reference} · {row.code}
                      </span>
                    </td>
                    <td>{row.institutionType.replace(/_/g, ' ')}</td>
                    <td>
                      <StatusBadge tone={STATUS_TONES[row.status]}>
                        {row.status.replace(/_/g, ' ')}
                      </StatusBadge>
                    </td>
                    <td>
                      {row.operationalAuthority ? (
                        <StatusBadge tone="success">Operational authority</StatusBadge>
                      ) : (
                        <StatusBadge tone="neutral">No financial authority</StatusBadge>
                      )}
                    </td>
                    <td>
                      <span className="mn-inst__secondary">
                        {row.regulatorName || 'Regulator not recorded'}
                      </span>
                      <span className="mn-inst__secondary">
                        {row.evidenceReference
                          ? `Evidence: ${row.evidenceReference}`
                          : 'No evidence reference recorded'}
                      </span>
                      <span
                        className="mn-inst__secondary"
                        data-testid={`inst-next-action-${row.reference}`}
                      >
                        Next: {institutionLifecycleGuidance(row.status).nextAction}
                      </span>
                    </td>
                    <td className="mn-inst__mono">{formatTimestamp(row.updatedAt)}</td>
                    <td>
                      <Button size="sm" onClick={() => onOpenInstitution(row.id)}>
                        Open
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}

        {rows && rows.length > 0 ? (
          <p className="mn-inst__hint">
            {filtered.length} of {rows.length} institution(s) shown. Licence references shown here
            are recorded evidence, not verified authorisation.
          </p>
        ) : null}
      </section>
      <details className="mn-inst__details">
        <summary>Directory coverage &amp; attribution</summary>
        <section className="mn-inst__panel" aria-labelledby="mn-inst-coverage-title">
          <h2 id="mn-inst-coverage-title" className="mn-inst__panel-title">
            Directory coverage
          </h2>
          <p className="mn-inst__panel-note">
            Derived from the institution records listed below for your principal. No figure is
            estimated or extrapolated.
          </p>
          <dl className="mn-inst__stats">
            <div>
              <dt>Institutions in scope</dt>
              <dd>{rows ? totals.total : '—'}</dd>
            </div>
            <div>
              <dt>Operationally approved</dt>
              <dd>{rows ? totals.approved : '—'}</dd>
            </div>
            <div>
              <dt>Without financial authority</dt>
              <dd>{rows ? totals.withoutAuthority : '—'}</dd>
            </div>
            <div>
              <dt>Closed</dt>
              <dd>{rows ? totals.closed : '—'}</dd>
            </div>
          </dl>

          {canSeeGaps ? (
            <div className="mn-inst__gaps">
              <h3 className="mn-inst__subtitle">Unresolved attribution gaps (platform)</h3>
              {gapsError ? (
                <p className="mn-inst__hint">{gapsError}</p>
              ) : gaps === null ? (
                <LoadingState label="Loading gap summary…" rows={2} />
              ) : gaps.length === 0 ? (
                <EmptyState
                  title="No unresolved attribution gaps"
                  description="The gap-summary read completed successfully. No unresolved gaps reported by the attribution resolver."
                />
              ) : (
                <ul className="mn-inst__gap-list">
                  {gaps.map((gap) => (
                    <li key={gap.gapReason}>
                      <span className="mn-inst__gap-reason">
                        {gap.gapReason.replace(/_/g, ' ')}
                      </span>
                      <StatusBadge tone="warning">{gap.agentCount} agent(s)</StatusBadge>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mn-inst__hint">
                A gap means the resolver could not attribute an agent to exactly one usable
                institution. Gaps are reported, never filled with a default institution.
              </p>
            </div>
          ) : null}
        </section>
      </details>
    </div>
  );
};
