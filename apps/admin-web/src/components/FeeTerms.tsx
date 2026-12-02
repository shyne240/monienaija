import React from 'react';
import { minorToNairaInput, bpsToPercentInput, integerInput } from '../utils/fee-operator-values';
import { instantToFeeWallTime } from '../utils/fee-operator-time';
import './fee-workflow.css';

export const feeRef = (kind: 'proposal' | 'rule', id: string) =>
  `#fee/${kind}/${encodeURIComponent(id)}`;
export const feeState = (status: string) =>
  ({
    REQUESTED: 'Awaiting review',
    APPROVED: 'Approved — not applied',
    CONSUMED: 'Applied',
    REJECTED: 'Rejected',
    EXPIRED: 'Expired',
    CANCELLED: 'Cancelled',
  })[status] ?? status;
export const isFeeAction = (action: string) =>
  action === 'FEE_RULE_CREATE' || action === 'FEE_RULE_MODIFY';
export type FeeNames = Partial<
  Record<'product' | 'customerClass' | 'agentClass' | 'institution', string | null>
>;
export const feeActionLabel = (action: string) =>
  action === 'FEE_RULE_CREATE' ? 'Create fee rule' : 'Change fee rule';
export function FeeClocks({ instant }: { instant: string }) {
  try {
    return (
      <span className="fee-clocks">
        {(['Africa/Lagos', 'UTC'] as const).map((zone) => (
          <time key={zone} dateTime={instant}>
            {instantToFeeWallTime(instant, zone).replace('T', ' ')}{' '}
            {zone === 'UTC' ? 'UTC' : 'WAT (Lagos)'}
          </time>
        ))}
      </span>
    );
  } catch {
    return <>Invalid schedule — check the stored value</>;
  }
}
export function FeeTerms({
  terms,
  partial = false,
  names,
}: {
  terms: Record<string, unknown>;
  partial?: boolean;
  names?: FeeNames;
}) {
  const unset = partial ? 'Unchanged' : 'Not set';
  const text = (key: string, fallback = unset) =>
    terms[key] == null || terms[key] === '' ? fallback : String(terms[key]);
  const amount = (key: string) => {
    const v = terms[key];
    if (v == null) return unset;
    try {
      const raw = integerInput(typeof v === 'number' ? v : String(v));
      return terms.currency === 'NGN' ? `₦${minorToNairaInput(raw)}` : `${raw} minor units`;
    } catch {
      return 'Invalid amount';
    }
  };
  const rate = (key: string) => {
    const v = terms[key];
    if (v == null) return unset;
    try {
      return `${bpsToPercentInput(typeof v === 'number' ? v : String(v))}%`;
    } catch {
      return 'Invalid rate';
    }
  };
  const clock = (key: string, empty: string) =>
    typeof terms[key] === 'string' ? (
      <FeeClocks instant={terms[key] as string} />
    ) : partial ? (
      'Unchanged'
    ) : (
      empty
    );
  const labels = names ?? (terms.names as FeeNames | undefined);
  const target = (key: string, label: keyof FeeNames, wildcard: string) => {
    if (!terms[key]) return partial ? 'Unchanged' : wildcard;
    const name = labels?.[label];
    return typeof name === 'string' && name.trim()
      ? name
      : 'Name unavailable with your current access';
  };
  const identifiers = [
    ['Product code', 'productCode'],
    ['Customer class code', 'customerClassCode'],
    ['Agent class ID', 'agentClassId'],
    ['Institution ID', 'institutionId'],
  ].filter(([, key]) => terms[key]);
  const rows: [string, React.ReactNode][] = [
    ['Product', target('productCode', 'product', 'Not supplied')],
    ['Currency', text('currency')],
    ['Flat fee', amount('flatFeeMinor')],
    ['Fee rate', rate('percentageBps')],
    ['VAT', rate('vatBps')],
    ['Priority', text('priority')],
    ['Customer class', target('customerClassCode', 'customerClass', 'All customer classes')],
    ['Agent class', target('agentClassId', 'agentClass', 'All agent classes')],
    ['Institution', target('institutionId', 'institution', 'All institutions')],
    ['Minimum fee', amount('minimumFeeMinor')],
    ['Maximum fee', amount('maximumFeeMinor')],
    ['Active', typeof terms.isActive === 'boolean' ? (terms.isActive ? 'Yes' : 'No') : unset],
  ];
  return (
    <section className="fee-terms" aria-label="Fee terms">
      <dl className="fee-facts">
        {rows.map(([key, val]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{val}</dd>
          </div>
        ))}
      </dl>
      <dl className="fee-window">
        <div>
          <dt>Effective from · inclusive</dt>
          <dd>{clock('effectiveFrom', 'Not supplied')}</dd>
        </div>
        <div>
          <dt>Effective until · exclusive</dt>
          <dd>{clock('effectiveTo', 'Open-ended')}</dd>
        </div>
      </dl>
      {identifiers.length > 0 && (
        <details className="fee-technical">
          <summary>Technical details</summary>
          <dl>
            {identifiers.map(([label, key]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>
                  <code>{String(terms[key])}</code>
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </section>
  );
}
