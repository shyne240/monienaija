/**
 * Plain-language classification of a persisted notification delivery status.
 *
 * Rules (kept conservative on purpose):
 *  - SENT means the provider accepted the message. It does not prove handset or device receipt.
 *  - FAILED is a recorded failure, not proof that nothing reached a provider.
 *  - UNKNOWN is an unconfirmed submission outcome. It is never shown as a confirmed failure.
 *  - LOST and DEAD are terminal records whose delivery is not confirmed.
 *  - SKIPPED and PENDING are the only states that mean no provider call is recorded.
 *  - Any unrecognised status is treated as UNKNOWN.
 */

export type DeliveryStatusClass =
  | 'ACCEPTED'
  | 'FAILED'
  | 'UNKNOWN'
  | 'TERMINAL_UNCONFIRMED'
  | 'NOT_ATTEMPTED';

export interface DeliveryOutcomeView {
  status: string;
  classification: DeliveryStatusClass;
  label: string;
  meaning: string;
  recoveryNote: string;
  /** True only when a provider call is recorded as not having happened. */
  providerCallRecordedAsNotMade: boolean;
}

const KNOWN: Record<string, Omit<DeliveryOutcomeView, 'status'>> = {
  SENT: {
    classification: 'ACCEPTED',
    label: 'Accepted by provider',
    meaning: 'The provider accepted the message. Device or handset receipt is not verified.',
    recoveryNote: 'No recovery is needed for an accepted message.',
    providerCallRecordedAsNotMade: false,
  },
  FAILED: {
    classification: 'FAILED',
    label: 'Failed',
    meaning:
      'A failure was recorded. The record does not show whether a provider call was made, so this is not proof that nothing was sent.',
    recoveryNote: 'Worker policy owns any retry. This view starts none.',
    providerCallRecordedAsNotMade: false,
  },
  UNKNOWN: {
    classification: 'UNKNOWN',
    label: 'Unknown',
    meaning: 'The submission outcome could not be confirmed.',
    recoveryNote:
      'Do not send another. Worker policy owns recovery. Unknown is not a confirmed failure.',
    providerCallRecordedAsNotMade: false,
  },
  DEAD: {
    classification: 'TERMINAL_UNCONFIRMED',
    label: 'Dead-lettered',
    meaning: 'Retries ended with a terminal record. Delivery is not confirmed.',
    recoveryNote: 'Do not send another from this view. Review through the worker status.',
    providerCallRecordedAsNotMade: false,
  },
  LOST: {
    classification: 'TERMINAL_UNCONFIRMED',
    label: 'Lost',
    meaning: 'The outcome was lost before it was confirmed. Delivery is not confirmed.',
    recoveryNote: 'Do not send another from this view. Review through the worker status.',
    providerCallRecordedAsNotMade: false,
  },
  SKIPPED: {
    classification: 'NOT_ATTEMPTED',
    label: 'Skipped by policy',
    meaning: 'Policy skipped this delivery before a provider call was recorded.',
    recoveryNote: 'No provider call is recorded for this delivery.',
    providerCallRecordedAsNotMade: true,
  },
  PENDING: {
    classification: 'NOT_ATTEMPTED',
    label: 'Pending',
    meaning: 'The worker has not attempted this delivery yet.',
    recoveryNote: 'No provider call is recorded for this delivery.',
    providerCallRecordedAsNotMade: true,
  },
};

export function describeDeliveryOutcome(status: string | null | undefined): DeliveryOutcomeView {
  const key = typeof status === 'string' ? status.trim().toUpperCase() : '';
  const known = Object.hasOwn(KNOWN, key) ? KNOWN[key] : undefined;
  if (known) return { status: key, ...known };
  return {
    status: key || 'UNRECOGNISED',
    classification: 'UNKNOWN',
    label: 'Unrecognised status',
    meaning: 'This status is not classified. It is treated as an unconfirmed outcome.',
    recoveryNote: 'Do not send another. Worker policy owns recovery.',
    providerCallRecordedAsNotMade: false,
  };
}
