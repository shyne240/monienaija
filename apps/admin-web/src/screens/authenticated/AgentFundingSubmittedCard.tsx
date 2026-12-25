import { plainWords } from '../../utils/plain-words';
import { RecordNumber } from '../../components/RecordNumber';
import './agent-funding-submitted.css';
import React from 'react';
import { ErrorState } from '../../design-system/workflow-states';

/**
 * Approved frame B4 — "Request submitted — waiting on Finance".
 *
 * The frame answers three questions the plain success message did not: what state is this request
 * in, who acts next, and can I still do anything about it. It draws a four-step ladder so the
 * maker can see that submission is step one of four and that nothing has moved.
 *
 * Two things the frame states that are enforced server-side and are therefore rendered as fact
 * rather than reassurance:
 *   - the maker cannot decide their own request (`assertCheckerPrincipal` excludes them);
 *   - funding requests have no cancel route in this revision, so an expired window is the only exit.
 *
 * The "expires at" countdown uses the server's `approvalExpiresAt`. The frame also shows a
 * "requests you prepared — last 7 days" list; no global maker-list contract exists (the only list
 * route is per-Agent), so that section is rendered as an honest unavailable state naming the gap.
 */

export interface SubmittedFundingRequest {
  id: string;
  approvalId: string;
  direction: 'FUND' | 'DEFUND' | string;
  agentId: string;
  amountMinor: string;
  currency: string;
  status: string;
  approvalStatus: string;
  approvalExpiresAt: string;
  reference: string;
  journalId: string | null;
  rejectionReason?: string | null;
}

type LadderState = 'done' | 'current' | 'pending' | 'failed';

interface LadderStep {
  key: string;
  title: string;
  detail: string;
  state: LadderState;
}

/**
 * Derives the four-step ladder from the request's own state fields.
 *
 * Deliberately conservative: an unrecognised approval status leaves the later steps `pending`
 * rather than guessing that they succeeded. A ladder that overstates progress is worse than one
 * that stalls visibly.
 */
const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export function deriveLadder(request: SubmittedFundingRequest): LadderStep[] {
  const approval = request.approvalStatus;
  const rejected = request.status === 'REJECTED' || approval === 'REJECTED';
  const executedClaim = request.status === 'EXECUTED' || approval === 'CONSUMED';
  // G13: execution is only done when the state and the journal receipt agree,
  // and never on a rejected record (G18).
  const executed = executedClaim && isText(request.journalId) && !rejected;
  const journalConflict = !rejected && executedClaim !== isText(request.journalId);
  const approved = !rejected && (approval === 'APPROVED' || approval === 'CONSUMED');
  const expired =
    approval === 'EXPIRED' || (approval === 'REQUESTED' && isPast(request.approvalExpiresAt));
  const executionWindowClosed = approved && !executed && isPast(request.approvalExpiresAt);

  return [
    {
      key: 'submitted',
      title: 'Submitted',
      detail: 'You asked',
      state: 'done',
    },
    {
      key: 'approval',
      title: 'Waiting for approval',
      detail: rejected
        ? 'Refused'
        : expired
          ? 'Expired'
          : approved
            ? 'Approved'
            : 'Finance controller',
      state: rejected || expired ? 'failed' : approved ? 'done' : 'current',
    },
    {
      key: 'execution',
      title: 'Waiting for the money to be moved',
      detail: executed
        ? 'Moved by the finance controller who approved it'
        : journalConflict
          ? 'The request and the payment record do not agree'
          : executionWindowClosed
            ? 'It expired first'
            : 'Same person, second step',
      state:
        rejected || expired
          ? 'pending'
          : executed
            ? 'done'
            : executionWindowClosed
              ? 'failed'
              : approved
                ? 'current'
                : 'pending',
    },
    {
      key: 'ledger',
      title: 'Money moved',
      detail: executed
        ? 'Payment recorded'
        : journalConflict
          ? 'The payment record could not be checked'
          : 'Money moves only at the last step',
      state: executed ? 'done' : 'pending',
    },
  ];
}

function isPast(iso: string): boolean {
  const at = Date.parse(iso);
  return !Number.isNaN(at) && at <= Date.now();
}

/** Remaining window in the frame's own phrasing. Overdue is stated, never negative. */
export function remainingLabel(expiresAt: string, now: number): string {
  const at = Date.parse(expiresAt);
  if (Number.isNaN(at)) return 'The time limit could not be read';
  const ms = at - now;
  if (ms <= 0) return 'Expired';
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.floor((ms % 60_000) / 1000);
  if (minutes >= 120) return `${Math.floor(minutes / 60)} hours`;
  if (minutes >= 1) return `${minutes} min ${seconds} s`;
  return `${Math.max(1, seconds)} s`;
}

export function AgentFundingSubmittedCard({
  request,
  now,
  agentBusinessName,
  agentReference,
  onOpenRequest,
  onPrepareAnother,
  busy,
}: {
  request: SubmittedFundingRequest;
  now: number;
  /** Recorded business name from B1; null when none was recorded. */
  agentBusinessName: string | null;
  agentReference: string | null;
  onOpenRequest: () => void;
  onPrepareAnother: () => void;
  busy: boolean;
}) {
  const ladder = deriveLadder(request);
  const rejected = request.status === 'REJECTED' || request.approvalStatus === 'REJECTED';
  const executed =
    (request.status === 'EXECUTED' || request.approvalStatus === 'CONSUMED') &&
    isText(request.journalId) &&
    !rejected;
  const approved = !rejected && request.approvalStatus === 'APPROVED' && !executed;
  const expired =
    request.approvalStatus === 'EXPIRED' ||
    (request.approvalStatus === 'REQUESTED' && isPast(request.approvalExpiresAt));
  const awaiting = request.approvalStatus === 'REQUESTED' && !expired;
  const conflicts: string[] = [];
  if (request.direction !== 'FUND' && request.direction !== 'DEFUND') {
    conflicts.push('We could not tell if money is being added or taken back.');
  }
  if (
    !rejected &&
    (request.status === 'EXECUTED' || request.approvalStatus === 'CONSUMED') !==
      isText(request.journalId)
  ) {
    conflicts.push('The request and the payment record do not agree. Please check.');
  }
  if (rejected && isText(request.journalId)) {
    conflicts.push('The record says refused, but also shows a payment. Please check it.');
  }
  const title = rejected
    ? 'Refused'
    : executed
      ? 'The money has moved'
      : approved
        ? 'Approved, money not moved yet'
        : expired
          ? 'Expired'
          : 'Sent. Waiting for a finance controller';
  const directionLabel =
    request.direction === 'FUND'
      ? 'Add money:'
      : request.direction === 'DEFUND'
        ? 'Take money back:'
        : 'Not clear:';

  return (
    <section className="mn-fsub" aria-label="Request">
      <div className="mn-fsub__head">
        <div>
          <h3 className="mn-fsub__title">{title}</h3>
          <p className="mn-fsub__lede">
            {executed
              ? 'This request is done and the payment is recorded.'
              : rejected
                ? 'A finance controller refused it. No money moved.'
                : approved
                  ? 'Approved. Nothing moves until the same finance controller completes it.'
                  : 'No money has moved. A finance controller will see your request under Approvals.'}
          </p>
        </div>
      </div>

      <div className="mn-fsub__columns">
        <div className="mn-fsub__main">
          <section className="mn-fsub__card">
            <div className="mn-fsub__summary">
              <div>
                <p className="mn-fsub__summary-title">
                  {directionLabel} {agentBusinessName?.trim() || 'an agent with no name recorded'}
                </p>
                <p className="mn-fsub__summary-meta">{agentReference ?? ''}</p>
              </div>
              <div className="mn-fsub__summary-right">
                <span className={`mn-fsub__pill mn-fsub__pill--${statusTone(request)}`}>
                  {isText(request.approvalStatus)
                    ? plainWords(request.approvalStatus)
                    : isText(request.status)
                      ? plainWords(request.status)
                      : 'Status not known'}
                </span>
                <p className="mn-fsub__summary-amount">
                  {formatMinor(request.amountMinor, request.currency)}
                </p>
              </div>
            </div>

            <ol className="mn-fsub__ladder" aria-label="Where it is">
              {ladder.map((step) => (
                <li
                  key={step.key}
                  className={`mn-fsub__step mn-fsub__step--${step.state}`}
                  data-testid={`funding-ladder-${step.key}`}
                >
                  <span className="mn-fsub__dot" aria-hidden="true" />
                  <span className="mn-fsub__step-title">{step.title}</span>
                  <span className="mn-fsub__step-detail">{step.detail}</span>
                </li>
              ))}
            </ol>

            {conflicts.length > 0 ? (
              <ErrorState
                title="This request could not be checked"
                description={conflicts.join(' ')}
              />
            ) : null}
            {rejected ? (
              <p className="mn-fsub__muted" data-testid="funding-rejection-reason">
                Why it was refused:{' '}
                {isText(request.rejectionReason) ? request.rejectionReason : 'No reason was given.'}
              </p>
            ) : null}

            <div className="mn-fsub__note" role="note">
              <strong>There is nothing more for you to do.</strong>
              <span>
                {executed
                  ? 'Done. Open the request to see the payment record.'
                  : rejected
                    ? 'This request cannot be completed. Make a new one if you still need it.'
                    : expired
                      ? 'Too late. It expired. Make a new request.'
                      : 'You can open it any time. If it expires, make a new request.'}
              </span>
            </div>
          </section>
        </div>

        <aside className="mn-fsub__aside">
          <section className="mn-fsub__card">
            <h4 className="mn-fsub__card-title">Time to approve</h4>
            <p className="mn-fsub__window" data-testid="funding-window-remaining">
              {awaiting || approved
                ? remainingLabel(request.approvalExpiresAt, now)
                : isText(request.approvalStatus)
                  ? plainWords(request.approvalStatus)
                  : 'Status not known'}
            </p>
            <p className="mn-fsub__muted">
              The time starts when you send it and cannot be made longer.
            </p>
          </section>

          <section className="mn-fsub__card">
            <h4 className="mn-fsub__card-title">What you can do now</h4>
            <ul className="mn-fsub__actions">
              <li>
                <span>
                  <strong>Open the request</strong>
                  <span className="mn-fsub__muted">It cannot be changed after you send it.</span>
                </span>
                <button
                  type="button"
                  className="mn-fsub__link"
                  onClick={onOpenRequest}
                  disabled={busy}
                >
                  Open
                </button>
              </li>
              <li>
                <span>
                  <strong>Make another request</strong>
                  <span className="mn-fsub__muted">For another agent, or this one later.</span>
                </span>
                <button
                  type="button"
                  className="mn-fsub__link"
                  onClick={onPrepareAnother}
                  disabled={busy}
                >
                  Open
                </button>
              </li>
            </ul>
            <p className="mn-fsub__muted mn-fsub__muted--strong">
              You cannot decide or cancel your own request. If nobody decides in time, it expires.
            </p>
          </section>
        </aside>
      </div>
    </section>
  );
}

function statusTone(request: SubmittedFundingRequest): string {
  if (
    (request.status === 'EXECUTED' || request.approvalStatus === 'CONSUMED') &&
    isText(request.journalId) &&
    request.status !== 'REJECTED' &&
    request.approvalStatus !== 'REJECTED'
  )
    return 'done';
  if (request.status === 'REJECTED' || request.approvalStatus === 'REJECTED') return 'failed';
  if (request.approvalStatus === 'EXPIRED') return 'failed';
  return 'pending';
}

function formatMinor(minor: string, currency: string): string {
  if (!isText(currency) || !/^\d+$/.test(minor ?? '')) return '—';
  const padded = minor.padStart(3, '0');
  const whole = padded.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${currency === 'NGN' ? '₦' : `${currency} `}${whole}.${padded.slice(-2)}`;
}
