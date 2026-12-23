import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '../design-system/primitives';
import { EmptyState, ErrorState, LoadingState } from '../design-system/workflow-states';
import {
  Arena4OperationsApi,
  describeHttpError,
  type RoleDefinitionFunctionOption,
  type RoleDefinitionProposal,
  type RoleDefinitionRole,
} from '../services/arena4-operations-api';

/**
 * ARENA B9 — configurable workforce roles.
 *
 * An authorized SUPER_ADMIN defines a role and selects the catalogue functions it may hold; an
 * independent FINANCE_CONTROLLER approves or rejects the definition; only then can the SUPER_ADMIN
 * apply it to the catalogue. The panel never invents permissions: the function list comes from the
 * same server catalogue the apply path validates against, and the only actions offered are the
 * ones the signed-in session's roles and functions allow.
 *
 * Assignment of an applied role stays in the governed role-change form below this panel, because a
 * definition without a governed assignment would be a policy with no effect.
 */

const STATUS_LABEL: Record<RoleDefinitionProposal['status'], string> = {
  REQUESTED: 'Awaiting independent approval',
  APPROVED: 'Approved — not yet applied',
  APPLIED: 'Applied to the catalogue',
  REJECTED: 'Rejected',
  EXPIRED: 'Expired before a decision',
  FAILED: 'Apply failed — nothing changed',
};

const styles = {
  panel: {
    display: 'grid',
    gap: '1rem',
    padding: '1.25rem',
    border: '1px solid #d7e3dd',
    borderRadius: '14px',
    background: '#ffffff',
  } as React.CSSProperties,
  heading: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: '1rem',
    flexWrap: 'wrap' as const,
  },
  title: { margin: 0, fontSize: '1.05rem' } as React.CSSProperties,
  muted: { margin: 0, color: '#5b6b64', fontSize: '0.85rem' } as React.CSSProperties,
  form: {
    display: 'grid',
    gap: '0.75rem',
    padding: '0.9rem',
    borderRadius: '10px',
    background: '#f7faf8',
    border: '1px solid #e2ece7',
  } as React.CSSProperties,
  row: { display: 'flex', gap: '0.75rem', flexWrap: 'wrap' as const },
  field: { display: 'grid', gap: '0.25rem', flex: '1 1 220px' } as React.CSSProperties,
  label: { fontSize: '0.78rem', fontWeight: 600, color: '#37413d' } as React.CSSProperties,
  input: {
    padding: '0.5rem 0.6rem',
    borderRadius: '8px',
    border: '1px solid #cbd8d1',
    fontSize: '0.88rem',
    fontFamily: 'inherit',
  } as React.CSSProperties,
  functionList: {
    maxHeight: '190px',
    overflowY: 'auto' as const,
    display: 'grid',
    gap: '0.3rem',
    padding: '0.5rem',
    border: '1px solid #dfe8e3',
    borderRadius: '8px',
    background: '#fff',
  },
  grid: { display: 'grid', gap: '0.6rem' } as React.CSSProperties,
  card: {
    display: 'grid',
    gap: '0.4rem',
    padding: '0.85rem',
    borderRadius: '10px',
    border: '1px solid #e1e9e5',
    background: '#fbfdfc',
  } as React.CSSProperties,
  badge: (tone: 'pending' | 'ok' | 'bad' | 'neutral'): React.CSSProperties => ({
    display: 'inline-block',
    padding: '0.1rem 0.5rem',
    borderRadius: '999px',
    fontSize: '0.72rem',
    fontWeight: 700,
    letterSpacing: '0.02em',
    background:
      tone === 'pending'
        ? '#fff4d6'
        : tone === 'ok'
          ? '#e2f5ea'
          : tone === 'bad'
            ? '#fde8e6'
            : '#eef2f0',
    color:
      tone === 'pending'
        ? '#7a5b00'
        : tone === 'ok'
          ? '#146c43'
          : tone === 'bad'
            ? '#a3241b'
            : '#4a5651',
  }),
  error: {
    margin: 0,
    padding: '0.6rem 0.75rem',
    borderRadius: '8px',
    background: '#fdecea',
    color: '#8f2019',
    fontSize: '0.85rem',
  } as React.CSSProperties,
  notice: {
    margin: 0,
    padding: '0.6rem 0.75rem',
    borderRadius: '8px',
    background: '#eaf5ef',
    color: '#146c43',
    fontSize: '0.85rem',
  } as React.CSSProperties,
  code: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.8rem' },
  overlay: {
    position: 'fixed' as const,
    inset: 0,
    background: 'rgba(20, 32, 27, 0.55)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '1rem',
    zIndex: 60,
  },
  dialog: {
    display: 'grid',
    gap: '0.75rem',
    width: 'min(560px, 100%)',
    maxHeight: '90vh',
    overflowY: 'auto' as const,
    padding: '1.25rem',
    borderRadius: '14px',
    background: '#ffffff',
    border: '1px solid #d7e3dd',
    boxShadow: '0 18px 50px rgba(20, 32, 27, 0.28)',
  } as React.CSSProperties,
  dialogTitle: { margin: 0, fontSize: '1rem' } as React.CSSProperties,
  summaryList: {
    margin: 0,
    paddingLeft: '1.1rem',
    display: 'grid',
    gap: '0.3rem',
    fontSize: '0.86rem',
    color: '#37413d',
  } as React.CSSProperties,
  dialogActions: {
    display: 'flex',
    gap: '0.5rem',
    flexWrap: 'wrap' as const,
    justifyContent: 'flex-end',
  },
  receipt: (tone: 'pending' | 'ok' | 'bad' | 'neutral'): React.CSSProperties => ({
    display: 'grid',
    gap: '0.3rem',
    padding: '0.75rem',
    borderRadius: '10px',
    border: '1px solid',
    borderColor:
      tone === 'pending'
        ? '#e8cf7a'
        : tone === 'ok'
          ? '#9fd4b6'
          : tone === 'bad'
            ? '#f0b3ad'
            : '#d7e3dd',
    background:
      tone === 'pending'
        ? '#fffaf0'
        : tone === 'ok'
          ? '#eaf5ef'
          : tone === 'bad'
            ? '#fdecea'
            : '#f7faf8',
    color: '#26322d',
    fontSize: '0.86rem',
  }),
};

const toneFor = (status: RoleDefinitionProposal['status']) =>
  status === 'APPLIED'
    ? ('ok' as const)
    : status === 'REQUESTED' || status === 'APPROVED'
      ? ('pending' as const)
      : status === 'REJECTED' || status === 'FAILED'
        ? ('bad' as const)
        : ('neutral' as const);

type SubmitRoleDefinitionPayload = Parameters<typeof Arena4OperationsApi.submitRoleDefinition>[0];

type PendingProposalReview = {
  payload: SubmitRoleDefinitionPayload;
};

type PendingDecisionReview = {
  proposal: RoleDefinitionProposal;
  decision: 'approve' | 'reject';
  comment: string;
};

/**
 * W04 — the three states a role definition passes through are not interchangeable, and the
 * receipt says which one was actually reached: recorded (awaiting a checker, catalogue
 * unchanged), approved (checker agreed, still not in the catalogue), applied (in the
 * catalogue, still not granted to anyone). Rejected/failed outcomes get their own stage so
 * they can never read as progress.
 */
export type RoleDefinitionReceiptStage =
  | 'recorded'
  | 'approved'
  | 'applied'
  | 'rejected'
  | 'failed';

export type RoleDefinitionReceipt = {
  stage: RoleDefinitionReceiptStage;
  targetRoleKey: string;
  detail: string;
};

const RECEIPT_COPY: Record<
  RoleDefinitionReceiptStage,
  { heading: string; meaning: string; tone: 'pending' | 'ok' | 'bad' | 'neutral' }
> = {
  recorded: {
    heading: 'Proposal recorded — awaiting independent approval',
    meaning:
      'Recorded is not approved and not applied: the catalogue is unchanged and no one has been granted this role.',
    tone: 'pending',
  },
  approved: {
    heading: 'Proposal approved — not yet applied',
    meaning:
      'Approved is not applied: the catalogue is still unchanged until a SUPER_ADMIN applies the definition, and approval grants the role to no one.',
    tone: 'pending',
  },
  applied: {
    heading: 'Role applied to the catalogue',
    meaning:
      'Applied means the definition is now in the catalogue. It has not been granted to anyone; assignment still goes through the governed role-change form below.',
    tone: 'ok',
  },
  rejected: {
    heading: 'Proposal rejected — nothing applied',
    meaning: 'The checker rejected this definition. The catalogue is unchanged.',
    tone: 'bad',
  },
  failed: {
    heading: 'Not completed — nothing changed',
    meaning: 'This step did not complete. Re-read the proposal state before retrying.',
    tone: 'bad',
  },
};

export const RoleDefinitionResultReceipt: React.FC<{
  receipt: RoleDefinitionReceipt;
  onDismiss: () => void;
}> = ({ receipt, onDismiss }) => {
  const copy = RECEIPT_COPY[receipt.stage];
  return (
    <div
      style={styles.receipt(copy.tone)}
      role="status"
      data-testid="rd-result-receipt"
      data-stage={receipt.stage}
    >
      <strong>
        {copy.heading} ({receipt.targetRoleKey})
      </strong>
      <span>{receipt.detail}</span>
      <span>{copy.meaning}</span>
      <div>
        <Button
          type="button"
          variant="secondary"
          onClick={onDismiss}
          data-testid="rd-receipt-dismiss"
        >
          Dismiss receipt
        </Button>
      </div>
    </div>
  );
};

export const RoleDefinitionsPanel: React.FC<{
  canDefine: boolean;
  canDecide: boolean;
  canApply: boolean;
}> = ({ canDefine, canDecide, canApply }) => {
  const [functions, setFunctions] = useState<RoleDefinitionFunctionOption[] | null>(null);
  const [roles, setRoles] = useState<RoleDefinitionRole[] | null>(null);
  const [proposals, setProposals] = useState<RoleDefinitionProposal[] | null>(null);
  const [open, setOpen] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  // W02/W03: nothing is POSTed until the operator confirms the exact payload/decision in a
  // review dialog; cancelling returns to the form/card with every entry intact.
  const [pendingProposal, setPendingProposal] = useState<PendingProposalReview | null>(null);
  const [pendingDecision, setPendingDecision] = useState<PendingDecisionReview | null>(null);
  const [receipt, setReceipt] = useState<RoleDefinitionReceipt | null>(null);

  const [roleKey, setRoleKey] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [description, setDescription] = useState('');
  const [readOnly, setReadOnly] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedSeededRoleKey, setSelectedSeededRoleKey] = useState('');
  const [selectedSeededGrants, setSelectedSeededGrants] = useState<string[]>([]);
  const [seededReason, setSeededReason] = useState('');
  const [reason, setReason] = useState('');
  const [filter, setFilter] = useState('');

  const reload = useCallback(async () => {
    setLoadError('');
    try {
      const [functionList, roleList, proposalList] = await Promise.all([
        Arena4OperationsApi.roleDefinitionFunctions(),
        Arena4OperationsApi.roleDefinitions(),
        Arena4OperationsApi.roleDefinitionProposals(),
      ]);
      setFunctions(functionList);
      setRoles(roleList);
      setProposals(proposalList);
    } catch (error) {
      // W01/X02: a failed read is not an empty catalogue. Clear to null (not [])
      // so the proposals/function lists render the load error below, never the
      // "none proposed / no function matches" empty states, and no stale
      // catalogue from an earlier successful read is presented as current.
      setFunctions(null);
      setRoles(null);
      setProposals(null);
      setLoadError(
        describeHttpError(
          error,
          'Role definitions could not be loaded from the catalogue service.',
        ),
      );
    }
  }, []);

  useEffect(() => {
    // Loaded on demand: opening the workspace is an explicit operator action, and a role that
    // only reads assignments should not generate definition-catalogue traffic it cannot use.
    if (open) void reload();
  }, [open, reload]);

  const visibleFunctions = useMemo(() => {
    const list = functions ?? [];
    const needle = filter.trim().toLowerCase();
    if (!needle) return list;
    return list.filter(
      (fn) =>
        fn.functionCode.toLowerCase().includes(needle) ||
        fn.name.toLowerCase().includes(needle) ||
        fn.domain.toLowerCase().includes(needle),
    );
  }, [functions, filter]);

  const seededRoles = useMemo(
    () => (roles ?? []).filter((role) => role.isSystemSeeded && role.isActive),
    [roles],
  );
  const selectedSeededRole = seededRoles.find((role) => role.roleKey === selectedSeededRoleKey);
  const lockedSeededGrants = (selectedSeededRole?.functionGrants ?? []).filter(
    (grant) => !functions?.some((fn) => fn.functionCode === grant.functionCode),
  );

  useEffect(() => {
    if (selectedSeededRole)
      setSelectedSeededGrants(selectedSeededRole.functionGrants.map((grant) => grant.functionCode));
  }, [selectedSeededRole]);

  const toggle = (code: string) =>
    setSelected((current) =>
      current.includes(code) ? current.filter((item) => item !== code) : [...current, code],
    );
  const toggleSeeded = (code: string) =>
    setSelectedSeededGrants((current) =>
      current.includes(code) ? current.filter((item) => item !== code) : [...current, code],
    );

  const submitSeededModify = async (event: React.FormEvent) => {
    event.preventDefault();
    setActionError('');
    setActionNotice('');
    if (!selectedSeededRole) {
      setActionError('Select an active seeded role to modify.');
      return;
    }
    if (!seededReason.trim()) {
      setActionError('A reason is required for a seeded-role grant change.');
      return;
    }
    const grants = [
      ...lockedSeededGrants,
      ...(functions ?? [])
        .filter((fn) => selectedSeededGrants.includes(fn.functionCode))
        .map((fn) => {
          const prior = selectedSeededRole.functionGrants.find(
            (grant) => grant.functionCode === fn.functionCode,
          );
          return {
            functionCode: fn.functionCode,
            accessType: prior?.accessType ?? (fn.sensitivity === 'READ' ? 'VIEW' : 'EXECUTE'),
          };
        }),
    ];
    if (grants.length === 0) {
      setActionError('A seeded role must retain at least one function grant.');
      return;
    }
    setPendingProposal({
      payload: {
        proposalType: 'MODIFY',
        roleKey: selectedSeededRole.roleKey,
        displayName: selectedSeededRole.displayName,
        description: selectedSeededRole.description,
        readOnly: selectedSeededRole.readOnly,
        functionGrants: grants,
        expectedDefinitionVersion: selectedSeededRole.definitionVersion,
        reason: seededReason.trim(),
      },
    });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setActionError('');
    setActionNotice('');
    if (!roleKey.trim() || !displayName.trim() || !description.trim() || !reason.trim()) {
      setActionError('Role key, display name, description and reason are all required.');
      return;
    }
    if (selected.length === 0) {
      setActionError('Select at least one function for the role.');
      return;
    }
    setPendingProposal({
      payload: {
        proposalType: 'CREATE',
        roleKey: roleKey.trim().toUpperCase(),
        displayName: displayName.trim(),
        description: description.trim(),
        readOnly,
        functionGrants: selected.map((code) => ({
          functionCode: code,
          accessType: readOnly ? 'VIEW' : 'EXECUTE',
        })),
        reason: reason.trim(),
      },
    });
  };

  // W02 confirm: the one place a proposal is POSTed, with the exact payload the review
  // dialog displayed. Endpoint and payload shape are unchanged.
  const confirmProposal = async () => {
    if (!pendingProposal) return;
    const { payload } = pendingProposal;
    setBusy(true);
    setActionError('');
    setActionNotice('');
    setReceipt(null);
    try {
      const result = await Arena4OperationsApi.submitRoleDefinition(payload);
      const detail =
        payload.proposalType === 'MODIFY'
          ? `Grant change for ${result.proposal.targetRoleKey} submitted. An independent FINANCE_CONTROLLER must approve it before it can be applied.`
          : result.proposal.status === 'REQUESTED'
            ? `Proposal ${result.proposal.targetRoleKey} submitted. An independent checker must decide it before it can be applied.`
            : `Proposal ${result.proposal.targetRoleKey} recorded as ${result.proposal.status}.`;
      setReceipt({
        stage:
          result.proposal.status === 'APPLIED'
            ? 'applied'
            : result.proposal.status === 'APPROVED'
              ? 'approved'
              : result.proposal.status === 'REJECTED'
                ? 'rejected'
                : result.proposal.status === 'FAILED' || result.proposal.status === 'EXPIRED'
                  ? 'failed'
                  : 'recorded',
        targetRoleKey: result.proposal.targetRoleKey,
        detail,
      });
      setPendingProposal(null);
      if (payload.proposalType === 'MODIFY') {
        setSeededReason('');
      } else {
        setRoleKey('');
        setDisplayName('');
        setDescription('');
        setSelected([]);
        setReason('');
      }
      await reload();
    } catch (error) {
      setPendingProposal(null);
      setActionError(
        describeHttpError(
          error,
          payload.proposalType === 'MODIFY'
            ? 'The seeded-role grant proposal was not accepted. Protected recovery and approval grants may require authorization-owner review.'
            : 'The role definition proposal was not accepted by the server.',
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  // W03: approve/reject first open a decision review; the decision POST happens only on
  // confirm, with the same endpoint, decision and comment as before.
  const requestDecision = (proposal: RoleDefinitionProposal, decision: 'approve' | 'reject') => {
    setActionError('');
    setActionNotice('');
    setPendingDecision({
      proposal,
      decision,
      comment:
        decision === 'approve'
          ? 'Reviewed the requested functions and their sensitivity.'
          : 'Rejected: the requested functions are not appropriate for this role.',
    });
  };

  const confirmDecision = async () => {
    if (!pendingDecision) return;
    const { proposal, decision, comment } = pendingDecision;
    setBusy(true);
    setActionError('');
    setActionNotice('');
    setReceipt(null);
    try {
      const result = await Arena4OperationsApi.decideRoleDefinition(proposal.id, decision, comment);
      setReceipt({
        stage:
          result.proposal.status === 'APPROVED'
            ? 'approved'
            : result.proposal.status === 'REJECTED'
              ? 'rejected'
              : result.proposal.status === 'APPLIED'
                ? 'applied'
                : 'failed',
        targetRoleKey: result.proposal.targetRoleKey,
        detail: `Proposal ${result.proposal.targetRoleKey} recorded as ${result.proposal.status}.`,
      });
      setPendingDecision(null);
      await reload();
    } catch (error) {
      setPendingDecision(null);
      setActionError(
        describeHttpError(error, 'The decision was not accepted — re-read the proposal state.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const apply = async (id: string) => {
    setBusy(true);
    setActionError('');
    setActionNotice('');
    setReceipt(null);
    try {
      const result = await Arena4OperationsApi.applyRoleDefinition(id);
      setReceipt({
        stage: result.success && result.proposal.status === 'APPLIED' ? 'applied' : 'failed',
        targetRoleKey: result.proposal.targetRoleKey,
        detail: result.success
          ? `Role ${result.proposal.targetRoleKey} applied. It can now be assigned through the governed role-change form below.`
          : `Apply did not complete: ${result.reason ?? result.proposal.status}. Nothing was changed.`,
      });
      await reload();
    } catch (error) {
      setActionError(
        describeHttpError(error, 'The approved definition was not applied — re-read its state.'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section style={styles.panel} data-testid="role-definitions-panel">
      <div style={styles.heading}>
        <div>
          <h2 style={styles.title}>Roles &amp; configured functions</h2>
          <p style={styles.muted}>
            Define a role from the function catalogue, have it approved by an independent checker,
            then apply it. Applying a definition does not grant it to anyone.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setOpen((current) => !current)}
            data-testid="rd-open"
          >
            {open ? 'Hide configurable roles' : 'Open configurable roles'}
          </Button>
          {open ? (
            <Button type="button" variant="secondary" onClick={() => void reload()} disabled={busy}>
              Refresh definitions
            </Button>
          ) : null}
        </div>
      </div>

      {loadError ? (
        <ErrorState
          title="Role definitions could not be loaded"
          description={loadError}
          onRetry={() => void reload()}
          retryLabel="Retry loading role definitions"
        />
      ) : null}
      {actionError ? (
        <p style={styles.error} role="alert">
          {actionError}
        </p>
      ) : null}
      {receipt ? (
        <RoleDefinitionResultReceipt receipt={receipt} onDismiss={() => setReceipt(null)} />
      ) : actionNotice ? (
        <p style={styles.notice} role="status">
          {actionNotice}
        </p>
      ) : null}

      {!open ? (
        <p style={styles.muted} data-testid="rd-closed">
          Configurable roles are closed. Opening the workspace loads the function catalogue and the
          current definitions; nothing is requested until you open it.
        </p>
      ) : null}
      {open && canDefine ? (
        <form style={styles.form} onSubmit={submit} data-testid="role-definition-form">
          <div style={styles.row}>
            <div style={styles.field}>
              <label style={styles.label} htmlFor="rd-role-key">
                Role key
              </label>
              <input
                id="rd-role-key"
                style={styles.input}
                value={roleKey}
                onChange={(event) => setRoleKey(event.target.value.toUpperCase())}
                placeholder="e.g. SOC_ANALYST"
                disabled={busy}
              />
            </div>
            <div style={styles.field}>
              <label style={styles.label} htmlFor="rd-display-name">
                Display name
              </label>
              <input
                id="rd-display-name"
                style={styles.input}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="e.g. SOC Analyst"
                disabled={busy}
              />
            </div>
          </div>
          <div style={styles.field}>
            <label style={styles.label} htmlFor="rd-description">
              Description
            </label>
            <input
              id="rd-description"
              style={styles.input}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What this role is for, in one sentence"
              disabled={busy}
            />
          </div>
          <label style={{ ...styles.label, display: 'flex', gap: '0.4rem' }}>
            <input
              type="checkbox"
              checked={readOnly}
              onChange={(event) => setReadOnly(event.target.checked)}
              disabled={busy}
            />
            Read-only role (only READ-sensitivity functions may be granted)
          </label>
          <div style={styles.field}>
            <label style={styles.label} htmlFor="rd-function-filter">
              Permitted functions ({selected.length} selected)
            </label>
            <input
              id="rd-function-filter"
              style={styles.input}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Filter by code, name or domain"
              disabled={busy}
            />
            <div style={styles.functionList} data-testid="rd-function-list">
              {functions === null ? (
                loadError ? (
                  <p style={styles.muted}>
                    The function catalogue is unavailable because its read failed. Retry loading
                    role definitions above; no function can be selected from a failed read.
                  </p>
                ) : (
                  <LoadingState label="Loading the function catalogue…" rows={3} />
                )
              ) : visibleFunctions.length === 0 ? (
                <EmptyState
                  title={
                    functions.length === 0
                      ? 'No assignable functions in the catalogue'
                      : 'No function matches this filter'
                  }
                  description={
                    functions.length === 0
                      ? 'The catalogue read succeeded and returned no assignable function. This is an empty catalogue, not a failed read.'
                      : 'The catalogue read succeeded. The catalogue offers no assignable function for this search.'
                  }
                  appliedFilters={filter.trim() ? [`Filter: ${filter.trim()}`] : undefined}
                />
              ) : (
                visibleFunctions.map((fn) => (
                  <label
                    key={fn.functionCode}
                    style={{ display: 'flex', gap: '0.45rem', fontSize: '0.82rem' }}
                    data-testid={`rd-function-${fn.functionCode}`}
                  >
                    <input
                      type="checkbox"
                      checked={selected.includes(fn.functionCode)}
                      onChange={() => toggle(fn.functionCode)}
                      disabled={busy}
                    />
                    <span>
                      <code style={styles.code}>{fn.functionCode}</code> — {fn.name}{' '}
                      <span style={styles.muted}>
                        ({fn.domain}, {fn.sensitivity})
                      </span>
                    </span>
                  </label>
                ))
              )}
            </div>
          </div>
          <div style={styles.field}>
            <label style={styles.label} htmlFor="rd-reason">
              Reason for the definition
            </label>
            <input
              id="rd-reason"
              style={styles.input}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Recorded on the proposal and its audit trail"
              disabled={busy}
            />
          </div>
          <Button type="submit" disabled={busy} data-testid="rd-submit">
            {busy ? 'Submitting…' : 'Submit definition for approval'}
          </Button>
        </form>
      ) : null}
      {open && canDefine ? (
        <form
          style={styles.form}
          onSubmit={submitSeededModify}
          data-testid="seeded-role-grant-form"
        >
          <h3 style={{ ...styles.title, margin: 0 }}>Modify a seeded role’s grants</h3>
          <p style={styles.muted}>
            Role identity, seeded status, read-only class, accounts and passwords are immutable
            here. Grant changes use the same independent FINANCE_CONTROLLER approval and SUPER_ADMIN
            apply flow.
          </p>
          <div style={styles.field}>
            <label style={styles.label} htmlFor="rd-seeded-role">
              Seeded role
            </label>
            <select
              id="rd-seeded-role"
              value={selectedSeededRoleKey}
              onChange={(event) => {
                const next = seededRoles.find((role) => role.roleKey === event.target.value);
                setSelectedSeededRoleKey(event.target.value);
                setSelectedSeededGrants(
                  next?.functionGrants.map((grant) => grant.functionCode) ?? [],
                );
              }}
              disabled={busy || roles === null}
              style={styles.input}
              data-testid="rd-seeded-role-select"
            >
              <option value="">Select one of the eleven seeded roles</option>
              {seededRoles.map((role) => (
                <option key={role.roleKey} value={role.roleKey}>
                  {role.displayName} ({role.roleKey})
                </option>
              ))}
            </select>
          </div>
          {selectedSeededRole ? (
            <>
              <p style={styles.muted}>
                Definition version {selectedSeededRole.definitionVersion};{' '}
                {selectedSeededRole.functionGrants.length} active grants.
              </p>
              <div style={styles.functionList} data-testid="rd-seeded-function-list">
                {functions === null ? (
                  loadError ? (
                    <p style={styles.muted}>
                      The function catalogue is unavailable because its read failed. Retry loading
                      role definitions above; grants cannot be edited from a failed read.
                    </p>
                  ) : (
                    <LoadingState label="Loading the function catalogue…" rows={3} />
                  )
                ) : visibleFunctions.length === 0 ? (
                  <EmptyState
                    title={
                      functions.length === 0
                        ? 'No assignable functions in the catalogue'
                        : 'No function matches this filter'
                    }
                    description={
                      functions.length === 0
                        ? 'The catalogue read succeeded and returned no assignable function. Protected grants below, if any, are unchanged.'
                        : 'The catalogue read succeeded. The catalogue offers no assignable function for this search; protected grants below, if any, are unchanged.'
                    }
                    appliedFilters={filter.trim() ? [`Filter: ${filter.trim()}`] : undefined}
                  />
                ) : (
                  visibleFunctions.map((fn) => (
                    <label
                      key={fn.functionCode}
                      style={{ display: 'flex', gap: '0.45rem', fontSize: '0.82rem' }}
                      data-testid={`rd-seeded-function-${fn.functionCode}`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedSeededGrants.includes(fn.functionCode)}
                        onChange={() => toggleSeeded(fn.functionCode)}
                        disabled={busy}
                      />
                      <span>
                        <code style={styles.code}>{fn.functionCode}</code> — {fn.name}{' '}
                        <span style={styles.muted}>
                          ({fn.domain}, {fn.sensitivity})
                        </span>
                      </span>
                    </label>
                  ))
                )}
                {lockedSeededGrants.map((grant) => (
                  <label
                    key={grant.functionCode}
                    style={{ display: 'flex', gap: '0.45rem', fontSize: '0.82rem', opacity: 0.78 }}
                    data-testid={`rd-seeded-locked-${grant.functionCode}`}
                  >
                    <input type="checkbox" checked disabled />
                    <span>
                      <code style={styles.code}>{grant.functionCode}</code> ({grant.accessType}) —
                      protected authority grant; owner review required for changes
                    </span>
                  </label>
                ))}
              </div>
              <p style={styles.notice} role="note">
                Removing or changing the last protected recovery, role-review or approval path is
                blocked and surfaced for authorization-owner review. MFA and maker/checker controls
                remain required.
              </p>
              <div style={styles.field}>
                <label style={styles.label} htmlFor="rd-seeded-reason">
                  Reason for the grant change
                </label>
                <input
                  id="rd-seeded-reason"
                  style={styles.input}
                  value={seededReason}
                  onChange={(event) => setSeededReason(event.target.value)}
                  placeholder="Recorded on the proposal and audit trail"
                  disabled={busy}
                />
              </div>
              <Button type="submit" disabled={busy} data-testid="rd-seeded-submit">
                {busy ? 'Submitting…' : 'Submit seeded-role grant change'}
              </Button>
            </>
          ) : null}
        </form>
      ) : null}
      {open && !canDefine ? (
        <p style={styles.muted} data-testid="rd-no-authoring">
          Your session cannot author role definitions. Only SUPER_ADMIN holds the initiating
          function; a FINANCE_CONTROLLER decides them independently.
        </p>
      ) : null}

      {open ? (
        <div style={styles.grid} data-testid="rd-proposals">
          {proposals === null ? (
            // On a failed read the ErrorState above is the state; rendering a
            // loading or empty list here would misstate the outcome (X02).
            loadError ? null : (
              <LoadingState label="Loading role definitions…" rows={3} />
            )
          ) : proposals.length === 0 ? (
            <EmptyState
              title="No role definition has been proposed yet"
              description="The proposals read succeeded and returned no role definition. A definition is not a grant: nothing changes until an approved definition is applied and then assigned."
            />
          ) : (
            proposals.map((proposal) => (
              <article
                key={proposal.id}
                style={styles.card}
                data-testid={`rd-proposal-${proposal.id}`}
              >
                <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'baseline' }}>
                  <strong style={{ fontSize: '0.92rem' }}>{proposal.targetRoleKey}</strong>
                  <span style={styles.badge(toneFor(proposal.status))}>
                    {STATUS_LABEL[proposal.status]}
                  </span>
                </div>
                <p style={styles.muted}>
                  {proposal.proposedDisplayName} · {proposal.proposalType}
                  {proposal.proposedReadOnly ? ' · read-only' : ''}
                  {proposal.priorSnapshot?.isSystemSeeded ? ' · seeded role grant change' : ''}
                </p>
                <p style={styles.muted}>
                  Functions:{' '}
                  {proposal.proposedFunctionGrants.length === 0
                    ? 'none'
                    : proposal.proposedFunctionGrants
                        .map((grant) => `${grant.functionCode} (${grant.accessType})`)
                        .join(', ')}
                </p>
                <p style={styles.muted}>
                  Requested {new Date(proposal.requestedAt).toISOString()} · expires{' '}
                  {new Date(proposal.expiresAt).toISOString()}
                  {proposal.decisionReason ? ` · decision: ${proposal.decisionReason}` : ''}
                </p>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  {proposal.status === 'REQUESTED' && canDecide ? (
                    <>
                      <Button
                        type="button"
                        onClick={() => requestDecision(proposal, 'approve')}
                        disabled={busy}
                        data-testid={`rd-approve-${proposal.id}`}
                      >
                        Approve role change
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => requestDecision(proposal, 'reject')}
                        disabled={busy}
                        data-testid={`rd-reject-${proposal.id}`}
                      >
                        Reject
                      </Button>
                    </>
                  ) : null}
                  {proposal.status === 'REQUESTED' && !canDecide ? (
                    <p style={styles.muted}>
                      Awaiting an independent checker. The proposer can never decide its own
                      definition.
                    </p>
                  ) : null}
                  {proposal.status === 'APPROVED' && canApply ? (
                    <Button
                      type="button"
                      onClick={() => void apply(proposal.id)}
                      disabled={busy}
                      data-testid={`rd-apply-${proposal.id}`}
                    >
                      Apply approved role change
                    </Button>
                  ) : null}
                  {proposal.status === 'APPLIED' ? (
                    <p style={styles.notice}>
                      Applied. Assign it to a workforce user in the governed role-change form below.
                    </p>
                  ) : null}
                </div>
              </article>
            ))
          )}
        </div>
      ) : null}

      {pendingProposal ? (
        <div style={styles.overlay}>
          <div
            style={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="rd-proposal-review-title"
            data-testid="rd-proposal-review-dialog"
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !busy) setPendingProposal(null);
            }}
          >
            <h3 id="rd-proposal-review-title" style={styles.dialogTitle}>
              Review role definition proposal before submitting
            </h3>
            <p style={styles.muted}>
              Nothing has been sent yet. Confirming records this proposal for an independent
              checker; it does not approve it, apply it to the catalogue, or grant it to anyone. The
              proposer can never decide its own definition.
            </p>
            <ul style={styles.summaryList}>
              <li>
                Proposal type: <strong>{pendingProposal.payload.proposalType}</strong>
                {pendingProposal.payload.proposalType === 'MODIFY'
                  ? ' (seeded-role grant change)'
                  : ' (new role definition)'}
              </li>
              <li>
                Role key: <code style={styles.code}>{pendingProposal.payload.roleKey}</code>
              </li>
              <li>Display name: {pendingProposal.payload.displayName}</li>
              <li>Description: {pendingProposal.payload.description}</li>
              <li>Read-only: {pendingProposal.payload.readOnly ? 'yes' : 'no'}</li>
              {'expectedDefinitionVersion' in pendingProposal.payload &&
              pendingProposal.payload.expectedDefinitionVersion !== undefined ? (
                <li>
                  Expected definition version: {pendingProposal.payload.expectedDefinitionVersion}
                </li>
              ) : null}
              <li>
                Function grants ({pendingProposal.payload.functionGrants.length}):{' '}
                {pendingProposal.payload.functionGrants
                  .map((grant) => `${grant.functionCode} (${grant.accessType})`)
                  .join(', ')}
              </li>
              <li>Reason: {pendingProposal.payload.reason}</li>
            </ul>
            <div style={styles.dialogActions}>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPendingProposal(null)}
                disabled={busy}
                data-testid="rd-proposal-review-cancel"
              >
                Back to edit
              </Button>
              <Button
                type="button"
                onClick={() => void confirmProposal()}
                disabled={busy}
                data-testid="rd-proposal-review-confirm"
              >
                {busy ? 'Submitting…' : 'Confirm and submit proposal'}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {pendingDecision ? (
        <div style={styles.overlay}>
          <div
            style={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="rd-decision-review-title"
            data-testid="rd-decision-review-dialog"
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !busy) setPendingDecision(null);
            }}
          >
            <h3 id="rd-decision-review-title" style={styles.dialogTitle}>
              Review checker decision before submitting
            </h3>
            <p style={styles.muted}>
              Nothing has been sent yet.{' '}
              {pendingDecision.decision === 'approve'
                ? 'Approving does not apply the definition to the catalogue and grants the role to no one; a SUPER_ADMIN must still apply it.'
                : 'Rejecting closes this proposal without applying anything; the catalogue is unchanged.'}
            </p>
            <ul style={styles.summaryList}>
              <li>
                Decision:{' '}
                <strong>{pendingDecision.decision === 'approve' ? 'Approve' : 'Reject'}</strong>
              </li>
              <li>
                Role key: <code style={styles.code}>{pendingDecision.proposal.targetRoleKey}</code>
              </li>
              <li>
                {pendingDecision.proposal.proposedDisplayName} ·{' '}
                {pendingDecision.proposal.proposalType}
                {pendingDecision.proposal.proposedReadOnly ? ' · read-only' : ''}
                {pendingDecision.proposal.priorSnapshot?.isSystemSeeded
                  ? ' · seeded role grant change'
                  : ''}
              </li>
              <li>Description: {pendingDecision.proposal.proposedDescription}</li>
              <li>
                Function grants ({pendingDecision.proposal.proposedFunctionGrants.length}):{' '}
                {pendingDecision.proposal.proposedFunctionGrants.length === 0
                  ? 'none'
                  : pendingDecision.proposal.proposedFunctionGrants
                      .map((grant) => `${grant.functionCode} (${grant.accessType})`)
                      .join(', ')}
              </li>
              <li>Proposal reason: {pendingDecision.proposal.reason}</li>
              <li>
                Requested {new Date(pendingDecision.proposal.requestedAt).toISOString()} · expires{' '}
                {new Date(pendingDecision.proposal.expiresAt).toISOString()}
              </li>
              <li>Decision comment to be recorded: {pendingDecision.comment}</li>
            </ul>
            <div style={styles.dialogActions}>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPendingDecision(null)}
                disabled={busy}
                data-testid="rd-decision-review-cancel"
              >
                Back without deciding
              </Button>
              <Button
                type="button"
                onClick={() => void confirmDecision()}
                disabled={busy}
                data-testid="rd-decision-review-confirm"
              >
                {busy
                  ? 'Submitting…'
                  : pendingDecision.decision === 'approve'
                    ? 'Confirm approval'
                    : 'Confirm rejection'}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
};
