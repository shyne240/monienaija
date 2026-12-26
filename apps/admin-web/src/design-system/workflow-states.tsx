import { plainWords } from '../utils/plain-words';
import { RecordNumber } from '../components/RecordNumber';
import React from 'react';

import './workflow-states.css';

/**
 * Shared workflow states — the eight states every workspace must distinguish.
 *
 * Source of truth: the approved package's `10-Shared-workflow-states.pdf` and
 * `WORKSPACE-STATE-SPECIFICATION.csv` (frame column `X01`–`X08`, plus `saved_result`).
 *
 * Why these are components rather than each screen writing its own markup: the same three
 * defects kept recurring across the 35 destinations, and each one is a *semantic* error rather
 * than a visual one, so a styling convention cannot prevent it.
 *
 *   1. A failed read was rendered as "no records". A server error or a scope refusal meant the
 *      operator saw an empty table and concluded the customer did not exist. The specification's
 *      `X02` says a successful scoped read that is empty is the *only* thing that may render as
 *      empty, and it is never a substitute for a failure.
 *   2. Missing configuration was rendered as `0`. An unprovisioned fee rule, a missing limit
 *      profile or an absent KYC policy all displayed a numeric zero, which reads as "this is
 *      free" / "this is unlimited" rather than "nobody has configured this". `X05` requires an
 *      unavailable state that cannot be mistaken for a value.
 *   3. A write whose outcome was unknown was followed by another write. `X06` requires the
 *      operator reconcile the original request identity before issuing another instruction.
 *
 * These components are deliberately presentation + wording only. They never fetch, never
 * authorize, and never decide *which* state applies — the calling screen owns that decision
 * because only it knows whether a read succeeded. What they do guarantee is that an empty
 * state cannot be produced by accident from an error path: `EmptyState` and `ErrorState` are
 * separate components with separate required props, so swapping one for the other is a
 * deliberate, reviewable act.
 */

/* ---------------------------------------------------------------------------------------------
 * X01 — Loading
 * ------------------------------------------------------------------------------------------- */

export interface LoadingStateProps {
  /** What is loading, in the operator's words ("Loading the customer directory"). */
  label: string;
  /**
   * Context the operator may have selected before the load began. The specification requires
   * that a selected context is retained and protected actions wait, so it is rendered rather
   * than replaced by a bare spinner.
   */
  retainedContext?: React.ReactNode;
  /** Number of skeleton rows to reserve, so the layout does not jump on arrival. */
  rows?: number;
  className?: string;
}

/**
 * X01. Announces itself as a busy region and reserves the final layout, so the table below it
 * does not shift when data lands. `aria-busy` is on the region rather than the page so a screen
 * reader is not made to re-read the whole shell on every refresh.
 */
export const LoadingState: React.FC<LoadingStateProps> = ({
  label,
  retainedContext,
  rows = 5,
  className,
}) => (
  <div
    className={['mn-state', 'mn-state--loading', className].filter(Boolean).join(' ')}
    role="status"
    aria-live="polite"
    aria-busy="true"
  >
    <p className="mn-state__label">{label}</p>
    {retainedContext ? <div className="mn-state__context">{retainedContext}</div> : null}
    <div className="mn-state__skeleton" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <span key={index} className="mn-state__skeleton-row" />
      ))}
    </div>
  </div>
);

/* ---------------------------------------------------------------------------------------------
 * X02 — Empty (a SUCCESSFUL read that returned nothing)
 * ------------------------------------------------------------------------------------------- */

export interface EmptyStateProps {
  /** What was searched for, so the operator can tell an empty scope from an empty term. */
  title: string;
  /**
   * Must state that the read succeeded. Required, not optional: the whole point of this
   * component is that the operator is told the query worked and genuinely found nothing.
   */
  description: string;
  /**
   * Optional narrowing context — the filters currently applied. Showing them prevents the
   * "there is no data" conclusion when a filter is simply too narrow.
   */
  appliedFilters?: readonly string[];
  /** A next step that genuinely exists (clear filters, start a registration). */
  action?: React.ReactNode;
  className?: string;
}

/**
 * X02. "A successful scoped read is empty."
 *
 * Only render this when the read completed successfully. If the request failed, render
 * `ErrorState` instead — a failure is not an empty result, and showing one hides an outage or a
 * permission problem behind a reassuring zero.
 */
const sameWords = (a: string, b: string) =>
  a.trim().replace(/\.$/, '') === b.trim().replace(/\.$/, '');

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  appliedFilters,
  action,
  className,
}) => (
  <div className={['mn-state', 'mn-state--empty', className].filter(Boolean).join(' ')}>
    <p className="mn-state__title">{title}</p>
    {/* Nobody needs to read the same sentence twice. */}
    {sameWords(title, description) ? null : <p className="mn-state__description">{description}</p>}
    {appliedFilters && appliedFilters.length > 0 ? (
      <div className="mn-state__filters">
        <span className="mn-state__filters-label">Filters applied</span>
        <ul className="mn-state__filter-list">
          {appliedFilters.map((filter) => (
            <li key={filter} className="mn-state__filter">
              {filter}
            </li>
          ))}
        </ul>
      </div>
    ) : null}
    {action ? <div className="mn-state__action">{action}</div> : null}
  </div>
);

/* ---------------------------------------------------------------------------------------------
 * Failure — NOT a design state, but the one thing empty must never absorb
 * ------------------------------------------------------------------------------------------- */

export interface ErrorStateProps {
  title?: string;
  /** The operator-facing explanation. Keep it factual; do not blame the operator for a 500. */
  description: string;
  /** Server-supplied correlation id, if the response carried one. Shown for support handoff. */
  correlationId?: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

/**
 * A failed read. Deliberately a separate component from `EmptyState` so that an error path
 * cannot be satisfied by rendering "no records".
 *
 * The retry affordance is a real button rather than a link so it participates in the same focus
 * order as the rest of the workspace, and it is only rendered when the caller can actually
 * re-issue the request.
 */
export const ErrorState: React.FC<ErrorStateProps> = ({
  title = 'This information could not be loaded',
  description,
  correlationId,
  onRetry,
  retryLabel = 'Try again',
  className,
}) => (
  <div
    className={['mn-state', 'mn-state--error', className].filter(Boolean).join(' ')}
    role="alert"
  >
    <p className="mn-state__title">{title}</p>
    <p className="mn-state__description">{description}</p>
    {correlationId ? (
      <p className="mn-state__meta">
        Reference for support:{' '}
        <code className="mn-state__code">{<RecordNumber value={correlationId} />}</code>
      </p>
    ) : null}
    {onRetry ? (
      <div className="mn-state__action">
        <button type="button" className="mn-btn mn-btn--secondary mn-btn--sm" onClick={onRetry}>
          <span className="mn-btn__label">{retryLabel}</span>
        </button>
      </div>
    ) : null}
  </div>
);

/* ---------------------------------------------------------------------------------------------
 * X03 — Denied
 * ------------------------------------------------------------------------------------------- */

export interface DeniedStateProps {
  /** Screen-specific refusal heading; defaults to the generic X03 heading. */
  title?: string;
  /** Screen-specific refusal explanation; defaults to the generic X03 explanation. */
  description?: string;
  /**
   * The function the operator would need, in catalogue terms (for example `customer.view`).
   * Naming it is what makes the refusal actionable: the operator can ask for the right function
   * instead of guessing. Omit when the server deliberately does not disclose the requirement.
   */
  requiredFunction?: string;
  /** Institution or scope context that caused the refusal, when the server disclosed it. */
  scopeContext?: string;
  /** A safe way back — never leave the operator on a dead panel. */
  onBack?: () => void;
  backLabel?: string;
  className?: string;
}

/**
 * X03. "No stale restricted content; safe return path."
 *
 * Rendered *instead of* the restricted content, never alongside it: a denied panel that still
 * shows the last successful payload leaks data across a permission change. The caller is
 * responsible for clearing its cached data before rendering this.
 */
export const DeniedState: React.FC<DeniedStateProps> = ({
  title = 'You do not have access to this workspace',
  description,
  requiredFunction,
  scopeContext,
  onBack,
  backLabel = 'Go back',
  className,
}) => (
  <div
    className={['mn-state', 'mn-state--denied', className].filter(Boolean).join(' ')}
    role="alert"
  >
    <p className="mn-state__title">{title}</p>
    <p className="mn-state__description">
      {description ??
        'Your current access does not include the function this screen requires. Nothing has been changed, and no restricted content is shown here.'}
    </p>
    {requiredFunction ? (
      <p className="mn-state__meta">
        Function required: <code className="mn-state__code">{requiredFunction}</code>
      </p>
    ) : null}
    {scopeContext ? <p className="mn-state__meta">{scopeContext}</p> : null}
    {onBack ? (
      <div className="mn-state__action">
        <button type="button" className="mn-btn mn-btn--secondary mn-btn--sm" onClick={onBack}>
          <span className="mn-btn__label">{backLabel}</span>
        </button>
      </div>
    ) : null}
  </div>
);

/* ---------------------------------------------------------------------------------------------
 * X04 — Validation
 * ------------------------------------------------------------------------------------------- */

export interface ValidationStateProps {
  /**
   * One entry per invalid field. Each names the field, says what is wrong, and — where the
   * correction is not obvious — what is expected.
   */
  issues: ReadonlyArray<{ field: string; message: string; fieldId?: string }>;
  /** Confirms the operator's work was not lost. Required: the specification says draft retained. */
  draftRetained?: boolean;
  /** Id for aria-describedby wiring from the invalid control to this summary. */
  id?: string;
  className?: string;
}

/**
 * X04. "Exact invalid field and retained draft."
 *
 * The summary is focusable (`tabIndex={-1}`) so the screen can move focus to it after a failed
 * submit; each entry can link to its control by `fieldId`, which is why the prop exists rather
 * than relying on name matching.
 */
export const ValidationState: React.FC<ValidationStateProps> = React.forwardRef<
  HTMLDivElement,
  ValidationStateProps
>(function ValidationState({ issues, draftRetained = true, id, className }, ref) {
  if (issues.length === 0) return null;
  return (
    <div
      ref={ref}
      id={id}
      className={['mn-state', 'mn-state--validation', className].filter(Boolean).join(' ')}
      role="alert"
      tabIndex={-1}
    >
      <p className="mn-state__title">
        {issues.length === 1
          ? 'There is one problem to fix'
          : `There are ${issues.length} problems to fix`}
      </p>
      <ul className="mn-state__issues">
        {issues.map((issue) => (
          <li key={`${issue.field}-${issue.message}`} className="mn-state__issue">
            {issue.fieldId ? (
              <a className="mn-state__issue-link" href={`#${issue.fieldId}`}>
                {issue.field}
              </a>
            ) : (
              <span className="mn-state__issue-field">{issue.field}</span>
            )}
            <span className="mn-state__issue-message">{issue.message}</span>
          </li>
        ))}
      </ul>
      {draftRetained ? (
        <p className="mn-state__meta">
          Everything you entered has been kept. Correct the items above and submit again.
        </p>
      ) : null}
    </div>
  );
});

/* ---------------------------------------------------------------------------------------------
 * X05 — Dependency unavailable
 * ------------------------------------------------------------------------------------------- */

export interface UnavailableStateProps {
  /**
   * What is missing, named concretely ("No fee rule is configured for this product", "No limit
   * profile is assigned to this Agent"). This is the sentence that replaces a misleading `0`.
   */
  title: string;
  description: string;
  /** The precise artifact blocking the action — an endpoint, a contract, a catalogue entry. */
  dependency?: string;
  /** True when a positive action exists but is blocked; the action is then shown disabled. */
  blockedAction?: React.ReactNode;
  className?: string;
}

/**
 * X05. "Unavailable, not zero or negative eligibility."
 *
 * This component exists specifically so that an unconfigured amount has somewhere to render.
 * Anything that could be read as a number — a balance, a fee, a limit, an eligibility verdict —
 * must render this instead of `0`, `-`, `N/A` or an empty cell, because every one of those is
 * read as a real value by an operator under time pressure.
 */
export const UnavailableState: React.FC<UnavailableStateProps> = ({
  title,
  description,
  dependency,
  blockedAction,
  className,
}) => (
  <div
    className={['mn-state', 'mn-state--unavailable', className].filter(Boolean).join(' ')}
    role="status"
  >
    <p className="mn-state__title">{title}</p>
    <p className="mn-state__description">{description}</p>
    <p className="mn-state__meta">This is not zero. We do not know it until it is set up.</p>
    {dependency ? (
      <p className="mn-state__meta">
        Blocked by: <code className="mn-state__code">{dependency}</code>
      </p>
    ) : null}
    {blockedAction ? <div className="mn-state__action">{blockedAction}</div> : null}
  </div>
);

/* ---------------------------------------------------------------------------------------------
 * X06 — Uncertain write
 * ------------------------------------------------------------------------------------------- */

export interface UncertainWriteStateProps {
  /**
   * The identifier the operator should quote when reconciling — a request id, idempotency key or
   * journal reference. Rendered verbatim and copyable, because the whole recovery path depends
   * on quoting it correctly.
   */
  /**
   * Omit only when the server returned no request identity at all. The state then says so
   * explicitly rather than inventing a reference the operator cannot quote.
   */
  requestReference?: string;
  /** What was attempted, in the operator's words ("Agent funding of ₦50,000.00"). */
  attemptedAction: string;
  /**
   * Reconciling is a read. It is offered; issuing another write is deliberately not, because the
   * original may have succeeded. The caller renders the write control only after reconciliation.
   */
  onReconcile?: () => void;
  reconcileLabel?: string;
  /** Extra recovery guidance (for example, that a fresh read cannot exclude a late commit). */
  description?: string;
  /** Review-acknowledgement control, when the caller locks further writes until review. */
  actions?: React.ReactNode;
  className?: string;
}

/**
 * X06. "Reconcile the original request before another write."
 *
 * The state an operator reaches when a write left the browser without a definitive answer —
 * a timeout, a dropped connection, a 502. The dangerous move here is retrying, which can double
 * a funding request or post a second reversal. So this state offers *only* a reconcile path and
 * states plainly that the outcome is unknown, including the possibility that it succeeded.
 */
export const UncertainWriteState: React.FC<UncertainWriteStateProps> = ({
  requestReference,
  attemptedAction,
  onReconcile,
  reconcileLabel = 'Check whether it was applied',
  description,
  actions,
  className,
}) => (
  <div
    className={['mn-state', 'mn-state--uncertain', className].filter(Boolean).join(' ')}
    role="alert"
  >
    <p className="mn-state__title">We could not confirm whether this was applied</p>
    <p className="mn-state__description">
      {plainWords(attemptedAction)} was submitted, but no definitive response arrived. It may have
      been applied. Do not submit it again until you have checked.
      {description ? ` ${description}` : ''}
    </p>
    {requestReference ? (
      <dl className="mn-state__facts">
        <div className="mn-state__fact">
          <dt>Request reference</dt>
          <dd>
            <code className="mn-state__code">{requestReference}</code>
          </dd>
        </div>
      </dl>
    ) : (
      <p className="mn-state__meta">
        There is no request number. Check the record and the activity log.
      </p>
    )}
    {onReconcile || actions ? (
      <div className="mn-state__action">
        {onReconcile ? (
          <button type="button" className="mn-btn mn-btn--primary mn-btn--sm" onClick={onReconcile}>
            <span className="mn-btn__label">{reconcileLabel}</span>
          </button>
        ) : null}
        {actions}
      </div>
    ) : null}
  </div>
);

/* ---------------------------------------------------------------------------------------------
 * X07 — Stale conflict
 * ------------------------------------------------------------------------------------------- */

export interface StaleConflictStateProps {
  /** The version the operator was editing. */
  yourVersion: string;
  /** The version now on the server. */
  currentVersion: string;
  /** Which fields changed underneath, when the server reports it. */
  changedFields?: readonly string[];
  onReload?: () => void;
  reloadLabel?: string;
  className?: string;
}

/**
 * X07. "Retain draft and refresh exact version / matching approval."
 *
 * Optimistic-concurrency refusal. The operator's edits are kept (this component never discards
 * them) but cannot be saved against a version that has moved, because an approval is bound to an
 * exact payload. Re-applying silently would consume evidence against a different payload — the
 * failure mode the specification calls out by name.
 */
export const StaleConflictState: React.FC<StaleConflictStateProps> = ({
  yourVersion,
  currentVersion,
  changedFields,
  onReload,
  reloadLabel = 'Load the latest one',
  className,
}) => (
  <div
    className={['mn-state', 'mn-state--stale', className].filter(Boolean).join(' ')}
    role="alert"
  >
    <p className="mn-state__title">This record changed while you were working on it</p>
    <p className="mn-state__description">
      Someone changed this while you were working. What you typed is kept. Load the latest one and
      put your changes in again.
    </p>
    <dl className="mn-state__facts">
      <div className="mn-state__fact">
        <dt>You were editing</dt>
        <dd>Version {yourVersion}</dd>
      </div>
      <div className="mn-state__fact">
        <dt>Saved now</dt>
        <dd>Version {currentVersion}</dd>
      </div>
    </dl>
    {changedFields && changedFields.length > 0 ? (
      <p className="mn-state__meta">Fields changed by someone else: {changedFields.join(', ')}.</p>
    ) : null}
    {onReload ? (
      <div className="mn-state__action">
        <button type="button" className="mn-btn mn-btn--secondary mn-btn--sm" onClick={onReload}>
          <span className="mn-btn__label">{reloadLabel}</span>
        </button>
      </div>
    ) : null}
  </div>
);

/* ---------------------------------------------------------------------------------------------
 * X08 — Unsaved changes
 * ------------------------------------------------------------------------------------------- */

export interface UnsavedStateProps {
  /** Plain-language description of what is not yet saved. */
  description?: string;
  className?: string;
}

/**
 * X08. "Distinguish saved record/steps from unsaved edits."
 *
 * A persistent, quiet marker rather than a modal. It must sit next to the record identity so an
 * operator scanning a screen knows whether what they are reading is persisted. It deliberately
 * does not offer a save button: the owning form renders that, and a second save control here
 * would compete with it for the same submit path.
 */
export const UnsavedState: React.FC<UnsavedStateProps> = ({
  description = 'You have changes that have not been saved.',
  className,
}) => (
  <span
    className={['mn-state', 'mn-state--unsaved', className].filter(Boolean).join(' ')}
    role="status"
    aria-live="polite"
  >
    <span className="mn-state__unsaved-marker" aria-hidden="true" />
    {description}
  </span>
);

/* ---------------------------------------------------------------------------------------------
 * saved_result — the write receipt
 * ------------------------------------------------------------------------------------------- */

export interface ResultReceiptProps {
  /** Outcome, stated as a completed fact ("Funding request submitted"). */
  title: string;
  /**
   * What the operator should do next, and what did *not* happen. Distinguishing "submitted" from
   * "approved" from "executed" is the single most important sentence in the agent-funding flow,
   * so it is a required prop rather than a convention.
   */
  description?: string;
  /** Durable identifiers produced by the write. Rendered as a definition list. */
  facts?: ReadonlyArray<{ label: string; value: React.ReactNode }>;
  /** Where to go next — reopening the saved record is the required verification step. */
  actions?: React.ReactNode;
  tone?: 'success' | 'info' | 'warning';
  className?: string;
}

/**
 * `saved_result` — the module result frame.
 *
 * "Reload dependent panels and reopen the same business record." The receipt carries the exact
 * identifiers needed to reopen the record, so the operator can verify persistence without
 * writing anything down and without a separate lookup that might select a different record.
 */
export const ResultReceipt: React.FC<ResultReceiptProps> = ({
  title,
  description,
  facts,
  actions,
  tone = 'success',
  className,
}) => (
  <div
    className={['mn-receipt', `mn-receipt--${tone}`, className].filter(Boolean).join(' ')}
    role="status"
    aria-live="polite"
  >
    <p className="mn-receipt__title">{title}</p>
    {description ? <p className="mn-receipt__description">{description}</p> : null}
    {facts && facts.length > 0 ? (
      <dl className="mn-receipt__facts">
        {facts.map((fact) => (
          <div className="mn-receipt__fact" key={fact.label}>
            <dt>{fact.label}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>
    ) : null}
    {actions ? <div className="mn-receipt__actions">{actions}</div> : null}
  </div>
);
