import React from 'react';
import { FeeClocks } from './FeeTerms';
import {
  commissionLabel,
  targetText,
  type CommissionNames,
} from '../screens/authenticated/commission-operator-form';
import { minorToNairaInput, integerInput, bpsToPercentInput } from '../utils/fee-operator-values';

export const CommissionBoundary = () => (
  <p role="note">
    <strong>Configuration, not payment.</strong> A saved rule sets calculation terms. A preview
    estimates an allocation for example inputs. An earned commission needs transaction evidence;
    settlement needs a separate payment record. This workflow proves neither.
  </p>
);
export function commissionAmount(value: unknown, currency: unknown) {
  if (value == null || value === '') return 'Not supplied';
  try {
    const raw = integerInput(typeof value === 'number' ? value : String(value));
    return currency === 'NGN'
      ? `₦${minorToNairaInput(raw)}`
      : `${raw} minor units${currency ? ' · ' + String(currency) : ''}`;
  } catch {
    return 'Invalid amount';
  }
}
export function commissionRate(v: unknown) {
  if (v == null || v === '') return 'Not supplied';
  try {
    return `${bpsToPercentInput(typeof v === 'number' ? v : String(v))}%`;
  } catch {
    return 'Invalid rate';
  }
}
export function CommissionTerms({
  terms,
  names,
  partial = false,
}: {
  terms: Record<string, unknown>;
  names?: CommissionNames;
  partial?: boolean;
}) {
  const n = names ?? (terms.names as CommissionNames | undefined) ?? {};
  const rows: [string, React.ReactNode][] = [];
  const add = (k: string, label: string, display: React.ReactNode) => {
    if (terms[k] != null) rows.push([label, display]);
  };
  add('productCode', 'Product', n.product || String(terms.productCode));
  add('currency', 'Currency', String(terms.currency));
  add('recipientType', 'Recipient type', commissionLabel(terms.recipientType));
  if (!partial) rows.push(['Target', targetText(terms, n)]);
  add('calculationModel', 'Calculation', commissionLabel(terms.calculationModel));
  add('calculationBasis', 'Calculation basis', commissionLabel(terms.calculationBasis));
  add('percentageBps', 'Commission rate', commissionRate(terms.percentageBps));
  for (const [key, label] of [
    ['flatCommissionMinor', 'Fixed amount'],
    ['minimumCommissionMinor', 'Minimum commission'],
    ['maximumCommissionMinor', 'Maximum commission'],
  ])
    add(key, label, commissionAmount(terms[key], terms.currency));
  if (Array.isArray(terms.tiers))
    rows.push([
      'Tier bands',
      <ol>
        {terms.tiers.map((tier: unknown, i) => {
          if (!tier || typeof tier !== 'object') return <li key={i}>Invalid tier</li>;
          const t = tier as Record<string, unknown>;
          return (
            <li key={i}>
              Up to{' '}
              {t.upToMinor == null ? 'open end' : commissionAmount(t.upToMinor, terms.currency)}
              {t.bps != null && ` · ${commissionRate(t.bps)}`}
              {t.flatMinor != null && ` · ${commissionAmount(t.flatMinor, terms.currency)} fixed`}
            </li>
          );
        })}
      </ol>,
    ]);
  add('priority', 'Priority', String(terms.priority));
  add('isActive', 'Active', terms.isActive === true ? 'Yes' : 'No');
  return (
    <section className="fee-terms" aria-label="Commission terms">
      <dl className="fee-facts">
        {rows.map(([l, v]) => (
          <div key={l}>
            <dt>{l}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {(!partial || !!terms.effectiveTo || !!terms.effectiveFrom) && (
        <dl className="fee-window">
          {(!partial || !!terms.effectiveFrom) && (
            <div>
              <dt>Effective from · inclusive</dt>
              <dd>
                {typeof terms.effectiveFrom === 'string' ? (
                  <FeeClocks instant={terms.effectiveFrom} />
                ) : (
                  'Not supplied'
                )}
              </dd>
            </div>
          )}
          {(!partial || !!terms.effectiveTo) && (
            <div>
              <dt>Effective until · exclusive</dt>
              <dd>
                {typeof terms.effectiveTo === 'string' ? (
                  <FeeClocks instant={terms.effectiveTo} />
                ) : (
                  'Open-ended'
                )}
              </dd>
            </div>
          )}
        </dl>
      )}
      {terms.agentClassId || terms.aggregatorId || terms.agentId ? (
        <details className="fee-technical">
          <summary>Target reference</summary>
          <code>{String(terms.agentClassId || terms.aggregatorId || terms.agentId)}</code>
        </details>
      ) : null}
    </section>
  );
}
