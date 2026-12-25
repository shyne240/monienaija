import { PersonName } from '../../components/PersonName';
import './operational-surfaces.css';
import { Button, PageHeader } from '../../design-system/primitives';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import './workforce-workspace.css';
import './role-governance-redesign.css';
import { useDialogFocus } from '../../utils/use-dialog-focus';
import { ApiClient } from '../../services/api-client';
import {
  Arena4OperationsApi,
  describeHttpError,
  type WorkforcePrincipalDetail,
} from '../../services/arena4-operations-api';
import { useAuthStore } from '../../store/auth-store';
import { RoleDefinitionsPanel } from '../../components/RoleDefinitionsPanel';
import { RecordPicker } from '../../components/RecordPicker';
import { plainWords } from '../../utils/plain-words';
import { ApprovedRequestPicker } from '../../components/ApprovedRequestPicker';
import { lagosDateTime } from '../../utils/display-time';

type RoleDomain = 'finance' | 'operational';
type RoleAction = 'assign' | 'revoke';
type RoleReview = {
  domain: RoleDomain;
  action: RoleAction;
  target: string;
  role: string;
  from: string;
  to: string;
  approvals: string[];
};

const FINANCE_ROLES = ['FINANCE_PREPARER', 'FINANCE_CONTROLLER', 'FINANCE_AUDITOR'];
const OPERATIONAL_ROLES = [
  'OPERATIONS',
  'AGENT_NETWORK_MANAGER',
  'COMPLIANCE',
  'RISK_FRAUD',
  'CUSTOMER_SERVICE',
  'TREASURY',
];

/** Roles start now and last a year unless someone picks other dates. */
function roleDate(days: number): string {
  return localMinute(new Date(Date.now() + days * 86_400_000).toISOString());
}

/** A moment as the date box on this page writes it. */
function localMinute(value: string): string {
  const at = new Date(value);
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export const RoleAssignmentScreen: React.FC<{
  onRoleGuardChange?: (guarded: boolean, busy: boolean) => void;
  /**
   * Set when an authorized operator picks an identity in the Workforce Directory and chooses
   * "Govern access". The directory row is real server data, so the governance form opens with the
   * exact principal the operator inspected instead of asking them to retype an identifier.
   */
  initialTargetPrincipalId?: string;
  onOpenDirectory?: () => void;
  onClearHandoff?: () => void;
}> = ({ onRoleGuardChange, initialTargetPrincipalId, onOpenDirectory, onClearHandoff }) => {
  const { principal, sessionId } = useAuthStore();
  const hasFn = (code: string) => principal?.scopes.includes(code) ?? false;
  const isSuperAdmin = principal?.roles.includes('SUPER_ADMIN') === true;
  const isAdministrator = principal?.roles.includes('ADMINISTRATOR') === true;
  const canWrite = !principal?.readOnlyPrincipal;
  const canViewDirectory = principal?.scopes.includes('workforce.role.view') ?? false;
  const canAssignFinance = canWrite && isSuperAdmin && hasFn('workforce.role.assign');
  const canRevokeFinance = canWrite && isSuperAdmin && hasFn('workforce.role.revoke');
  const isChecker = principal?.roles.includes('FINANCE_CONTROLLER') === true;
  const canDefineRoles = canWrite && isSuperAdmin && hasFn('workforce.role.create');
  const canDecideDefinitions = canWrite && isChecker && hasFn('workforce.role.create');
  const canApplyDefinitions = canWrite && isSuperAdmin && hasFn('workforce.role.create');
  const canAssignOperational =
    canWrite && (isAdministrator || isSuperAdmin) && hasFn('workforce.role.assign_operational');
  const canRevokeOperational =
    canWrite && (isAdministrator || isSuperAdmin) && hasFn('workforce.role.revoke_operational');
  const principalId = principal?.principalId ?? '';
  const hasMfa = principal?.assuranceLevel === 'MFA';
  const key = JSON.stringify([
    sessionId,
    principalId,
    principal?.sessionId,
    principal?.type,
    principal?.roles,
    principal?.scopes,
    principal?.customerAccess,
    principal?.assuranceLevel,
    principal?.readOnlyPrincipal,
    canAssignFinance,
    canRevokeFinance,
    canAssignOperational,
    canRevokeOperational,
    canDefineRoles,
    canDecideDefinitions,
    canApplyDefinitions,
  ]);
  return (
    <RoleWorkspace
      key={key}
      principalId={principalId}
      hasMfa={hasMfa}
      canAssignFinance={canAssignFinance}
      canRevokeFinance={canRevokeFinance}
      canAssignOperational={canAssignOperational}
      canRevokeOperational={canRevokeOperational}
      canViewDirectory={canViewDirectory}
      canDefineRoles={canDefineRoles}
      canDecideDefinitions={canDecideDefinitions}
      canApplyDefinitions={canApplyDefinitions}
      initialTargetPrincipalId={initialTargetPrincipalId}
      onOpenDirectory={onOpenDirectory}
      onClearHandoff={onClearHandoff}
      onRoleGuardChange={onRoleGuardChange}
    />
  );
};

const RoleWorkspace: React.FC<{
  principalId: string;
  hasMfa: boolean;
  canAssignFinance: boolean;
  canRevokeFinance: boolean;
  canAssignOperational: boolean;
  canRevokeOperational: boolean;
  canViewDirectory: boolean;
  canDefineRoles: boolean;
  canDecideDefinitions: boolean;
  canApplyDefinitions: boolean;
  initialTargetPrincipalId?: string;
  onOpenDirectory?: () => void;
  onClearHandoff?: () => void;
  onRoleGuardChange?: (guarded: boolean, busy: boolean) => void;
}> = ({
  principalId,
  hasMfa,
  canAssignFinance,
  canRevokeFinance,
  canAssignOperational,
  canRevokeOperational,
  canViewDirectory,
  canDefineRoles,
  canDecideDefinitions,
  canApplyDefinitions,
  initialTargetPrincipalId,
  onOpenDirectory,
  onClearHandoff,
  onRoleGuardChange,
}) => {
  const requestGeneration = useRef(0);
  useEffect(
    () => () => {
      requestGeneration.current += 1;
    },
    [],
  );
  const canManageFinanceRoles = canAssignFinance || canRevokeFinance;
  const canManageOperationalRoles = canAssignOperational || canRevokeOperational;
  const canManageAnyRoles = canManageFinanceRoles || canManageOperationalRoles;
  const initialDomain: RoleDomain = canManageFinanceRoles ? 'finance' : 'operational';
  const initialAction: RoleAction =
    initialDomain === 'finance'
      ? canAssignFinance
        ? 'assign'
        : 'revoke'
      : canAssignOperational
        ? 'assign'
        : 'revoke';

  const [domain, setDomain] = useState<RoleDomain>(initialDomain);
  const [action, setAction] = useState<RoleAction>(initialAction);
  const [targetPrincipalId, setTargetPrincipalId] = useState(
    (initialTargetPrincipalId ?? '').trim(),
  );
  /**
   * Current-role view of the target, read from the authorized workforce directory
   * (`GET /internal/workforce/directory/:principalId`). Read-only: this never grants anything, it
   * only prevents an operator from approving a change against an identity whose actual current
   * roles they have not seen.
   */
  const [identity, setIdentity] = useState<{
    id: string;
    loading: boolean;
    detail: WorkforcePrincipalDetail | null;
    problem: string;
  }>({ id: '', loading: false, detail: null, problem: '' });
  const hadVerifiedTargetRef = useRef(false);
  hadVerifiedTargetRef.current = Boolean(identity.detail);
  const [roleKey, setRoleKey] = useState(
    initialDomain === 'finance' ? 'FINANCE_PREPARER' : 'OPERATIONS',
  );
  const [effectiveFrom, setEffectiveFrom] = useState(() => roleDate(0));
  const [effectiveTo, setEffectiveTo] = useState(() => roleDate(365));
  const [approvalIds, setApprovalIds] = useState('');
  const [customRoleKey, setCustomRoleKey] = useState('');
  const [approvalNotice, setApprovalNotice] = useState('');
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [successDetails, setSuccessDetails] = useState<RoleReview | null>(null);
  const [pendingReview, setPendingReview] = useState<RoleReview | null>(null);
  const [uncertainRole, setUncertainRole] = useState<RoleReview | null>(null);
  const roleGuard =
    isLoading ||
    Boolean(pendingReview) ||
    Boolean(uncertainRole) ||
    Boolean(targetPrincipalId.trim() || approvalIds.trim());
  useEffect(() => {
    onRoleGuardChange?.(roleGuard, isLoading);
  }, [onRoleGuardChange, roleGuard, isLoading]);
  useEffect(() => () => onRoleGuardChange?.(false, false), [onRoleGuardChange]);
  useEffect(() => {
    if (!roleGuard) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [roleGuard]);

  const dialogRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(false);
  useDialogFocus(
    dialogRef,
    Boolean(pendingReview),
    () => {
      if (!inFlight.current) setPendingReview(null);
    },
    triggerRef,
  );
  useEffect(() => {
    if (isLoading) dialogRef.current?.focus();
  }, [isLoading]);

  const canAssign = domain === 'finance' ? canAssignFinance : canAssignOperational;
  const canRevoke = domain === 'finance' ? canRevokeFinance : canRevokeOperational;
  const roleOptions = domain === 'finance' ? FINANCE_ROLES : OPERATIONAL_ROLES;
  /**
   * ARENA B9: an applied custom role is not in the fixed lists above, so an operator may name it
   * directly. The server still decides whether the role exists, is active, and whether the change
   * carries the approval it consumes.
   */
  const effectiveRole =
    domain === 'finance' && customRoleKey.trim() ? customRoleKey.trim() : roleKey;

  const clearStaleTargetScope = useCallback(
    (message: string) => {
      setTargetPrincipalId('');
      setPendingReview(null);
      setUncertainRole(null);
      setSuccess(false);
      setSuccessDetails(null);
      setApprovalIds('');
      setApprovalNotice('');
      setError('');
      setIdentity({ id: '', loading: false, detail: null, problem: message });
      onClearHandoff?.();
    },
    [onClearHandoff],
  );

  const loadIdentity = useCallback(
    async (id: string): Promise<WorkforcePrincipalDetail | null> => {
      if (!id) {
        setIdentity({
          id: '',
          loading: false,
          detail: null,
          problem: 'Choose a staff member from the list.',
        });
        return null;
      }
      if (!canViewDirectory) {
        setIdentity({
          id,
          loading: false,
          detail: null,
          problem: 'Your role cannot see the staff list, so their roles now cannot be shown.',
        });
        return null;
      }
      const wasTrackedTarget =
        Boolean((initialTargetPrincipalId ?? '').trim() === id) || hadVerifiedTargetRef.current;
      setIdentity({ id, loading: true, detail: null, problem: '' });
      try {
        const detail = await Arena4OperationsApi.workforcePrincipal(id);
        setIdentity({ id, loading: false, detail, problem: '' });
        return detail;
      } catch (lookupFailure: any) {
        const statusCode = (lookupFailure as { status?: number } | null)?.status;
        if (statusCode === 404) {
          if (wasTrackedTarget) {
            clearStaleTargetScope(
              'You can no longer see this staff member. Go back to the staff list and choose someone else.',
            );
          } else {
            setIdentity({
              id,
              loading: false,
              detail: null,
              problem: 'No staff member matches. Go back to the staff list and choose by name.',
            });
          }
          return null;
        }
        setIdentity({
          id,
          loading: false,
          detail: null,
          problem: describeHttpError(
            lookupFailure,
            'This staff member could not be read. Refresh and try again.',
          ),
        });
        return null;
      }
    },
    [canViewDirectory, clearStaleTargetScope, initialTargetPrincipalId],
  );

  // A directory hand-off opens this workspace with a principal already chosen. Read that identity
  // immediately so the operator sees current roles before entering an entitlement.
  useEffect(() => {
    const prefill = (initialTargetPrincipalId ?? '').trim();
    if (prefill) void loadIdentity(prefill);
  }, [initialTargetPrincipalId, loadIdentity]);

  const verifiedIdentity =
    identity.detail && identity.id === targetPrincipalId.trim() ? identity.detail : null;
  const activeRoleKeys =
    verifiedIdentity?.roles
      .filter((role) => role.status === 'ACTIVE')
      .map((role) => role.roleKey) ?? [];
  /** Explains why the chosen action contradicts the target's verified current roles. */
  const identityConflict = verifiedIdentity
    ? action === 'assign'
      ? activeRoleKeys.includes(effectiveRole)
        ? `They already have the ${plainWords(effectiveRole)} role.`
        : ''
      : activeRoleKeys.includes(effectiveRole)
        ? ''
        : `They do not have the ${plainWords(effectiveRole)} role, so there is nothing to take away.`
    : '';

  const changeDomain = (nextDomain: RoleDomain) => {
    if (
      uncertainRole ||
      (nextDomain !== domain &&
        approvalIds.trim() &&
        !window.confirm('Change the kind of role and clear the approval numbers you typed?'))
    )
      return;
    setDomain(nextDomain);
    setRoleKey(nextDomain === 'finance' ? 'FINANCE_PREPARER' : 'OPERATIONS');
    setAction(
      nextDomain === 'finance'
        ? canAssignFinance
          ? 'assign'
          : 'revoke'
        : canAssignOperational
          ? 'assign'
          : 'revoke',
    );
    setApprovalIds('');
    setError('');
    setSuccess(false);
  };

  const handleRoleAction = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      uncertainRole ||
      pendingReview ||
      isLoading ||
      inFlight.current ||
      (action === 'assign' && (!canAssign || !hasMfa)) ||
      (action === 'revoke' && !canRevoke)
    )
      return;
    setError('');
    setSuccess(false);
    setSuccessDetails(null);
    const trimmedTarget = targetPrincipalId.trim();
    if (!trimmedTarget) {
      setError('Choose the person first');
      return;
    }
    if (trimmedTarget === principalId) {
      setError('You cannot change your own role.');
      return;
    }
    if (identityConflict) {
      setError(identityConflict);
      return;
    }
    if (!effectiveFrom.trim() || !effectiveTo.trim()) {
      setError('Choose the dates');
      return;
    }
    const start = new Date(effectiveFrom);
    const end = new Date(effectiveTo);
    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
      setError('The end must be after the start.');
      return;
    }
    if (canViewDirectory) {
      const freshDetail = await loadIdentity(trimmedTarget);
      if (!freshDetail) {
        return;
      }
      const freshActiveRoles = freshDetail.roles
        .filter((role) => role.status === 'ACTIVE')
        .map((role) => role.roleKey);
      const freshConflict =
        action === 'assign'
          ? freshActiveRoles.includes(effectiveRole)
            ? `They already have the ${plainWords(effectiveRole)} role.`
            : ''
          : freshActiveRoles.includes(effectiveRole)
            ? ''
            : `They do not have the ${plainWords(effectiveRole)} role, so there is nothing to take away.`;
      if (freshConflict) {
        setError(freshConflict);
        return;
      }
    }
    setPendingReview({
      domain,
      action,
      target: trimmedTarget,
      role: effectiveRole,
      from: start.toISOString(),
      to: end.toISOString(),
      approvals:
        domain === 'finance' && approvalIds.trim()
          ? approvalIds
              .split(',')
              .map((id) => id.trim())
              .filter(Boolean)
          : [],
    });
  };

  const confirmRoleAction = async () => {
    if (uncertainRole || !pendingReview || isLoading || inFlight.current) return;
    const review = pendingReview;
    if (
      (review.action === 'assign' &&
        (!(review.domain === 'finance' ? canAssignFinance : canAssignOperational) || !hasMfa)) ||
      (review.action === 'revoke' &&
        !(review.domain === 'finance' ? canRevokeFinance : canRevokeOperational))
    )
      return;
    const request = ++requestGeneration.current;
    inFlight.current = true;
    setIsLoading(true);
    setError('');
    setSuccess(false);
    try {
      let receipt: any;
      if (review.action === 'assign') {
        receipt = await ApiClient.post('/internal/a2/workforce/roles', {
          targetPrincipalId: review.target,
          roleKey: review.role,
          effectiveFrom: review.from,
          effectiveTo: review.to,
          ...(review.domain === 'finance'
            ? { approvalIds: review.approvals.length > 0 ? review.approvals : undefined }
            : {}),
        });
      } else {
        receipt = await ApiClient.delete(
          `/internal/a2/workforce/roles/${encodeURIComponent(review.target)}/${review.role}`,
          {
            body: {
              effectiveFrom: review.from,
              effectiveTo: review.to,
              approvalIds: review.domain === 'finance' ? review.approvals : [],
            },
          },
        );
      }
      if (request !== requestGeneration.current) return;
      const validDate = (value: unknown) =>
        typeof value === 'string' && Number.isFinite(Date.parse(value));
      const matches =
        receipt &&
        typeof receipt.assignmentReference === 'string' &&
        Boolean(receipt.assignmentReference.trim()) &&
        Number.isSafeInteger(receipt.assignmentVersion) &&
        receipt.assignmentVersion > 0 &&
        receipt.status === (review.action === 'assign' ? 'ACTIVE' : 'REVOKED') &&
        receipt.principalId === review.target &&
        receipt.roleKey === review.role &&
        (review.action === 'assign'
          ? receipt.assignedBy === principalId &&
            validDate(receipt.assignedAt) &&
            validDate(receipt.effectiveFrom) &&
            validDate(receipt.effectiveTo) &&
            Date.parse(receipt.effectiveFrom) === Date.parse(review.from) &&
            Date.parse(receipt.effectiveTo) === Date.parse(review.to)
          : receipt.revokedBy === principalId && validDate(receipt.revokedAt));
      if (!matches) {
        setUncertainRole(review);
        setError(
          'We could not confirm the role change. Check the staff list before you try again.',
        );
        return;
      }
      setSuccess(true);
      setSuccessDetails(review);
      setTargetPrincipalId('');
      setEffectiveFrom(roleDate(0));
      setEffectiveTo(roleDate(365));
      setApprovalIds('');
    } catch (err: any) {
      if (request === requestGeneration.current) {
        setUncertainRole(review);
        setError(
          `We could not confirm the role change. Check the staff list before you try again. ${err?.message || 'Service unavailable.'}`,
        );
      }
    } finally {
      inFlight.current = false;
      if (request === requestGeneration.current) {
        setIsLoading(false);
        setPendingReview(null);
      }
    }
  };

  if (!canManageAnyRoles) {
    // A checker (FINANCE_CONTROLLER) holds no assignment authority but must still be able to open
    // the definitions that are waiting for it. The assignment form stays closed; reviewing a
    // definition is a decision, not a grant.
    return (
      <div className="mn-operational mn-role-workspace role-redesign" style={styles.container}>
        <PageHeader
          breadcrumb={['Staff', 'Staff roles']}
          eyebrow="Staff"
          title="Staff roles"
          description="Approve or refuse new roles and changes to roles."
        />
        <RoleDefinitionsPanel canDefine={false} canDecide={canDecideDefinitions} canApply={false} />
        <div className="role-redesign__boundary" role="note">
          <strong>You cannot give roles to staff with this login.</strong>
        </div>
      </div>
    );
  }

  const title =
    canManageFinanceRoles && canManageOperationalRoles
      ? 'Staff roles'
      : canManageOperationalRoles
        ? 'Who has an everyday role'
        : 'Who has a finance role';

  return (
    <div className="mn-operational mn-role-workspace role-redesign" style={styles.container}>
      <PageHeader
        breadcrumb={['Staff', 'Staff roles']}
        eyebrow="Staff"
        title={title}
        description="Give a person a role, or take one away. A second person approves finance roles."
      />

      {uncertainRole && (
        <div className="role-redesign__boundary" role="status">
          <strong>Independent role review required</strong>
          <span>
            The {plainWords(uncertainRole.action)} for {uncertainRole.target}, role{' '}
            {plainWords(uncertainRole.role)}, may have gone through. Check the staff list before you
            try again.
          </span>
          <button
            type="button"
            onClick={() => {
              setUncertainRole(null);
              setError('');
            }}
          >
            I have checked
          </button>
        </div>
      )}

      <RoleDefinitionsPanel
        canDefine={canDefineRoles}
        canDecide={canDecideDefinitions}
        canApply={canApplyDefinitions}
      />
      <div className="role-redesign__workspace">
        <section className="role-redesign__selectors" aria-label="Role change context">
          <h2>What do you want to do?</h2>
          <p></p>
          {canManageFinanceRoles && canManageOperationalRoles && (
            <div style={styles.tabHeader} aria-label="Kind of role">
              <button
                type="button"
                disabled={isLoading || Boolean(pendingReview) || Boolean(uncertainRole)}
                aria-pressed={domain === 'finance'}
                style={domain === 'finance' ? styles.activeTabBtn : styles.tabBtn}
                onClick={() => changeDomain('finance')}
              >
                Finance roles
              </button>
              <button
                type="button"
                disabled={isLoading || Boolean(pendingReview) || Boolean(uncertainRole)}
                aria-pressed={domain === 'operational'}
                style={domain === 'operational' ? styles.activeTabBtn : styles.tabBtn}
                onClick={() => changeDomain('operational')}
              >
                Other roles
              </button>
            </div>
          )}

          <div style={styles.tabHeader} aria-label="Role assignment action">
            {canAssign && (
              <button
                type="button"
                disabled={isLoading || Boolean(pendingReview) || Boolean(uncertainRole)}
                aria-pressed={action === 'assign'}
                style={action === 'assign' ? styles.activeTabBtn : styles.tabBtn}
                onClick={() => {
                  setAction('assign');
                  setError('');
                  setSuccess(false);
                }}
              >
                {domain === 'finance' ? 'Give a role' : 'Give a role'}
              </button>
            )}
            {canRevoke && (
              <button
                type="button"
                disabled={isLoading || Boolean(pendingReview) || Boolean(uncertainRole)}
                aria-pressed={action === 'revoke'}
                style={action === 'revoke' ? styles.activeTabBtn : styles.tabBtn}
                onClick={() => {
                  setAction('revoke');
                  setError('');
                  setSuccess(false);
                }}
              >
                {domain === 'finance' ? 'Take a role away' : 'Take a role away'}
              </button>
            )}
          </div>

          <div className="role-redesign__draft-summary" aria-label="Local role change draft">
            <h3>Your change</h3>
            <dl>
              <div>
                <dt>What</dt>
                <dd>{action === 'assign' ? 'Give a role' : 'Take a role away'}</dd>
              </div>
              <div>
                <dt>Role</dt>
                <dd>{plainWords(effectiveRole)}</dd>
              </div>
              <div>
                <dt>Person</dt>
                <dd>
                  {verifiedIdentity?.displayName &&
                  verifiedIdentity.displayName !== targetPrincipalId.trim() ? (
                    <>
                      <strong>{verifiedIdentity.displayName}</strong>
                    </>
                  ) : targetPrincipalId.trim() ? (
                    'Chosen'
                  ) : (
                    'Not chosen'
                  )}
                </dd>
              </div>
              <div>
                <dt>Dates</dt>
                <dd>{effectiveFrom && effectiveTo ? 'Chosen' : 'Not chosen'}</dd>
              </div>
            </dl>
          </div>
        </section>
        <section className="role-redesign__form-panel" aria-label="Role change details">
          {domain === 'operational' && (
            <div style={styles.infoBox}>These roles take effect at once.</div>
          )}
          {domain === 'finance' && (
            <div style={styles.infoBox}>
              A finance controller must approve this before it takes effect.
            </div>
          )}

          {action === 'assign' && !hasMfa && (
            <div style={styles.infoBox} role="note">
              Your login cannot give roles.
            </div>
          )}
          {error && (
            <div style={styles.errorBox} role="alert">
              {error}
            </div>
          )}
          {success && (
            <div style={styles.successBox} role="status">
              {successDetails ? (
                <span>
                  Done. <PersonName id={successDetails.target} />{' '}
                  {action === 'assign' ? 'now has' : 'no longer has'} the role{' '}
                  {plainWords(successDetails.role)}.
                </span>
              ) : (
                <span>Done.</span>
              )}
            </div>
          )}

          <div style={styles.card}>
            <h2 style={styles.cardTitle}>
              {action === 'assign'
                ? `Give a ${domain === 'finance' ? 'finance ' : ''}role`
                : `Take away a ${domain === 'finance' ? 'finance ' : ''}role`}
            </h2>
            <p className="role-redesign__form-help">
              {action === 'assign'
                ? 'Choose the person and the role. It starts now and lasts a year unless you change the dates.'
                : 'Choose the person and the role to take away. It stops at once.'}
            </p>
            <form onSubmit={handleRoleAction} style={styles.form}>
              <div className="role-redesign__form-section">
                <div className="role-redesign__section-title">
                  <span>01</span>
                  <div>
                    <h3>The person and the role</h3>
                  </div>
                </div>
                <div style={styles.inputGroup}>
                  <RecordPicker
                    kind="staff"
                    id="role-target-principal"
                    value={targetPrincipalId}
                    selectedLabel={
                      identity.id === targetPrincipalId ? identity.detail?.displayName : undefined
                    }
                    onChange={(id) => {
                      setTargetPrincipalId(id);
                      if (id !== identity.id)
                        setIdentity({ id: '', loading: false, detail: null, problem: '' });
                      if (id) void loadIdentity(id);
                    }}
                    disabled={isLoading || Boolean(pendingReview) || Boolean(uncertainRole)}
                  />
                  <div style={styles.lookupRow}>
                    <button
                      type="button"
                      style={styles.lookupButton}
                      disabled={isLoading || Boolean(pendingReview) || identity.loading}
                      onClick={() => void loadIdentity(targetPrincipalId.trim())}
                      data-testid="role-lookup-access"
                    >
                      {identity.loading ? 'Loading…' : 'See their roles now'}
                    </button>
                    {onOpenDirectory ? (
                      <button
                        type="button"
                        style={styles.lookupButton}
                        disabled={isLoading || Boolean(pendingReview)}
                        onClick={onOpenDirectory}
                        data-testid="role-back-to-directory"
                      >
                        Back to all staff
                      </button>
                    ) : null}
                  </div>
                  {identity.loading ? (
                    <p style={styles.lookupMuted} data-testid="role-target-identity-loading">
                      Loading their roles…
                    </p>
                  ) : null}
                  {identity.problem ? (
                    <div
                      style={styles.lookupProblem}
                      role="note"
                      data-testid="role-target-identity-problem"
                    >
                      <p style={{ margin: 0 }}>{identity.problem}</p>
                    </div>
                  ) : null}
                  {verifiedIdentity ? (
                    <div style={styles.identityCard} data-testid="role-target-identity">
                      <p style={styles.identityTitle}>
                        {verifiedIdentity.displayName &&
                        verifiedIdentity.displayName !== verifiedIdentity.principalId ? (
                          <>
                            <strong>{verifiedIdentity.displayName}</strong> ·{' '}
                            {plainWords(verifiedIdentity.accountStatus)}
                            {verifiedIdentity.readOnlyPrincipal ? ' · can look, cannot change' : ''}
                          </>
                        ) : (
                          <>
                            This person · {plainWords(verifiedIdentity.accountStatus)}
                            {verifiedIdentity.readOnlyPrincipal ? ' · can look, cannot change' : ''}
                          </>
                        )}
                      </p>
                      <dl style={styles.identityGrid}>
                        <div>
                          <dt style={styles.identityDt}>Current roles</dt>
                          <dd style={styles.identityDd}>
                            {verifiedIdentity.roles.length === 0
                              ? 'No role yet'
                              : verifiedIdentity.roles
                                  .map(
                                    (role) =>
                                      `${plainWords(role.roleKey)} (${plainWords(role.status).toLowerCase()})`,
                                  )
                                  .join(', ')}
                          </dd>
                        </div>
                        <div>
                          <dt style={styles.identityDt}>Institution</dt>
                          <dd style={styles.identityDd}>
                            {verifiedIdentity.institutionScope.mode === 'INSTITUTIONS'
                              ? verifiedIdentity.institutionScope.active
                                  .map(
                                    (institution) =>
                                      institution.institutionName ?? institution.institutionId,
                                  )
                                  .join(', ')
                              : 'All of MonieNaija'}
                            {verifiedIdentity.institutionScope.revokedCount > 0
                              ? `· ${verifiedIdentity.institutionScope.revokedCount} taken away before`
                              : ''}
                          </dd>
                        </div>
                        <div>
                          <dt style={styles.identityDt}>Signed in now</dt>
                          <dd style={styles.identityDd}>
                            {
                              verifiedIdentity.sessions.filter(
                                (session) => session.status === 'ACTIVE',
                              ).length
                            }
                          </dd>
                        </div>
                      </dl>
                      {identityConflict ? (
                        <p style={styles.lookupProblem} role="alert">
                          {identityConflict}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div style={styles.inputGroup}>
                  <label style={styles.label} htmlFor="role-key">
                    Role
                  </label>
                  <select
                    id="role-key"
                    style={styles.select}
                    value={roleKey}
                    onChange={(event) => setRoleKey(event.target.value)}
                    disabled={isLoading || Boolean(pendingReview) || Boolean(uncertainRole)}
                  >
                    {roleOptions.map((option) => (
                      <option key={option} value={option}>
                        {plainWords(option)}
                        {domain === 'finance'
                          ? option === 'FINANCE_PREPARER'
                            ? ' (starts money requests)'
                            : option === 'FINANCE_CONTROLLER'
                              ? ' (approves money requests)'
                              : ' (can look, cannot change)'
                          : ''}
                      </option>
                    ))}
                  </select>
                </div>
                {domain === 'finance' && (
                  <details className="mn-more">
                    <summary>Use a role you made yourself</summary>
                    <label style={styles.label} htmlFor="role-custom-key">
                      Role code
                    </label>
                    <input
                      id="role-custom-key"
                      type="text"
                      style={styles.input}
                      placeholder="e.g. Fraud officer"
                      value={customRoleKey}
                      onChange={(event) => setCustomRoleKey(event.target.value.toUpperCase())}
                      disabled={isLoading || Boolean(pendingReview) || Boolean(uncertainRole)}
                    />
                    <p style={styles.hint ?? undefined}>
                      Used instead of the role above. It must already be approved.
                    </p>
                  </details>
                )}
              </div>
              {action === 'assign' && (
                <div className="role-redesign__form-section">
                  <div className="role-redesign__section-title">
                    <span>02</span>
                    <div>
                      <h3>Dates</h3>
                      <p>When the role starts and ends.</p>
                    </div>
                  </div>
                  <div style={styles.grid}>
                    <div style={styles.inputGroup}>
                      <label style={styles.label} htmlFor="role-effective-from">
                        Starts
                      </label>
                      <input
                        id="role-effective-from"
                        type="datetime-local"
                        style={styles.input}
                        value={effectiveFrom}
                        onChange={(event) => setEffectiveFrom(event.target.value)}
                        disabled={isLoading || Boolean(pendingReview) || Boolean(uncertainRole)}
                      />
                    </div>
                    <div style={styles.inputGroup}>
                      <label style={styles.label} htmlFor="role-effective-to">
                        Ends
                      </label>
                      <input
                        id="role-effective-to"
                        type="datetime-local"
                        style={styles.input}
                        value={effectiveTo}
                        onChange={(event) => setEffectiveTo(event.target.value)}
                        disabled={isLoading || Boolean(pendingReview) || Boolean(uncertainRole)}
                      />
                    </div>
                  </div>
                </div>
              )}
              {domain === 'finance' && (
                <div className="role-redesign__form-section">
                  <div className="role-redesign__section-title">
                    <span>{action === 'assign' ? '03' : '02'}</span>
                    <div>
                      <h3>Approval</h3>
                      <p>
                        Ask for approval first. When a finance controller has approved it, come
                        back, choose it under “Approved request” and press the green button.
                      </p>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center' }}>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={
                        approvalBusy ||
                        isLoading ||
                        Boolean(pendingReview) ||
                        Boolean(uncertainRole) ||
                        !targetPrincipalId.trim()
                      }
                      data-testid="request-role-approval"
                      onClick={async () => {
                        setApprovalNotice('');
                        setError('');
                        const start = new Date(effectiveFrom);
                        const end = new Date(effectiveTo);
                        if (
                          !Number.isFinite(start.getTime()) ||
                          !Number.isFinite(end.getTime()) ||
                          end <= start
                        ) {
                          setError('Choose a start date and a later end date first.');
                          return;
                        }
                        setApprovalBusy(true);
                        try {
                          const prepared = await Arena4OperationsApi.prepareRoleChangeApproval({
                            operation: action === 'assign' ? 'ASSIGN' : 'REVOKE',
                            targetPrincipalId: targetPrincipalId.trim(),
                            roleKey: effectiveRole,
                            effectiveFrom: start.toISOString(),
                            effectiveTo: end.toISOString(),
                            reason: 'Role change asked for in Admin Web.',
                          });
                          setApprovalNotice(
                            'Sent. When a finance controller has approved it, come back here, choose it under “Approved request” and press the green button.',
                          );
                        } catch (requestError) {
                          setError(
                            describeHttpError(requestError, 'The request could not be prepared.'),
                          );
                        } finally {
                          setApprovalBusy(false);
                        }
                      }}
                    >
                      {approvalBusy ? 'Asking…' : 'Ask for approval'}
                    </Button>
                  </div>
                  <ApprovedRequestPicker
                    actionType={action === 'assign' ? 'FINANCE_ROLE_ASSIGN' : 'FINANCE_ROLE_REVOKE'}
                    value={approvalIds}
                    onChange={(id, request) => {
                      setApprovalIds(id);
                      // The approval is for one exact person, role and time, so the form follows it.
                      const asked = request?.policy?.requestDetails as
                        | Record<
                            'targetPrincipalId' | 'roleKey' | 'effectiveFrom' | 'effectiveTo',
                            string
                          >
                        | undefined;
                      if (!asked?.targetPrincipalId || !asked.roleKey) return;
                      setTargetPrincipalId(asked.targetPrincipalId);
                      if ((roleOptions as readonly string[]).includes(asked.roleKey)) {
                        setRoleKey(asked.roleKey);
                        setCustomRoleKey('');
                      } else setCustomRoleKey(asked.roleKey);
                      setEffectiveFrom(localMinute(asked.effectiveFrom));
                      setEffectiveTo(localMinute(asked.effectiveTo));
                      if (canViewDirectory) void loadIdentity(asked.targetPrincipalId);
                    }}
                    disabled={isLoading || Boolean(pendingReview) || Boolean(uncertainRole)}
                  />
                  {approvalNotice ? (
                    <p
                      style={styles.lookupProblem}
                      role="status"
                      data-testid="role-approval-notice"
                    >
                      {approvalNotice}
                    </p>
                  ) : null}
                </div>
              )}

              <button
                ref={triggerRef}
                type="submit"
                disabled={
                  isLoading ||
                  Boolean(pendingReview) ||
                  Boolean(uncertainRole) ||
                  Boolean(identityConflict) ||
                  identity.loading ||
                  (action === 'assign' ? !canAssign || !hasMfa : !canRevoke)
                }
                style={styles.submitBtn}
              >
                {isLoading
                  ? 'Saving…'
                  : action === 'assign'
                    ? 'Give this role'
                    : 'Take this role away'}
              </button>
            </form>
          </div>
        </section>
      </div>
      {pendingReview && (
        <div className="role-redesign__overlay">
          <section
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="role-review-title"
            aria-describedby="role-review-description"
            tabIndex={-1}
            className="role-redesign__dialog"
          >
            <h2 id="role-review-title">
              {pendingReview.action === 'assign' ? 'Give this role?' : 'Take this role away?'}
            </h2>
            <p id="role-review-description">Check the person, the role and the dates.</p>
            <dl>
              <div>
                <dt>Target staff member</dt>
                <dd>
                  {verifiedIdentity?.displayName &&
                  verifiedIdentity.displayName !== pendingReview.target ? (
                    <>
                      <strong>{verifiedIdentity.displayName}</strong>
                    </>
                  ) : (
                    <code>{pendingReview.target}</code>
                  )}
                </dd>
              </div>
              <div>
                <dt>Role</dt>
                <dd>{plainWords(pendingReview.role)}</dd>
              </div>
              <div>
                <dt>Their roles now</dt>
                <dd>
                  {verifiedIdentity
                    ? verifiedIdentity.roles.length
                      ? verifiedIdentity.roles
                          .map(
                            (role) =>
                              `${plainWords(role.roleKey)} (${plainWords(role.status).toLowerCase()})`,
                          )
                          .join(', ')
                      : 'No role yet'
                    : 'Not loaded'}
                </dd>
              </div>
              <div>
                <dt>Starts</dt>
                <dd>{lagosDateTime(pendingReview.from)}</dd>
              </div>
              <div>
                <dt>Ends</dt>
                <dd>{lagosDateTime(pendingReview.to)}</dd>
              </div>
              {pendingReview.domain === 'finance' && (
                <div>
                  <dt>Approval</dt>
                  <dd>{pendingReview.approvals.length ? 'Attached' : 'Not provided'}</dd>
                </div>
              )}
            </dl>
            <div className="role-redesign__dialog-actions">
              <Button disabled={isLoading} onClick={() => setPendingReview(null)}>
                Cancel
              </Button>
              <Button
                variant={pendingReview.action === 'revoke' ? 'danger' : 'primary'}
                disabled={isLoading}
                onClick={() => void confirmRoleAction()}
              >
                {isLoading ? 'Saving…' : 'Yes, do it'}
              </Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  container: {
    padding: 'clamp(16px, 3vw, 32px)',
    fontFamily: 'system-ui, -apple-system, sans-serif',
  },
  header: { marginBottom: '24px' },
  title: {
    fontSize: '22px',
    fontWeight: 'bold',
    color: 'var(--mn-action-primary, #0b624a)',
    margin: '0 0 6px 0',
  },
  subtitle: { fontSize: '14px', color: 'var(--mn-text-secondary, #52655f)', margin: 0 },
  lookupRow: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' },
  lookupButton: {
    border: '1px solid #BFDBFE',
    background: '#EFF6FF',
    color: '#1E3A8A',
    borderRadius: 6,
    padding: '6px 10px',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
  },
  lookupHint: { fontSize: 12, color: '#52655F' },
  lookupMuted: { fontSize: 12, color: '#52655F', margin: '8px 0 0' },
  lookupProblem: { fontSize: 12, color: '#8C5600', margin: '8px 0 0' },
  identityCard: {
    marginTop: 10,
    border: '1px solid #DDE7E2',
    borderRadius: 8,
    padding: 10,
    background: '#F7FAF8',
  },
  identityTitle: { margin: 0, fontSize: 12, fontWeight: 700, color: '#132B25' },
  identityGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
    gap: 8,
    margin: '8px 0 0',
  },
  identityDt: {
    fontSize: 10,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.4,
    color: '#52655F',
  },
  identityDd: { margin: '2px 0 0', fontSize: 12, color: '#132B25' },
  tabHeader: {
    display: 'flex',
    flexWrap: 'wrap' as const,
    borderBottom: '1px solid var(--mn-border-subtle, #dde7e2)',
    marginBottom: '24px',
    maxWidth: '620px',
  },
  tabBtn: {
    flex: 1,
    padding: '12px',
    fontSize: '14px',
    fontWeight: '500',
    color: 'var(--mn-text-secondary, #52655f)',
    border: 'none',
    backgroundColor: 'transparent',
    cursor: 'pointer',
  },
  activeTabBtn: {
    flex: 1,
    padding: '12px',
    fontSize: '14px',
    fontWeight: '600',
    color: 'var(--mn-action-primary, #0b624a)',
    border: 'none',
    borderBottom: '2px solid var(--mn-action-primary, #0b624a)',
    backgroundColor: 'transparent',
    cursor: 'pointer',
  },
  infoBox: {
    backgroundColor: 'var(--mn-surface-canvas, #f5f8f6)',
    border: '1px solid #CBD5E1',
    borderRadius: '6px',
    padding: '12px',
    marginBottom: '16px',
    maxWidth: '700px',
    color: 'var(--mn-text-secondary, #52655f)',
    fontSize: '12px',
    lineHeight: '18px',
  },
  errorBox: {
    backgroundColor: 'var(--mn-status-danger-bg, #fdebe9)',
    color: '#991B1B',
    fontSize: '13px',
    fontWeight: '500',
    padding: '12px',
    borderRadius: '6px',
    marginBottom: '20px',
    border: '1px solid var(--mn-status-danger, #b3261e)',
    maxWidth: '700px',
  },
  successBox: {
    backgroundColor: 'var(--mn-status-success-bg, #e4f4ec)',
    color: '#065F46',
    fontSize: '13px',
    fontWeight: '500',
    padding: '12px',
    borderRadius: '6px',
    marginBottom: '20px',
    border: '1px solid var(--mn-status-success, #146348)',
    maxWidth: '700px',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: '8px',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    padding: '24px',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.02)',
    maxWidth: '700px',
  },
  cardTitle: {
    fontSize: '16px',
    fontWeight: 'bold',
    color: 'var(--mn-text-primary, #132b25)',
    margin: '0 0 20px 0',
    borderBottom: '1px solid var(--mn-surface-sunken, #eef3f0)',
    paddingBottom: '10px',
  },
  form: { display: 'flex', flexDirection: 'column' as const },
  inputGroup: { display: 'flex', flexDirection: 'column' as const, marginBottom: '16px' },
  label: {
    fontSize: '13px',
    fontWeight: '500',
    color: 'var(--mn-text-primary, #132b25)',
    marginBottom: '6px',
  },
  input: {
    height: '40px',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: '6px',
    padding: '0 12px',
    fontSize: '14px',
    color: 'var(--mn-text-primary, #132b25)',
  },
  select: {
    height: '40px',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: '6px',
    padding: '0 12px',
    fontSize: '14px',
    color: 'var(--mn-text-primary, #132b25)',
    backgroundColor: '#FFFFFF',
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
    gap: '16px',
  },
  submitBtn: {
    backgroundColor: 'var(--mn-action-primary, #0b624a)',
    color: '#FFFFFF',
    border: 'none',
    borderRadius: '6px',
    padding: '12px',
    fontSize: '14px',
    fontWeight: '600',
    cursor: 'pointer',
    alignSelf: 'flex-start',
    minWidth: 'min(100%, 220px)',
  },
};
