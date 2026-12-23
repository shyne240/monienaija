import './agent-funding-request-form.css';
import React, { useMemo, useState } from 'react';
import { ValidationState } from '../../design-system/workflow-states';

/**
 * Approved frame B2 — "Prepare a funding request".
 *
 * The frame's argument is that preparing is not moving money, and that the preparer should be able
 * to see the request the way the approver will see it before submitting. Three things follow, and
 * all three are implemented here rather than described:
 *
 *   1. Amount is entered in NAIRA and sent in KOBO. The frame states both ("Entered in naira and
 *      kobo; sent as 5,000,000 minor units") because a silent naira/kobo mistake is a
 *      hundred-fold error. The raw kobo value is shown as it is typed.
 *   2. A right-hand panel previews the approver's view. It is built from the same values that will
 *      be submitted, so it cannot drift from what is sent.
 *   3. Fees and commission are reported as "not estimated", because they are. They come from live
 *      commercial rules resolved at execution; this screen has no contract that would price them,
 *      and the frame is explicit that an estimate disagreeing with the posting is worse than none.
 *
 * The approval window is real: `PrivilegedActionApprovalService.normalizeTtl` defaults to 900
 * seconds and this screen states that default rather than inventing a value.
 */

/** The server's default approval TTL, confirmed at privileged-action-approval.service.ts:1127. */
const DEFAULT_APPROVAL_TTL_SECONDS = 900;

const QUICK_AMOUNTS_NAIRA = [20_000, 50_000, 100_000, 200_000] as const;
const REASON_MAX = 500;

export interface FundingRequestDraftValues {
  direction: 'FUND' | 'DEFUND';
  amountMinor: string;
  reason: string;
  reference: string;
}

/**
 * Converts a naira string to minor units without floating point.
 *
 * `parseFloat(x) * 100` rounds 0.29 to 28 in IEEE 754, which would silently post a naira short.
 * This splits on the decimal point and pads instead, and rejects anything it cannot convert
 * exactly rather than guessing — an unreadable amount must not become a plausible one.
 */
export function nairaToMinor(input: string): string | null {
  const cleaned = input.trim().replace(/,/g, '').replace(/^₦/, '');
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ''] = cleaned.split('.');
  if (whole === undefined) return null;
  const minor = `${whole}${fraction.padEnd(2, '0')}`.replace(/^0+(?=\d)/, '');
  return minor === '' ? '0' : minor;
}

/** Renders minor units as exact naira. Mirrors the selector's formatter. */
export function minorToNaira(minor: string): string {
  if (!/^\d+$/.test(minor)) return '—';
  const padded = minor.padStart(3, '0');
  const whole = padded.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `₦${whole}.${padded.slice(-2)}`;
}

export function AgentFundingRequestForm({
  direction,
  onDirectionChange,
  amount,
  onAmountChange,
  reason,
  onReasonChange,
  reference,
  onReferenceChange,
  agentBusinessName,
  agentReference,
  idempotencyKey,
  disabled,
  onSubmit,
  submitDisabled,
  submitLabel = 'Review request',
}: {
  direction: 'FUND' | 'DEFUND';
  onDirectionChange: (next: 'FUND' | 'DEFUND') => void;
  amount: string;
  onAmountChange: (next: string) => void;
  reason: string;
  onReasonChange: (next: string) => void;
  reference: string;
  onReferenceChange: (next: string) => void;
  agentBusinessName: string | null;
  agentReference: string | null;
  idempotencyKey: string | null;
  disabled: boolean;
  onSubmit: () => void;
  submitDisabled: boolean;
  submitLabel?: string;
}) {
  // The naira field is the operator's input; the panel keeps its own text so a stored kobo value
  // can seed it without reformatting on every keystroke and moving the caret.
  const amountMinor = useMemo(() => nairaToMinor(amount), [amount]);
  const amountInvalid = amount.trim().length > 0 && amountMinor === null;
  const amountZero = amountMinor !== null && !/^[1-9]\d*$/.test(amountMinor);
  const reasonRemaining = REASON_MAX - reason.length;
  const [attempted, setAttempted] = useState(false);
  // G16: missing/zero amount and a missing reason are a reachable validation
  // state on submit, not a silently disabled button. Parent-imposed blocks
  // (submitDisabled/disabled: permission, MFA, lock, storage) stay disabled.
  const issues = [
    ...(amount.trim().length === 0
      ? [{ field: 'Amount', message: 'Enter the amount in naira.', fieldId: 'funding-amount' }]
      : amountInvalid
        ? [
            {
              field: 'Amount',
              message: 'Enter a whole naira amount with at most two decimal places.',
              fieldId: 'funding-amount',
            },
          ]
        : amountZero
          ? [
              {
                field: 'Amount',
                message: 'Enter an amount greater than zero.',
                fieldId: 'funding-amount',
              },
            ]
          : []),
    ...(reason.trim().length === 0
      ? [
          {
            field: 'Business reason',
            message: 'Enter the business reason the approver will read.',
            fieldId: 'funding-reason',
          },
        ]
      : []),
    ...(reason.length > REASON_MAX
      ? [
          {
            field: 'Business reason',
            message: `Shorten the reason to ${REASON_MAX} characters or fewer; it is not truncated for you.`,
            fieldId: 'funding-reason',
          },
        ]
      : []),
    ...(reference.length > 120
      ? [
          {
            field: 'Internal reference',
            message:
              'Shorten the reference to 120 characters or fewer; it is not truncated for you.',
            fieldId: 'funding-reference',
          },
        ]
      : []),
  ];
  const handleSubmit = () => {
    setAttempted(true);
    if (issues.length > 0) return;
    onSubmit();
  };

  const previewRows: Array<[string, string]> = [
    ['Agent', agentBusinessName?.trim() || 'Business name not recorded'],
    ['Reference', agentReference ?? '—'],
    ['Direction', direction === 'FUND' || direction === 'DEFUND' ? direction : 'Not verified'],
    ['Amount', amountMinor && !amountZero ? minorToNaira(amountMinor) : '—'],
    ['Minor units', amountMinor && !amountZero ? amountMinor : '—'],
    ['Currency', 'NGN'],
    ['Fee', 'Not estimated here'],
    ['Commission', 'Not estimated here'],
  ];

  return (
    <div className="mn-freq">
      <div className="mn-freq__intro">
        <h3 className="mn-freq__title">Prepare a funding request</h3>
        <p className="mn-freq__lede">
          You are preparing, not moving money. Submitting creates a request that an independent
          Finance Controller must approve and then execute, as a second step.
        </p>
      </div>

      <div className="mn-freq__columns">
        <div className="mn-freq__main">
          <section className="mn-freq__card" aria-label="Request details">
            <h4 className="mn-freq__card-title">Request details</h4>

            <fieldset className="mn-freq__fieldset" disabled={disabled}>
              <legend className="mn-freq__label">Direction</legend>
              <div className="mn-freq__directions">
                {[
                  {
                    value: 'FUND' as const,
                    title: 'Fund the Agent',
                    help: 'Credits the Agent float from the platform funding pool.',
                  },
                  {
                    value: 'DEFUND' as const,
                    title: 'Defund the Agent',
                    help: 'Debits the Agent float back to the pool.',
                  },
                ].map((option) => (
                  <label
                    key={option.value}
                    className={[
                      'mn-freq__direction',
                      direction === option.value ? 'mn-freq__direction--active' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <input
                      type="radio"
                      name="funding-direction"
                      className="mn-freq__radio"
                      value={option.value}
                      checked={direction === option.value}
                      onChange={() => onDirectionChange(option.value)}
                      disabled={disabled}
                    />
                    <span className="mn-freq__direction-body">
                      <span className="mn-freq__direction-title">{option.title}</span>
                      <span className="mn-freq__direction-help">{option.help}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <label className="mn-freq__field">
              <span className="mn-freq__label">Amount</span>
              <span className="mn-freq__amount-row">
                <input
                  id="funding-amount"
                  className="mn-freq__amount"
                  aria-label="Funding amount in naira"
                  aria-invalid={attempted && issues.some((issue) => issue.field === 'Amount')}
                  aria-describedby={
                    attempted && issues.length > 0 ? 'funding-form-validation' : undefined
                  }
                  value={amount}
                  onChange={(event) => onAmountChange(event.target.value)}
                  disabled={disabled}
                  inputMode="decimal"
                  placeholder="0.00"
                />
                <span className="mn-freq__currency">NGN</span>
              </span>
              <span
                className={`mn-freq__amount-note${amountInvalid ? ' mn-freq__amount-note--error' : ''}`}
                role={amountInvalid ? 'alert' : undefined}
              >
                {amountInvalid
                  ? 'Enter a whole naira amount with at most two decimal places. Nothing is submitted while this is unreadable.'
                  : amountZero
                    ? 'Enter an amount greater than zero. Nothing is submitted for a zero amount.'
                    : amountMinor
                      ? `Sent as ${amountMinor.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} minor units. The request never carries a float.`
                      : 'Entered in naira; sent as minor units. The request never carries a float.'}
              </span>
            </label>

            <div className="mn-freq__quick">
              <span className="mn-freq__label">Quick amounts</span>
              <div className="mn-freq__quick-row">
                {QUICK_AMOUNTS_NAIRA.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className="mn-freq__quick-btn"
                    onClick={() => onAmountChange(String(value))}
                    disabled={disabled}
                  >
                    {`₦${value.toLocaleString('en-NG')}`}
                  </button>
                ))}
              </div>
            </div>

            <label className="mn-freq__field">
              <span className="mn-freq__label-row">
                <span className="mn-freq__label">Business reason</span>
                <span className="mn-freq__counter">
                  The approver reads this box and nothing else about your intent · {reason.length} /{' '}
                  {REASON_MAX}
                </span>
              </span>
              <textarea
                id="funding-reason"
                className="mn-freq__textarea"
                aria-label="Funding reason"
                aria-invalid={
                  attempted && issues.some((issue) => issue.field === 'Business reason')
                }
                aria-describedby={
                  attempted && issues.length > 0 ? 'funding-form-validation' : undefined
                }
                value={reason}
                onChange={(event) => onReasonChange(event.target.value)}
                disabled={disabled}
                rows={4}
              />
              {reasonRemaining < 0 ? (
                <span className="mn-freq__amount-note mn-freq__amount-note--error" role="alert">
                  {Math.abs(reasonRemaining)} characters over the {REASON_MAX} limit. Shorten it;
                  nothing is truncated for you.
                </span>
              ) : reasonRemaining < 60 ? (
                <span className="mn-freq__amount-note">
                  {reasonRemaining} characters remaining.
                </span>
              ) : null}
            </label>

            <div className="mn-freq__pair">
              <label className="mn-freq__field">
                <span className="mn-freq__label">Internal reference (optional)</span>
                <input
                  id="funding-reference"
                  className="mn-freq__input"
                  aria-label="Internal reference"
                  aria-invalid={
                    attempted && issues.some((issue) => issue.field === 'Internal reference')
                  }
                  value={reference}
                  onChange={(event) => onReferenceChange(event.target.value)}
                  disabled={disabled}
                />
                <span className="mn-freq__amount-note">
                  Stored on the request and searchable later. Nothing is inferred from it.
                </span>
              </label>
              <div className="mn-freq__field">
                <span className="mn-freq__label">Retry key</span>
                <div className="mn-freq__captured" data-testid="funding-retry-key">
                  {idempotencyKey ? (
                    <>
                      <span className="mn-freq__captured-dot" aria-hidden="true" />
                      Captured automatically
                    </>
                  ) : (
                    'Issued when you submit'
                  )}
                </div>
                <span className="mn-freq__amount-note">
                  The screen holds the retry key, so a dropped response cannot create a second
                  request.
                </span>
              </div>
            </div>
          </section>
        </div>

        <aside className="mn-freq__aside" aria-label="Approver preview">
          <section className="mn-freq__card">
            <h4 className="mn-freq__card-title">What the approver will see</h4>
            <dl className="mn-freq__preview">
              {previewRows.map(([label, value]) => (
                <div key={label} className="mn-freq__preview-row">
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <p className="mn-freq__aside-note">
              Fees and commission come from the live commercial rules when the request executes.
              This screen does not estimate them, because an estimate that disagrees with the
              posting is worse than none.
            </p>
          </section>

          <section className="mn-freq__card">
            <h4 className="mn-freq__card-title">The approval window</h4>
            <p className="mn-freq__aside-headline">
              <span className="mn-freq__dot" aria-hidden="true" />
              {DEFAULT_APPROVAL_TTL_SECONDS / 60} minutes by default
            </p>
            <p className="mn-freq__aside-note">
              The approval expires {DEFAULT_APPROVAL_TTL_SECONDS} seconds after you submit. If
              nobody decides in time, the request cannot be approved or executed and you prepare a
              new one. The expiry is shown to the approver.
            </p>
          </section>

          <section className="mn-freq__card">
            <h4 className="mn-freq__card-title">Before you go further</h4>
            <ol className="mn-freq__steps">
              <li>
                <strong>You prepare, a Controller decides.</strong> Preparing needs the maker
                function. Approving needs a different function, which this role does not hold.
              </li>
              <li>
                <strong>They execute separately, and only they can.</strong> Execution re-verifies
                the request and requires the approving Controller. Nobody else can post it.
              </li>
            </ol>
          </section>
        </aside>
      </div>

      {attempted && issues.length > 0 ? (
        <ValidationState id="funding-form-validation" issues={issues} />
      ) : null}

      <div className="mn-freq__footer">
        <p className="mn-freq__footer-note">
          <span className="mn-freq__dot mn-freq__dot--gold" aria-hidden="true" />
          Submitting creates a request only. No money moves until a Controller approves and
          executes.
        </p>
        <button
          type="button"
          className="mn-freq__submit"
          onClick={handleSubmit}
          disabled={submitDisabled || disabled}
        >
          {submitLabel}
        </button>
      </div>
    </div>
  );
}
