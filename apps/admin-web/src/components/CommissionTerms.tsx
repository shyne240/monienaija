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
    <strong>This changes a setting. It does not move money.</strong> A saved rule sets calculation
    terms. A preview estimates an allocation for example inputs. An earned commission needs
    transaction evidence; settlement needs a separate payment record. This workflow proves neither.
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
  const rawNames = names ?? (terms.names as CommissionNames | undefined) ?? {};
  const n: CommissionNames =
    rawNames && typeof rawNames === 'object' && !Array.isArray(rawNames) ? rawNames : {};
  const textValue = (value: unknown) =>
    typeof value === 'string' && value.trim() ? value : 'Invalid value';
  const rows: [string, React.ReactNode][] = [];
  const add = (k: string, label: string, display: React.ReactNode) => {
    if (terms[k] != null) rows.push([label, display]);
  };
  add(
    'productCode',
    'Product',
    typeof n.product === 'string' && n.product.trim() ? n.product : textValue(terms.productCode),
  );
  add('currency', 'Currency', textValue(terms.currency));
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
  if (Array.isArray(terms.tiers) && terms.tiers.length === 0)
    rows.push(['Tier bands', 'No tier bands recorded']);
  else if (Array.isArray(terms.tiers))
    rows.push([
      'Tier bands',
      <ol>
        {terms.tiers.map((tier: unknown, i) => {
          if (!tier || typeof tier !== 'object') return <li key={i}>Invalid tier</li>;
          const t = tier as Record<string, unknown>;
          if (t.bps == null && t.flatMinor == null) return <li key={i}>Invalid tier</li>;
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
  add(
    'priority',
    'Priority',
    Number.isSafeInteger(terms.priority) && Number(terms.priority) >= 0
      ? String(terms.priority)
      : typeof terms.priority === 'string' && /^\d+$/.test(terms.priority)
        ? terms.priority
        : 'Invalid priority',
  );
  add(
    'isActive',
    'Active',
    typeof terms.isActive === 'boolean' ? (terms.isActive ? 'Yes' : 'No') : 'Not supplied',
  );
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
                {typeof terms.effectiveFrom === 'string' && terms.effectiveFrom ? (
                  <FeeClocks instant={terms.effectiveFrom} />
                ) : terms.effectiveFrom == null ? (
                  'Not supplied'
                ) : (
                  'Invalid schedule — check the stored value'
                )}
              </dd>
            </div>
          )}
          {(!partial || !!terms.effectiveTo) && (
            <div>
              <dt>Effective until · exclusive</dt>
              <dd>
                {typeof terms.effectiveTo === 'string' && terms.effectiveTo ? (
                  <FeeClocks instant={terms.effectiveTo} />
                ) : terms.effectiveTo == null ? (
                  'Open-ended'
                ) : (
                  'Invalid schedule — check the stored value'
                )}
              </dd>
            </div>
          )}
        </dl>
      )}
      {terms.agentClassId || terms.aggregatorId || terms.agentId ? (
        <details className="fee-technical">
          <summary>Target reference</summary>
          {(['agentId', 'agentClassId', 'aggregatorId'] as const)
            .filter((key) => terms[key])
            .map((key) => (
              <div key={key}>
                {key}: <code>{textValue(terms[key])}</code>
              </div>
            ))}
          {['agentId', 'agentClassId', 'aggregatorId'].filter((key) => terms[key]).length > 1 ? (
            <p role="note">More than one target is recorded; the target could not be verified.</p>
          ) : null}
        </details>
      ) : null}
      {typeof terms.effectiveFrom === 'string' &&
      typeof terms.effectiveTo === 'string' &&
      Number.isFinite(Date.parse(terms.effectiveFrom)) &&
      Number.isFinite(Date.parse(terms.effectiveTo)) &&
      Date.parse(terms.effectiveTo) <= Date.parse(terms.effectiveFrom) ? (
        <p role="note">Effective window is invalid: effective until is not after effective from.</p>
      ) : null}
    </section>
  );
}
