import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClient } from '../services/api-client';

interface ClassOption {
  code: string;
  name: string;
  status: string;
  enabled: boolean;
  configurationStatus: string;
}
interface Assignment {
  classCode: string;
  assignmentVersion: number;
  isActive: boolean;
  reason: string | null;
  createdAt: string;
}
interface Effective {
  classCode: string;
  className: string;
  version: number;
  /** Assignment source as the server reports it (SWITCH, TIER_DEFAULT, REGISTRATION_DEFAULT, …). */
  source?: string | null;
  /** Which resolution step produced the class: a live assignment row, or the tier default. */
  resolution?: 'ASSIGNMENT' | 'TIER_DEFAULT' | null;
  /** A person chose this class, as opposed to a machine-written default. */
  explicitStaffAssignment?: boolean | null;
}

/** Staff-facing name for an assignment source. Never invents provenance the server did not send. */
const SOURCE_LABELS: Record<string, string> = {
  TIER_DEFAULT: 'tier default',
  REGISTRATION_DEFAULT: 'registration default',
  MANUAL: 'staff assignment',
  SWITCH: 'staff switch',
  BACKFILL: 'backfill',
};

/**
 * Accepts the effective-class projection only when it is the shape this build understands.
 *
 * Without this the panel trusted whatever came back: a partially-deployed backend, a proxy error
 * envelope, or any unexpected payload rendered the literal text "Currently: undefined (undefined)"
 * to an operator. That is worse than saying the class is unavailable, because it looks like a real
 * class with a real name. The rest of this codebase already holds this line — the review panel
 * renders "unavailable" rather than a half-empty table — and this component was the exception.
 */
function isEffectiveClass(value: unknown): value is Effective {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.classCode === 'string' &&
    candidate.classCode.trim() !== '' &&
    typeof candidate.className === 'string' &&
    candidate.className.trim() !== '' &&
    typeof candidate.version === 'number'
  );
}

function sourceLabel(effective: Effective): string | null {
  if (effective.resolution === 'TIER_DEFAULT') return SOURCE_LABELS.TIER_DEFAULT;
  const source = (effective.source ?? '').toUpperCase();
  return SOURCE_LABELS[source] ?? (source ? source.toLowerCase().replace(/_/g, ' ') : null);
}

/**
 * `true` when the class in force was produced by the tier default rather than a human decision,
 * `false` when it was chosen by staff, `null` when the server did not say.
 */
function fromTierDefault(effective: Effective): boolean {
  if (effective.resolution) return effective.resolution === 'TIER_DEFAULT';
  return (effective.source ?? '').toUpperCase() === 'TIER_DEFAULT';
}

/**
 * The operator's actual question after reading the headline: does this record need me to do
 * anything? Answered as its own sentence, because "Standard (tier default)" alone does not tell a
 * new operator whether the absence of a staff assignment is a gap or intended behaviour.
 */
/**
 * Whether staff need to act **on class assignment** — never a statement about the customer's
 * eligibility, activation or financial limits. Each branch names that scope, because a bare
 * "No action needed" reads as "nothing is left to do for this customer" when it only ever meant
 * "this customer's class is settled".
 */
function actionNote(effective: Effective | null): string {
  if (!effective) {
    return 'Action needed for class assignment: assign a class before this customer can transact under a configured class.';
  }
  if (fromTierDefault(effective)) {
    return 'No action needed for class assignment: the tier default applies automatically, and it is what activation will commit. Reassign the class only if this customer needs a different one.';
  }
  return 'No action needed for class assignment: this class was chosen deliberately and is in force.';
}

/**
 * One sentence stating who put this class in force. It never claims a staff decision the server
 * did not report, and it never describes the customer's class as missing when it is not.
 */
function provenanceNote(effective: Effective): string {
  const source = (effective.source ?? '').toUpperCase();
  if (fromTierDefault(effective)) {
    return 'Applied automatically from the approved tier default. Staff have made no explicit assignment for this customer.';
  }
  if (effective.explicitStaffAssignment === false || source === 'REGISTRATION_DEFAULT') {
    return 'Applied by the system when the customer was registered. Staff have made no explicit assignment for this customer.';
  }
  return 'Assigned to this customer by staff.';
}

export const CustomerClassAssignmentPanel: React.FC<{
  customerId: string;
  canManage: boolean;
  /**
   * Called after the server has accepted a new assignment. The registration review resolves the
   * class through the activation-readiness projection, so a switch made here would otherwise leave
   * that panel stating the previous class — the same card-versus-review contradiction, reintroduced
   * by the very action this card performs.
   */
  onClassChanged?: () => void;
}> = ({ customerId, canManage, onClassChanged }) => {
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [effective, setEffective] = useState<Effective | null>(null);
  const [history, setHistory] = useState<Assignment[]>([]);
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [state, setState] = useState<'loading' | 'ready' | 'saving' | 'error'>('loading');
  const [error, setError] = useState('');
  const generation = useRef(0);
  const load = useCallback(
    async (request: number) => {
      const base = `/internal/customers/${encodeURIComponent(customerId)}/class`;
      const [c, e, h] = await Promise.all([
        ApiClient.get<ClassOption[]>('/internal/customer-classes'),
        ApiClient.get<Effective | null>(base),
        ApiClient.get<Assignment[]>(`${base}/history`),
      ]);
      if (request !== generation.current) return;
      setClasses(Array.isArray(c) ? c : []);
      // A response that is not a class projection becomes `null`, which the panel already renders
      // as "Unresolved class — no class is in force". `null` over a guessed object, always.
      setEffective(isEffectiveClass(e) ? e : null);
      setHistory(Array.isArray(h) ? h : []);
      setState('ready');
    },
    [customerId],
  );
  useEffect(() => {
    const request = ++generation.current;
    setState('loading');
    setTarget('');
    setReason('');
    setError('');
    load(request).catch(() => {
      if (request === generation.current) {
        setError('Class information is unavailable.');
        setState('error');
      }
    });
    return () => {
      generation.current += 1;
    };
  }, [load, canManage]);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManage || state !== 'ready' || !target || reason.trim().length < 3) return;
    const request = generation.current;
    setState('saving');
    setError('');
    try {
      const current = history.find((item) => item.isActive);
      await ApiClient.post(`/internal/customers/${encodeURIComponent(customerId)}/class`, {
        classCode: target,
        reason: reason.trim(),
        ...(current ? { expectedVersion: current.assignmentVersion } : {}),
      });
      if (request !== generation.current) return;
      setReason('');
      setTarget('');
      await load(request);
      // Never reload the workspace for a save that belongs to a customer no longer displayed.
      if (request === generation.current) onClassChanged?.();
    } catch {
      if (request !== generation.current) return;
      setError('Update could not be confirmed. Reload class information before retrying.');
      setState('error');
    }
  };
  return (
    <article className="cm-card cm-card-wide" aria-label="Customer class">
      <h2>Class of service</h2>
      <p className="cm-muted">Customer class is independent of KYC tier.</p>
      {state === 'loading' ? (
        <p>Loading class…</p>
      ) : state === 'error' ? (
        <>
          <p role="alert">{error}</p>
          <button
            type="button"
            onClick={() => {
              setState('loading');
              const request = generation.current;
              load(request).catch(() => {
                if (request === generation.current) {
                  setState('error');
                  setError('Class information is unavailable.');
                }
              });
            }}
          >
            Reload
          </button>
        </>
      ) : (
        <>
          {/*
            The headline describes the customer's EFFECTIVE class, with its provenance, so it can
            never contradict the registration review further down the same screen. "Unresolved
            class" is reserved for the genuine case where nothing resolves at all.
          */}
          <p>
            {effective
              ? `Currently: ${effective.className} (${effective.classCode})` +
                (sourceLabel(effective) ? ` — ${sourceLabel(effective)}` : '')
              : 'Unresolved class — no class is in force for this customer'}
          </p>
          {effective && <p className="cm-muted">{provenanceNote(effective)}</p>}
          <p className="cm-muted">{actionNote(effective)}</p>
          {canManage && (
            <form onSubmit={submit}>
              <label>
                Target class{' '}
                <select
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  disabled={state === 'saving'}
                >
                  {/* The control's own placeholder: it says nothing is selected for
                      REASSIGNMENT, which is a different question from the customer's class. */}
                  <option value="">No class selected for reassignment</option>
                  {classes
                    .filter(
                      (c) =>
                        c.enabled &&
                        c.status === 'ACTIVE' &&
                        c.configurationStatus === 'CONFIGURED',
                    )
                    .map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Reason{' '}
                <input
                  value={reason}
                  maxLength={500}
                  onChange={(e) => setReason(e.target.value)}
                  disabled={state === 'saving'}
                />
              </label>
              {/* C16 — review the proposed assignment before it is sent: current class,
                  requested class and the effect are kept together, and no policy value is
                  invented to make the form look complete. */}
              <div className="cm-assignment-review" role="group" aria-label="Proposed assignment">
                <p className="cm-eyebrow">PROPOSED ASSIGNMENT</p>
                <dl className="cm-detail-grid">
                  <div>
                    <dt>Current class</dt>
                    <dd>
                      {effective ? `${effective.className} (${effective.classCode})` : 'Not assigned'}
                    </dd>
                  </div>
                  <div>
                    <dt>Requested class</dt>
                    <dd>
                      {target
                        ? (() => {
                            const choice = classes.find((c) => c.code === target);
                            return choice ? `${choice.name} (${choice.code})` : target;
                          })()
                        : 'No class selected'}
                    </dd>
                  </div>
                  <div>
                    <dt>Pricing effect</dt>
                    <dd>Use applicable configured rules</dd>
                  </div>
                  <div>
                    <dt>Limit effect</dt>
                    <dd>Not configured · requires review</dd>
                  </div>
                </dl>
                <p className="cm-policy-note cm-policy-note-warning" role="note">
                  <strong>No default limits or fees.</strong> Do not supply a policy value to make
                  the form look complete — class membership does not override KYC, institution
                  scope, account state or service availability.
                </p>
              </div>
              <button
                type="submit"
                disabled={state === 'saving' || !target || reason.trim().length < 3}
              >
                {state === 'saving' ? 'Updating…' : 'Assign class'}
              </button>
            </form>
          )}
          <details>
            <summary>Assignment history</summary>
            {history.length ? (
              <ul>
                {history.map((item, i) => (
                  <li key={`${item.createdAt}-${i}`}>
                    {item.classCode} — {item.isActive ? 'Current' : 'Closed'} —{' '}
                    {item.reason || 'No reason recorded'}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No assignments recorded.</p>
            )}
          </details>
        </>
      )}
    </article>
  );
};
