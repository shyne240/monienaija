import './operational-surfaces.css';
import { Button, PageHeader } from '../../design-system/primitives';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
  UncertainWriteState,
  UnavailableState,
  UnsavedState,
  ValidationState,
} from '../../design-system/workflow-states';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import './workforce-workspace.css';
import { ApiClient } from '../../services/api-client';
import { useDialogFocus } from '../../utils/use-dialog-focus';
import './workforce-redesign.css';
import { useAuthStore } from '../../store/auth-store';
import {
  DataRecord,
  StructuredColumn,
  StructuredRecordTable,
} from '../../components/StructuredData';
import { plainWords } from '../../utils/plain-words';
import { RecordPicker } from '../../components/RecordPicker';

interface WorkforceOverview {
  activeWorkforceHeadcount?: number;
  roleDistribution?: Array<{ roleKey: string; count: number }>;
  activeSessionCount?: number;
}

/**
 * Verified-state boundary for SUPPORT provisioning (W09). The overview read
 * accepted blank/duplicate role rows, and the provisioning receipt accepted
 * padded identifiers and a padded/control-bearing one-time password that the
 * operator would then copy verbatim. Unverified state fails closed here.
 */
const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isCount = (value: unknown): boolean =>
  value === undefined || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
const hasControlOrSpace = (value: string): boolean => /[\s\u0000-\u001f\u007f]/.test(value);

export function validWorkforceOverview(value: unknown): value is WorkforceOverview {
  if (!isPlainRecord(value)) return false;
  if (!isCount(value.activeWorkforceHeadcount) || !isCount(value.activeSessionCount)) return false;
  if (!Array.isArray(value.roleDistribution)) return false;
  const roleKeys = new Set<string>();
  return value.roleDistribution.every((item) => {
    if (!isPlainRecord(item)) return false;
    if (typeof item.roleKey !== 'string' || !item.roleKey.trim() || hasControlOrSpace(item.roleKey))
      return false;
    if (roleKeys.has(item.roleKey)) return false;
    roleKeys.add(item.roleKey);
    return typeof item.count === 'number' && Number.isSafeInteger(item.count) && item.count >= 0;
  });
}

export function validSupportProvisioningReceipt(value: unknown, username: string): boolean {
  if (!isPlainRecord(value)) return false;
  return (
    value.username === username.toLowerCase() &&
    typeof value.supportUserId === 'string' &&
    value.supportUserId.trim().length > 0 &&
    !hasControlOrSpace(value.supportUserId) &&
    typeof value.temporaryPassword === 'string' &&
    value.temporaryPassword.length > 0 &&
    value.temporaryPassword === value.temporaryPassword.trim() &&
    !/[\u0000-\u001f\u007f]/.test(value.temporaryPassword) &&
    typeof value.passwordExpiresAt === 'string' &&
    value.passwordExpiresAt.trim().length > 0 &&
    Number.isFinite(Date.parse(value.passwordExpiresAt))
  );
}

export function validSupportDisableReceipt(value: unknown, id: string): boolean {
  return isPlainRecord(value) && value.id === id && value.status === 'DISABLED';
}

/** A SUPPORT username/email or user id is a single token, never free text. */
export const isSingleTokenInput = (value: string): boolean =>
  value.trim().length > 0 && !hasControlOrSpace(value.trim());

const ROLE_COLUMNS: StructuredColumn[] = [
  { key: 'roleKey', label: 'Role', render: (value) => plainWords(String(value ?? '')) },
  { key: 'count', label: 'People' },
];

export const WorkforceAdminScreen: React.FC<{
  onWorkforceGuardChange?: (guarded: boolean, busy: boolean) => void;
  /**
   * Opens the read-only Workforce Directory, the only place this console can look up an
   * arbitrary workforce identity (its roles, effective permissions and institution scope).
   * This workspace itself has no workforce-user list route, so it must not imply one.
   */
  onOpenDirectory?: () => void;
}> = ({ onWorkforceGuardChange, onOpenDirectory }) => {
  const { principal, sessionId } = useAuthStore();
  const hasFn = (code: string) => principal?.scopes.includes(code) ?? false;
  const canViewOverview = hasFn('workforce.dashboard.view');
  const canCreateSupportUser = hasFn('workforce.user.create') && !principal?.readOnlyPrincipal;
  const canSuspendSupportUser = hasFn('workforce.user.suspend') && !principal?.readOnlyPrincipal;
  const canView =
    canViewOverview || hasFn('workforce.user.create') || hasFn('workforce.user.suspend');

  const key = JSON.stringify([
    sessionId,
    principal?.principalId,
    principal?.sessionId,
    principal?.type,
    principal?.roles,
    principal?.scopes,
    principal?.customerAccess,
    principal?.assuranceLevel,
    principal?.readOnlyPrincipal,
    canViewOverview,
    canCreateSupportUser,
    canSuspendSupportUser,
  ]);
  return (
    <WorkforceWorkspace
      key={key}
      canView={canView}
      canViewOverview={canViewOverview}
      canCreateSupportUser={canCreateSupportUser}
      canSuspendSupportUser={canSuspendSupportUser}
      onWorkforceGuardChange={onWorkforceGuardChange}
      onOpenDirectory={onOpenDirectory}
    />
  );
};

const WorkforceWorkspace: React.FC<{
  canView: boolean;
  canViewOverview: boolean;
  canCreateSupportUser: boolean;
  canSuspendSupportUser: boolean;
  onWorkforceGuardChange?: (guarded: boolean, busy: boolean) => void;
  onOpenDirectory?: () => void;
}> = ({
  canView,
  canViewOverview,
  canCreateSupportUser,
  canSuspendSupportUser,
  onWorkforceGuardChange,
  onOpenDirectory,
}) => {
  const overviewRequest = useRef(0);
  const createRequest = useRef(0);
  const disableRequest = useRef(0);
  const [overview, setOverview] = useState<WorkforceOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [roleSearch, setRoleSearch] = useState('');
  const [error, setError] = useState('');
  const [createUsername, setCreateUsername] = useState('');
  const [createRes, setCreateRes] = useState('');
  const [createErr, setCreateErr] = useState('');
  const [createLoading, setCreateLoading] = useState(false);
  const [disableUserId, setDisableUserId] = useState('');
  const [disableName, setDisableName] = useState('');
  const [disableReason, setDisableReason] = useState('');
  const [disableRes, setDisableRes] = useState('');
  const [disableErr, setDisableErr] = useState('');
  const [disableLoading, setDisableLoading] = useState(false);
  const [pendingDisable, setPendingDisable] = useState<{ id: string; reason: string } | null>(null);
  const [uncertain, setUncertain] = useState<{
    action: 'provision' | 'disable';
    target: string;
  } | null>(null);
  const mutationInFlight = useRef(false);
  const workforceBusy = createLoading || disableLoading;
  const workforceGuard =
    workforceBusy ||
    Boolean(pendingDisable) ||
    Boolean(uncertain) ||
    Boolean(createRes) ||
    Boolean(createUsername.trim() || disableUserId.trim() || disableReason.trim());
  useEffect(() => {
    onWorkforceGuardChange?.(workforceGuard, workforceBusy);
  }, [onWorkforceGuardChange, workforceGuard, workforceBusy]);
  useEffect(() => () => onWorkforceGuardChange?.(false, false), [onWorkforceGuardChange]);
  useEffect(() => {
    if (!workforceGuard) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [workforceGuard]);

  const disableInFlight = useRef(false);
  const dialogRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useDialogFocus(
    dialogRef,
    Boolean(pendingDisable),
    () => {
      if (!disableInFlight.current) setPendingDisable(null);
    },
    triggerRef,
  );
  useEffect(() => {
    if (disableLoading) dialogRef.current?.focus();
  }, [disableLoading]);

  const fetchOverview = useCallback(async () => {
    if (!canViewOverview) return;
    const request = ++overviewRequest.current;
    setLoading(true);
    setError('');
    setOverview(null);
    try {
      const data = await ApiClient.get<unknown>(
        '/internal/a2/workforce/dashboard/widgets/workforce-overview',
      );
      if (request !== overviewRequest.current) return;
      if (!validWorkforceOverview(data)) throw new Error('Invalid workforce overview response.');
      setOverview(data);
    } catch (err: any) {
      if (request === overviewRequest.current)
        setError(err?.message || 'Failed to load workforce overview');
    } finally {
      if (request === overviewRequest.current) setLoading(false);
    }
  }, [canViewOverview]);

  useEffect(() => {
    if (canViewOverview) void fetchOverview();
    else setLoading(false);
    return () => {
      overviewRequest.current += 1;
      createRequest.current += 1;
      disableRequest.current += 1;
    };
  }, [canViewOverview, fetchOverview]);

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !canCreateSupportUser ||
      workforceBusy ||
      mutationInFlight.current ||
      uncertain ||
      createRes ||
      pendingDisable
    )
      return;
    setCreateRes('');
    setCreateErr('');
    if (!createUsername.trim()) {
      setCreateErr('Enter their email first.');
      return;
    }
    if (!isSingleTokenInput(createUsername)) {
      setCreateErr('Support username or email must be a single value without spaces.');
      return;
    }

    const username = createUsername.trim();
    const request = ++createRequest.current;
    mutationInFlight.current = true;
    setCreateLoading(true);
    try {
      const result: any = await ApiClient.post('/internal/admin/support/workforce-users', {
        username,
      });
      if (request !== createRequest.current) return;
      if (!validSupportProvisioningReceipt(result, username)) {
        setUncertain({ action: 'provision', target: username });
        setCreateErr(
          'The provisioning response was incomplete. The outcome and credential are unconfirmed; check an authorized workforce record before retrying.',
        );
        return;
      }
      setCreateRes(
        `Support user ${result.username} created (ID ${result.supportUserId}). One-time temporary password: ${result.temporaryPassword}. Expires: ${result.passwordExpiresAt}. Deliver this credential out-of-band.`,
      );
      if (canSuspendSupportUser) setDisableUserId(result.supportUserId);
      setCreateUsername('');
      if (canViewOverview) void fetchOverview();
    } catch (err: any) {
      if (request === createRequest.current) {
        setUncertain({ action: 'provision', target: username });
        setCreateErr(
          `Provisioning outcome not confirmed; check an authorized workforce record before retrying. ${err?.message || 'Service unavailable.'}`,
        );
      }
    } finally {
      mutationInFlight.current = false;
      if (request === createRequest.current) setCreateLoading(false);
    }
  };

  const handleDisable = (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !canSuspendSupportUser ||
      workforceBusy ||
      mutationInFlight.current ||
      disableInFlight.current ||
      uncertain ||
      createRes ||
      pendingDisable
    )
      return;
    setDisableRes('');
    setDisableErr('');
    if (!disableUserId.trim()) {
      setDisableErr('Choose the person first.');
      return;
    }
    if (!isSingleTokenInput(disableUserId)) {
      setDisableErr('Support user ID must be a single value without spaces.');
      return;
    }
    if (/[\u0000-\u001f\u007f]/.test(disableReason)) {
      setDisableErr('Disable reason must be plain text without control characters.');
      return;
    }
    setPendingDisable({ id: disableUserId.trim(), reason: disableReason.trim() });
  };

  const confirmDisable = async () => {
    if (
      !canSuspendSupportUser ||
      !pendingDisable ||
      workforceBusy ||
      mutationInFlight.current ||
      disableInFlight.current ||
      uncertain ||
      createRes
    )
      return;
    const { id, reason } = pendingDisable;
    const request = ++disableRequest.current;
    mutationInFlight.current = true;
    disableInFlight.current = true;
    setDisableLoading(true);
    try {
      const result: any = await ApiClient.post(
        `/internal/admin/support/workforce-users/${encodeURIComponent(id)}/disable`,
        { reason: reason || undefined },
      );
      if (request !== disableRequest.current) return;
      if (!validSupportDisableReceipt(result, id)) {
        setUncertain({ action: 'disable', target: id });
        setDisableErr(
          'Disable outcome not confirmed; check an authorized workforce record before retrying.',
        );
        return;
      }
      setDisableRes(`Support user ${id} disabled.`);
      setDisableUserId('');
      setDisableReason('');
      if (canViewOverview) void fetchOverview();
    } catch (err: any) {
      if (request === disableRequest.current) {
        setUncertain({ action: 'disable', target: id });
        setDisableErr(
          `Disable outcome not confirmed; check an authorized workforce record before retrying. ${err?.message || 'Service unavailable.'}`,
        );
      }
    } finally {
      mutationInFlight.current = false;
      disableInFlight.current = false;
      if (request === disableRequest.current) {
        setDisableLoading(false);
        setPendingDisable(null);
      }
    }
  };

  if (!canView) {
    return (
      <div className="mn-operational" style={wrap}>
        <DeniedState
          title="Workforce access unavailable"
          description="This screen requires workforce.dashboard.view, workforce.user.create, or workforce.user.suspend. Nothing has been changed, and no workforce content is shown here."
          requiredFunction="workforce.dashboard.view / workforce.user.create / workforce.user.suspend"
        />
      </div>
    );
  }

  const roleRows: DataRecord[] = (overview?.roleDistribution ?? [])
    .filter((item) =>
      item.roleKey.toLocaleLowerCase().includes(roleSearch.trim().toLocaleLowerCase()),
    )
    .map((item) => ({ roleKey: item.roleKey, count: item.count }));

  return (
    <div className="mn-operational mn-workforce workforce-redesign" style={wrap}>
      <PageHeader
        breadcrumb={['Staff', 'Support staff']}
        title="Support staff"
        description="Create and switch off logins for the support team."
      />
      {onOpenDirectory && (canViewOverview || canCreateSupportUser) ? (
        <p>
          <button type="button" className="mn-btn mn-btn--secondary" onClick={onOpenDirectory}>
            See all staff
          </button>
        </p>
      ) : null}
      {uncertain && (
        <UncertainWriteState
          attemptedAction={`Independent workforce review required: the ${uncertain.action} action for ${uncertain.target}`}
          description="Inspect authorized workforce and audit records before acting again. A missing record or fresh read cannot exclude a late commit. A lost one-time credential may be unrecoverable. This lock is local and lost on confirmed exit or session change."
          actions={
            <button
              type="button"
              onClick={() => {
                setUncertain(null);
                setCreateErr('');
                setDisableErr('');
              }}
            >
              I reviewed workforce and audit records
            </button>
          }
        />
      )}

      <nav className="workforce-redesign__nav" aria-label="Workforce workspace sections">
        {canViewOverview && <a href="#workforce-overview">Overview</a>}
        {canCreateSupportUser && <a href="#workforce-provision">Add someone</a>}
        {canSuspendSupportUser && <a href="#workforce-disable">Switch off a login</a>}
      </nav>
      {canViewOverview && (
        <section
          id="workforce-overview"
          className="workforce-redesign__panel"
          aria-label="Workforce overview"
        >
          <div className="workforce-redesign__heading">
            <div>
              <h2>Staff at a glance</h2>
              <p>Numbers right now.</p>
            </div>
            <Button size="sm" onClick={() => void fetchOverview()} disabled={loading}>
              {loading ? 'Loading…' : 'Refresh'}
            </Button>
          </div>
          {error && !loading ? (
            <ErrorState
              title="Workforce overview could not be loaded"
              description={error}
              onRetry={() => void fetchOverview()}
            />
          ) : null}
          {loading ? (
            <LoadingState label="Loading workforce overview…" rows={3} />
          ) : overview ? (
            <>
              <div className="workforce-redesign__stats">
                <div>
                  <span>Staff</span>
                  <strong>{overview.activeWorkforceHeadcount ?? 'Not returned'}</strong>
                </div>
                <div>
                  <span>Signed in now</span>
                  <strong>{overview.activeSessionCount ?? 'Not returned'}</strong>
                </div>
              </div>
              <div className="workforce-redesign__distribution-heading">
                <div>
                  <h3 className="workforce-redesign__subheading">Staff in each role</h3>
                </div>
                <label>
                  Find a role
                  <input
                    value={roleSearch}
                    onChange={(event) => setRoleSearch(event.target.value)}
                    placeholder="Role name"
                    type="search"
                  />
                </label>
              </div>
              <p className="workforce-redesign__result-count" role="status">
                {roleRows.length} of {overview.roleDistribution?.length ?? 0} shown
              </p>
              {overview.activeWorkforceHeadcount === undefined ||
              overview.activeSessionCount === undefined ? (
                <UnavailableState
                  title="Some workforce figures were not returned"
                  description="The overview read succeeded but did not include every figure. A figure shown as not returned is unknown, not zero."
                />
              ) : null}
              {roleRows.length === 0 ? (
                <EmptyState
                  title={
                    roleSearch.trim()
                      ? 'No returned roles match this search.'
                      : 'No active role assignments were returned.'
                  }
                  description="The workforce overview read succeeded and returned no role assignments for this view."
                  appliedFilters={
                    roleSearch.trim() ? [`Role search: ${roleSearch.trim()}`] : undefined
                  }
                />
              ) : (
                <StructuredRecordTable rows={roleRows} columns={ROLE_COLUMNS} showDetails={false} />
              )}
            </>
          ) : !error ? (
            <UnavailableState
              title="No overview data was returned by the workforce widget"
              description="The workforce figures are unavailable from this source. They are unknown, not zero."
            />
          ) : null}
        </section>
      )}
      <div className="workforce-redesign__actions-grid">
        {canCreateSupportUser && (
          <section
            id="workforce-provision"
            className="workforce-redesign__panel"
            aria-label="Add a support person"
          >
            <div className="workforce-redesign__heading">
              <div>
                <h2>Add a support person</h2>
                <p>The first password is shown once. Give it to them in person or by phone.</p>
              </div>
            </div>
            {createUsername.trim() && !createRes ? (
              <UnsavedState description="SUPPORT provisioning details entered but not yet submitted." />
            ) : null}
            <form onSubmit={handleCreate} className="workforce-redesign__form">
              <label>
                Their email
                <input
                  disabled={
                    workforceBusy ||
                    Boolean(uncertain) ||
                    Boolean(createRes) ||
                    Boolean(pendingDisable)
                  }
                  value={createUsername}
                  onChange={(event) => setCreateUsername(event.target.value)}
                  placeholder="name@monienaija.com.ng"
                />
              </label>
              <Button
                type="submit"
                variant="primary"
                disabled={
                  workforceBusy ||
                  Boolean(uncertain) ||
                  Boolean(createRes) ||
                  Boolean(pendingDisable) ||
                  !createUsername.trim()
                }
              >
                {createLoading ? 'Creating…' : 'Create login'}
              </Button>
            </form>
            {createRes && (
              <div className="workforce-redesign__credential" role="status">
                <strong>First password</strong>
                <p>{createRes}</p>
                <p>It will not be shown again. Pass it on before you close this.</p>
                <Button
                  size="sm"
                  onClick={() => {
                    if (window.confirm('Close this? The password will not be shown again.'))
                      setCreateRes('');
                  }}
                >
                  I have passed it on
                </Button>
              </div>
            )}
            {createErr === 'Enter their email first.' ? (
              <ValidationState issues={[{ field: 'Their email', message: createErr }]} />
            ) : createErr ? (
              <div
                className="workforce-redesign__state workforce-redesign__state--error"
                role="alert"
              >
                {createErr}
              </div>
            ) : null}
          </section>
        )}
        {canSuspendSupportUser && (
          <section
            id="workforce-disable"
            className="workforce-redesign__panel"
            aria-label="Switch off a support login"
          >
            <div className="workforce-redesign__heading">
              <div>
                <h2>Switch off a login</h2>
                <p>Find the person, then switch off their login.</p>
              </div>
            </div>
            {(disableUserId.trim() || disableReason.trim()) && !pendingDisable ? (
              <UnsavedState description="Disable details entered but not yet submitted." />
            ) : null}
            <form onSubmit={handleDisable} className="workforce-redesign__form">
              <RecordPicker
                kind="staff"
                id="disable-support-person"
                label="Support person"
                value={disableUserId}
                onChange={(id, option) => {
                  setDisableUserId(id);
                  setDisableName(option ? option.title : '');
                }}
                disabled={
                  workforceBusy ||
                  Boolean(uncertain) ||
                  Boolean(createRes) ||
                  Boolean(pendingDisable)
                }
              />
              <label>
                Reason (optional)
                <input
                  disabled={
                    workforceBusy ||
                    Boolean(uncertain) ||
                    Boolean(createRes) ||
                    Boolean(pendingDisable)
                  }
                  value={disableReason}
                  onChange={(event) => setDisableReason(event.target.value)}
                  placeholder="For example, left the company"
                />
              </label>
              <Button
                ref={triggerRef}
                type="submit"
                variant="danger"
                disabled={
                  workforceBusy ||
                  Boolean(uncertain) ||
                  Boolean(createRes) ||
                  Boolean(pendingDisable) ||
                  !disableUserId.trim()
                }
              >
                {disableLoading ? 'Switching off…' : 'Switch off login'}
              </Button>
            </form>
            {disableRes && (
              <div
                className="workforce-redesign__state workforce-redesign__state--success"
                role="status"
              >
                {disableRes}
              </div>
            )}
            {disableErr === 'Choose the person first.' ? (
              <ValidationState issues={[{ field: 'Support person', message: disableErr }]} />
            ) : disableErr ? (
              <div
                className="workforce-redesign__state workforce-redesign__state--error"
                role="alert"
              >
                {disableErr}
              </div>
            ) : null}
          </section>
        )}
      </div>
      {pendingDisable && (
        <div className="workforce-redesign__overlay">
          <section
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="disable-support-title"
            aria-describedby="disable-support-description"
            tabIndex={-1}
            className="workforce-redesign__dialog"
          >
            <h2 id="disable-support-title">Switch off this login?</h2>
            <p id="disable-support-description">
              They will be signed out and cannot sign in again. It cannot be switched back on from
              here.
            </p>
            <dl>
              <div>
                <dt>Support person</dt>
                <dd>{disableName || pendingDisable.id}</dd>
              </div>
              <div>
                <dt>Reason</dt>
                <dd>{pendingDisable.reason || 'Not provided'}</dd>
              </div>
            </dl>
            <div className="workforce-redesign__dialog-actions">
              <Button onClick={() => setPendingDisable(null)} disabled={disableLoading}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => void confirmDisable()}
                disabled={disableLoading}
              >
                {disableLoading ? 'Switching off…' : 'Yes, switch it off'}
              </Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
const wrap: React.CSSProperties = { padding: 'clamp(16px, 3vw, 32px)', maxWidth: 1440 };
