import React, { useCallback, useEffect, useRef, useState } from 'react';

import { Button, Field, PageHeader } from '../../design-system/primitives';
import {
  StructuredColumn,
  StructuredKeyValueList,
  StructuredRecordTable,
} from '../../components/StructuredData';
import {
  Arena4OperationsApi,
  describeHttpError,
  type WorkforceDirectoryPage,
  type WorkforcePrincipalDetail,
} from '../../services/arena4-operations-api';
import { useAuthStore } from '../../store/auth-store';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../design-system/workflow-states';
import './arena4-operations.css';

/**
 * ARENA 4 — Workforce Administration visibility (read-only).
 *
 * Shows workforce users, role assignments, effective catalogue permissions, institution
 * restrictions, session/account status and the administrative authorizations already granted.
 * It offers no grant, revoke or elevation control: those stay on the maker/checker and
 * ADMINISTRATOR direct-execute routes in the existing Workforce and Role Governance workspaces.
 */

const DIRECTORY_COLUMNS: StructuredColumn[] = [
  {
    key: 'principalId',
    label: 'Staff member',
    render: (value, row) => {
      const principalId = typeof value === 'string' ? value : '';
      const displayName =
        typeof row.displayName === 'string' && row.displayName.trim()
          ? row.displayName.trim()
          : principalId;
      if (!displayName || displayName === principalId) return principalId || '—';
      return (
        <div className="a4-ops__staff-cell" title={principalId}>
          <strong>{displayName}</strong>
        </div>
      );
    },
  },
  { key: 'principalType', label: 'Type' },
  { key: 'accountStatus', label: 'Account status' },
  {
    key: 'roles',
    label: 'Roles',
    render: (value) =>
      Array.isArray(value) && value.length > 0
        ? value.map((role) => (role as { roleKey?: string }).roleKey ?? '—').join(', ')
        : '—',
  },
  {
    key: 'institutionScope',
    label: 'Institution scope',
    render: (value) => {
      const scope = value as WorkforceDirectoryPage['data'][number]['institutionScope'] | undefined;
      if (!scope) return '—';
      return scope.mode === 'INSTITUTIONS'
        ? `${scope.active.length} institution${scope.active.length === 1 ? '' : 's'}`
        : 'No active assignment';
    },
  },
  { key: 'permissionCount', label: 'Permissions' },
  { key: 'privilegedPermissionCount', label: 'Privileged' },
  { key: 'activeSessionCount', label: 'Active sessions' },
  { key: 'lastSeenAt', label: 'Last seen' },
];

const STATUS_OPTIONS = [
  { value: '', label: 'All account states' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'DISABLED', label: 'Disabled' },
  { value: 'NO_CURRENT_GRANT', label: 'No current grant' },
  { value: 'NO_CATALOGUE_GRANT', label: 'No catalogue grant' },
];

const GOVERN_FUNCTIONS = [
  'workforce.role.assign',
  'workforce.role.assign_operational',
  'workforce.role.revoke',
  'workforce.role.revoke_operational',
];

export const WorkforceDirectoryScreen: React.FC<{
  /**
   * Hands the inspected identity to Role Governance. The directory stays read-only; the callback
   * only navigates, and the role route remains the sole grant/revoke authority.
   */
  onGovernAccess?: (principalId: string) => void;
}> = ({ onGovernAccess }) => {
  const scopes = useAuthStore((state) => state.principal?.scopes);
  const canView = scopes?.includes('workforce.role.view') ?? false;
  const canGovern = GOVERN_FUNCTIONS.some((functionCode) => scopes?.includes(functionCode));
  return canView ? (
    <WorkforceDirectoryWorkspace canGovern={canGovern} onGovernAccess={onGovernAccess} />
  ) : (
    <DeniedState
      title="Workforce directory unavailable"
      description="This workspace requires the workforce.role.view authorization function. No staff records are shown here."
      requiredFunction="workforce.role.view"
    />
  );
};

const WorkforceDirectoryWorkspace: React.FC<{
  canGovern: boolean;
  onGovernAccess?: (principalId: string) => void;
}> = ({ canGovern, onGovernAccess }) => {
  const [page, setPage] = useState<WorkforceDirectoryPage | null>(null);
  const [detail, setDetail] = useState<WorkforcePrincipalDetail | null>(null);
  const [search, setSearch] = useState('');
  const [roleKey, setRoleKey] = useState('');
  const [status, setStatus] = useState('');
  const [applied, setApplied] = useState({
    search: '',
    roleKey: '',
    status: '',
    page: 1,
    limit: 20,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');
  const openDetailIdRef = useRef<string | null>(null);
  const appliedRef = useRef(applied);
  appliedRef.current = applied;
  openDetailIdRef.current = detail?.principalId ?? null;

  const scopeRevokedMessage =
    'This staff record is no longer visible in your directory scope. Their institution assignment or yours may have changed. Refresh the directory to view staff in your scope, or ask a platform administrator to review institution assignments.';

  const load = useCallback(
    async (criteria: typeof applied, options?: { preserveDetailError?: boolean }) => {
      setLoading(true);
      setError('');
      if (!options?.preserveDetailError) {
        setDetailError('');
      }
      try {
        const nextPage = await Arena4OperationsApi.workforceDirectory({
          search: criteria.search,
          roleKey: criteria.roleKey,
          status: criteria.status,
          page: criteria.page,
          limit: criteria.limit,
        });
        setPage(nextPage);

        const openPrincipalId = openDetailIdRef.current;
        if (openPrincipalId) {
          try {
            const freshDetail = await Arena4OperationsApi.workforcePrincipal(openPrincipalId);
            setDetail(freshDetail);
          } catch (refreshDetailError) {
            setDetail(null);
            const statusCode = (refreshDetailError as { status?: number } | null)?.status;
            setDetailError(
              statusCode === 404
                ? scopeRevokedMessage
                : describeHttpError(
                    refreshDetailError,
                    'Staff details could not be refreshed. Refresh or select a staff member again.',
                  ),
            );
          }
        }
      } catch (loadError) {
        setPage(null);
        setDetail(null);
        setError(describeHttpError(loadError, 'The workforce directory could not be loaded.'));
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load(applied);
  }, [applied, load]);

  const openDetail = async (row: Record<string, unknown>) => {
    const principalId = typeof row.principalId === 'string' ? row.principalId : '';
    if (!principalId) return;
    setDetailError('');
    try {
      setDetail(await Arena4OperationsApi.workforcePrincipal(principalId));
    } catch (detailFailure) {
      setDetail(null);
      const statusCode = (detailFailure as { status?: number } | null)?.status;
      if (statusCode === 404) {
        setDetailError(scopeRevokedMessage);
        void load(appliedRef.current, { preserveDetailError: true });
      } else {
        setDetailError(describeHttpError(detailFailure, 'Principal detail could not be loaded.'));
      }
    }
  };

  const clearFilters = () => {
    setSearch('');
    setRoleKey('');
    setStatus('');
    setApplied((prev) => ({ ...prev, search: '', roleKey: '', status: '', page: 1 }));
  };

  const hasActiveFilters = Boolean(
    applied.search.trim() || applied.roleKey.trim() || applied.status,
  );
  const hasNextPage = page ? (page.hasNextPage ?? page.page < page.totalPages) : false;

  return (
    <section className="a4-ops" aria-label="Workforce directory">
      <PageHeader
        breadcrumb={['Administration', 'Workforce directory']}
        title="Workforce directory"
        description="Read-only visibility of workforce users, roles, effective permissions, institution restrictions and account status."
      />

      <p className="a4-ops__notice" data-testid="a4-workforce-readonly-notice">
        Read-only. This workspace cannot grant, revoke or elevate any role or function. Supported
        access changes are handed to Role governance, where the existing server-side maker/checker
        and ADMINISTRATOR direct-execute controls still decide them.
        {canGovern && onGovernAccess
          ? ' Open an identity below to continue a governed change with its current roles already in view.'
          : ''}
      </p>

      <form
        className="a4-ops__filters"
        onSubmit={(event) => {
          event.preventDefault();
          setApplied((prev) => ({ ...prev, search, roleKey, status, page: 1 }));
        }}
      >
        <Field
          label="Search staff member"
          htmlFor="a4-workforce-search"
          hint="Search by staff name, email, or username — no need to copy an ID."
        >
          <input
            id="a4-workforce-search"
            type="search"
            value={search}
            placeholder="e.g. ada.okafor, tunde"
            onChange={(event) => setSearch(event.target.value)}
          />
        </Field>
        <Field label="Role key" htmlFor="a4-workforce-role">
          <input
            id="a4-workforce-role"
            value={roleKey}
            placeholder="e.g. FINANCE_AUDITOR"
            onChange={(event) => setRoleKey(event.target.value.toUpperCase())}
          />
        </Field>
        <Field label="Account status" htmlFor="a4-workforce-status">
          <select
            id="a4-workforce-status"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option.value || 'ALL'} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Rows per page" htmlFor="a4-workforce-limit">
          <select
            id="a4-workforce-limit"
            value={String(applied.limit)}
            onChange={(event) => {
              const nextLimit = Number(event.target.value) || 20;
              setApplied((prev) => ({ ...prev, page: 1, limit: nextLimit }));
            }}
          >
            <option value="5">5</option>
            <option value="10">10</option>
            <option value="20">20</option>
            <option value="50">50</option>
          </select>
        </Field>
        <Button type="submit" variant="primary" disabled={loading}>
          Apply filters
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={loading}
          data-testid="a4-workforce-refresh"
          onClick={() => void load(applied)}
        >
          Refresh
        </Button>
        {hasActiveFilters ? (
          <Button type="button" variant="secondary" disabled={loading} onClick={clearFilters}>
            Clear filters
          </Button>
        ) : null}
      </form>

      {loading ? <LoadingState label="Loading workforce directory…" rows={5} /> : null}

      {!loading && error ? (
        <div data-testid="a4-workforce-read-error">
          <ErrorState
            title="Unable to load the workforce directory"
            description={`${error} Check your connection or sign in again if your session expired, then retry. This failed read is not an empty directory.`}
            onRetry={() => void load(applied)}
            retryLabel="Retry"
          />
        </div>
      ) : null}

      {!loading && !error && page && page.total === 0 && !hasActiveFilters ? (
        <div data-testid="a4-workforce-empty-directory">
          <EmptyState
            title="No staff records visible in your scope"
            description="The directory read succeeded and returned no staff members in your scope. If your institution assignment has not been granted or was recently revoked, ask a platform administrator to assign or restore your institution scope, then refresh this page."
            action={
              <Button type="button" variant="secondary" onClick={() => void load(applied)}>
                Refresh
              </Button>
            }
          />
        </div>
      ) : null}

      {!loading && !error && page && page.total === 0 && hasActiveFilters ? (
        <div data-testid="a4-workforce-no-matches">
          <EmptyState
            title="No matching staff members"
            description="The directory read succeeded and no staff members in your scope match the current search or filter criteria. Clear your filters to view everyone in your scope, or ask a platform administrator if you expected staff from another institution."
            action={
              <Button type="button" variant="secondary" onClick={clearFilters}>
                Clear filters
              </Button>
            }
          />
        </div>
      ) : null}

      {!loading && !error && page && page.total > 0 ? (
        <>
          <StructuredRecordTable
            rows={page.data}
            columns={DIRECTORY_COLUMNS}
            emptyMessage="No principals appear on this page."
            onViewDetails={(row) => {
              void openDetail(row);
            }}
          />
          <div className="a4-ops__pagination">
            <p className="a4-ops__muted" data-testid="a4-workforce-pagination-summary">
              {page.total} principal{page.total === 1 ? '' : 's'} · page {page.page} of{' '}
              {page.totalPages || 1} · access mode {page.accessMode}
            </p>
            <div className="a4-ops__pagination-actions">
              <Button
                type="button"
                variant="secondary"
                data-testid="a4-workforce-prev-page"
                disabled={loading || page.page <= 1}
                onClick={() =>
                  setApplied((prev) => ({ ...prev, page: Math.max(1, prev.page - 1) }))
                }
              >
                Previous page
              </Button>
              <Button
                type="button"
                variant="secondary"
                data-testid="a4-workforce-next-page"
                disabled={loading || !hasNextPage}
                onClick={() => setApplied((prev) => ({ ...prev, page: prev.page + 1 }))}
              >
                Next page
              </Button>
            </div>
          </div>
        </>
      ) : null}

      {detailError ? (
        <div data-testid="a4-workforce-detail-error">
          {detailError === scopeRevokedMessage ? (
            <DeniedState
              title="Staff record unavailable"
              description={detailError}
              onBack={() => void load(applied)}
              backLabel="Refresh directory"
            />
          ) : (
            <ErrorState
              title="Staff record unavailable"
              description={detailError}
              onRetry={() => void load(applied)}
              retryLabel="Refresh directory"
            />
          )}
        </div>
      ) : null}

      {detail ? (
        <section className="a4-ops__detail" aria-label="Workforce principal detail">
          <h3>
            {detail.displayName && detail.displayName !== detail.principalId
              ? detail.displayName
              : detail.principalId}{' '}
            <span className="a4-ops__pill">{detail.accountStatus}</span>
          </h3>
          {detail.displayName && detail.displayName !== detail.principalId ? (
            <p className="a4-ops__muted">
              System identifier: <code>{detail.principalId}</code>
            </p>
          ) : null}
          <div
            style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}
          >
            {canGovern && onGovernAccess ? (
              <Button
                variant="primary"
                onClick={() => onGovernAccess(detail.principalId)}
                data-testid="a4-govern-access"
              >
                Govern access changes
              </Button>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              data-testid="a4-workforce-refresh-detail"
              onClick={() => void openDetail({ principalId: detail.principalId })}
            >
              Refresh details
            </Button>
          </div>
          {!canGovern || !onGovernAccess ? (
            <p className="a4-ops__muted">
              Viewing only: changing access requires a role-assignment function
              (workforce.role.assign, workforce.role.assign_operational, workforce.role.revoke or
              workforce.role.revoke_operational) plus the authorized initiator role.
            </p>
          ) : null}
          <div className="a4-ops__grid">
            <div className="a4-ops__card">
              <h3>Roles</h3>
              {detail.roles.length === 0 ? (
                <p className="a4-ops__muted">No catalogue role assignments.</p>
              ) : (
                <ul>
                  {detail.roles.map((role) => (
                    <li key={`${role.roleKey}-${role.status}`}>
                      {role.roleKey} — {role.status}
                      {role.readOnly ? ' (read-only role)' : ''}
                      {role.effectiveFrom && role.effectiveTo
                        ? ` · ${new Date(role.effectiveFrom).toLocaleDateString()} → ${new Date(
                            role.effectiveTo,
                          ).toLocaleDateString()}`
                        : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="a4-ops__card">
              <h3>Institution restrictions</h3>
              <p className="a4-ops__muted">
                {detail.institutionScope.mode === 'INSTITUTIONS'
                  ? 'Scoped to assigned institutions'
                  : 'No active institution assignment'}
                {detail.institutionScope.platformFunctionGranted
                  ? ' · holds the platform attribution function'
                  : ''}
              </p>
              <ul>
                {detail.institutionScope.active.map((assignment) => (
                  <li key={assignment.institutionId}>
                    {assignment.institutionName ?? assignment.institutionId}
                  </li>
                ))}
              </ul>
              {detail.institutionScope.revokedCount > 0 ? (
                <p className="a4-ops__muted">
                  {detail.institutionScope.revokedCount} revoked assignment
                  {detail.institutionScope.revokedCount === 1 ? '' : 's'} in history.
                </p>
              ) : null}
            </div>
            <div className="a4-ops__card">
              <h3>Sessions</h3>
              {detail.sessions.length === 0 ? (
                <p className="a4-ops__muted">No recorded sessions.</p>
              ) : (
                <ul>
                  {detail.sessions.map((session) => (
                    <li key={session.id}>
                      {session.status} · {session.assuranceLevel ?? 'assurance unknown'} · last seen{' '}
                      {session.lastSeenAt ? new Date(session.lastSeenAt).toLocaleString() : '—'}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div>
            <h4>Effective permissions ({detail.effectivePermissions.length})</h4>
            <table className="a4-ops__table">
              <thead>
                <tr>
                  <th scope="col">Function</th>
                  <th scope="col">Access</th>
                  <th scope="col">Domain</th>
                  <th scope="col">Sensitivity</th>
                </tr>
              </thead>
              <tbody>
                {detail.effectivePermissions.map((permission) => (
                  <tr key={`${permission.functionCode}-${permission.accessType}`}>
                    <td>{permission.functionCode}</td>
                    <td>{permission.accessType}</td>
                    <td>{permission.domain}</td>
                    <td>{permission.sensitivity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <h4>Administrative authorizations</h4>
            <StructuredKeyValueList
              data={{
                count: detail.administrativeAuthorizations.length,
                functions: detail.administrativeAuthorizations.map((item) => item.functionCode),
                boundary: detail.boundaries.note,
              }}
            />
          </div>
        </section>
      ) : null}
    </section>
  );
};
