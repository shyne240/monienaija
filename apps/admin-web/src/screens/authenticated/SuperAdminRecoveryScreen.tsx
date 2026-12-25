import { shortReference } from '../../utils/short-reference';
import { RecordNumber } from '../../components/RecordNumber';
import './operational-surfaces.css';
import './super-admin-recovery.css';
import React, { useEffect, useRef, useState } from 'react';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { useDialogFocus } from '../../utils/use-dialog-focus';
import { DataRecord, StructuredKeyValueList } from '../../components/StructuredData';
import { Alert, Button, PageHeader } from '../../design-system/primitives';
import {
  DeniedState,
  UncertainWriteState,
  UnsavedState,
  ValidationState,
} from '../../design-system/workflow-states';

const isExactText = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value === value.trim() &&
  !/[\u0000-\u001f\u007f]/.test(value);

/** A transport success without a recognizable receipt does not prove recovery occurred.
 * References are retained verbatim for audit verification, so padded values do not verify. */
function isRecoveryReceipt(value: unknown): value is DataRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const receipt = value as DataRecord;
  return (
    receipt.operation === 'REVOKE_SUPER_ADMIN' &&
    isExactText(receipt.recoveryReference) &&
    isExactText(receipt.targetPrincipalId) &&
    isExactText(receipt.auditReference) &&
    typeof receipt.revokedSessionCount === 'number' &&
    Number.isSafeInteger(receipt.revokedSessionCount) &&
    receipt.revokedSessionCount >= 0
  );
}

/** The receipt must echo the reviewed claims and this operator, at a verified time. */
export function validRecoveryReceipt(
  value: unknown,
  claims: RecoveryClaims,
  principalId: string,
): value is DataRecord {
  return (
    isRecoveryReceipt(value) &&
    value.targetPrincipalId === claims.targetPrincipalId &&
    value.targetAssignmentReference === claims.targetAssignmentReference &&
    value.reason === claims.reason &&
    value.consumedBy === principalId &&
    typeof value.consumedAt === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.test(value.consumedAt) &&
    Number.isFinite(Date.parse(value.consumedAt))
  );
}

type RecoveryClaims = {
  targetPrincipalId: string;
  targetAssignmentReference: string;
  reason: string;
};
// The payload is displayed only as unverified request context. The server alone verifies the signature.
export function decodeRecoveryClaims(compact: string): RecoveryClaims | null {
  try {
    const parts = compact.split('.');
    if (
      parts.length !== 3 ||
      parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part)) ||
      parts[1].length % 4 === 1
    )
      return null;
    const bytes = atob(
      parts[1].replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (parts[1].length % 4)) % 4),
    );
    const json = decodeURIComponent(
      Array.from(bytes, (ch) => `%${ch.charCodeAt(0).toString(16).padStart(2, '0')}`).join(''),
    );
    const payload = JSON.parse(json);
    // Claims are reviewed exactly as signed; trimming a padded claim would present a
    // different target/reason than the statement carries.
    if (
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload) ||
      payload.operation !== 'REVOKE_SUPER_ADMIN' ||
      !isExactText(payload.targetPrincipalId) ||
      !isExactText(payload.targetAssignmentReference) ||
      !isExactText(payload.reason)
    )
      return null;
    return {
      targetPrincipalId: payload.targetPrincipalId,
      targetAssignmentReference: payload.targetAssignmentReference,
      reason: payload.reason,
    };
  } catch {
    return null;
  }
}

export const SuperAdminRecoveryScreen: React.FC<{
  onRecoveryGuardChange?: (guarded: boolean, busy: boolean) => void;
}> = ({ onRecoveryGuardChange }) => {
  const { principal, sessionId } = useAuthStore();
  const canView = principal?.scopes.includes('workforce.super_admin.recover') ?? false;
  const principalId = principal?.principalId ?? '';
  const canExecute = Boolean(
    canView &&
    principal?.roles.includes('ADMINISTRATOR') &&
    principal.assuranceLevel === 'MFA' &&
    !principal.readOnlyPrincipal,
  );
  return (
    <RecoveryWorkspace
      key={JSON.stringify([
        sessionId,
        principalId,
        principal?.sessionId,
        principal?.type,
        principal?.assuranceLevel,
        principal?.roles,
        principal?.scopes,
        principal?.customerAccess,
        principal?.readOnlyPrincipal,
        canView,
      ])}
      principalId={principalId}
      canView={canView}
      canExecute={canExecute}
      roles={principal?.roles ?? []}
      onRecoveryGuardChange={onRecoveryGuardChange}
    />
  );
};

const RecoveryWorkspace: React.FC<{
  principalId: string;
  canView: boolean;
  canExecute: boolean;
  roles: string[];
  onRecoveryGuardChange?: (guarded: boolean, busy: boolean) => void;
}> = ({ principalId, canView, canExecute, roles, onRecoveryGuardChange }) => {
  const [statement, setStatement] = useState('');
  const [result, setResult] = useState<DataRecord | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [pendingClaims, setPendingClaims] = useState<RecoveryClaims | null>(null);
  const [uncertain, setUncertain] = useState<RecoveryClaims | null>(null);
  const inFlight = useRef(false);
  const dialogRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const statementRef = useRef<HTMLTextAreaElement>(null);
  const receiptRef = useRef<HTMLElement>(null);
  const reviewRef = useRef<HTMLDivElement>(null);
  const focusFormAfterDismiss = useRef(false);
  useDialogFocus(
    dialogRef,
    Boolean(pendingClaims),
    () => {
      if (!inFlight.current) setPendingClaims(null);
    },
    triggerRef,
  );
  useEffect(() => {
    if (loading) dialogRef.current?.focus();
  }, [loading]);
  // The dialog trigger is disabled while a receipt or an uncertain outcome is held.
  // Move focus to that outcome instead of letting it fall back to the document body.
  useEffect(() => {
    if (pendingClaims || loading) return;
    if (result) receiptRef.current?.focus();
    else if (uncertain) reviewRef.current?.focus();
    else if (focusFormAfterDismiss.current) {
      focusFormAfterDismiss.current = false;
      statementRef.current?.focus();
    }
  }, [pendingClaims, loading, result, uncertain]);
  const guarded =
    loading ||
    Boolean(statement.trim()) ||
    Boolean(pendingClaims) ||
    Boolean(uncertain) ||
    Boolean(result);
  useEffect(() => {
    onRecoveryGuardChange?.(guarded, loading);
  }, [onRecoveryGuardChange, guarded, loading]);
  useEffect(() => () => onRecoveryGuardChange?.(false, false), [onRecoveryGuardChange]);
  useEffect(() => {
    if (!guarded) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [guarded]);

  const generation = useRef(0);
  const access = useRef({ principalId, canView });
  access.current = { principalId, canView };

  useEffect(() => {
    setStatement('');
    setResult(null);
    setError('');
    setLoading(false);
    return () => {
      generation.current += 1;
    };
  }, [principalId, canView]);

  const reviewRecovery = (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !canExecute ||
      loading ||
      inFlight.current ||
      pendingClaims ||
      uncertain ||
      result ||
      !statement.trim()
    )
      return;
    const claims = decodeRecoveryClaims(statement.trim());
    if (!claims) {
      setError(
        'The statement is not a recognizable recovery JWT. Check the approved runbook; no request was sent.',
      );
      return;
    }
    setError('');
    setPendingClaims(claims);
  };

  const handleRecover = async () => {
    if (!canExecute || loading || inFlight.current || !pendingClaims || uncertain || result) return;
    const claims = pendingClaims;
    const request = ++generation.current;
    const valid = () =>
      request === generation.current &&
      access.current.canView &&
      access.current.principalId === principalId;
    const submittedStatement = statement.trim();
    inFlight.current = true;
    setStatement('');
    setError('');
    setResult(null);
    setLoading(true);
    try {
      const res = await ApiClient.post<unknown>('/internal/a2/workforce/super-admin/recovery', {
        statement: submittedStatement,
      });
      if (!valid()) return;
      if (!validRecoveryReceipt(res, claims, principalId)) {
        setUncertain(claims);
        setError('We could not confirm the recovery. Check the activity log before you try again.');
        return;
      }
      setResult({
        recoveryReference: res.recoveryReference,
        operation: res.operation,
        targetPrincipalId: res.targetPrincipalId,
        targetAssignmentReference: res.targetAssignmentReference,
        reason: res.reason,
        revokedSessionCount: res.revokedSessionCount,
        consumedBy: res.consumedBy,
        consumedAt: res.consumedAt,
        auditReference: res.auditReference,
      });
    } catch (err: any) {
      if (valid()) {
        setUncertain(claims);
        const detail =
          typeof err?.message === 'string'
            ? err.message
                .split(submittedStatement)
                .join('[redacted]')
                .replace(
                  /[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
                  '[redacted]',
                )
            : 'Recovery service unavailable.';
        setError(
          `We could not confirm the recovery. Check the activity log before you try again. ${detail}`,
        );
      }
    } finally {
      inFlight.current = false;
      if (valid()) {
        setLoading(false);
        setPendingClaims(null);
      }
    }
  };

  if (!canView)
    return (
      <div className="mn-operational mn-recovery">
        <DeniedState
          title="Access restricted"
          description="Only an administrator with a signed recovery letter can do this. Nothing has changed."
          requiredFunction="workforce.super_admin.recover"
          scopeContext={`Your roles: ${roles.join(', ') || 'None'}`}
        />
      </div>
    );

  return (
    <main className="mn-operational mn-recovery">
      <PageHeader
        breadcrumb={['Administration', 'Super-Admin recovery']}
        eyebrow="Staff"
        title="Super-Admin recovery"
        description="Use this only if the owner’s account has been taken over. It removes that account’s access."
      />
      <Alert tone="warning" title="Controlled recovery">
        This action requires an ADMINISTRATOR with the recovery function and a valid RS256-signed{' '}
        <code>A2RecoveryStatementV1</code>. The signed letter allows this, not the person pressing
        the button.
      </Alert>
      {!canExecute && (
        <Alert tone="warning" title="Recovery action unavailable">
          You must be signed in as an administrator.
        </Alert>
      )}
      {uncertain && (
        <div ref={reviewRef} tabIndex={-1} className="mn-recovery__review">
          <UncertainWriteState
            attemptedAction={`Independent recovery review required: the recovery request for ${shortReference(uncertain.targetPrincipalId)}`}
            description="Check the activity log and the staff list before you try again."
            actions={
              <button
                type="button"
                onClick={() => {
                  focusFormAfterDismiss.current = true;
                  setUncertain(null);
                  setError('');
                }}
              >
                I reviewed recovery and audit records
              </button>
            }
          />
        </div>
      )}
      <div className="mn-recovery__workspace">
        <div className="mn-recovery__main">
          <section className="mn-recovery__card" aria-labelledby="recovery-form-title">
            <p className="mn-recovery__eyebrow">SENSITIVE STATEMENT</p>
            <h2 id="recovery-form-title">Submit recovery statement</h2>
            <p id="recovery-guidance">
              Paste the externally signed compact statement. Treat it as sensitive; it is cleared
              from this form when submitted.
            </p>
            {statement.trim() && !pendingClaims && !loading ? (
              <UnsavedState description="Recovery statement entered but not yet submitted. Leaving this workspace will discard it." />
            ) : null}
            <form onSubmit={reviewRecovery} className="mn-recovery__form">
              <label htmlFor="recovery-statement">Recovery statement (JWT)</label>
              <textarea
                ref={statementRef}
                id="recovery-statement"
                value={statement}
                onChange={(e) => setStatement(e.target.value)}
                placeholder="Paste RS256-signed recovery statement…"
                rows={6}
                autoComplete="off"
                spellCheck={false}
                aria-describedby="recovery-guidance"
                disabled={
                  !canExecute ||
                  loading ||
                  Boolean(pendingClaims) ||
                  Boolean(uncertain) ||
                  Boolean(result)
                }
              />
              <div className="mn-recovery__form-actions">
                <Button
                  ref={triggerRef}
                  type="submit"
                  variant="primary"
                  disabled={
                    !canExecute ||
                    loading ||
                    Boolean(pendingClaims) ||
                    Boolean(uncertain) ||
                    Boolean(result) ||
                    !statement.trim()
                  }
                >
                  {loading ? 'Executing…' : 'Recover the owner’s access'}
                </Button>
                {statement && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={
                      loading || Boolean(pendingClaims) || Boolean(uncertain) || Boolean(result)
                    }
                    onClick={() => {
                      setStatement('');
                      setError('');
                      statementRef.current?.focus();
                    }}
                  >
                    Clear statement
                  </Button>
                )}
              </div>
              {loading && (
                <p role="status" className="mn-recovery__pending">
                  Submitting the recovery request. Do not submit the statement again while its
                  outcome is pending.
                </p>
              )}
            </form>
          </section>
          {error && uncertain ? (
            <Alert tone="danger" title="Recovery outcome not confirmed">
              {error}
            </Alert>
          ) : null}
          {error && !uncertain ? (
            <ValidationState
              issues={[
                {
                  field: 'Recovery statement (JWT)',
                  message: error,
                  fieldId: 'recovery-statement',
                },
              ]}
            />
          ) : null}
          {result && (
            <section
              ref={receiptRef}
              tabIndex={-1}
              className="mn-recovery__receipt"
              role="status"
              aria-labelledby="recovery-result-title"
            >
              <h2 id="recovery-result-title">Access recovered</h2>
              <p>Retain the recovery and audit references for verification.</p>
              <StructuredKeyValueList data={result} />
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  if (window.confirm('Close this? Copy the numbers first.')) {
                    focusFormAfterDismiss.current = true;
                    setResult(null);
                  }
                }}
              >
                Close
              </Button>
            </section>
          )}
        </div>
        <aside className="mn-recovery__guide" aria-label="Recovery procedure guidance">
          <p className="mn-recovery__eyebrow">CONTROLLED WORKFLOW</p>
          <h2>Recovery procedure</h2>
          <ol>
            <li>
              <strong>Prepare</strong>
              <span>
                Follow the approved runbook and obtain the externally signed recovery statement.
              </span>
            </li>
            <li>
              <strong>Review</strong>
              <span>
                Check who it is for and the reason before you go on. The signature is checked when
                you press the button.
              </span>
            </li>
            <li>
              <strong>Verify</strong>
              <span>
                Keep any number you get. If we could not confirm it, check the activity log first.
              </span>
            </li>
          </ol>
          <p>The owner cannot do this to their own account.</p>
        </aside>
      </div>
      {pendingClaims && (
        <div className="mn-recovery__overlay">
          <section
            ref={dialogRef}
            tabIndex={-1}
            className="mn-recovery__dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="recovery-confirm-title"
            aria-describedby="recovery-confirm-description"
          >
            <p className="mn-recovery__eyebrow">REVIEW RECOVERY REQUEST</p>
            <h2 id="recovery-confirm-title">Confirm recovery request?</h2>
            <p id="recovery-confirm-description">
              Not checked yet. The signature is checked when you press the button.
            </p>
            <dl>
              <div>
                <dt>For</dt>
                <dd>
                  <code>{<RecordNumber value={pendingClaims.targetPrincipalId} />}</code>
                </dd>
              </div>
              <div>
                <dt>Assignment reference</dt>
                <dd>
                  <code>{pendingClaims.targetAssignmentReference}</code>
                </dd>
              </div>
              <div>
                <dt>Reason</dt>
                <dd>{pendingClaims.reason}</dd>
              </div>
            </dl>
            <div className="mn-recovery__dialog-actions">
              <Button
                type="button"
                variant="secondary"
                disabled={loading}
                onClick={() => setPendingClaims(null)}
              >
                Keep editing
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={loading}
                onClick={() => void handleRecover()}
              >
                {loading ? 'Executing…' : 'Confirm recovery'}
              </Button>
            </div>
          </section>
        </div>
      )}
    </main>
  );
};
