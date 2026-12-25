import { plainWords } from '../utils/plain-words';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import { ApiClient, ApiError } from '../services/api-client';

/**
 * The supported recovery path for a `CONFIGURATION_REVIEW` hold.
 *
 * That restriction is written by the KYC tier transition when the customer's approved class has no
 * effective fee or limit rule. It used to be cleared only by re-running the same evaluation from the
 * background tier worker, so an operator who fixed the commercial configuration had no way to
 * release the block, and Customer 360 said so in as many words.
 *
 * This card is that way. It reads the server's own evaluation (`GET .../configuration-recovery`) and
 * only offers the write when the server says the configuration is complete. It never claims a
 * configuration is fixed on its own evidence, never offers to clear another restriction, and never
 * offers a write at all to an operator who does not hold `customer.manage_classes`.
 */

export interface ConfigurationRecoveryIssue {
  code: string;
  detail: string;
}

export interface ConfigurationRecoveryStatus {
  customerId: string;
  configurationComplete: boolean;
  issues: ConfigurationRecoveryIssue[];
  restrictionActive: boolean;
  otherActiveRestrictions: string[];
  evaluatedAt: string;
}

interface RecoveryResult extends ConfigurationRecoveryStatus {
  cleared: boolean;
  outcome: 'CLEARED' | 'NOTHING_TO_CLEAR';
}

/**
 * Accepts only a payload with the fields the card reads, and copies them into fresh arrays.
 *
 * The card makes an operator-facing claim about which restriction is in force, so a malformed or
 * partially-shaped response must read as "status unavailable" rather than as an empty issue list
 * (which would mean "configuration complete") or as a missing restriction.
 */
function readStatus(payload: unknown): ConfigurationRecoveryStatus {
  const value = payload as Partial<ConfigurationRecoveryStatus> | null | undefined;
  if (
    !value ||
    typeof value.configurationComplete !== 'boolean' ||
    typeof value.restrictionActive !== 'boolean' ||
    !Array.isArray(value.issues) ||
    !Array.isArray(value.otherActiveRestrictions)
  ) {
    throw new Error('This could not be read');
  }
  return {
    customerId: String(value.customerId ?? ''),
    configurationComplete: value.configurationComplete,
    issues: value.issues.map((issue) => ({
      code: String(issue?.code ?? ''),
      detail: String(issue?.detail ?? ''),
    })),
    restrictionActive: value.restrictionActive,
    otherActiveRestrictions: value.otherActiveRestrictions.map((type) => String(type)),
    evaluatedAt: String(value.evaluatedAt ?? ''),
  };
}

/** Staff-facing names for restriction types. Never invents one the server did not send. */
const RESTRICTION_LABELS: Record<string, string> = {
  FROZEN: 'frozen',
  BLACKLISTED: 'blacklisted',
  LIMITED: 'limited',
  MANUAL_REVIEW: 'manual review',
};

function restrictionLabel(type: string): string {
  return RESTRICTION_LABELS[type] ?? type.toLowerCase().replace(/_/g, ' ');
}

/**
 * Joins labels the way a sentence would: "A", "A and B", "A, B and C". Listing three unmet
 * requirements as "A and B and C" reads like a defect in the screen itself.
 */
function listPhrase(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export const CustomerConfigurationRecoveryPanel: React.FC<{
  customerId: string;
  /** The operator holds `customer.manage_classes` and is not a read-only principal. */
  canRecover: boolean;
  /**
   * The live transaction gate's answer for this customer, as the review panel already read it.
   * Only ever displayed; it never turns into a claim the card made up. `null` means the page does
   * not know yet, and the card then says nothing about admission at all.
   */
  transactionAccess?: {
    outcome: 'ALLOWED' | 'BLOCKED' | 'UNDETERMINED';
    reason: string | null;
  } | null;
  /**
   * The readiness requirements the review panel still reports as not met, by their own labels.
   * Listed, never interpreted: the card says which ones remain and that it cannot change them.
   */
  outstandingRequirements?: string[];
  /** Called after the server confirmed a clear, so the cards above re-read the same customer. */
  onRecovered?: () => void;
}> = ({
  customerId,
  canRecover,
  transactionAccess = null,
  outstandingRequirements = [],
  onRecovered,
}) => {
  const [status, setStatus] = useState<ConfigurationRecoveryStatus | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'saving' | 'error'>('loading');
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState<string | null>(null);
  const generation = useRef(0);

  const load = useCallback(
    async (request: number) => {
      const next = readStatus(
        await ApiClient.get<unknown>(
          `/customers/${encodeURIComponent(customerId)}/configuration-recovery`,
        ),
      );
      if (request !== generation.current) return;
      setStatus(next);
      setState('ready');
    },
    [customerId],
  );

  useEffect(() => {
    const request = ++generation.current;
    setState('loading');
    setError('');
    setOutcome(null);
    setReason('');
    load(request).catch(() => {
      if (request === generation.current) {
        setError('This could not be loaded for this customer.');
        setState('error');
      }
    });
    return () => {
      generation.current += 1;
    };
  }, [load]);

  const reload = () => {
    setState('loading');
    setError('');
    const request = generation.current;
    load(request).catch(() => {
      if (request === generation.current) {
        setError('This could not be loaded for this customer.');
        setState('error');
      }
    });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canRecover || state !== 'ready' || !status?.configurationComplete) return;
    const request = generation.current;
    setState('saving');
    setError('');
    setOutcome(null);
    try {
      const result = await ApiClient.post<unknown>(
        `/customers/${encodeURIComponent(customerId)}/configuration-recovery/recheck`,
        { reason: reason.trim() },
      );
      if (request !== generation.current) return;
      setStatus(readStatus(result));
      setReason('');
      const outcomeCode = (result as { outcome?: unknown }).outcome;
      setOutcome(
        outcomeCode === 'CLEARED'
          ? 'Everything is set. The block has been removed.'
          : 'Everything is set, and there was no block to remove.',
      );
      setState('ready');
      onRecovered?.();
    } catch (failure) {
      if (request !== generation.current) return;
      setState('ready');
      if (failure instanceof ApiError && failure.status === 409) {
        // The configuration was still incomplete when the server looked. Re-read first so the
        // missing fee/limit list is the server's own current answer, then say what happened:
        // `reload` clears the error slot, so the message is set after it, not before.
        reload();
        setError('Something is still missing, so the block stays.');
        return;
      }
      if (failure instanceof ApiError && failure.status === 403) {
        setError(
          'Your role cannot remove this block. Ask someone whose role can change customer classes.',
        );
        return;
      }
      setError('The recheck could not be confirmed. Reload the status before retrying.');
    }
  };

  if (state === 'loading') {
    return (
      <article className="cm-card cm-card-wide" data-testid="c360-config-recovery" aria-busy="true">
        <div className="cm-card-heading">
          <div>
            <p className="cm-eyebrow">FEES AND LIMITS</p>
            <h2>Fix fees and limits</h2>
          </div>
        </div>
        <p className="cm-muted">Loading…</p>
      </article>
    );
  }

  if (state === 'error' || !status) {
    return (
      <article className="cm-card cm-card-wide" data-testid="c360-config-recovery">
        <div className="cm-card-heading">
          <div>
            <p className="cm-eyebrow">FEES AND LIMITS</p>
            <h2>Fix fees and limits</h2>
          </div>
        </div>
        {/* A failed *read* is announced politely, not as an alert: the card states its own
            limitation and offers a reload. `alert` is reserved for a write the operator just
            attempted, so a background read failure cannot speak over the outcome of their action. */}
        <p data-testid="c360-config-recovery-error">
          {error || 'This could not be loaded for this customer.'}
        </p>
        <button type="button" onClick={reload}>
          Reload status
        </button>
      </article>
    );
  }

  const others = status.otherActiveRestrictions;

  // Nothing blocks this customer, so there is nothing here to fix.
  if (!status.restrictionActive && transactionAccess?.outcome !== 'BLOCKED') return null;

  return (
    <article className="cm-card cm-card-wide" data-testid="c360-config-recovery">
      <div className="cm-card-heading">
        <div>
          <p className="cm-eyebrow">FEES AND LIMITS</p>
          <h2>Fix fees and limits</h2>
        </div>
        <span className="cm-chip" data-testid="c360-config-recovery-state">
          {status.restrictionActive ? 'Restriction in force' : 'Nothing is blocking them here'}
        </span>
      </div>

      {!status.restrictionActive && (
        <p className="cm-muted" data-testid="c360-config-recovery-absent">
          This customer is not blocked because of fees or limits.
        </p>
      )}

      {/*
        After the hold is gone the operator is standing on a screen that still says "Transactions
        blocked", which reads like the recheck failed. It may well not have: the gate re-checks
        several things and this card only ever cleared one restriction. So the card says which
        question it answered and, when the gate still refuses, quotes the gate's own reason instead
        of implying a cause. The supported next action depends on where that reason lives:
        a restriction this card cannot clear, or a requirement named in the review below.
      */}
      {!status.restrictionActive &&
        transactionAccess?.outcome === 'BLOCKED' &&
        others.length === 0 && (
          <p className="cm-muted" data-testid="c360-config-recovery-still-blocked">
            The fees and limits block is gone, but they still cannot send money.{' '}
            {transactionAccess.reason
              ? `The live eligibility check still refuses this customer: “${transactionAccess.reason}”.`
              : 'The live eligibility check still refuses this customer.'}{' '}
            Nothing else is recorded as a block.
            {outstandingRequirements.length > 0 ? (
              <>
                {' '}
                Activation readiness below still reports {listPhrase(outstandingRequirements)} as
                not met. This page has no control for those, and clearing a fee or limit will not
                make them pass.
              </>
            ) : (
              <>
                {' '}
                No readiness requirement is outstanding either, so the remaining cause is not shown
                on this page — send this customer to support rather than retrying the recheck.
              </>
            )}
          </p>
        )}

      {!status.restrictionActive &&
        transactionAccess?.outcome === 'BLOCKED' &&
        others.length > 0 && (
          <p className="cm-muted" data-testid="c360-config-recovery-still-blocked">
            The fees and limits block is gone, but they still cannot send money. A{' '}
            {others.map(restrictionLabel).join(' and ')} restriction is also in force and is not
            cleared here — it belongs to the team that owns it, and this card never touches it.
          </p>
        )}

      {!status.restrictionActive && transactionAccess?.outcome === 'ALLOWED' && (
        <p className="cm-muted" data-testid="c360-config-recovery-admits">
          The live eligibility check now passes for this customer.
        </p>
      )}

      {status.restrictionActive && status.configurationComplete && (
        <p data-testid="c360-config-recovery-complete">
          Every service this customer can use has a fee and all five limits. Press Check again to
          remove the block.
        </p>
      )}

      {!status.configurationComplete && (
        <>
          <p className="cm-muted" data-testid="c360-config-recovery-incomplete">
            Some fees or limits are missing for this customer
            {status.restrictionActive
              ? ', and that is why they are blocked. They cannot send money until everything below is set.'
              : '.'}
          </p>
          <ul data-testid="c360-config-recovery-issues">
            {status.issues.map((issue) => (
              <li key={issue.code} data-testid={`c360-config-issue-${issue.code}`}>
                {issue.code === 'class' ? 'No class is chosen for this customer.' : issue.detail}
              </li>
            ))}
          </ul>
        </>
      )}

      {others.length > 0 && (
        <p className="cm-muted" data-testid="c360-config-recovery-other-restrictions">
          {others.map(restrictionLabel).join(' and ')} {others.length === 1 ? 'is' : 'are'} is also
          blocking this customer. Check again removes only the fees and limits block, so{' '}
          {others.length === 1 ? 'that one keeps' : 'those keep'} blocking transactions until the
          team that owns {others.length === 1 ? 'it' : 'them'} lifts{' '}
          {others.length === 1 ? 'it' : 'them'}.
        </p>
      )}

      {status.restrictionActive &&
        (canRecover ? (
          status.configurationComplete ? (
            <form onSubmit={submit}>
              <label>
                Reason for the recheck{' '}
                <input
                  value={reason}
                  maxLength={500}
                  onChange={(event) => setReason(event.target.value)}
                  disabled={state === 'saving'}
                  data-testid="c360-config-recovery-reason"
                />
              </label>
              <button
                type="submit"
                disabled={state === 'saving' || reason.trim().length === 0}
                data-testid="c360-config-recovery-recheck"
              >
                {state === 'saving' ? 'Rechecking…' : 'Run recheck and clear the restriction'}
              </button>
            </form>
          ) : (
            <p className="cm-muted" data-testid="c360-config-recovery-blocked-action">
              What to do: set the missing fee or limit above, then press <em>Reload status</em>. It
              will not remove the block until everything is set.
            </p>
          )
        ) : (
          <p className="cm-muted" data-testid="c360-config-recovery-unauthorized">
            Your role cannot do this. Once the fees and limits above are set, ask someone whose role
            can change customer classes to press Check again.
          </p>
        ))}

      {outcome && (
        <p role="status" data-testid="c360-config-recovery-outcome">
          {plainWords(outcome)}
        </p>
      )}
      {error && (
        <p role="alert" data-testid="c360-config-recovery-error">
          {error}
        </p>
      )}

      <button type="button" onClick={reload} disabled={state === 'saving'}>
        Reload status
      </button>
      <details className="cm-muted" data-testid="c360-config-recovery-details">
        <summary>Technical details for support</summary>
        <p>Everything set: {status.configurationComplete ? 'yes' : 'no'}</p>
        <p>Missing items: {status.issues.map((issue) => issue.code).join(', ') || 'none'}</p>
        <p>Blocked: {status.restrictionActive ? 'yes' : 'no'}</p>
        <p>Other active restrictions: {status.otherActiveRestrictions.join(', ') || 'none'}</p>
        <p>Checked at: {status.evaluatedAt}</p>
      </details>
    </article>
  );
};
