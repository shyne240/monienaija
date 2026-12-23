import React from 'react';
import { minorToNairaInput, bpsToPercentInput, integerInput } from '../utils/fee-operator-values';
import { instantToFeeWallTime } from '../utils/fee-operator-time';
import './fee-workflow.css';

export const feeRef = (kind: 'proposal' | 'rule', id: string) =>
  (kind === 'proposal' || kind === 'rule') && typeof id === 'string' && id.trim()
    ? `#fee/${kind}/${encodeURIComponent(id.trim())}`
    : '#fee/unavailable';
export const feeState = (status: string) =>
  ({
    REQUESTED: 'Awaiting review',
    APPROVED: 'Approved — not applied',
    CONSUMED: 'Applied',
    REJECTED: 'Rejected',
    EXPIRED: 'Expired',
    CANCELLED: 'Cancelled',
  })[typeof status === 'string' ? status.trim() : ''] ?? 'State could not be verified';
export const isFeeAction = (action: string) =>
  action === 'FEE_RULE_CREATE' || action === 'FEE_RULE_MODIFY';
export type FeeNames = Partial<
  Record<'product' | 'customerClass' | 'agentClass' | 'institution', string | null>
>;
export const feeActionLabel = (action: string) =>
  action === 'FEE_RULE_CREATE'
    ? 'Create fee rule'
    : action === 'FEE_RULE_MODIFY'
      ? 'Change fee rule'
      : 'Fee rule action could not be verified';
export function FeeClocks({ instant }: { instant: string }) {
  if (typeof instant !== 'string' || !instant.trim() || !Number.isFinite(Date.parse(instant)))
    return <>Invalid schedule — check the stored value</>;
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
  const safeTerms: Record<string, unknown> =
    terms && typeof terms === 'object' && !Array.isArray(terms) ? terms : {};
  const termsUnverified = safeTerms !== terms;
  const unset = partial ? 'Unchanged' : 'Not set';
  const text = (key: string, fallback = unset) => {
    const value = safeTerms[key];
    if (value == null || value === '') return fallback;
    return typeof value === 'string' && value.trim()
      ? value.trim()
      : typeof value === 'number' && Number.isFinite(value)
        ? String(value)
        : 'Invalid value';
  };
  const amount = (key: string) => {
    const v = safeTerms[key];
    if (v == null || v === '') return unset;
    if (typeof v !== 'number' && typeof v !== 'string') return 'Invalid amount';
    try {
      const raw = integerInput(typeof v === 'number' ? v : String(v));
      return safeTerms.currency === 'NGN'
        ? `₦${minorToNairaInput(raw)}`
        : `${raw} minor units${typeof safeTerms.currency === 'string' && /^[A-Z]{3}$/.test(safeTerms.currency) ? ' · ' + safeTerms.currency : ''}`;
    } catch {
      return 'Invalid amount';
    }
  };
  const rate = (key: string) => {
    const v = safeTerms[key];
    if (v == null || v === '') return unset;
    if (typeof v !== 'number' && typeof v !== 'string') return 'Invalid rate';
    try {
      return `${bpsToPercentInput(typeof v === 'number' ? v : String(v))}%`;
    } catch {
      return 'Invalid rate';
    }
  };
  const clock = (key: string, empty: string) =>
    typeof safeTerms[key] === 'string' && (safeTerms[key] as string).trim() ? (
      <FeeClocks instant={safeTerms[key] as string} />
    ) : safeTerms[key] == null || safeTerms[key] === '' ? (
      partial ? (
        'Unchanged'
      ) : (
        empty
      )
    ) : (
      'Invalid schedule — check the stored value'
    );
  const rawLabels = names ?? (safeTerms.names as FeeNames | undefined);
  const labels: FeeNames =
    rawLabels && typeof rawLabels === 'object' && !Array.isArray(rawLabels) ? rawLabels : {};
  const target = (key: string, label: keyof FeeNames, wildcard: string) => {
    if (safeTerms[key] == null || safeTerms[key] === '') return partial ? 'Unchanged' : wildcard;
    if (typeof safeTerms[key] !== 'string' || !(safeTerms[key] as string).trim())
      return 'Target could not be verified';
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
  ].filter(([, key]) => safeTerms[key] != null && safeTerms[key] !== '');
  const rows: [string, React.ReactNode][] = [
    ['Product', target('productCode', 'product', 'Not supplied')],
    [
      'Currency',
      safeTerms.currency == null || safeTerms.currency === ''
        ? unset
        : typeof safeTerms.currency === 'string' && /^[A-Z]{3}$/.test(safeTerms.currency)
          ? safeTerms.currency
          : 'Invalid currency',
    ],
    ['Flat fee', amount('flatFeeMinor')],
    ['Fee rate', rate('percentageBps')],
    ['VAT', rate('vatBps')],
    [
      'Priority',
      safeTerms.priority == null || safeTerms.priority === ''
        ? unset
        : Number.isSafeInteger(safeTerms.priority) && Number(safeTerms.priority) >= 0
          ? String(safeTerms.priority)
          : typeof safeTerms.priority === 'string' && /^\d+$/.test(safeTerms.priority)
            ? safeTerms.priority
            : 'Invalid priority',
    ],
    ['Customer class', target('customerClassCode', 'customerClass', 'All customer classes')],
    ['Agent class', target('agentClassId', 'agentClass', 'All agent classes')],
    ['Institution', target('institutionId', 'institution', 'All institutions')],
    ['Minimum fee', amount('minimumFeeMinor')],
    ['Maximum fee', amount('maximumFeeMinor')],
    [
      'Active',
      typeof safeTerms.isActive === 'boolean' ? (safeTerms.isActive ? 'Yes' : 'No') : unset,
    ],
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
                  <code>{text(key, 'Invalid value')}</code>
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {termsUnverified ? <p role="note">Fee terms could not be verified.</p> : null}
      {typeof safeTerms.effectiveFrom === 'string' &&
      typeof safeTerms.effectiveTo === 'string' &&
      Number.isFinite(Date.parse(safeTerms.effectiveFrom)) &&
      Number.isFinite(Date.parse(safeTerms.effectiveTo)) &&
      Date.parse(safeTerms.effectiveTo) <= Date.parse(safeTerms.effectiveFrom) ? (
        <p role="note">Effective window is invalid: effective until is not after effective from.</p>
      ) : null}
      {(() => {
        const min = safeTerms.minimumFeeMinor;
        const max = safeTerms.maximumFeeMinor;
        const valid = (v: unknown) =>
          (typeof v === 'string' && /^\d+$/.test(v)) ||
          (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);
        return valid(min) && valid(max) && BigInt(String(min)) > BigInt(String(max)) ? (
          <p role="note">Minimum fee exceeds maximum fee; the fee terms could not be verified.</p>
        ) : null;
      })()}
    </section>
  );
}
