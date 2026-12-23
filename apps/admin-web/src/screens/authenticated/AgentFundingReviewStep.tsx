import './agent-funding-review.css';
import React, { useEffect, useState } from 'react';
import { ErrorState, ValidationState } from '../../design-system/workflow-states';

/**
 * Approved frame B3 — "Review before you submit".
 *
 * The frame inserts a step between preparing and submitting, and it earns that step three ways:
 *
 *   1. It shows the exact instruction that will be stored, including the amount in BOTH the naira
 *      the operator typed and the minor units the API receives. That pairing is the whole point:
 *      it makes a naira/kobo mistake visible before submission instead of after posting.
 *   2. It states, in the same breath, that the submitter cannot approve the request. That is true
 *      server-side — `assertCheckerPrincipal` excludes the maker — so the note is a description of
 *      enforcement, not a reassurance.
 *   3. It requires three attestations. They are deliberately unanswered checkboxes rather than
 *      pre-ticked ones: a pre-ticked attestation is not an attestation.
 *
 * The frame also shows "Agent float after posting". This screen does NOT, and says why: the
 * current balance is readable, but a projected post-funding balance would be arithmetic on a
 * number that fees may change at execution. Showing a figure the posting may contradict is worse
 * than naming the omission.
 */

export interface FundingReviewAttestations {
  checkedBusiness: boolean;
  checkedAmount: boolean;
  checkedReason: boolean;
}

export function AgentFundingReviewStep({
  direction,
  amountNaira,
  amountMinor,
  reason,
  reference,
  agentBusinessName,
  agentReference,
  approvalTtlSeconds,
  submitterLabel,
  onBack,
  onSubmit,
  busy,
  disabled,
}: {
  direction: 'FUND' | 'DEFUND';
  amountNaira: string;
  amountMinor: string;
  reason: string;
  reference: string;
  agentBusinessName: string | null;
  agentReference: string | null;
  approvalTtlSeconds: number;
  submitterLabel: string;
  onBack: () => void;
  onSubmit: () => void;
  busy: boolean;
  disabled: boolean;
}) {
  const [attested, setAttested] = useState<FundingReviewAttestations>({
    checkedBusiness: false,
    checkedAmount: false,
    checkedReason: false,
  });
  const allAttested = attested.checkedBusiness && attested.checkedAmount && attested.checkedReason;
  const [attempted, setAttempted] = useState(false);
  // G19: attestations belong to the exact instruction shown. If direction,
  // amount, reason, reference or Agent changes, they must be answered again.
  useEffect(() => {
    setAttested({ checkedBusiness: false, checkedAmount: false, checkedReason: false });
    setAttempted(false);
  }, [direction, amountNaira, amountMinor, reason, reference, agentBusinessName, agentReference]);
  const amountMinorValid = /^[1-9]\d*$/.test(amountMinor ?? '');
  const amountNairaValid = /^\d+(\.\d{1,2})?$/.test((amountNaira ?? '').trim().replace(/,/g, ''));
  const amountPairConsistent = (() => {
    if (!amountMinorValid || !amountNairaValid) return false;
    const cleaned = amountNaira.trim().replace(/,/g, '');
    const [whole, fraction = ''] = cleaned.split('.');
    const derived = `${whole}${fraction.padEnd(2, '0')}`.replace(/^0+(?=\d)/, '') || '0';
    return derived === amountMinor;
  })();
  const instructionIssues = [
    ...(direction !== 'FUND' && direction !== 'DEFUND'
      ? ['The direction is neither FUND nor DEFUND, so no defund instruction is assumed.']
      : []),
    ...(!amountPairConsistent
      ? ['The naira amount and minor units do not agree, so the amount cannot be attested.']
      : []),
    ...(reason.trim().length === 0 ? ['No business reason is recorded for this instruction.'] : []),
    ...(!Number.isSafeInteger(approvalTtlSeconds) || approvalTtlSeconds <= 0
      ? ['The approval window could not be verified.']
      : []),
  ];
  const handleSubmit = () => {
    setAttempted(true);
    if (!allAttested || instructionIssues.length > 0) return;
    onSubmit();
  };

  const rows: Array<[string, string]> = [
    [
      'Direction',
      direction === 'FUND'
        ? 'Fund — credit the Agent float from the pool'
        : direction === 'DEFUND'
          ? 'Defund — debit the Agent float back to the pool'
          : 'Not verified — neither FUND nor DEFUND',
    ],
    ['Amount', amountPairConsistent ? `₦${amountNaira}` : 'Not verified'],
    [
      'Amount sent to the API',
      amountMinorValid
        ? `${amountMinor.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} minor units (kobo) · NGN`
        : 'Not verified',
    ],
    ['Agent float after posting', 'Not shown — see note'],
    ['Internal reference', reference.trim() || 'None'],
  ];

  const steps = [
    [
      '1',
      'Your request is stored, not executed',
      'The API persists the instruction and links an approval. No journal is posted.',
    ],
    [
      '2',
      'A Finance Controller decides independently',
      'A Controller who is not you sees this reason and this amount.',
    ],
    [
      '3',
      'The same Controller executes it',
      'Approval and execution are separate postings, by the same Controller.',
    ],
    [
      '4',
      'The ledger posts, and you get a receipt',
      'A journal id is attached; fees are computed then.',
    ],
  ];

  return (
    <div className="mn-frev" role="group" aria-label="Review before submitting">
      <div className="mn-frev__intro">
        <h3 className="mn-frev__title">Review before you submit</h3>
        <p className="mn-frev__lede">
          This is the instruction the Controller will approve. After submission you can read it but
          not change it — a change needs a new request and a new approval.
        </p>
      </div>

      <section className="mn-frev__card" aria-label="Instruction summary">
        <div className="mn-frev__headline">
          <div>
            <p className="mn-frev__agent">
              {direction === 'FUND'
                ? 'Fund'
                : direction === 'DEFUND'
                  ? 'Defund'
                  : 'Direction not verified for'}{' '}
              {agentBusinessName?.trim() || 'an Agent without a recorded business name'}
              <span
                className={`mn-frev__tag mn-frev__tag--${direction === 'FUND' || direction === 'DEFUND' ? direction.toLowerCase() : 'unknown'}`}
              >
                {direction === 'FUND' || direction === 'DEFUND' ? direction : 'NOT VERIFIED'}
              </span>
            </p>
            <p className="mn-frev__agent-meta">{agentReference ?? 'Reference unavailable'}</p>
          </div>
          <p className="mn-frev__big-amount">
            {amountPairConsistent ? `₦${amountNaira}` : 'Amount not verified'}
          </p>
        </div>

        <dl className="mn-frev__rows">
          {rows.map(([label, value]) => (
            <div key={label} className="mn-frev__row">
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
          <div className="mn-frev__row mn-frev__row--stacked">
            <dt>Business reason</dt>
            <dd>{reason.trim() || 'No reason recorded'}</dd>
          </div>
        </dl>

        {instructionIssues.length > 0 ? (
          <ErrorState
            title="This instruction could not be verified"
            description={instructionIssues.join(' ')}
          />
        ) : null}

        <p className="mn-frev__note">
          Agent float after posting is not shown. The current balance is readable, but a projected
          balance would be arithmetic on a number that fees may change at execution, and a figure
          the posting contradicts is worse than none.
        </p>
      </section>

      <div className="mn-frev__columns">
        <section className="mn-frev__card" aria-label="What happens when you submit">
          <h4 className="mn-frev__card-title">What happens when you submit</h4>
          <ol className="mn-frev__steps">
            {steps.map(([n, title, body]) => (
              <li key={n}>
                <span className="mn-frev__step-n">{n}</span>
                <span>
                  <strong>{title}</strong>
                  <span className="mn-frev__step-body">{body}</span>
                </span>
              </li>
            ))}
          </ol>
          <div className="mn-frev__warning" role="note">
            <strong>You cannot approve this request.</strong>
            <span>
              Maker-checker separation is enforced server-side: your own request never appears in
              your own approval queue, and you cannot execute it. A second person is the point of
              the flow, not a delay in it.
            </span>
          </div>
        </section>

        <section className="mn-frev__card" aria-label="Before you submit">
          <h4 className="mn-frev__card-title">Before you submit</h4>
          <div className="mn-frev__attestations">
            {(
              [
                [
                  'checkedBusiness',
                  'I checked the Agent is the business I mean, not a similarly named one.',
                ],
                ['checkedAmount', 'The amount is the amount I intend, in naira, not kobo.'],
                [
                  'checkedReason',
                  'The reason states the operational need, so an independent Controller can judge it.',
                ],
              ] as Array<[keyof FundingReviewAttestations, string]>
            ).map(([field, label]) => (
              <label key={field} className="mn-frev__attestation">
                <input
                  type="checkbox"
                  checked={attested[field]}
                  onChange={(event) =>
                    setAttested((current) => ({ ...current, [field]: event.target.checked }))
                  }
                  disabled={disabled || busy}
                  aria-label={label}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
          <p className="mn-frev__submitter">
            Submitting as <strong>{submitterLabel}</strong>
          </p>
        </section>
      </div>

      <div className="mn-frev__timeline" aria-label="Objects created by this submission">
        <div>
          <strong>1 Funding request</strong>
          <span>Reference allocated on submit · immutable afterwards</span>
        </div>
        <div>
          <strong>2 Approval</strong>
          <span>
            Opened at the same instant · TTL{' '}
            {Number.isSafeInteger(approvalTtlSeconds) && approvalTtlSeconds > 0
              ? `${approvalTtlSeconds} s`
              : 'not verified'}{' '}
            · one decision required
          </span>
        </div>
        <div>
          <strong>3 Ledger journal</strong>
          <span>Created only by execution, never by submission</span>
        </div>
      </div>

      {attempted && (!allAttested || instructionIssues.length > 0) ? (
        <ValidationState
          id="funding-review-validation"
          issues={[
            ...(allAttested
              ? []
              : [
                  {
                    field: 'Attestations',
                    message: 'Answer all three checks to submit.',
                  },
                ]),
            ...instructionIssues.map((message) => ({ field: 'Instruction', message })),
          ]}
        />
      ) : null}

      <div className="mn-frev__footer">
        <button type="button" className="mn-frev__back" onClick={onBack} disabled={busy}>
          ← Back to details
        </button>
        <div className="mn-frev__footer-right">
          <span className="mn-frev__footer-note">
            {allAttested ? `Submits as ${submitterLabel}` : 'Answer all three checks to submit.'}
          </span>
          <button
            type="button"
            className="mn-frev__submit"
            onClick={handleSubmit}
            disabled={busy || disabled}
          >
            Submit for independent approval
          </button>
        </div>
      </div>
    </div>
  );
}
