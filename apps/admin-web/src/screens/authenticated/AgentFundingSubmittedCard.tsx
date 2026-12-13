import './agent-funding-submitted.css';
import React from 'react';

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
export function deriveLadder(request: SubmittedFundingRequest): LadderStep[] {
  const approval = request.approvalStatus;
  const executed = request.status === 'EXECUTED' || approval === 'CONSUMED';
  const rejected = request.status === 'REJECTED' || approval === 'REJECTED';
  const approved = approval === 'APPROVED' || executed;
  const expired =
    approval === 'EXPIRED' || (approval === 'REQUESTED' && isPast(request.approvalExpiresAt));

  return [
    {
      key: 'submitted',
      title: 'Submitted',
      detail: 'You · maker',
      state: 'done',
    },
    {
      key: 'approval',
      title: 'Awaiting approval',
      detail: rejected ? 'Rejected by the Controller' : expired ? 'Window closed' : 'Finance Controller, independent',
      state: rejected || expired ? 'failed' : approved ? 'done' : 'current',
    },
    {
      key: 'execution',
      title: 'Awaiting execution',
      detail: executed ? 'Posted by the approving Controller' : 'Same Controller, separate step',
      state: rejected || expired ? 'pending' : executed ? 'done' : approved ? 'current' : 'pending',
    },
    {
      key: 'ledger',
      title: 'Posted to ledger',
      detail: request.journalId ? 'Journal receipt issued' : 'Only execution creates a journal',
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
  if (Number.isNaN(at)) return 'Expiry unreadable';
  const ms = at - now;
  if (ms <= 0) return 'Window closed';
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.floor((ms % 60_000) / 1000);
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
  const expired = request.approvalStatus === 'EXPIRED';
  const awaiting = request.approvalStatus === 'REQUESTED';

  return (
    <section className="mn-fsub" aria-label="Funding request submitted">
      <div className="mn-fsub__head">
        <div>
          <h3 className="mn-fsub__title">Request submitted — waiting on Finance</h3>
          <p className="mn-fsub__lede">
            Nothing has moved. The request is stored and is visible only to an independent Finance
            Controller, in their approval queue.
          </p>
        </div>
      </div>

      <div className="mn-fsub__columns">
        <div className="mn-fsub__main">
          <section className="mn-fsub__card">
            <div className="mn-fsub__summary">
              <div>
                <p className="mn-fsub__summary-title">
                  {request.direction === 'FUND' ? 'Fund' : 'Defund'}{' '}
                  {agentBusinessName?.trim() || 'an Agent without a recorded business name'}
                </p>
                <p className="mn-fsub__summary-meta">
                  Request <code>{request.reference || request.id}</code>
                  {agentReference ? ` · ${agentReference}` : ''}
                </p>
              </div>
              <div className="mn-fsub__summary-right">
                <span className={`mn-fsub__pill mn-fsub__pill--${statusTone(request)}`}>
                  {request.approvalStatus || request.status}
                </span>
                <p className="mn-fsub__summary-amount">{formatMinor(request.amountMinor, request.currency)}</p>
              </div>
            </div>

            <ol className="mn-fsub__ladder" aria-label="Request progress">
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

            <div className="mn-fsub__note" role="note">
              <strong>Your job on this request is finished.</strong>
              <span>
                {expired
                  ? 'The approval window closed. This request can be neither approved nor executed — prepare a new one.'
                  : 'You may read it at any time, and a rejection reason is shown here. If the approval window closes first, the request expires and you prepare a new one.'}
              </span>
            </div>
          </section>

          <section className="mn-fsub__card">
            <h4 className="mn-fsub__card-title">Requests you prepared</h4>
            {/*
              No global maker-list contract exists: the only list route is per-Agent
              (`GET /internal/agents/:agentId/funding-requests`), so a seven-day cross-Agent list
              cannot be produced honestly here. Naming the gap beats an empty table that reads as
              "you have prepared nothing".
            */}
            <p className="mn-fsub__muted" data-testid="funding-prepared-list-unavailable">
              A last-7-days list across Agents is not available: this revision exposes prepared
              requests per Agent only. Open the request below to read its current state.
            </p>
            <button type="button" className="mn-fsub__secondary" onClick={onOpenRequest} disabled={busy}>
              Read this request
            </button>
          </section>
        </div>

        <aside className="mn-fsub__aside">
          <section className="mn-fsub__card">
            <h4 className="mn-fsub__card-title">Approval window</h4>
            <p className="mn-fsub__window" data-testid="funding-window-remaining">
              {awaiting ? remainingLabel(request.approvalExpiresAt, now) : request.approvalStatus}
            </p>
            <p className="mn-fsub__muted">
              The clock starts at submission and cannot be extended. Shown to you and to the
              Controller, so nobody is guessing at the deadline.
            </p>
          </section>

          <section className="mn-fsub__card">
            <h4 className="mn-fsub__card-title">What you can do now</h4>
            <ul className="mn-fsub__actions">
              <li>
                <span>
                  <strong>Read the request</strong>
                  <span className="mn-fsub__muted">Immutable once submitted.</span>
                </span>
                <button type="button" className="mn-fsub__link" onClick={onOpenRequest} disabled={busy}>
                  Open
                </button>
              </li>
              <li>
                <span>
                  <strong>Prepare another request</strong>
                  <span className="mn-fsub__muted">For a different Agent, or this one later.</span>
                </span>
                <button type="button" className="mn-fsub__link" onClick={onPrepareAnother} disabled={busy}>
                  Open
                </button>
              </li>
            </ul>
            <p className="mn-fsub__muted mn-fsub__muted--strong">
              No approval, no execution, no cancellation. The maker cannot decide their own request,
              and funding requests have no cancel route in this revision — an expired window is the
              only exit.
            </p>
          </section>
        </aside>
      </div>
    </section>
  );
}

function statusTone(request: SubmittedFundingRequest): string {
  if (request.status === 'EXECUTED' || request.approvalStatus === 'CONSUMED') return 'done';
  if (request.status === 'REJECTED' || request.approvalStatus === 'REJECTED') return 'failed';
  if (request.approvalStatus === 'EXPIRED') return 'failed';
  return 'pending';
}

function formatMinor(minor: string, currency: string): string {
  if (!/^\d+$/.test(minor)) return '—';
  const padded = minor.padStart(3, '0');
  const whole = padded.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${currency === 'NGN' ? '₦' : `${currency} `}${whole}.${padded.slice(-2)}`;
}
