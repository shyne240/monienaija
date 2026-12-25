import { parseDeliveryDetail } from '../notification-delivery-detail';

const base = {
  delivery: { id: '11111111-1111-4111-8111-111111111111' },
  attempts: [
    {
      attemptNumber: 1,
      status: 'FAILED',
      reason: 'UNCLASSIFIED',
      claimedAt: '2026-11-21T23:00:00.000Z',
      startedAt: '2026-11-21T23:00:01.000Z',
      finishedAt: '2026-11-21T23:00:02.000Z',
    },
  ],
  retry: { manualRetrySupported: false, automaticRetryState: 'AWAITING_AUTOMATIC_RETRY' },
  provider: { projectionScope: 'MINIMAL', channel: 'SMS', available: true },
};

describe('parseDeliveryDetail', () => {
  it('maps attempts and retry state from the contract', () => {
    const view = parseDeliveryDetail(base);
    expect(view?.attempts).toEqual([
      expect.objectContaining({ attemptNumber: 1, status: 'FAILED', reason: 'UNCLASSIFIED' }),
    ]);
    expect(view?.retry.manualRetrySupported).toBe(false);
    expect(view?.retry.automaticRetryState).toBe('AWAITING_AUTOMATIC_RETRY');
  });

  it('does not invent provider identity when the API omits it', () => {
    const view = parseDeliveryDetail(base);
    expect(view?.provider.provider).toBeNull();
    expect(view?.provider.lifecycleState).toBeNull();
    expect(view?.provider.projectionScope).toBe('MINIMAL');
  });

  it('keeps provider identity when the API returns it', () => {
    const view = parseDeliveryDetail({
      ...base,
      provider: { ...base.provider, provider: 'console', lifecycleState: 'CONSOLE_ONLY' },
    });
    expect(view?.provider.provider).toBe('console');
  });

  it('returns an empty attempt list as an empty list, not as a missing one', () => {
    expect(parseDeliveryDetail({ ...base, attempts: [] })?.attempts).toEqual([]);
  });

  it('rejects a body that does not match the contract', () => {
    expect(parseDeliveryDetail({ ...base, attempts: undefined })).toBeNull();
    expect(parseDeliveryDetail({ ...base, retry: {} })).toBeNull();
    expect(
      parseDeliveryDetail({ ...base, attempts: [{ attemptNumber: 'x', status: 'FAILED' }] }),
    ).toBeNull();
    expect(parseDeliveryDetail(null)).toBeNull();
  });
});
