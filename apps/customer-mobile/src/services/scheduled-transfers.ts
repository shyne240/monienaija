import { ApiClient } from './api-client';

export type ScheduleFrequency = 'ONCE' | 'WEEKLY' | 'MONTHLY';

export interface ScheduledTransfer {
  id: string;
  recipientName: string;
  recipientNumber: string;
  amountMinor: string;
  note: string | null;
  frequency: ScheduleFrequency;
  startsOn: string;
  nextRunOn: string | null;
  status: 'ACTIVE' | 'CANCELLED' | 'FINISHED' | 'STOPPED';
  lastRun: { on: string; outcome: 'SENT' | 'FAILED'; reason: string | null } | null;
}

export const ScheduledTransferApi = {
  list: () =>
    ApiClient.get<{ items: ScheduledTransfer[] }>('/customers/me/scheduled-transfers').then(
      (page) => page.items ?? [],
    ),
  /** The key makes a repeated tap or a lost answer create one schedule, never two. */
  create: (
    input: {
      recipientNumber: string;
      amountMinor: string;
      note?: string;
      frequency: ScheduleFrequency;
      startsOn: string;
      pin: string;
    },
    idempotencyKey: string,
  ) =>
    ApiClient.post<ScheduledTransfer>('/customers/me/scheduled-transfers', input, {
      idempotencyKey,
      preserveSessionOn401: true,
    }),
  cancel: (id: string) =>
    ApiClient.post<ScheduledTransfer>(
      `/customers/me/scheduled-transfers/${encodeURIComponent(id)}/cancel`,
    ),
};

export const showDay = (value: string) =>
  new Date(`${value}T12:00:00`).toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

/** "Every month on day 25", in the words used on both the form and the list. */
export function describeSchedule(frequency: ScheduleFrequency, startsOn: string): string {
  const date = new Date(`${startsOn}T12:00:00`);
  if (frequency === 'WEEKLY')
    return `Every ${date.toLocaleDateString('en-NG', { weekday: 'long' })}`;
  if (frequency === 'MONTHLY') {
    const day = date.getDate();
    return day > 28 ? `Every month on day ${day}, or the last day` : `Every month on day ${day}`;
  }
  return `Once, on ${showDay(startsOn)}`;
}
