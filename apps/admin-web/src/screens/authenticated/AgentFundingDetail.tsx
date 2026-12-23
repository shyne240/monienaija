import './agent-funding-detail.css';
import React from 'react';
import { ErrorState } from '../../design-system/workflow-states';

/**
 * Approved frame C2 — "Request detail" for the checker.
 *
 * The frame's structure is two questions in sequence: *what am I approving* (the instruction), and
 * *what did the platform verify* (the checks). It also draws the two staged steps explicitly, because
 * the failure mode it exists to prevent is a Controller believing that approving pays someone.
 *
 * Every line in "what the platform verified" is derived from a field the API actually returns:
 *   - maker ≠ checker        ← requesterPrincipalId vs the caller's principal id
 *   - request fingerprint    ← requestHash (real SHA-256, shown masked as the frame does)
 *   - approval window        ← approvalExpiresAt
 *   - decision recorded      ← approvedAt / approvalApprovedBy
 *   - posted                 ← journalId
 *
 * Two of the frame's checks are NOT shown, and are named in the component rather than faked:
 * eligibility re-checking and funding-pool state have no read contract on this screen, and the
 * server re-verifies both at execution. A green tick over a check that was never performed is the
 * one thing this panel must never render.
 */

export interface FundingDetailRequest {
  id: string;
  approvalId: string;
  direction: string;
  agentId: string;
  amountMinor: string;
  currency: string;
  status: string;
  approvalStatus: string;
  approvalExpiresAt: string;
  approvalApprovedBy: string | null;
  approvedAt?: string | null;
  executedAt?: string | null;
  journalId: string | null;
  requesterPrincipalId: string;
  checkerPrincipalId: string | null;
  requestHash: string;
  approvalFingerprint: string;
  reason: string;
  reference: string;
  createdAt: string;
  rejectionReason?: string | null;
}

export type CheckState = 'verified' | 'pending' | 'failed';

export interface VerificationLine {
  label: string;
  value: string;
  state: CheckState;
}

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

/** G12/G13/G18: a state is only verified when its fields agree with each other. */
export function fundingRecordConflicts(request: FundingDetailRequest): string[] {
  const conflicts: string[] = [];
  if (request.direction !== 'FUND' && request.direction !== 'DEFUND') {
    conflicts.push(
      'The direction is neither FUND nor DEFUND, so no fund or defund action is assumed.',
    );
  }
  if (!/^\d+$/.test(request.amountMinor ?? '') || !isText(request.currency)) {
    conflicts.push('The amount or currency could not be verified.');
  }
  const rejected = request.approvalStatus === 'REJECTED' || request.status === 'REJECTED';
  const executedClaim = request.status === 'EXECUTED' || request.approvalStatus === 'CONSUMED';
  if (
    rejected &&
    (isText(request.approvalApprovedBy) || isText(request.journalId) || executedClaim)
  ) {
    conflicts.push(
      'The record is rejected but also carries an approver, journal or executed state.',
    );
  }
  if (executedClaim && !isText(request.journalId)) {
    conflicts.push('Execution is claimed without a journal receipt.');
  }
  if (isText(request.journalId) && !executedClaim) {
    conflicts.push('A journal is present but the request state does not confirm execution.');
  }
  if (
    isText(request.approvalApprovedBy) &&
    !['APPROVED', 'CONSUMED'].includes(request.approvalStatus)
  ) {
    conflicts.push('An approver is recorded but the approval state is not approved or consumed.');
  }
  return conflicts;
}

/**
 * Masks a hex digest the way the approved frame does: first four and last four characters.
 * A digest is evidence of identity, not a value anyone types, so the full string is not shown and
 * the short form still lets two people confirm they are looking at the same request.
 */
export function maskDigest(digest: string): string {
  if (!isText(digest)) return '—';
  if (digest.length <= 10) return digest;
  return `${digest.slice(0, 4)}••••••••${digest.slice(-4)}`;
}

/** Shortens a principal id to its trailing credential segment, which is the part that distinguishes it. */
export function shortPrincipal(principalId: string): string {
  if (!isText(principalId)) return '—';
  const segment = principalId.split(':').pop() ?? principalId;
  return segment.length > 12 ? `${segment.slice(0, 8)}…` : segment;
}

/**
 * Derives the verification block. Order is deliberate: the checks a Controller can actually confirm
 * come first, and the unverifiable ones are collected at the end under their own heading.
 */
export function deriveVerification(
  request: FundingDetailRequest,
  callerPrincipalId: string | null,
): VerificationLine[] {
  const rejected = request.approvalStatus === 'REJECTED' || request.status === 'REJECTED';
  const expired = request.approvalStatus === 'EXPIRED';
  const decided =
    isText(request.approvalApprovedBy) &&
    ['APPROVED', 'CONSUMED'].includes(request.approvalStatus) &&
    !rejected;
  const executedClaim = request.status === 'EXECUTED' || request.approvalStatus === 'CONSUMED';
  const executed = executedClaim && isText(request.journalId) && !rejected;
  const callerKnown = isText(callerPrincipalId) && isText(request.requesterPrincipalId);

  return [
    {
      label: 'Maker ≠ checker',
      value:
        callerKnown && request.requesterPrincipalId === callerPrincipalId
          ? 'You submitted this request'
          : callerKnown
            ? 'You did not submit this request'
            : 'Not verified — you did not submit this request is not confirmed without a caller identity',
      // A Controller viewing their OWN request is the one case that must read as a failure, because
      // the server will refuse the decision. Telling them before they click is the point.
      state: !callerKnown
        ? 'pending'
        : request.requesterPrincipalId === callerPrincipalId
          ? 'failed'
          : 'verified',
    },
    {
      label: 'Request fingerprint',
      value: maskDigest(request.requestHash),
      state: isText(request.requestHash) ? 'verified' : 'pending',
    },
    {
      label: 'Approval fingerprint',
      value: maskDigest(request.approvalFingerprint),
      state: isText(request.approvalFingerprint) ? 'verified' : 'pending',
    },
    {
      label: 'Decision recorded',
      value: decided
        ? `By ${shortPrincipal(request.approvalApprovedBy ?? '')}`
        : isText(request.approvalApprovedBy) && !rejected
          ? 'Approver recorded, but the approval state does not confirm the decision'
          : rejected
            ? 'Rejected'
            : expired
              ? 'Window closed — no decision'
              : 'No decision recorded yet',
      state: decided ? 'verified' : rejected || expired ? 'failed' : 'pending',
    },
    {
      label: 'Instruction since submission',
      value: 'Unchanged — no amendment route exists',
      // True by construction: there is no update or amend route for a funding request in this
      // revision, so the instruction the checker reads is the instruction the server will execute.
      state: 'verified',
    },
    {
      label: 'Posted to ledger',
      value: executed
        ? `Journal ${shortPrincipal(request.journalId ?? '')}`
        : executedClaim || isText(request.journalId)
          ? 'Execution and journal receipt do not agree — posting is not verified'
          : 'Not posted',
      state: executed ? 'verified' : 'pending',
    },
  ];
}

export function AgentFundingDetail({
  request,
  callerPrincipalId,
  agentBusinessName,
  agentReference,
  now,
  onBack,
}: {
  request: FundingDetailRequest;
  callerPrincipalId: string | null;
  agentBusinessName: string | null;
  agentReference: string | null;
  now: number;
  onBack: () => void;
}) {
  const verification = deriveVerification(request, callerPrincipalId);
  const conflicts = fundingRecordConflicts(request);
  const rejected = request.approvalStatus === 'REJECTED' || request.status === 'REJECTED';
  const approved =
    isText(request.approvalApprovedBy) &&
    ['APPROVED', 'CONSUMED'].includes(request.approvalStatus) &&
    !rejected;
  const executed =
    (request.status === 'EXECUTED' || request.approvalStatus === 'CONSUMED') &&
    isText(request.journalId) &&
    !rejected;
  const directionLabel =
    request.direction === 'FUND'
      ? 'Fund'
      : request.direction === 'DEFUND'
        ? 'Defund'
        : 'Direction not verified for';
  const statusLabel = isText(request.approvalStatus)
    ? request.approvalStatus === 'REQUESTED'
      ? 'AWAITING APPROVAL'
      : request.approvalStatus
    : 'STATUS NOT VERIFIED';

  return (
    <section className="mn-fdet" aria-label="Funding request detail">
      <div className="mn-fdet__head">
        <button type="button" className="mn-fdet__back" onClick={onBack}>
          ← Back to inbox
        </button>
      </div>

      <div className="mn-fdet__title-row">
        <div>
          <h2 className="mn-fdet__title">
            {directionLabel}{' '}
            {agentBusinessName?.trim() ||
              (agentReference
                ? agentReference
                : `Agent ${isText(request.agentId) ? `${request.agentId.slice(0, 8)}…` : 'not verified'}`)}
          </h2>
          <p className="mn-fdet__meta">
            <span
              className={`mn-fdet__pill mn-fdet__pill--${isText(request.approvalStatus) ? request.approvalStatus.toLowerCase().replace(/[^a-z0-9-]/g, '-') : 'unknown'}`}
            >
              {statusLabel}
            </span>{' '}
            Request{' '}
            <code>
              {isText(request.reference)
                ? request.reference
                : isText(request.id)
                  ? request.id
                  : 'not verified'}
            </code>{' '}
            · prepared by {shortPrincipal(request.requesterPrincipalId)} ·{' '}
            {formatTimestamp(request.createdAt)}
          </p>
        </div>
        <p className="mn-fdet__big-amount">{formatMinor(request.amountMinor, request.currency)}</p>
      </div>

      {conflicts.length > 0 ? (
        <ErrorState
          title="This funding record could not be verified"
          description={conflicts.join(' ')}
        />
      ) : null}

      <div className="mn-fdet__columns">
        <div className="mn-fdet__main">
          <section className="mn-fdet__card">
            <h3 className="mn-fdet__card-title">The instruction you are approving</h3>
            <dl className="mn-fdet__rows">
              <Row
                label="Action"
                value={
                  request.direction === 'FUND'
                    ? 'FUND — credit the Agent float from the platform pool'
                    : request.direction === 'DEFUND'
                      ? 'DEFUND — debit the Agent float back to the pool'
                      : 'Not verified — the direction is neither FUND nor DEFUND'
                }
              />
              <Row
                label="Agent"
                value={
                  agentBusinessName?.trim()
                    ? `${agentBusinessName.trim()}${agentReference ? ` · ${agentReference}` : ''}`
                    : `Agent ${isText(request.agentId) ? request.agentId : 'not verified'} · business name withheld (reading the Agent directory needs agent.view, which this inbox does not require)`
                }
              />
              <Row label="Amount" value={formatMinor(request.amountMinor, request.currency)} />
              <Row
                label="Minor units"
                value={
                  /^\d+$/.test(request.amountMinor ?? '') && isText(request.currency)
                    ? `${request.amountMinor.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} · ${request.currency}`
                    : 'Not verified'
                }
              />
              <Row
                label="Agent float now → after posting"
                value="Not shown — a projected figure would invite arithmetic that fees may change at execution"
              />
              <Row
                label="Fees and commission"
                value="Computed by the posting, not by this request"
              />
              <Row
                label="Internal reference"
                value={isText(request.reference) ? request.reference : 'None'}
              />
              <Row
                label="Reason given by the maker"
                value={isText(request.reason) ? request.reason : 'No reason recorded'}
                stacked
              />
              {isText(request.rejectionReason) ? (
                <Row label="Rejection reason" value={request.rejectionReason} stacked />
              ) : rejected ? (
                <Row label="Rejection reason" value="No rejection reason recorded" stacked />
              ) : null}
            </dl>
          </section>

          <section className="mn-fdet__card">
            <h3 className="mn-fdet__card-title">What the platform verified</h3>
            <ul className="mn-fdet__checks">
              {verification.map((line) => (
                <li key={line.label} className={`mn-fdet__check mn-fdet__check--${line.state}`}>
                  <span className="mn-fdet__check-icon" aria-hidden="true">
                    {line.state === 'verified' ? '✓' : line.state === 'failed' ? '✕' : '·'}
                  </span>
                  <span>
                    <strong>{line.label}</strong>
                    <span className="mn-fdet__check-value">{line.value}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mn-fdet__note">
              Eligibility and funding-pool state are not re-checked on this screen: no read contract
              exposes them to the checker. The server re-verifies both at execution, and the posting
              fails closed if either changed. They are not shown as verified here because they were
              not verified here.
            </p>
          </section>
        </div>

        <aside className="mn-fdet__aside">
          <section className="mn-fdet__card">
            <h3 className="mn-fdet__card-title">Two steps, one decision-maker</h3>
            <ol className="mn-fdet__steps">
              <li
                className={`mn-fdet__step ${approved || rejected ? 'mn-fdet__step--done' : 'mn-fdet__step--active'}`}
              >
                <span className="mn-fdet__step-n">1</span>
                <span>
                  <strong>Approve or reject</strong>
                  <span className="mn-fdet__step-detail">
                    {approved
                      ? 'Decision recorded. No journal was posted by this step.'
                      : rejected
                        ? 'Rejection recorded. No journal was posted by this step.'
                        : 'Your decision is recorded against this request. No journal is posted.'}
                  </span>
                </span>
              </li>
              <li className={`mn-fdet__step ${executed ? 'mn-fdet__step--done' : ''}`}>
                <span className="mn-fdet__step-n">2</span>
                <span>
                  <strong>Execute the approved request</strong>
                  <span className="mn-fdet__step-detail">
                    {executed
                      ? 'Posted. The journal receipt is attached to this request.'
                      : approved
                        ? 'Unlocked. A second, deliberate action you take on this request.'
                        : 'Unlocks after step 1. A second, deliberate action you take on this request.'}
                  </span>
                </span>
              </li>
            </ol>
            <p className="mn-fdet__note">
              Approval expires {formatTimestamp(request.approvalExpiresAt)} —{' '}
              {remaining(request.approvalExpiresAt, now)}. If it lapses before execution, the
              approved request can no longer be executed and a new request is needed.
            </p>
          </section>
        </aside>
      </div>
    </section>
  );
}

function Row({ label, value, stacked }: { label: string; value: string; stacked?: boolean }) {
  return (
    <div className={`mn-fdet__row${stacked ? ' mn-fdet__row--stacked' : ''}`}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

/** Remaining window in words. Overdue is stated, never negative. */
export function remaining(expiresAt: string, now: number): string {
  const at = Date.parse(expiresAt);
  if (Number.isNaN(at)) return 'expiry unreadable';
  const ms = at - now;
  if (ms <= 0) return 'window closed';
  const minutes = Math.floor(ms / 60_000);
  if (minutes >= 1) return `${minutes} min left`;
  return `${Math.max(1, Math.ceil(ms / 1000))} s left`;
}

function formatMinor(minor: string, currency: string): string {
  if (!isText(currency) || !/^\d+$/.test(minor ?? '')) return '—';
  const padded = minor.padStart(3, '0');
  const whole = padded.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${currency === 'NGN' ? '₦' : `${currency} `}${whole}.${padded.slice(-2)}`;
}

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return '—';
  const at = Date.parse(value);
  if (Number.isNaN(at)) return '—';
  return new Date(at).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}
