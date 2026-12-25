import React, { useEffect, useRef, useState } from 'react';
import type { AgentClassImpact, AgentClassReadiness } from '../services/agent-class-lifecycle-api';
import { describeCapabilityReason } from '../services/agent-class-lifecycle-api';
import './agent-workspaces.css';
import './agent-governance.css';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
  ResultReceipt,
  ValidationState,
} from '../design-system/workflow-states';
import { lagosDateTime } from '../utils/display-time';

export interface AgentClassOption {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
}

export interface AgentClassAssignmentPanelProps {
  agentId: string;
  currentClassId: string | null;
  availableClasses: AgentClassOption[];
  canManageClasses: boolean;
  onReclassify?: (agentId: string, targetClassId: string, reason: string) => Promise<void>;
  /**
   * V1-AGENT-CLASS-LIFECYCLE-01 — read-only readiness projection for the CURRENT class.
   * Supplied by the screen; absent means "not loaded", never "nothing is denied".
   */
  readiness?: AgentClassReadiness | null;
  /**
   * Read-only impact preview for the SELECTED target class. Supplied by the screen so this
   * component stays presentational and every judgement comes from the backend capability gate.
   */
  impactPreview?: AgentClassImpact | null;
  impactPreviewError?: string;
  impactPreviewLoading?: boolean;
  /** Agent version for the optimistic lock; the screen owns the record it last read. */
  agentVersion?: number;
  /**
   * Fired when the operator picks a different target class, so the SCREEN can request the read-only
   * impact preview. Kept as a callback (rather than fetching here) so this component never issues a
   * request the screen has not accounted for, and so the no-callback "Policy blocked" path used by
   * the governance tests stays a pure presentational surface.
   */
  onPreviewTargetClass?: (targetClassId: string) => void;
}

function isClassOption(value: unknown): value is AgentClassOption {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === 'string' &&
    row.id.trim() !== '' &&
    typeof row.code === 'string' &&
    row.code.trim() !== '' &&
    typeof row.name === 'string' &&
    row.name.trim() !== '' &&
    typeof row.isActive === 'boolean'
  );
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export const AgentClassAssignmentPanel: React.FC<AgentClassAssignmentPanelProps> = ({
  agentId,
  currentClassId,
  availableClasses,
  canManageClasses,
  onReclassify,
  readiness,
  impactPreview,
  impactPreviewError,
  impactPreviewLoading,
  agentVersion,
  onPreviewTargetClass,
}) => {
  const [targetClassId, setTargetClassId] = useState(currentClassId ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [validation, setValidation] = useState<string[]>([]);
  const [receipt, setReceipt] = useState<{
    agentId: string;
    targetClassId: string;
    targetClassName: string;
    targetClassCode: string;
    reason: string;
  } | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const generation = useRef(0);
  const context = useRef({ agentId, canManageClasses });
  context.current = { agentId, canManageClasses };
  const previousContext = useRef({ agentId, canManageClasses });

  useEffect(() => {
    const contextChanged =
      previousContext.current.agentId !== agentId ||
      previousContext.current.canManageClasses !== canManageClasses;
    previousContext.current = { agentId, canManageClasses };
    setTargetClassId(currentClassId ?? '');
    setAcknowledged(false);
    setBusy(false);
    if (contextChanged) {
      // A receipt belongs to one Agent and one permission context; never carry it across either.
      setReason('');
      setError('');
      setValidation([]);
      setReceipt(null);
    }
  }, [agentId, currentClassId, canManageClasses]);

  const classesValid =
    Array.isArray(availableClasses) &&
    availableClasses.every(isClassOption) &&
    new Set(availableClasses.map((cls) => cls.id)).size === availableClasses.length;
  const currentClass = classesValid
    ? (availableClasses.find((cls) => cls.id === currentClassId) ?? null)
    : null;
  const activeChoices = classesValid ? availableClasses.filter((cls) => cls.isActive) : [];
  const isSameClass = Boolean(targetClassId) && targetClassId === currentClassId;
  const readinessValid =
    !readiness ||
    (readiness.agentId === agentId &&
      (readiness.currentClassId === currentClassId ||
        readiness.currentClass?.id === currentClassId) &&
      isStringList(readiness.allowedServices) &&
      Array.isArray(readiness.deniedServices) &&
      readiness.deniedServices.every(
        (denial) =>
          denial && typeof denial.service === 'string' && typeof denial.reason === 'string',
      ) &&
      typeof readiness.canOperate === 'boolean' &&
      (!readiness.canOperate || readiness.deniedServices.length === 0) &&
      new Set(readiness.allowedServices).size === readiness.allowedServices.length &&
      new Set(readiness.deniedServices.map((denial) => denial.service)).size ===
        readiness.deniedServices.length &&
      !readiness.allowedServices.some((service) =>
        readiness.deniedServices.some((denial) => denial.service === service),
      ) &&
      (readiness.blockedBy === undefined ||
        readiness.blockedBy === null ||
        typeof readiness.blockedBy === 'string') &&
      (readiness.currentClass === undefined ||
        readiness.currentClass === null ||
        (typeof readiness.currentClass.name === 'string' &&
          readiness.currentClass.name.trim() !== '')) &&
      (readiness.missingConfiguration === undefined ||
        (Array.isArray(readiness.missingConfiguration) &&
          readiness.missingConfiguration.every(
            (gap) =>
              gap &&
              typeof gap.code === 'string' &&
              gap.code.trim() !== '' &&
              typeof gap.surface === 'string' &&
              gap.surface.trim() !== '' &&
              typeof gap.detail === 'string' &&
              gap.detail.trim() !== '',
          ) &&
          new Set(readiness.missingConfiguration.map((gap) => gap.code)).size ===
            readiness.missingConfiguration.length)) &&
      typeof readiness.evaluatedAt === 'string' &&
      Number.isFinite(Date.parse(readiness.evaluatedAt)));
  const previewApplicable = Boolean(targetClassId) && !isSameClass;
  const previewValid =
    !previewApplicable ||
    !impactPreview ||
    (impactPreview.agentId === agentId &&
      impactPreview.targetClass?.id === targetClassId &&
      typeof impactPreview.targetClass?.code === 'string' &&
      Array.isArray(impactPreview.gains) &&
      impactPreview.gains.every((gain) => gain && typeof gain.service === 'string') &&
      Array.isArray(impactPreview.losses) &&
      impactPreview.losses.every((loss) => loss && typeof loss.service === 'string') &&
      isStringList(impactPreview.blockingReasons) &&
      isStringList(impactPreview.warnings) &&
      typeof impactPreview.canSwitch === 'boolean' &&
      impactPreview.readonly === true &&
      isStringList(impactPreview.writesPerformed) &&
      impactPreview.writesPerformed.length === 0 &&
      isStringList(impactPreview.financialMutations) &&
      impactPreview.financialMutations.length === 0);
  const matchedPreview = previewApplicable && previewValid ? impactPreview : null;
  const withdrawalCount = matchedPreview?.losses.length ?? 0;
  // A switch that withdraws services is the one case where "are you sure?" is not ceremony.
  const needsAcknowledgement = withdrawalCount > 0;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManageClasses || !onReclassify || busy) return;
    const issues: string[] = [];
    if (!classesValid) issues.push('Agent class catalogue could not be verified.');
    if (!targetClassId || targetClassId === currentClassId)
      issues.push('Select a different active Agent class before submitting.');
    else if (!activeChoices.some((cls) => cls.id === targetClassId))
      issues.push('Select a different active Agent class before submitting.');
    if (!reason.trim()) issues.push('Audit reason is required before reclassifying an Agent.');
    if (impactPreviewLoading)
      issues.push('Wait for the impact preview for the selected class before submitting.');
    else if (impactPreviewError || !previewValid)
      issues.push('The impact preview for the selected class could not be verified.');
    else if (matchedPreview && !matchedPreview.canSwitch)
      issues.push('The selected class switch is blocked by the impact preview.');
    if (needsAcknowledgement && !acknowledged)
      issues.push('Acknowledge the withdrawn services before submitting.');
    if (issues.length > 0) {
      setValidation(issues);
      return;
    }
    setValidation([]);
    const request = ++generation.current;
    const valid = () =>
      request === generation.current &&
      context.current.agentId === agentId &&
      context.current.canManageClasses;
    setBusy(true);
    setError('');
    setReceipt(null);
    try {
      const targetClass = activeChoices.find((cls) => cls.id === targetClassId);
      await onReclassify(agentId, targetClassId, reason.trim());
      if (!valid()) return;
      setReceipt({
        agentId,
        targetClassId,
        targetClassName: targetClass?.name ?? 'Selected class',
        targetClassCode: targetClass?.code ?? targetClassId,
        reason: reason.trim(),
      });
      setReason('');
      setAcknowledged(false);
    } catch (err) {
      if (valid()) setError(err instanceof Error ? err.message : 'Unable to update Agent class.');
    } finally {
      if (valid()) setBusy(false);
    }
  };

  return (
    <section
      aria-label="Agent class governance assignment"
      className="mn-agent-workspace agent-governance"
    >
      <div className="agent-governance__header">
        <div>
          <p className="agent-governance__eyebrow">AGENT GOVERNANCE</p>
          <h4 className="mn-agent-workspace__title">Class Governance &amp; Reclassification</h4>
          <p className="mn-agent-workspace__description">
            Review the Agent’s assigned class, what that class currently permits, and the exact
            effect of moving the Agent to another class.
          </p>
        </div>
      </div>
      <div className="agent-governance__fact">
        <span>Current assigned class</span>
        <strong>
          {/* Class name only; the technical code is in the record's Diagnostics disclosure. */}
          {currentClass
            ? currentClass.name
            : readinessValid && readiness?.currentClass
              ? readiness.currentClass.name
              : currentClassId
                ? 'Class name unavailable'
                : 'Unassigned'}
        </strong>
      </div>

      {/* Readiness — what the LIVE gate says right now, service by service. */}
      {readiness && !readinessValid ? (
        <ErrorState description="Agent class readiness could not be verified for this Agent and current class. Nothing is assumed to be permitted." />
      ) : readiness ? (
        <div className="agent-governance__fact" data-testid="agent-class-readiness">
          <span>Operating readiness</span>
          <div>
            {readiness.canOperate ? (
              <strong>All {readiness.allowedServices.length} Agent services are permitted.</strong>
            ) : (
              <strong>
                {readiness.deniedServices.length} service
                {readiness.deniedServices.length === 1 ? '' : 's'} denied
                {readiness.blockedBy ? ` — ${readiness.blockedBy}` : ''}
              </strong>
            )}
            <ul className="agent-governance__list">
              {readiness.allowedServices.map((service) => (
                <li key={`allow-${service}`} data-testid={`agent-class-allowed-${service}`}>
                  <code>{service}</code> — permitted
                </li>
              ))}
              {readiness.deniedServices.map((denial) => (
                <li
                  key={`deny-${denial.service}`}
                  data-testid={`agent-class-denied-${denial.service}`}
                >
                  <code>{denial.service}</code> — {describeCapabilityReason(denial.reason)} (
                  <code>{denial.reason}</code>)
                </li>
              ))}
            </ul>
            <p className="mn-agent-workspace__description">
              Evaluated {lagosDateTime(readiness.evaluatedAt)} against the same gate that authorizes
              live Agent operations. Reading this did not attempt any operation.
            </p>
            {/*
              Configuration the class still needs. Kept separate from the permitted/denied service
              list above: a service can be PERMITTED and still have no limit profile or no fee rule,
              and conflating the two would let an operator read "permitted" as "configured".
            */}
            {readiness.missingConfiguration && readiness.missingConfiguration.length > 0 ? (
              <div data-testid="agent-class-missing-configuration">
                <strong>Configuration this class still needs</strong>
                <ul className="agent-governance__list">
                  {readiness.missingConfiguration.map((gap) => (
                    <li key={gap.code} data-testid={`agent-class-missing-${gap.code}`}>
                      <strong>{gap.surface}</strong> — {gap.detail}
                    </li>
                  ))}
                </ul>
                <p className="mn-agent-workspace__description">
                  Missing configuration does not block a class switch. It does mean some operations
                  would run with undefined limits or charges rather than generous ones.
                </p>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {!onReclassify ? (
        <div>
          <div
            className="agent-governance__boundary"
            role="note"
            data-testid="agent-reclassify-dependency"
          >
            <strong>Policy-Blocked Capability:</strong> Governed reclassification (
            <code>POST /internal/agents/:id/class</code>) is not enabled in this console session.
            While <code>agent.manage_classes</code> governs the class catalogue, an active Agent
            needs that same function to move between classes.
          </div>
          <button
            type="button"
            disabled
            className="mn-agent-workspace__button agent-governance__blocked-action"
          >
            Reclassify Agent (Policy blocked)
          </button>
        </div>
      ) : !canManageClasses ? (
        <DeniedState
          title="Agent class reclassification is not available to this workforce role"
          description="Reclassification requires agent.manage_classes."
          requiredFunction="agent.manage_classes"
        />
      ) : (
        <form
          onSubmit={handleSubmit}
          className="mn-agent-workspace__controls agent-governance__form"
        >
          {!classesValid ? (
            <ErrorState description="Agent class catalogue could not be verified. Reclassification is unavailable until the catalogue is reloaded." />
          ) : activeChoices.length === 0 ? (
            <EmptyState
              title="No active Agent class is available for reclassification."
              description="The class catalogue read succeeded and returned no active class."
            />
          ) : null}
          <label className="mn-agent-workspace__field">
            Target active class
            <select
              aria-label="Target Agent class"
              value={targetClassId}
              onChange={(e) => {
                setTargetClassId(e.target.value);
                setAcknowledged(false);
                setError('');
                setValidation([]);
                onPreviewTargetClass?.(e.target.value);
              }}
              className="mn-agent-workspace__input"
              disabled={busy}
            >
              <option value="">Select active class…</option>
              {activeChoices.map((cls) => (
                <option key={cls.id} value={cls.id}>
                  {cls.name} ({cls.code}){cls.id === currentClassId ? ' — current' : ''}
                </option>
              ))}
            </select>
          </label>

          {/* Impact preview: read-only, server-computed, and explicit about what it did NOT do. */}
          {impactPreviewLoading ? (
            <LoadingState label="Reading the impact of this change…" rows={2} />
          ) : null}
          {impactPreviewError ? <ErrorState description={impactPreviewError} /> : null}
          {previewApplicable && impactPreview && !previewValid ? (
            <ErrorState description="The impact preview did not match this Agent and selected class, so it is not shown and the switch cannot be submitted from it." />
          ) : null}
          {matchedPreview ? (
            <div className="agent-governance__boundary" data-testid="agent-class-impact-preview">
              <strong>Impact preview (read-only):</strong> moving this Agent to{' '}
              <code>{matchedPreview.targetClass.code}</code>
              {matchedPreview.canSwitch ? '' : ' is blocked'}.
              {matchedPreview.blockingReasons.length > 0 ? (
                <ul className="agent-governance__list">
                  {matchedPreview.blockingReasons.map((block) => (
                    <li key={block} data-testid={`agent-class-blocked-${block}`}>
                      {describeCapabilityReason(block)} (<code>{block}</code>)
                    </li>
                  ))}
                </ul>
              ) : null}
              {matchedPreview.gains.length > 0 ? (
                <div>
                  <strong>Would permit:</strong>{' '}
                  {matchedPreview.gains.map((gain) => gain.service).join(', ')}
                </div>
              ) : null}
              {matchedPreview.losses.length > 0 ? (
                <div data-testid="agent-class-impact-losses">
                  <strong>Would WITHDRAW:</strong>{' '}
                  {matchedPreview.losses.map((loss) => loss.service).join(', ')}
                </div>
              ) : null}
              {matchedPreview.gains.length === 0 && matchedPreview.losses.length === 0 ? (
                <div>No service entitlement changes; only the recorded class would differ.</div>
              ) : null}
              {matchedPreview.warnings.map((warning) => (
                <p key={warning} className="mn-agent-workspace__description">
                  {warning}
                </p>
              ))}
              <p className="mn-agent-workspace__description">
                Nothing was written and no financial mutation occurred while producing this preview.
              </p>
            </div>
          ) : null}

          {needsAcknowledgement ? (
            <label className="mn-agent-workspace__field agent-governance__acknowledgement">
              <input
                type="checkbox"
                aria-label="Acknowledge withdrawn services"
                checked={acknowledged}
                onChange={(e) => setAcknowledged(e.target.checked)}
                disabled={busy}
              />{' '}
              I understand {withdrawalCount} service{withdrawalCount === 1 ? '' : 's'} will stop
              being permitted for this Agent immediately.
            </label>
          ) : null}

          <label className="mn-agent-workspace__field">
            Governance reason
            <input
              aria-label="Class change reason"
              placeholder="Reason for tier/class change"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setError('');
                setValidation([]);
              }}
              className="mn-agent-workspace__input"
              disabled={busy}
            />
          </label>
          {validation.length > 0 ? (
            <ValidationState
              issues={validation.map((message) => ({ field: 'Agent class', message }))}
            />
          ) : null}
          <button
            type="submit"
            className="mn-agent-workspace__button mn-agent-workspace__button--primary"
            disabled={busy}
          >
            {busy ? 'Updating…' : 'Reclassify Agent'}
          </button>
          {agentVersion !== undefined ? (
            <p className="mn-agent-workspace__description">
              Submitted against Agent version {agentVersion}; a change made by another operator is
              refused rather than overwritten.
            </p>
          ) : null}
          {error ? <ErrorState description={error} /> : null}
          {receipt && receipt.agentId === agentId ? (
            currentClassId === receipt.targetClassId ? (
              <ResultReceipt
                title="Agent class updated."
                description="Agent class configuration saved and confirmed on the reopened Agent record."
                facts={[
                  {
                    label: 'Saved class',
                    value: `${receipt.targetClassName} (${receipt.targetClassCode})`,
                  },
                  { label: 'Governance reason', value: receipt.reason },
                ]}
              />
            ) : (
              <ResultReceipt
                tone="warning"
                title="Agent class change submitted"
                description="The write returned, but the reopened Agent record has not confirmed this class yet. Do not treat the configuration as saved until the current assigned class matches; reload or reopen the Agent to verify."
                facts={[
                  {
                    label: 'Submitted class',
                    value: `${receipt.targetClassName} (${receipt.targetClassCode})`,
                  },
                  { label: 'Governance reason', value: receipt.reason },
                ]}
              />
            )
          ) : null}
        </form>
      )}
    </section>
  );
};
