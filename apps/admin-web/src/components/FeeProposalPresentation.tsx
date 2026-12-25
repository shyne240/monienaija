import { plainWords } from '../utils/plain-words';
import React, { useEffect, useState } from 'react';
import { ApiClient } from '../services/api-client';
import { RULE_ID } from '../screens/authenticated/commercial-registry-contract';
import type { CommissionNames } from '../screens/authenticated/commission-operator-form';
import type { FeeNames } from './FeeTerms';

interface Presentation {
  approvalId: string;
  version: number;
  names: FeeNames & CommissionNames;
  result: 'AVAILABLE' | 'NOT_APPLIED' | 'NOT_RECORDED' | 'RESTRICTED';
  ruleId?: string;
}
/** A read-only domain decoration of the visible checker record; never used as the execute payload. */
export function FeeProposalPresentation({
  item,
  kind = 'fee',
  children,
}: {
  kind?: 'fee' | 'commission';
  item: { id: string; version: number; status: string };
  children: (data?: Presentation, message?: string) => React.ReactElement;
}) {
  const [state, set] = useState<{ item: typeof item; data?: Presentation; failed?: boolean }>();
  useEffect(() => {
    let current = true;
    ApiClient.get<Presentation>(
      `/internal/${kind}-rules/changes/${encodeURIComponent(item.id)}/presentation`,
    )
      .then((data) => {
        if (
          data?.approvalId !== item.id ||
          data.version !== item.version ||
          !data.names ||
          (item.status === 'CONSUMED'
            ? !['AVAILABLE', 'NOT_RECORDED', 'RESTRICTED'].includes(data.result)
            : data.result !== 'NOT_APPLIED') ||
          (data.result === 'AVAILABLE' && !RULE_ID.test(data.ruleId ?? ''))
        )
          throw new Error('Unconfirmed fee reference');
        if (current) set({ item, data });
      })
      .catch(() => {
        if (current) set({ item, failed: true });
      });
    return () => {
      current = false;
    };
  }, [item, kind]);
  const match = state?.item === item ? state : undefined;
  return children(
    match?.data,
    match?.failed
      ? `These ${plainWords(kind)} details are unavailable with your current access, or the proposal changed. Refresh to check again.`
      : !match
        ? `Reading ${plainWords(kind)} details…`
        : undefined,
  );
}
