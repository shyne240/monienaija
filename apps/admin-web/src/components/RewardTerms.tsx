import { plainWords } from '../utils/plain-words';
import React from 'react';
import { FeeClocks } from './FeeTerms';
import { EmptyState } from '../design-system/workflow-states';

import {
  MAXIMUM_LABEL,
  REWARD_AMOUNT_KEYS,
  amountText,
  percentText,
  productText,
} from '../screens/authenticated/reward-operator-form';

/**
 * Arena 15 — the one reward terms read-back.
 *
 * The preparer's receipt, the controller's approval card and the saved-rule drawer all render THIS
 * component from the same stored fields, so the product, the percentage and the per-reward maximum
 * cannot drift between the three views. Values are the stored integers; formatting is presentation
 * only and never feeds back into a payload.
 */
export const RewardBoundary = () => (
  <p role="note">
    <strong>This changes a setting. It does not move money.</strong> A saved rule defines how a
    reward would be calculated. Applying it does not earn, accrue, credit or pay anything, and no
    campaign funding or budget exists yet.
  </p>
);

const LABELS: Record<string, string> = {
  flatRewardMinor: 'Flat reward',
  minimumRewardMinor: 'Minimum per reward',
  maximumRewardMinor: MAXIMUM_LABEL,
};

const humanize = (value: unknown): string | null => {
  if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_ -]*$/.test(value.trim())) return null;
  return value
    .trim()
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
};

export type ProductAvailability = 'ACTIVE' | 'INACTIVE' | 'MISSING' | 'UNKNOWN';

export function RewardTerms({
  terms,
  productName,
  productState = null,
  partial = false,
}: {
  terms: Record<string, unknown>;
  productName?: string | null;
  /** What the catalogue says about the product right now, when that is known. */
  productState?: ProductAvailability | null;
  partial?: boolean;
}) {
  if (!terms || typeof terms !== 'object' || Array.isArray(terms))
    return (
      <EmptyState
        title="Reward terms could not be verified."
        description="The reward rule read did not return terms in a form that can be shown."
      />
    );
  const rows: Array<[string, React.ReactNode]> = [];
  const product = productText(terms.productCode, productName ?? (terms.productName as string));
  if (product) {
    // Three different facts, three different sentences: the catalogue has no such code, the code
    // exists but cannot run today, or (the normal case) the product is fine. Never claim a product
    // left the catalogue when it is still listed — an inactive product is still in the catalogue.
    const note = product.legacy
      ? 'No longer in the list of services. Shown as it was saved.'
      : productState === 'INACTIVE'
        ? 'This service is switched off, so it cannot have a reward.'
        : productState === 'MISSING'
          ? 'No longer in the list of services. Shown as it was saved.'
          : productState === 'UNKNOWN' || (productState != null && productState !== 'ACTIVE')
            ? 'Product availability could not be verified.'
            : null;
    rows.push([
      'Product',
      note ? (
        <>
          {product.label}
          <br />
          <small>{note}</small>
        </>
      ) : (
        product.label
      ),
    ]);
  }
  const currency =
    typeof terms.currency === 'string' && /^[A-Za-z]{3}$/.test(terms.currency.trim())
      ? terms.currency.trim().toUpperCase()
      : null;
  if (currency) rows.push(['Currency', currency]);
  else if (terms.currency != null && terms.currency !== '')
    rows.push(['Currency', 'Invalid currency']);
  for (const [key, label] of [
    ['beneficiaryType', 'Beneficiary'],
    ['rewardType', 'Reward type'],
    ['calculationModel', 'Calculation'],
    ['calculationBasis', 'Calculation basis'],
  ] as const) {
    const value = humanize(terms[key]);
    if (value) rows.push([label, value]);
    else if (terms[key] != null && terms[key] !== '')
      rows.push([label, `${label} could not be verified`]);
  }
  const percent = percentText(terms.percentageBps);
  if (percent) rows.push(['Percentage', percent]);
  else if (terms.percentageBps != null && terms.percentageBps !== '')
    rows.push(['Percentage', 'Invalid percentage']);
  for (const key of REWARD_AMOUNT_KEYS) {
    const amount = currency ? amountText(terms[key], currency) : null;
    if (amount) rows.push([LABELS[key]!, amount]);
    else if (terms[key] != null && terms[key] !== '')
      rows.push([
        LABELS[key]!,
        currency ? 'Invalid amount' : 'Amount currency could not be verified',
      ]);
  }
  const minorValue = (value: unknown): bigint | null =>
    typeof value === 'string' && /^\d+$/.test(value) ? BigInt(value) : null;
  const minimum = minorValue(terms.minimumRewardMinor);
  const maximum = minorValue(terms.maximumRewardMinor);
  if (minimum !== null && maximum !== null && minimum > maximum)
    rows.push([
      'Amount check',
      'Minimum per reward is above maximum per reward — check the stored values',
    ]);
  if (partial !== true) {
    const targeting = [
      typeof terms.customerId === 'string' && terms.customerId ? 'one customer' : null,
      typeof terms.customerKycLevel === 'string' && terms.customerKycLevel
        ? `KYC ${terms.customerKycLevel}`
        : null,
      typeof terms.campaignCode === 'string' && terms.campaignCode
        ? `campaign ${terms.campaignCode}`
        : null,
      typeof terms.agentId === 'string' && terms.agentId ? 'one agent' : null,
      typeof terms.agentClassId === 'string' && terms.agentClassId ? 'one agent class' : null,
    ].filter(Boolean) as string[];
    const targetingUnverified = (
      ['customerId', 'customerKycLevel', 'campaignCode', 'agentId', 'agentClassId'] as const
    ).some(
      (key) =>
        terms[key] != null &&
        terms[key] !== '' &&
        !(typeof terms[key] === 'string' && terms[key].trim()),
    );
    rows.push([
      'Targeting',
      targetingUnverified
        ? 'Targeting could not be verified'
        : targeting.length
          ? targeting.join(' · ')
          : 'Untargeted (any match)',
    ]);
  }
  if (rows.length === 0)
    return <EmptyState title="No reward terms recorded." description="Nothing to show here." />;
  return (
    <dl className="reward-terms" data-testid="reward-terms">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Priority, active flag and the effective window for a saved reward rule. Mirrors the window block in
 * CommissionTerms so that operators read both rule types the same way. Dates use FeeClocks (Lagos + UTC).
 */
export function RewardWindowTerms({ terms: rawTerms }: { terms: Record<string, unknown> }) {
  const terms: Record<string, unknown> =
    rawTerms && typeof rawTerms === 'object' && !Array.isArray(rawTerms) ? rawTerms : {};
  return (
    <section className="fee-terms" aria-label="Reward window">
      <dl className="fee-facts">
        {terms.priority != null && (
          <div>
            <dt>Priority</dt>
            <dd>
              {Number.isSafeInteger(terms.priority) && Number(terms.priority) >= 0
                ? String(terms.priority)
                : typeof terms.priority === 'string' && /^\d+$/.test(terms.priority)
                  ? plainWords(terms.priority)
                  : 'Invalid priority'}
            </dd>
          </div>
        )}
        {terms.isActive != null && (
          <div>
            <dt>Active</dt>
            <dd>
              {typeof terms.isActive === 'boolean'
                ? terms.isActive
                  ? 'Yes'
                  : 'No'
                : 'Not supplied'}
            </dd>
          </div>
        )}
      </dl>
      <dl className="fee-window">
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
      </dl>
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
