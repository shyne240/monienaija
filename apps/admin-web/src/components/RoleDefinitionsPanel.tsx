import { plainWords } from '../utils/plain-words';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '../design-system/primitives';
import { FunctionPicker } from './FunctionPicker';
import { functionWords } from '../utils/function-words';
import { classCodeFrom } from '../utils/class-code';
import { lagosDateTime } from '../utils/display-time';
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
  REQUESTED: 'Waiting for approval',
  APPROVED: 'Approved, not in use yet',
  APPLIED: 'In use',
  REJECTED: 'Refused',
  EXPIRED: 'Ran out of time',
  FAILED: 'Did not work. Nothing changed',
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
  'recorded' | 'approved' | 'applied' | 'rejected' | 'failed';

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
    heading: 'Sent for approval',
    meaning: 'Nothing has changed yet.',
    tone: 'pending',
  },
  approved: {
    heading: 'Approved, not in use yet',
    meaning: 'The owner now has to press “Put it into use”.',
    tone: 'pending',
  },
  applied: {
    heading: 'The role is in use',
    meaning: 'Anyone who has this role can use it from now on.',
    tone: 'ok',
  },
  rejected: {
    heading: 'Refused',
    meaning: 'Nothing changed.',
    tone: 'bad',
  },
  failed: {
    heading: 'It did not work',
    meaning: 'Nothing changed. Refresh before you try again.',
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
        {copy.heading}: {plainWords(receipt.targetRoleKey)}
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
          Close
        </Button>
      </div>
    </div>
  );
};

/** What a request really changes: everything for a new role, only the differences for an old one. */
const GrantChanges: React.FC<{ proposal: RoleDefinitionProposal }> = ({ proposal }) => {
  const now = proposal.proposedFunctionGrants.map((grant) => grant.functionCode);
  const before = proposal.priorSnapshot?.functionGrants.map((grant) => grant.functionCode) ?? [];
  const lines: Array<[string, string[]]> =
    proposal.proposalType === 'CREATE'
      ? [['It can', now]]
      : [
          ['Added', now.filter((code) => !before.includes(code))],
          ['Taken away', before.filter((code) => !now.includes(code))],
        ];
  return (
    <ul className="role-summary">
      {lines
        .filter(([, codes]) => codes.length > 0)
        .map(([label, codes]) => (
          <li key={label}>
            <strong>{label}:</strong> {codes.map((code) => functionWords(code)).join(', ')}
          </li>
        ))}
    </ul>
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

  const [displayName, setDisplayName] = useState('');
  const [description, setDescription] = useState('');
  const [readOnly, setReadOnly] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [selectedSeededRoleKey, setSelectedSeededRoleKey] = useState('');
  const [selectedSeededGrants, setSelectedSeededGrants] = useState<string[]>([]);
  const [seededReason, setSeededReason] = useState('');
  const [reason, setReason] = useState('');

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
      setLoadError(describeHttpError(error, 'The roles could not be loaded.'));
    }
  }, []);

  useEffect(() => {
    // Loaded on demand: opening the workspace is an explicit operator action, and a role that
    // only reads assignments should not generate definition-catalogue traffic it cannot use.
    if (open) void reload();
  }, [open, reload]);

  const seededRoles = useMemo(() => (roles ?? []).filter((role) => role.isActive), [roles]);
  const selectedSeededRole = seededRoles.find((role) => role.roleKey === selectedSeededRoleKey);
  const lockedSeededGrants = (selectedSeededRole?.functionGrants ?? []).filter(
    (grant) => !functions?.some((fn) => fn.functionCode === grant.functionCode),
  );

  useEffect(() => {
    if (selectedSeededRole)
      setSelectedSeededGrants(selectedSeededRole.functionGrants.map((grant) => grant.functionCode));
  }, [selectedSeededRole]);

  /** The system key is made from the name; nobody has to invent one. */
  const roleKey = classCodeFrom(displayName);

  const nameOf = (code: string) =>
    functionWords(code, functions?.find((fn) => fn.functionCode === code)?.name);

  const submitSeededModify = async (event: React.FormEvent) => {
    event.preventDefault();
    setActionError('');
    setActionNotice('');
    if (!selectedSeededRole) {
      setActionError('Choose the role to change.');
      return;
    }
    if (!seededReason.trim()) {
      setActionError('Say why, in a few words.');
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
      setActionError('A role must keep at least one function.');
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
      setActionError('Fill in the name, what the role is for, and why.');
      return;
    }
    if (
      !(functions ?? []).some(
        (fn) => selected.includes(fn.functionCode) && (!readOnly || fn.sensitivity === 'READ'),
      )
    ) {
      setActionError('Tick at least one function.');
      return;
    }
    setPendingProposal({
      payload: {
        proposalType: 'CREATE',
        roleKey,
        displayName: displayName.trim(),
        description: description.trim(),
        readOnly,
        functionGrants: (functions ?? [])
          .filter((fn) => selected.includes(fn.functionCode))
          .filter((fn) => !readOnly || fn.sensitivity === 'READ')
          .map((fn) => ({
            functionCode: fn.functionCode,
            accessType: fn.sensitivity === 'READ' ? 'VIEW' : 'EXECUTE',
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
        result.proposal.status === 'REQUESTED'
          ? `${payload.displayName} was sent for approval. A finance controller has to approve it first.`
          : `${payload.displayName}: ${STATUS_LABEL[result.proposal.status].toLowerCase()}.`;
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
        targetRoleKey: result.proposal.proposedDisplayName,
        detail,
      });
      setPendingProposal(null);
      if (payload.proposalType === 'MODIFY') {
        setSeededReason('');
      } else {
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
            ? 'The change was not accepted. Some functions must stay on this role to protect the platform.'
            : 'The new role was not accepted.',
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
          ? 'Checked what the role can do.'
          : 'This role should not have these functions.',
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
        targetRoleKey: result.proposal.proposedDisplayName,
        detail: `${result.proposal.proposedDisplayName}: ${STATUS_LABEL[result.proposal.status].toLowerCase()}.`,
      });
      setPendingDecision(null);
      await reload();
    } catch (error) {
      setPendingDecision(null);
      setActionError(
        describeHttpError(
          error,
          'Your answer was not accepted. Refresh and look at the role again.',
        ),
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
        targetRoleKey: result.proposal.proposedDisplayName,
        detail: result.success
          ? `${result.proposal.proposedDisplayName} is ready. You can now give it to staff, below.`
          : `It did not work: ${result.reason ?? STATUS_LABEL[result.proposal.status]}. Nothing was changed.`,
      });
      await reload();
    } catch (error) {
      setActionError(
        describeHttpError(error, 'The role could not be put into use. Refresh and try again.'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section style={styles.panel} data-testid="role-definitions-panel">
      <div style={styles.heading}>
        <div>
          <h2 style={styles.title}>What each role can do</h2>
          <p style={styles.muted}>
            Make a new role, or change what a role can do. A second person approves it.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <Button
            type="button"
            variant="secondary"
            onClick={() => setOpen((current) => !current)}
            data-testid="rd-open"
          >
            {open ? 'Close' : 'Open'}
          </Button>
          {open ? (
            <Button type="button" variant="secondary" onClick={() => void reload()} disabled={busy}>
              Refresh
            </Button>
          ) : null}
        </div>
      </div>

      {loadError ? (
        <ErrorState
          title="The roles could not be loaded"
          description={loadError}
          onRetry={() => void reload()}
          retryLabel="Try again"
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

      {!open ? <p style={styles.muted} data-testid="rd-closed"></p> : null}
      {open && canDefine ? (
        <form style={styles.form} onSubmit={submit} data-testid="role-definition-form">
          <h3 style={{ ...styles.title, margin: 0 }}>Make a new role</h3>
          <div style={styles.row}>
            <div style={styles.field}>
              <label style={styles.label} htmlFor="rd-display-name">
                Name of the role
              </label>
              <input
                id="rd-display-name"
                style={styles.input}
                value={displayName}
                maxLength={80}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="For example, Customer Care"
                disabled={busy}
              />
            </div>
            <div style={styles.field}>
              <label style={styles.label} htmlFor="rd-description">
                What is it for?
              </label>
              <input
                id="rd-description"
                style={styles.input}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="For example, answers customers on the phone"
                disabled={busy}
              />
            </div>
          </div>
          <label style={{ ...styles.label, display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <input
              type="checkbox"
              checked={readOnly}
              onChange={(event) => setReadOnly(event.target.checked)}
              disabled={busy}
            />
            This role can only look. It cannot change anything.
          </label>
          {functions === null ? (
            loadError ? null : (
              <LoadingState label="Loading the functions…" rows={3} />
            )
          ) : (
            <FunctionPicker
              testId="rd-function"
              functions={functions}
              selected={selected}
              onChange={setSelected}
              lookOnly={readOnly}
              disabled={busy}
            />
          )}
          <div style={styles.field}>
            <label style={styles.label} htmlFor="rd-reason">
              Why are you making it?
            </label>
            <input
              id="rd-reason"
              style={styles.input}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="For example, we are hiring support staff"
              disabled={busy}
            />
          </div>
          <Button type="submit" disabled={busy} data-testid="rd-submit">
            {busy ? 'Sending…' : 'Continue'}
          </Button>
        </form>
      ) : null}
      {open && canDefine ? (
        <form
          style={styles.form}
          onSubmit={submitSeededModify}
          data-testid="seeded-role-grant-form"
        >
          <h3 style={{ ...styles.title, margin: 0 }}>Change what a role can do</h3>
          <div style={styles.field}>
            <label style={styles.label} htmlFor="rd-seeded-role">
              Role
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
              <option value="">Choose a role</option>
              {seededRoles.map((role) => (
                <option key={role.roleKey} value={role.roleKey}>
                  {role.displayName}
                </option>
              ))}
            </select>
          </div>
          {selectedSeededRole ? (
            <>
              <p style={styles.muted}>{selectedSeededRole.description}</p>
              {functions === null ? (
                loadError ? null : (
                  <LoadingState label="Loading the functions…" rows={3} />
                )
              ) : (
                <FunctionPicker
                  testId="rd-seeded-function"
                  functions={functions}
                  selected={selectedSeededGrants.filter((code) =>
                    functions.some((fn) => fn.functionCode === code),
                  )}
                  onChange={setSelectedSeededGrants}
                  locked={lockedSeededGrants.map((grant) => grant.functionCode)}
                  lookOnly={selectedSeededRole.readOnly}
                  disabled={busy}
                />
              )}
              <div style={styles.field}>
                <label style={styles.label} htmlFor="rd-seeded-reason">
                  Why are you changing it?
                </label>
                <input
                  id="rd-seeded-reason"
                  style={styles.input}
                  value={seededReason}
                  onChange={(event) => setSeededReason(event.target.value)}
                  placeholder="For example, support staff now close cases"
                  disabled={busy}
                />
              </div>
              <Button type="submit" disabled={busy} data-testid="rd-seeded-submit">
                {busy ? 'Sending…' : 'Continue'}
              </Button>
            </>
          ) : null}
        </form>
      ) : null}
      {open && !canDefine ? (
        <p style={styles.muted} data-testid="rd-no-authoring">
          Only the owner can make or change roles. A finance controller approves them.
        </p>
      ) : null}

      {open ? (
        <div style={styles.grid} data-testid="rd-proposals">
          {proposals === null ? (
            // On a failed read the ErrorState above is the state; rendering a
            // loading or empty list here would misstate the outcome (X02).
            loadError ? null : (
              <LoadingState label="Loading…" rows={3} />
            )
          ) : proposals.length === 0 ? (
            <EmptyState
              title="No role changes yet"
              description="New roles and changes to roles will show here."
            />
          ) : (
            proposals.map((proposal) => (
              <article
                key={proposal.id}
                style={styles.card}
                data-testid={`rd-proposal-${proposal.id}`}
              >
                <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'baseline' }}>
                  <strong style={{ fontSize: '1rem' }}>{proposal.proposedDisplayName}</strong>
                  <span style={styles.badge(toneFor(proposal.status))}>
                    {STATUS_LABEL[proposal.status]}
                  </span>
                </div>
                <p style={styles.muted}>
                  {proposal.proposalType === 'CREATE' ? 'New role' : 'Change to a role'}, asked{' '}
                  {lagosDateTime(proposal.requestedAt)}
                  {proposal.proposedReadOnly ? '. Can only look.' : '.'}
                  {proposal.decisionReason ? ` Answer: ${proposal.decisionReason}` : ''}
                </p>
                <GrantChanges proposal={proposal} />
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  {proposal.status === 'REQUESTED' && canDecide ? (
                    <>
                      <Button
                        type="button"
                        onClick={() => requestDecision(proposal, 'approve')}
                        disabled={busy}
                        data-testid={`rd-approve-${proposal.id}`}
                      >
                        Approve
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => requestDecision(proposal, 'reject')}
                        disabled={busy}
                        data-testid={`rd-reject-${proposal.id}`}
                      >
                        Refuse
                      </Button>
                    </>
                  ) : null}
                  {proposal.status === 'REQUESTED' && !canDecide ? (
                    <p style={styles.muted}>A finance controller has to approve it.</p>
                  ) : null}
                  {proposal.status === 'APPROVED' && canApply ? (
                    <Button
                      type="button"
                      onClick={() => void apply(proposal.id)}
                      disabled={busy}
                      data-testid={`rd-apply-${proposal.id}`}
                    >
                      Put it into use
                    </Button>
                  ) : null}
                  {proposal.status === 'APPLIED' ? (
                    <p style={styles.notice}>You can give this role to staff below.</p>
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
              Send this for approval?
            </h3>
            <p style={styles.muted}>
              Nothing changes until a finance controller approves it and you put it into use.
            </p>
            <ul style={styles.summaryList}>
              <li>
                <strong>{pendingProposal.payload.displayName}</strong>:{' '}
                {pendingProposal.payload.description}
              </li>
              {pendingProposal.payload.readOnly ? <li>It can only look.</li> : null}
              <li>
                It can do {pendingProposal.payload.functionGrants.length} things:{' '}
                {pendingProposal.payload.functionGrants
                  .map((grant) => nameOf(grant.functionCode))
                  .join(', ')}
              </li>
              <li>Why: {pendingProposal.payload.reason}</li>
            </ul>
            <div style={styles.dialogActions}>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPendingProposal(null)}
                disabled={busy}
                data-testid="rd-proposal-review-cancel"
              >
                Go back
              </Button>
              <Button
                type="button"
                onClick={() => void confirmProposal()}
                disabled={busy}
                data-testid="rd-proposal-review-confirm"
              >
                {busy ? 'Sending…' : 'Send for approval'}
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
              {pendingDecision.decision === 'approve' ? 'Approve this role?' : 'Refuse this role?'}
            </h3>
            <p style={styles.muted}>
              {pendingDecision.decision === 'approve'
                ? 'The owner can then put it into use and give it to staff.'
                : 'Nothing changes.'}
            </p>
            <strong>{pendingDecision.proposal.proposedDisplayName}</strong>
            <p style={styles.muted}>{pendingDecision.proposal.proposedDescription}</p>
            <GrantChanges proposal={pendingDecision.proposal} />
            <p style={styles.muted}>Why they asked: {pendingDecision.proposal.reason}</p>
            <div style={styles.dialogActions}>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPendingDecision(null)}
                disabled={busy}
                data-testid="rd-decision-review-cancel"
              >
                Go back
              </Button>
              <Button
                type="button"
                onClick={() => void confirmDecision()}
                disabled={busy}
                data-testid="rd-decision-review-confirm"
              >
                {busy ? 'Saving…' : pendingDecision.decision === 'approve' ? 'Approve' : 'Refuse'}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
};
