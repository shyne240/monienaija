import { ChangeStaffLogin } from '../../components/ChangeStaffLogin';
import { AddStaffMember } from '../../components/AddStaffMember';
import { RecordNumber } from '../../components/RecordNumber';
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
import { lagosDate, lagosDateTime } from '../../utils/display-time';
import { plainWords } from '../../utils/plain-words';

/**
 * ARENA 4 — Workforce Administration visibility (read-only).
 *
 * Shows workforce users, role assignments, effective catalogue permissions, institution
 * restrictions, session/account status and the administrative authorizations already granted.
 * Staff who may give roles can also add a login here; it starts with no role at all.
 * It offers no grant, revoke or elevation control: those stay on the maker/checker and
 * ADMINISTRATOR direct-execute routes in the existing Workforce and Role Governance workspaces.
 */

/** Roles that exist in MonieNaija; the list only narrows the search. */
const STAFF_ROLES = [
  'SUPER_ADMIN',
  'ADMINISTRATOR',
  'FINANCE_PREPARER',
  'FINANCE_CONTROLLER',
  'FINANCE_AUDITOR',
  'OPERATIONS',
  'COMPLIANCE',
  'RISK_FRAUD',
  'CUSTOMER_SERVICE',
  'AGENT_NETWORK_MANAGER',
  'TREASURY',
];
const STATUS_WORDS: Record<string, string> = {
  ACTIVE: 'Yes',
  DISABLED: 'No, switched off',
  NO_CURRENT_GRANT: 'No role right now',
  NO_CATALOGUE_GRANT: 'No role yet',
};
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
  {
    key: 'roles',
    label: 'Roles',
    render: (value) =>
      Array.isArray(value) && value.length > 0
        ? value
            .map((role) => (role as { roleKey?: string }).roleKey ?? '')
            .map(plainWords)
            .join(', ')
        : '—',
  },
  {
    key: 'institutionScope',
    label: 'Institution',
    render: (value) => {
      const scope = value as WorkforceDirectoryPage['data'][number]['institutionScope'] | undefined;
      if (!scope) return '—';
      return scope.mode === 'INSTITUTIONS'
        ? `${scope.active.length} institution${scope.active.length === 1 ? '' : 's'}`
        : scope.platformFunctionGranted
          ? 'All of MonieNaija'
          : 'None';
    },
  },
  {
    key: 'accountStatus',
    label: 'Can sign in',
    render: (value) => STATUS_WORDS[String(value)] ?? plainWords(String(value)),
  },
  { key: 'activeSessionCount', label: 'Signed in now' },
  { key: 'lastSeenAt', label: 'Last seen' },
];

const STATUS_OPTIONS = [
  { value: '', label: 'Everyone' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'DISABLED', label: 'Disabled' },
  { value: 'NO_CURRENT_GRANT', label: 'No role right now' },
  { value: 'NO_CATALOGUE_GRANT', label: 'No role yet' },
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
  const readOnly = useAuthStore((state) => state.principal?.readOnlyPrincipal === true);
  const canAdd =
    !readOnly &&
    ['workforce.role.assign', 'workforce.role.assign_operational'].some((code) =>
      scopes?.includes(code),
    );
  const canGovern = GOVERN_FUNCTIONS.some((functionCode) => scopes?.includes(functionCode));
  return canView ? (
    <WorkforceDirectoryWorkspace
      canAdd={canAdd}
      canGovern={canGovern}
      onGovernAccess={onGovernAccess}
    />
  ) : (
    <DeniedState
      title="The staff list is not available"
      description="Your role cannot see the staff list."
      requiredFunction="workforce.role.view"
    />
  );
};

const WorkforceDirectoryWorkspace: React.FC<{
  canAdd: boolean;
  canGovern: boolean;
  onGovernAccess?: (principalId: string) => void;
}> = ({ canAdd, canGovern, onGovernAccess }) => {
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

  const scopeRevokedMessage = 'You can no longer see this staff member. Refresh the list.';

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
        setError(describeHttpError(loadError, 'The staff list could not be loaded.'));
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
        setDetailError(describeHttpError(detailFailure, 'This staff member could not be loaded.'));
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
    <section className="a4-ops" aria-label="Staff list">
      <PageHeader
        breadcrumb={['Staff', 'All staff']}
        title="All staff"
        description="Everyone who can sign in here, and what they are allowed to do."
      />

      <p className="a4-ops__notice" data-testid="a4-workforce-readonly-notice">
        To change what someone can do, open Staff roles.
        {canGovern && onGovernAccess
          ? ' You can also pick someone below and change their role.'
          : ''}
      </p>

      {canAdd ? (
        <AddStaffMember onAdded={() => void load(appliedRef.current)} onGiveRole={onGovernAccess} />
      ) : null}

      <form
        className="a4-ops__filters"
        onSubmit={(event) => {
          event.preventDefault();
          setApplied((prev) => ({ ...prev, search, roleKey, status, page: 1 }));
        }}
      >
        <Field label="Find a person" htmlFor="a4-workforce-search" hint="">
          <input
            id="a4-workforce-search"
            type="search"
            value={search}
            placeholder="e.g. ada.okafor, tunde"
            onChange={(event) => setSearch(event.target.value)}
          />
        </Field>
        <Field label="Role" htmlFor="a4-workforce-role">
          <select
            id="a4-workforce-role"
            value={roleKey}
            onChange={(event) => setRoleKey(event.target.value)}
          >
            <option value="">Any role</option>
            {STAFF_ROLES.map((role) => (
              <option key={role} value={role}>
                {plainWords(role)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Sign-in" htmlFor="a4-workforce-status">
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
        <Button type="submit" variant="primary" disabled={loading}>
          Search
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

      {loading ? <LoadingState label="Loading staff…" rows={5} /> : null}

      {!loading && error ? (
        <div data-testid="a4-workforce-read-error">
          <ErrorState
            title="The staff list could not be loaded"
            description={`${error} Check your connection, then try again.`}
            onRetry={() => void load(applied)}
            retryLabel="Retry"
          />
        </div>
      ) : null}

      {!loading && !error && page && page.total === 0 && !hasActiveFilters ? (
        <div data-testid="a4-workforce-empty-directory">
          <EmptyState
            title="No staff to show"
            description="Your login may not cover any institution yet. Ask the owner."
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
            title="Nobody matches"
            description="Try another name, or clear the search."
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
              {page.total} {page.total === 1 ? 'person' : 'people'} · Page {page.page} of{' '}
              {page.totalPages || 1}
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
        <section className="a4-ops__detail" aria-label="Staff member">
          <h3>
            {detail.displayName && detail.displayName !== detail.principalId ? (
              detail.displayName
            ) : (
              <RecordNumber value={detail.principalId} />
            )}{' '}
            <span className="a4-ops__pill">{plainWords(detail.accountStatus)}</span>
          </h3>
          <div
            style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}
          >
            {canGovern && onGovernAccess ? (
              <Button
                variant="primary"
                onClick={() => onGovernAccess(detail.principalId)}
                data-testid="a4-govern-access"
              >
                Change their role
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
            {canGovern && detail.principalId.includes(':local-admin-credential:') ? (
              <ChangeStaffLogin
                key={detail.principalId}
                principalId={detail.principalId}
                email={detail.displayName ?? 'not shown'}
                onChanged={() => {
                  void openDetail({ principalId: detail.principalId });
                  void load(applied);
                }}
              />
            ) : null}
          </div>
          {!canGovern || !onGovernAccess ? (
            <p className="a4-ops__muted">Only the owner can change roles.</p>
          ) : null}
          <div className="a4-ops__grid">
            <div className="a4-ops__card">
              <h3>Roles</h3>
              {detail.roles.length === 0 ? (
                <p className="a4-ops__muted">No role yet.</p>
              ) : (
                <ul>
                  {detail.roles.map((role) => (
                    <li key={`${role.roleKey}-${role.status}`}>
                      {plainWords(role.roleKey)} — {plainWords(role.status).toLowerCase()}
                      {role.readOnly ? ' (can look, cannot change)' : ''}
                      {role.effectiveFrom && role.effectiveTo
                        ? ` · ${lagosDate(role.effectiveFrom)} → ${lagosDate(role.effectiveTo)}`
                        : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="a4-ops__card">
              <h3>Institution</h3>
              <p className="a4-ops__muted">
                {detail.institutionScope.mode === 'INSTITUTIONS'
                  ? 'Only these:'
                  : 'Not limited to one institution'}
                {detail.institutionScope.platformFunctionGranted ? '' : ''}
              </p>
              <ul>
                {detail.institutionScope.active.map((assignment) => (
                  <li key={assignment.institutionId}>
                    {assignment.institutionName ?? (
                      <RecordNumber value={assignment.institutionId} />
                    )}
                  </li>
                ))}
              </ul>
              {detail.institutionScope.revokedCount > 0 ? (
                <p className="a4-ops__muted">
                  {detail.institutionScope.revokedCount} role taken away
                  {detail.institutionScope.revokedCount === 1 ? '' : 's'} in history.
                </p>
              ) : null}
            </div>
            <div className="a4-ops__card">
              <h3>Sign-ins</h3>
              {detail.sessions.length === 0 ? (
                <p className="a4-ops__muted">Never signed in.</p>
              ) : (
                <ul>
                  {detail.sessions.map((session) => (
                    <li key={session.id}>
                      {plainWords(session.status)} · last seen{' '}
                      {session.lastSeenAt ? lagosDateTime(session.lastSeenAt) : '—'}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <details className="mn-more">
            <summary>Everything this person can do ({detail.effectivePermissions.length})</summary>
            <div>
              <h4>What they can do ({detail.effectivePermissions.length})</h4>
              <table className="a4-ops__table">
                <thead>
                  <tr>
                    <th scope="col">Function</th>
                    <th scope="col">Access</th>
                    <th scope="col">Area</th>
                    <th scope="col">Sensitivity</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.effectivePermissions.map((permission) => (
                    <tr key={`${permission.functionCode}-${permission.accessType}`}>
                      <td>{plainWords(permission.functionCode)}</td>
                      <td>{plainWords(permission.accessType)}</td>
                      <td>{plainWords(permission.domain)}</td>
                      <td>{permission.sensitivity}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <h4>Sensitive permissions</h4>
              <StructuredKeyValueList
                data={{
                  count: detail.administrativeAuthorizations.length,
                  functions: detail.administrativeAuthorizations.map((item) => item.functionCode),
                  boundary: detail.boundaries.note,
                }}
              />
            </div>
          </details>
        </section>
      ) : null}
    </section>
  );
};
