/**
 * Contract parser for GET /internal/notifications/deliveries/:id
 * (NotificationOperationsService.deliveryDetail). Only fields the API returns are read.
 * Nothing is inferred: a missing retry policy, provider identity or attempt field stays
 * absent or null, and the view says so.
 */

export interface NotificationDeliveryAttemptView {
  attemptNumber: number;
  status: string;
  reason: string | null;
  claimedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface NotificationDeliveryDetailView {
  attempts: NotificationDeliveryAttemptView[];
  retry: {
    manualRetrySupported: boolean;
    automaticRetryState: string | null;
  };
  provider: {
    projectionScope: string | null;
    channel: string | null;
    available: boolean | null;
    /** Present only when the API returns provider identity to this principal. */
    provider: string | null;
    lifecycleState: string | null;
  };
}

const str = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null;

const time = (value: unknown): string | null => {
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) return value;
  return null;
};

/** Returns null when the body does not match the contract. */
const plain = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function parseDeliveryDetail(value: unknown): NotificationDeliveryDetailView | null {
  if (!plain(value)) return null;
  const body = value;
  if (!plain(body.delivery)) return null;
  if (!Array.isArray(body.attempts)) return null;
  const retry = body.retry as Record<string, unknown> | undefined;
  if (!plain(retry) || typeof retry.manualRetrySupported !== 'boolean') return null;
  const provider = body.provider as Record<string, unknown> | undefined;
  if (!plain(provider)) return null;

  const attempts: NotificationDeliveryAttemptView[] = [];
  const seenAttempts = new Set<number>();
  for (const raw of body.attempts) {
    if (!plain(raw)) return null;
    const a = raw;
    if (
      !Number.isSafeInteger(a.attemptNumber) ||
      (a.attemptNumber as number) < 1 ||
      seenAttempts.has(a.attemptNumber as number) ||
      typeof a.status !== 'string' ||
      a.status.trim() === ''
    )
      return null;
    seenAttempts.add(a.attemptNumber as number);
    const claimedAt = time(a.claimedAt);
    const startedAt = time(a.startedAt);
    const finishedAt = time(a.finishedAt);
    // A present-but-malformed timestamp, or a finish before its start, is not a recorded fact.
    for (const stamp of [a.claimedAt, a.startedAt, a.finishedAt]) {
      if (stamp !== undefined && stamp !== null && time(stamp) === null) return null;
    }
    if (claimedAt && startedAt && Date.parse(startedAt) < Date.parse(claimedAt)) return null;
    if (startedAt && finishedAt && Date.parse(finishedAt) < Date.parse(startedAt)) return null;
    attempts.push({
      attemptNumber: a.attemptNumber as number,
      status: a.status,
      reason: str(a.reason),
      claimedAt,
      startedAt,
      finishedAt,
    });
  }

  return {
    attempts,
    retry: {
      manualRetrySupported: retry.manualRetrySupported as boolean,
      automaticRetryState: str(retry.automaticRetryState),
    },
    provider: {
      projectionScope: str(provider.projectionScope),
      channel: str(provider.channel),
      available: typeof provider.available === 'boolean' ? provider.available : null,
      provider: str(provider.provider),
      lifecycleState: str(provider.lifecycleState),
    },
  };
}
