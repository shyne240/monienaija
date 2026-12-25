import { useCallback, useEffect, useState } from 'react';

import { ApiClient } from './api-client';

/** Who the customer has saved, and who they recently paid, for both transfer journeys. */

export interface SavedRecipient {
  id: string;
  nickname: string | null;
  displayName?: string | null;
  destinationName?: string | null;
  receivingNumber: string | null;
  bankCode?: string | null;
  isActive: boolean;
  isVerified?: boolean;
  beneficiaryType?: string;
  /** False marks a transfer binding the customer chose not to save. */
  saved?: boolean;
  recipientType?: 'CUSTOMER' | 'AGENT' | null;
  recipientId?: string | null;
}

export interface RecipientRow {
  key: string;
  name: string;
  /** Full number when the customer's own records hold it; history shows only the last four. */
  number: string | null;
  last4: string;
  /** Null for a MonieNaija account. */
  bankCode: string | null;
  saved: SavedRecipient | null;
}

interface HistoryItem {
  type: string;
  direction?: string;
  counterparty?: {
    displayName?: string | null;
    receivingNumber?: string | null;
    bankCode?: string | null;
    maskedAccountNumber?: string | null;
  } | null;
}

const isBank = (item: SavedRecipient) => item.beneficiaryType === 'BANK_ACCOUNT';

function savedRow(item: SavedRecipient): RecipientRow | null {
  if (!item.isActive || !item.receivingNumber) return null;
  if (isBank(item) && (!item.bankCode || item.isVerified === false)) return null;
  return {
    key: `saved-${item.id}`,
    name: item.nickname || item.destinationName || item.displayName || 'Recipient',
    number: item.receivingNumber,
    last4: item.receivingNumber.slice(-4),
    bankCode: isBank(item) ? (item.bankCode ?? null) : null,
    saved: item,
  };
}

function recentRow(item: HistoryItem, known: RecipientRow[]): RecipientRow | null {
  const party = item.counterparty;
  if (item.type === 'WALLET_TRANSFER') {
    if (item.direction !== 'SENT' || !party?.receivingNumber) return null;
    return {
      key: `recent-${party.receivingNumber}`,
      name: party.displayName || 'MonieNaija recipient',
      number: party.receivingNumber,
      last4: party.receivingNumber.slice(-4),
      bankCode: null,
      saved: null,
    };
  }
  if (item.type !== 'EXTERNAL_BANK_TRANSFER') return null;
  const last4 = /\d{4}$/.exec(party?.maskedAccountNumber ?? '')?.[0];
  if (!party?.bankCode || !last4) return null;
  // The customer already used this account, so their own record may hold the full number. Two
  // accounts at one bank can end alike: then nothing is assumed and the number is typed again.
  const matches = known.filter((row) => row.bankCode === party.bankCode && row.last4 === last4);
  return {
    key: `recent-${party.bankCode}:${last4}`,
    name: party.displayName || 'Bank recipient',
    number: matches.length === 1 ? matches[0]!.number : null,
    last4,
    bankCode: party.bankCode,
    saved: null,
  };
}

export interface RecipientBook {
  /** Every usable record, including ones the customer chose not to save. */
  known: RecipientRow[];
  saved: RecipientRow[];
  recent: RecipientRow[];
  savedFailed: boolean;
  recentFailed: boolean;
}

const EMPTY: RecipientBook = {
  known: [],
  saved: [],
  recent: [],
  savedFailed: false,
  recentFailed: false,
};

export async function loadRecipientBook(): Promise<RecipientBook> {
  const [records, history] = await Promise.allSettled([
    ApiClient.get<{ items?: SavedRecipient[] }>('/customers/me/beneficiaries?limit=100'),
    ApiClient.get<{ items?: HistoryItem[] }>('/customers/me/transactions?page=1&limit=20'),
  ]);
  const known =
    records.status === 'fulfilled'
      ? (records.value?.items ?? []).map(savedRow).filter((row): row is RecipientRow => !!row)
      : [];
  const recent = new Map<string, RecipientRow>();
  if (history.status === 'fulfilled')
    for (const item of history.value?.items ?? []) {
      const row = recentRow(item, known);
      if (row && !recent.has(row.key)) recent.set(row.key, row);
    }
  return {
    known,
    saved: known.filter((row) => row.saved?.saved !== false),
    recent: [...recent.values()],
    savedFailed: records.status === 'rejected',
    recentFailed: history.status === 'rejected',
  };
}

export function useRecipientBook(): RecipientBook & { reload: () => void } {
  const [book, setBook] = useState<RecipientBook>(EMPTY);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    void loadRecipientBook().then((next) => {
      if (live) setBook(next);
    });
    return () => {
      live = false;
    };
  }, [version]);
  const reload = useCallback(() => setVersion((value) => value + 1), []);
  return { ...book, reload };
}
