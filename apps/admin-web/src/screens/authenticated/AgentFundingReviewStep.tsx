import { formatFinancialAmount } from '../../utils/financial-display';
import { plainWords } from '../../utils/plain-words';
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
      ? ['We could not tell if money is being added or taken back.']
      : []),
    ...(!amountPairConsistent ? ['The amounts do not agree. Please check.'] : []),
    ...(reason.trim().length === 0 ? ['No reason was given.'] : []),
    ...(!Number.isSafeInteger(approvalTtlSeconds) || approvalTtlSeconds <= 0
      ? ['The time limit could not be read.']
      : []),
  ];
  const handleSubmit = () => {
    setAttempted(true);
    if (!allAttested || instructionIssues.length > 0) return;
    onSubmit();
  };

  const rows: Array<[string, string]> = [
    [
      'What to do',
      direction === 'FUND'
        ? 'Add money to the agent’s wallet'
        : direction === 'DEFUND'
          ? 'Take money from the agent’s wallet'
          : 'Not known',
    ],
    ['Amount', amountPairConsistent ? formatFinancialAmount(amountMinor, 'NGN') : 'Not known'],
    ['Your reference', reference.trim() || 'None'],
  ];

  const steps = [
    ['1', 'Your request is saved. No money has moved', 'Someone has to approve it first.'],
    [
      '2',
      'A finance controller decides',
      'They see this reason and this amount. It cannot be you.',
    ],
    [
      '3',
      'The same finance controller moves the money',
      'Approving and moving the money are two steps, done by the same person.',
    ],
    ['4', 'The money moves and it is recorded', 'Any fee is worked out then.'],
  ];

  return (
    <div className="mn-frev" role="group" aria-label="Check before you send">
      <div className="mn-frev__intro">
        <h3 className="mn-frev__title">Check before you send</h3>
        <p className="mn-frev__lede">
          You cannot change it after you send it. To change it, send a new request.
        </p>
      </div>

      <section className="mn-frev__card" aria-label="Your request">
        <div className="mn-frev__headline">
          <div>
            <p className="mn-frev__agent">
              {agentBusinessName?.trim() || 'an agent with no name recorded'}
              <span
                className={`mn-frev__tag mn-frev__tag--${direction === 'FUND' || direction === 'DEFUND' ? direction.toLowerCase() : 'unknown'}`}
              >
                {direction === 'FUND' || direction === 'DEFUND'
                  ? plainWords(direction)
                  : 'NOT KNOWN'}
              </span>
            </p>
            <p className="mn-frev__agent-meta">{agentReference ?? 'No reference'}</p>
          </div>
          <p className="mn-frev__big-amount">
            {amountPairConsistent ? formatFinancialAmount(amountMinor, 'NGN') : 'Amount not clear'}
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
            <dt>Reason</dt>
            <dd>{reason.trim() || 'No reason was given'}</dd>
          </div>
        </dl>

        {instructionIssues.length > 0 ? (
          <ErrorState
            title="This request could not be checked"
            description={instructionIssues.join(' ')}
          />
        ) : null}

        <p className="mn-frev__note">
          The new balance is not shown here, because a fee may change it.
        </p>
      </section>

      <div className="mn-frev__columns">
        <section className="mn-frev__card" aria-label="What happens next">
          <h4 className="mn-frev__card-title">What happens next</h4>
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
            <span>You cannot approve or complete your own request.</span>
          </div>
        </section>

        <section className="mn-frev__card" aria-label="Before you send">
          <h4 className="mn-frev__card-title">Before you send</h4>
          <div className="mn-frev__attestations">
            {(
              [
                ['checkedBusiness', 'This is the right agent, not another with a similar name.'],
                ['checkedAmount', 'The amount is right, in naira.'],
                ['checkedReason', 'The reason is clear enough for someone else to decide.'],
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
        </section>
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
                    message: 'Tick all three to send.',
                  },
                ]),
            ...instructionIssues.map((message) => ({ field: 'Instruction', message })),
          ]}
        />
      ) : null}

      <div className="mn-frev__footer">
        <button type="button" className="mn-frev__back" onClick={onBack} disabled={busy}>
          ← Back
        </button>
        <div className="mn-frev__footer-right">
          <span className="mn-frev__footer-note">
            {allAttested ? 'Ready to send.' : 'Tick all three to send.'}
          </span>
          <button
            type="button"
            className="mn-frev__submit"
            onClick={handleSubmit}
            disabled={busy || disabled}
          >
            Send for approval
          </button>
        </div>
      </div>
    </div>
  );
}
