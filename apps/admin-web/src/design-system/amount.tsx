import React from 'react';

import { describeAmount, formatBasisPoints, formatInstant } from '../utils/operator-display';
import './amount.css';

/**
 * Money, percentage and instant renderers.
 *
 * These exist so that "not configured" has somewhere to go. In the current screens an absent
 * amount is typically rendered by template-literal interpolation, which yields the string "null",
 * or by `?? 0`, which yields a real-looking naira zero. Both are wrong in a different way and
 * both are invisible in review, because the markup *does* render something.
 *
 * Here the absence is a first-class branch with its own wording, and the component's prop type
 * makes passing `undefined` a deliberate act rather than an accident.
 */

export interface AmountProps {
  /** Integer string in the currency's minor unit, exactly as the server sent it. */
  minorUnits: string | number | null | undefined;
  /** ISO 4217 code. Required when a value is present; omitted values render as unconfigured. */
  currency?: string | null;
  /** Renders larger and bolder — for the headline figure in a confirmation or receipt. */
  emphasis?: boolean;
  /**
   * How to render the absent case. `inline` keeps the surrounding sentence grammatical;
   * `block` is for a value that owns its own row.
   */
  whenUnconfigured?: 'inline' | 'block';
  className?: string;
}

/**
 * An exact amount, or an explicit statement that no amount is configured.
 *
 * Never renders `₦0.00` for a missing value, and never renders `-`, which operators read as zero.
 */
export const Amount: React.FC<AmountProps> = ({
  minorUnits,
  currency,
  emphasis = false,
  whenUnconfigured = 'inline',
  className,
}) => {
  const amount = describeAmount(minorUnits, currency);

  if (amount.state === 'value') {
    return (
      <span
        className={['mn-amount', emphasis ? 'mn-amount--emphasis' : null, className]
          .filter(Boolean)
          .join(' ')}
      >
        {amount.text}
      </span>
    );
  }

  if (amount.state === 'invalid') {
    return (
      <span
        className={['mn-amount', 'mn-amount--invalid', className].filter(Boolean).join(' ')}
        title="The amount on record is not a valid number and is shown exactly as received."
      >
        Unreadable amount ({String(minorUnits)})
      </span>
    );
  }

  return (
    <span
      className={[
        'mn-amount',
        'mn-amount--unconfigured',
        whenUnconfigured === 'block' ? 'mn-amount--block' : null,
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      Not configured
    </span>
  );
};

export interface PercentProps {
  /** Basis points, as stored by the commercial registries. */
  basisPoints: string | number | null | undefined;
  className?: string;
}

/** A rate rendered as a percentage with both decimals, or explicitly unconfigured. */
export const Percent: React.FC<PercentProps> = ({ basisPoints, className }) => {
  const text = formatBasisPoints(basisPoints);
  if (text === null) {
    return (
      <span
        className={['mn-amount', 'mn-amount--unconfigured', className].filter(Boolean).join(' ')}
      >
        Not configured
      </span>
    );
  }
  return <span className={['mn-amount', className].filter(Boolean).join(' ')}>{text}</span>;
};

export interface InstantProps {
  /** An authoritative instant with `Z` or an explicit offset. */
  iso: string | null | undefined;
  zone?: 'Africa/Lagos' | 'UTC';
  className?: string;
}

/**
 * An instant with its zone labelled, e.g. `13 Dec 2026, 14:32:07 Africa/Lagos`.
 *
 * The zone is always printed. An unlabelled clock time in an approval payload is ambiguous, and
 * the ambiguity is resolved differently by each reader.
 */
export const Instant: React.FC<InstantProps> = ({ iso, zone = 'Africa/Lagos', className }) => {
  const text = formatInstant(iso, zone);
  if (text === null) {
    return (
      <span
        className={['mn-amount', 'mn-amount--unconfigured', className].filter(Boolean).join(' ')}
      >
        No time recorded
      </span>
    );
  }
  return (
    <time
      className={['mn-instant', className].filter(Boolean).join(' ')}
      dateTime={iso ?? undefined}
    >
      {text}
    </time>
  );
};
