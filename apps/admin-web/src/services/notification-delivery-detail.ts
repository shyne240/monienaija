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
export function parseDeliveryDetail(value: unknown): NotificationDeliveryDetailView | null {
  if (!value || typeof value !== 'object') return null;
  const body = value as Record<string, unknown>;
  if (!body.delivery || typeof body.delivery !== 'object') return null;
  if (!Array.isArray(body.attempts)) return null;
  const retry = body.retry as Record<string, unknown> | undefined;
  if (!retry || typeof retry.manualRetrySupported !== 'boolean') return null;
  const provider = body.provider as Record<string, unknown> | undefined;
  if (!provider || typeof provider !== 'object') return null;

  const attempts: NotificationDeliveryAttemptView[] = [];
  for (const raw of body.attempts) {
    if (!raw || typeof raw !== 'object') return null;
    const a = raw as Record<string, unknown>;
    if (!Number.isSafeInteger(a.attemptNumber) || typeof a.status !== 'string') return null;
    attempts.push({
      attemptNumber: a.attemptNumber as number,
      status: a.status,
      reason: str(a.reason),
      claimedAt: time(a.claimedAt),
      startedAt: time(a.startedAt),
      finishedAt: time(a.finishedAt),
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
