import { create } from 'zustand';

import { ApiClient } from './api-client';
import { SecureStorage } from './secure-storage';

export interface InboxItem {
  id: string;
  type: string;
  title: string;
  message: string;
  createdAt: string;
  transactionId?: string;
}

/** Messages worth interrupting for: money that came in, or came back. */
const ARRIVALS = new Set([
  'money.received',
  'money.funded',
  'money.bank_in',
  'money.bank_returned',
]);
const seenKey = (customerId: string) => `inbox.seen.${customerId}`;
const time = (value: string | null | undefined) => {
  const parsed = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
};

interface MoneyAlertState {
  /** Money that arrived since this phone last looked, newest first. */
  arrivals: InboxItem[];
  /** True while there is a message the customer has not opened the Notifications page for. */
  unread: boolean;
  /** Goes up each time money arrives, so an open screen knows to refresh its balance. */
  arrivalCount: number;
  dismiss: () => void;
}

export const useMoneyAlerts = create<MoneyAlertState>((set) => ({
  arrivals: [],
  unread: false,
  arrivalCount: 0,
  dismiss: () => set({ arrivals: [] }),
}));

/** Newest message already announced on this phone, so nothing is announced twice. */
const announced = new Map<string, number>();

/** Asks the server for new messages. Quiet on failure: the next check simply tries again. */
export async function checkForMoney(customerId: string): Promise<void> {
  const page = await ApiClient.get<{ items?: InboxItem[] }>(
    '/customers/me/notifications?page=1&limit=10',
  );
  const items = Array.isArray(page?.items) ? page.items : [];
  const newest = Math.max(0, ...items.map((item) => time(item.createdAt)));
  const stored = await SecureStorage.getDurable(seenKey(customerId)).catch(() => null);
  if (!stored) {
    // First look on this phone: older activity is history, not news.
    await SecureStorage.setDurable(
      seenKey(customerId),
      new Date(newest || Date.now()).toISOString(),
    ).catch(() => undefined);
    announced.set(customerId, newest);
    return;
  }
  const seen = time(stored);
  const from = Math.max(seen, announced.get(customerId) ?? 0);
  const fresh = items.filter((item) => ARRIVALS.has(item.type) && time(item.createdAt) > from);
  announced.set(customerId, Math.max(from, newest));
  useMoneyAlerts.setState((state) => ({
    unread: newest > seen,
    ...(fresh.length ? { arrivals: fresh, arrivalCount: state.arrivalCount + 1 } : {}),
  }));
}

/** The Notifications page was opened, so everything up to its newest message has been read. */
export async function markInboxSeen(customerId: string, newest: string | undefined): Promise<void> {
  useMoneyAlerts.setState({ unread: false, arrivals: [] });
  if (newest) await SecureStorage.setDurable(seenKey(customerId), newest).catch(() => undefined);
}

export function resetMoneyAlerts(): void {
  announced.clear();
  useMoneyAlerts.setState({ arrivals: [], unread: false, arrivalCount: 0 });
}
