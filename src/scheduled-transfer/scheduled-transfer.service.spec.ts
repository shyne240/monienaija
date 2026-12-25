import { ConflictException, UnprocessableEntityException } from '@nestjs/common';

import { ScheduledTransferService } from './scheduled-transfer.service';

const today = new Date('2027-01-25T10:00:00Z');

function setUp(options: { misses?: number; fee?: string; send?: () => Promise<{ id: string }> }) {
  const writes: Array<{ sql: string; values: unknown[] }> = [];
  const query = jest.fn((sql: string, values: unknown[] = []) => {
    if (/^\s*(INSERT|UPDATE)/.test(sql)) {
      writes.push({ sql, values });
      return Promise.resolve([{ id: 'run' }]);
    }
    if (sql.includes('SELECT id FROM scheduled_transfers')) return Promise.resolve([{ id: 's1' }]);
    if (sql.includes('institution_id')) return Promise.resolve([{ institution_id: null }]);
    return Promise.resolve([
      {
        id: 's1',
        customer_id: 'c1',
        source_wallet_id: 'w1',
        destination_wallet_id: 'w2',
        amount_minor: '10000',
        currency: 'NGN',
        note: 'Rent',
        frequency: 'MONTHLY',
        starts_on: '2026-12-25',
        due_on: '2027-01-25',
        misses: options.misses ?? 0,
      },
    ]);
  });
  const createTransfer = jest.fn(options.send ?? (() => Promise.resolve({ id: 't1' })));
  const service = new ScheduledTransferService(
    {
      query,
      transaction: (run: (manager: { query: typeof query }) => unknown) => run({ query }),
    } as never,
    {} as never,
    {} as never,
    {} as never,
    { createTransfer } as never,
    {
      priceWithManager: () => Promise.resolve({ totalDebitMinor: options.fee ?? '10000' }),
    } as never,
    {} as never,
  );
  return { service, createTransfer, writes };
}

describe('paying a scheduled transfer', () => {
  it('uses one key per schedule and day, for the customer’s own wallet', async () => {
    const { service, createTransfer, writes } = setUp({});
    await expect(service.payDue(today)).resolves.toEqual({ sent: 1, failed: 0 });
    expect(createTransfer).toHaveBeenCalledWith({
      sourceWalletId: 'w1',
      destinationWalletId: 'w2',
      amountMinor: '10000',
      currency: 'NGN',
      ownership: { kind: 'CUSTOMER_SELF', customerId: 'c1' },
      idempotencyKey: 'scheduled-transfer:s1:2027-01-25',
      narration: 'Rent',
    });
    expect(writes[1]!.values).toEqual(['s1', '2027-01-25', 'ACTIVE', '2027-02-25', 0]);
  });

  it('records a refusal in plain words and stops after the third in a row', async () => {
    const send = () =>
      Promise.reject(new UnprocessableEntityException({ error: 'INSUFFICIENT_FUNDS' }));
    const { service, writes } = setUp({ send, misses: 2 });
    await expect(service.payDue(today)).resolves.toEqual({ sent: 0, failed: 1 });
    expect(writes[0]!.values.slice(3)).toEqual([
      'FAILED',
      null,
      'there was not enough money in your wallet',
    ]);
    expect(writes[1]!.values).toEqual(['s1', '2027-01-25', 'STOPPED', null, 3]);
  });

  it('leaves the day due when the outcome is not known', async () => {
    const { service, writes } = setUp({ send: () => Promise.reject(new Error('connection lost')) });
    await expect(service.payDue(today)).resolves.toEqual({ sent: 0, failed: 0 });
    expect(writes).toEqual([]);
  });

  it('never charges a fee the customer did not agree to', async () => {
    const { service, createTransfer, writes } = setUp({ fee: '11000' });
    await service.payDue(today);
    expect(createTransfer).not.toHaveBeenCalled();
    expect(writes[0]!.values[5]).toContain('now has a fee');
    expect(new ConflictException().getStatus()).toBeLessThan(500);
  });
});
