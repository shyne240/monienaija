import React from 'react';
import { minorToNairaInput, bpsToPercentInput, integerInput } from '../utils/fee-operator-values';
import { instantToFeeWallTime } from '../utils/fee-operator-time';
import './fee-workflow.css';

export const feeRef = (kind: 'proposal' | 'rule', id: string) =>
  `#fee/${kind}/${encodeURIComponent(id)}`;
export const feeState = (status: string) =>
  ({ REQUESTED: 'Awaiting review', APPROVED: 'Approved — not applied', CONSUMED: 'Applied' })[
    status
  ] ?? status;
export const isFeeAction = (action: string) =>
  action === 'FEE_RULE_CREATE' || action === 'FEE_RULE_MODIFY';
export function FeeClocks({ instant }: { instant: string }) {
  try {
    return (
      <span className="fee-clocks">
        {(['Africa/Lagos', 'UTC'] as const).map((zone) => (
          <time key={zone} dateTime={instant}>
            {instantToFeeWallTime(instant, zone).replace('T', ' ')} {zone === 'UTC' ? 'UTC' : 'WAT'}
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
}: {
  terms: Record<string, unknown>;
  partial?: boolean;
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
  const rows: [string, React.ReactNode][] = [
    ['Product', text('productCode')],
    ['Currency', text('currency')],
    ['Flat fee', amount('flatFeeMinor')],
    ['Fee rate', rate('percentageBps')],
    ['VAT', rate('vatBps')],
    ['Priority', text('priority')],
    ['Customer class', text('customerClassCode', partial ? unset : 'Any')],
    ['Agent class', text('agentClassId', partial ? unset : 'Any')],
    ['Institution', text('institutionId', partial ? unset : 'Any')],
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
    </section>
  );
}
