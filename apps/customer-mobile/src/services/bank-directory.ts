import { useEffect, useState } from 'react';

import { ApiClient } from './api-client';

export interface BankDirectoryEntry {
  bankCode: string;
  bankName: string;
  shortName: string;
  nipSupported: boolean;
  status: string;
}

export interface AccountEnquiryResult {
  bankCode: string;
  accountNumber: string;
  outcome: 'RESOLVED' | 'NOT_FOUND' | 'UNAVAILABLE';
  accountName?: string;
  establishesAccountOwnership: false;
  correlationId: string;
}

export const BankDirectoryApi = {
  list(search?: string): Promise<BankDirectoryEntry[]> {
    const qs = search ? `?search=${encodeURIComponent(search)}` : '';
    return ApiClient.get<{ items: BankDirectoryEntry[] }>(`/customers/me/banking/banks${qs}`).then(
      (r) => r.items ?? [],
    );
  },

  enquire(input: {
    bankCode: string;
    accountNumber: string;
    walletId?: string;
  }): Promise<AccountEnquiryResult> {
    return ApiClient.post<AccountEnquiryResult>('/customers/me/banking/account-enquiry', input);
  },
};

let namesByCode: Record<string, string> = {};

/** Customers see bank names, never directory codes. An unknown code reads simply as "Bank". */
export function useBankName(): (code: string | null | undefined) => string {
  const [names, setNames] = useState(namesByCode);
  useEffect(() => {
    if (Object.keys(namesByCode).length > 0) return;
    let live = true;
    BankDirectoryApi.list()
      .then((banks) => {
        namesByCode = Object.fromEntries(banks.map((bank) => [bank.bankCode, bank.bankName]));
        if (live) setNames(namesByCode);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return (code) => (code && names[code]) || 'Bank';
}
