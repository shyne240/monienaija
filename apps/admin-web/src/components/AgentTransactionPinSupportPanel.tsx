import { plainWords } from '../utils/plain-words';
import { shortReference } from '../utils/short-reference';
import { RecordNumber } from './RecordNumber';
import React, { useEffect, useRef, useState } from 'react';
import './agent-workspaces.css';
import './agent-governance.css';
import { ErrorState, LoadingState, ValidationState } from '../design-system/workflow-states';
import { lagosDateTime } from '../utils/display-time';

export interface AgentAdminPinStatus {
  agentId: string;
  status: 'NOT_SET' | 'ACTIVE' | 'LOCKED';
  pinVersion?: number | null;
  lockReason?: string | null;
  lastChangedAt?: string | null;
}

export interface AgentTransactionPinSupportPanelProps {
  agentId: string;
  canManageSupport: boolean;
  loadPinStatus?: (agentId: string) => Promise<AgentAdminPinStatus>;
  onUnlockPin?: (agentId: string, reason: string) => Promise<void>;
}

export const AgentTransactionPinSupportPanel: React.FC<AgentTransactionPinSupportPanelProps> = ({
  agentId,
  canManageSupport,
  loadPinStatus,
  onUnlockPin,
}) => {
  const [pinState, setPinState] = useState<AgentAdminPinStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [validationError, setValidationError] = useState('');
  const [message, setMessage] = useState('');
  const generation = useRef(0);
  const context = useRef({ agentId, canManageSupport });
  context.current = { agentId, canManageSupport };

  useEffect(() => {
    setPinState(null);
    setReason('');
    setError('');
    setValidationError('');
    setMessage('');
    setLoading(false);
    setUnlockBusy(false);
    return () => {
      generation.current += 1;
    };
  }, [agentId, canManageSupport]);

  if (!canManageSupport || !agentId) return null;

  const verifyPinStatus = (status: AgentAdminPinStatus): AgentAdminPinStatus => {
    if (
      !status ||
      status.agentId !== agentId ||
      !['NOT_SET', 'ACTIVE', 'LOCKED'].includes(status.status)
    ) {
      throw new Error('PIN status did not match the selected Agent.');
    }
    return status;
  };

  const inspectStatus = async () => {
    if (!loadPinStatus || loading || unlockBusy) return;
    const current = ++generation.current;
    const valid = () =>
      generation.current === current &&
      context.current.agentId === agentId &&
      context.current.canManageSupport;
    setLoading(true);
    setError('');
    setValidationError('');
    setMessage('');
    try {
      const status = await loadPinStatus(agentId);
      if (!valid()) return;
      setPinState(verifyPinStatus(status));
    } catch (err) {
      if (valid()) {
        setPinState(null);
        setError(
          err instanceof Error ? err.message : 'Unable to load Agent Transaction PIN status.',
        );
      }
    } finally {
      if (valid()) setLoading(false);
    }
  };

  const handleUnlock = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onUnlockPin || unlockBusy || loading) return;
    if (!reason.trim()) {
      setValidationError(
        'Audit reason is required before unlocking a locked Agent Transaction PIN.',
      );
      return;
    }
    const current = ++generation.current;
    const valid = () =>
      generation.current === current &&
      context.current.agentId === agentId &&
      context.current.canManageSupport;
    setUnlockBusy(true);
    setError('');
    setValidationError('');
    setMessage('');
    let unlocked = false;
    try {
      await onUnlockPin(agentId, reason.trim());
      unlocked = true;
      if (!valid()) return;
      setPinState(null);
      setReason('');
      setMessage(`Transaction PIN lockout cleared for Agent ${shortReference(agentId)}.`);
      if (loadPinStatus) {
        // The unlock already succeeded: a failed refresh must never be
        // reported as a failed unlock, or the operator may unlock again.
        try {
          const refreshed = await loadPinStatus(agentId);
          if (!valid()) return;
          setPinState(verifyPinStatus(refreshed));
        } catch {
          if (valid()) {
            setError(
              'The lockout was cleared, but the PIN status could not be refreshed. Inspect the PIN state before taking any further action.',
            );
          }
        }
      }
    } catch (err) {
      if (valid() && !unlocked)
        setError(err instanceof Error ? err.message : 'Unable to unlock Agent Transaction PIN.');
    } finally {
      if (valid()) setUnlockBusy(false);
    }
  };

  return (
    <section
      aria-label="Agent Transaction PIN support controls"
      className="mn-agent-workspace agent-governance"
    >
      <div className="mn-agent-workspace__header">
        <div>
          <p className="agent-governance__eyebrow">SUPPORT · SECURITY</p>
          <h4 className="mn-agent-workspace__title">
            Transaction PIN Support &amp; Lockout Remediation
          </h4>
        </div>
        {loadPinStatus && (
          <button
            type="button"
            className="mn-agent-workspace__button"
            disabled={loading || unlockBusy}
            onClick={() => void inspectStatus()}
          >
            {loading ? 'Loading PIN state…' : pinState ? 'Refresh PIN state' : 'Inspect PIN state'}
          </button>
        )}
      </div>

      <p className="mn-agent-workspace__description">
        Staff can never see or set an agent&apos;s PIN. The agent sets it in their app. After 5
        wrong tries it locks, and Support has to help.
      </p>

      {!loadPinStatus && !onUnlockPin ? (
        <div>
          <div
            className="agent-governance__boundary"
            role="note"
            data-testid="agent-pin-support-dependency"
          >
            <strong>Policy-Blocked Capability (V1-AGENT-05 §7):</strong> Checking or unlocking an
            agent’s PIN from here is not available yet (
            <code>GET /internal/admin/agents/:id/transaction-pin</code> and{' '}
            <code>POST /internal/admin/agents/:id/transaction-pin/unlock</code>) remain disabled
            pending explicit dual-control governance policy. Record verified out-of-band identity
            evidence in the Support ticket thread for Agent{' '}
            <code>{<RecordNumber value={agentId} />}</code>.
          </div>
          <div className="agent-governance__actions">
            <button type="button" disabled className="mn-agent-workspace__button">
              Inspect PIN state (Unavailable)
            </button>
            <button type="button" disabled className="mn-agent-workspace__button">
              Clear PIN Lockout (Policy blocked)
            </button>
          </div>
        </div>
      ) : (
        <>
          {validationError && (
            <ValidationState
              issues={[
                {
                  field: 'Support verification & unlock audit reason',
                  message: validationError,
                },
              ]}
            />
          )}
          {error && (
            <ErrorState
              title="Agent Transaction PIN support could not be completed"
              description={error}
              onRetry={loadPinStatus ? () => void inspectStatus() : undefined}
              retryLabel="Inspect PIN state again"
            />
          )}
          {loading && !pinState && <LoadingState label="Loading PIN state…" rows={2} />}
          {message && (
            <div
              className="agent-governance__feedback agent-governance__feedback--success"
              role="status"
            >
              {message}
            </div>
          )}

          {!pinState && !loading && !error && loadPinStatus && (
            <p className="agent-governance__hint">
              PIN state has not been loaded. Inspect the state before considering remediation.
            </p>
          )}
          {!onUnlockPin && loadPinStatus && (
            <p className="agent-governance__hint">
              Lockout reset is unavailable in this workspace.
            </p>
          )}
          {pinState && !loading && (
            <div className="agent-governance__state" data-testid="agent-pin-support-state">
              <div>
                <strong>PIN Status:</strong>{' '}
                <span
                  className={
                    pinState.status === 'LOCKED'
                      ? 'agent-governance__badge agent-governance__badge--locked'
                      : 'agent-governance__badge'
                  }
                >
                  {plainWords(pinState.status)}
                </span>
                {pinState.pinVersion != null && (
                  <span>
                    {' '}
                    · Version: <code>{pinState.pinVersion}</code>
                  </span>
                )}
              </div>
              {pinState.lockReason && (
                <div>
                  <strong>Lock reason:</strong> {pinState.lockReason}
                </div>
              )}
              {pinState.lastChangedAt && (
                <div>
                  <strong>Last updated:</strong> {lagosDateTime(pinState.lastChangedAt)}
                </div>
              )}

              {pinState.status === 'LOCKED' && onUnlockPin && (
                <form
                  onSubmit={handleUnlock}
                  className="mn-agent-workspace__controls agent-governance__form"
                >
                  <label className="mn-agent-workspace__field">
                    Support verification &amp; unlock audit reason
                    <input
                      aria-label="PIN unlock audit reason"
                      placeholder="e.g. Verified Agent KYC & outlet manager callback on SUP-..."
                      value={reason}
                      onChange={(e) => {
                        setReason(e.target.value);
                        setError('');
                        setValidationError('');
                      }}
                      className="mn-agent-workspace__input"
                      disabled={unlockBusy || loading}
                    />
                  </label>
                  <button
                    type="submit"
                    className="mn-agent-workspace__button mn-agent-workspace__button--primary"
                    disabled={unlockBusy || loading || !reason.trim()}
                  >
                    {unlockBusy ? 'Unlocking…' : 'Clear PIN Lockout'}
                  </button>
                </form>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
};
