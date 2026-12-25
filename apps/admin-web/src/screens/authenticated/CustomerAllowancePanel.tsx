import React, { useCallback, useEffect, useRef, useState } from 'react';

import './customer-allowance.css';
import { ApiClient } from '../../services/api-client';
import { formatFinancialAmount } from '../../utils/financial-display';
import {
  parseStaffCustomerAllowance,
  type StaffCustomerAllowance,
  type StaffCustomerLimitProduct,
  type StaffCustomerLimitWindow,
} from './customer-limit-allowance-contract';

interface CustomerAllowancePanelProps {
  customerId: string;
}

const WINDOWED_DIMENSIONS = new Set([
  'DAILY_AMOUNT',
  'WEEKLY_AMOUNT',
  'MONTHLY_AMOUNT',
  'YEARLY_AMOUNT',
  'DAILY_COUNT',
  'WEEKLY_COUNT',
  'MONTHLY_COUNT',
  'YEARLY_COUNT',
]);

/** "In one day", "Transfers in one month". */
function windowName(period: string, kind: string): string {
  const span =
    { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[period.toUpperCase()] ??
    period.toLowerCase();
  return kind.toUpperCase() === 'COUNT' ? `Transfers in one ${span}` : `Most in one ${span}`;
}

function windowDimensionLabel(dimension: string): string {
  const [period, kind] = dimension.split('_');
  return windowName(period ?? '', kind ?? '');
}

function resetLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Reset time unavailable';
  return new Intl.DateTimeFormat('en-NG', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Lagos',
  }).format(date);
}

function productLabel(product: string): string {
  return product
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function windowAmount(window: StaffCustomerLimitWindow): string {
  if (window.kind === 'COUNT') {
    return window.limitCount === null
      ? 'No count limit'
      : `${window.limitCount.toLocaleString('en-NG')} transactions`;
  }
  return window.limitMinor === null
    ? 'No amount limit'
    : formatFinancialAmount(window.limitMinor, 'NGN');
}

function usedAmount(window: StaffCustomerLimitWindow): string {
  if (window.kind === 'COUNT') {
    return `${(window.usedCount ?? 0).toLocaleString('en-NG')} used · ${(window.reservedCount ?? 0).toLocaleString('en-NG')} reserved`;
  }
  return `${formatFinancialAmount(window.usedMinor ?? '0', 'NGN')} used · ${formatFinancialAmount(window.reservedMinor ?? '0', 'NGN')} reserved`;
}

function remainingAmount(window: StaffCustomerLimitWindow): string {
  if (window.kind === 'COUNT') {
    return window.remainingCount === null
      ? 'Not calculated'
      : `${window.remainingCount.toLocaleString('en-NG')} transactions`;
  }
  return window.remainingMinor === null
    ? 'Not calculated'
    : formatFinancialAmount(window.remainingMinor, 'NGN');
}

function safeLoadError(error: unknown): string {
  if (error && typeof error === 'object' && 'status' in error) {
    const status = Number((error as { status?: unknown }).status);
    if (status === 401) return 'You have been signed out. Sign in again.';
    if (status === 403) return 'Your role cannot see limits.';
    if (status === 404) return 'You cannot see this customer’s limits.';
  }
  return 'The customer allowance could not be loaded. Try again.';
}

export const CustomerAllowancePanel: React.FC<CustomerAllowancePanelProps> = ({ customerId }) => {
  const generation = useRef(0);
  const [allowance, setAllowance] = useState<StaffCustomerAllowance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    setError('');
    setAllowance(null);
    try {
      const response = await ApiClient.get<unknown>(
        `/internal/limit-allowances/customer/${encodeURIComponent(customerId)}?currency=NGN`,
      );
      if (current !== generation.current) return;
      const parsed = parseStaffCustomerAllowance(response, customerId, 'NGN');
      if (!parsed) throw new Error('The allowance response did not match this customer.');
      setAllowance(parsed);
    } catch (loadError) {
      if (current === generation.current) setError(safeLoadError(loadError));
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    void load();
    return () => {
      generation.current++;
    };
  }, [load]);

  return (
    <section
      className="mn-customer-allowance"
      aria-label="What this customer can send"
      data-testid="customer-allowance-panel"
    >
      <div className="mn-customer-allowance__header">
        <div>
          <h2>Current customer allowance</h2>
          <p className="mn-customer-allowance__intro">Their limits, and how much they have used.</p>
        </div>
        <button
          type="button"
          className="mn-customer-allowance__refresh"
          onClick={() => void load()}
          disabled={loading}
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {loading && (
        <p className="mn-customer-allowance__status" role="status">
          Loading customer allowance…
        </p>
      )}
      {!loading && error && (
        <div className="mn-customer-allowance__error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}
      {!loading && allowance && (
        <>
          <div
            className={`mn-customer-allowance__policy-note ${allowance.profileResolution.tierPolicyStatus === 'TIER_POLICY_ENFORCED' ? 'is-ready' : allowance.profileResolution.tierPolicyStatus === 'TIER_POLICY_DISABLED' ? 'is-neutral' : 'is-warning'}`}
            role="note"
          >
            {allowance.profileResolution.tierPolicyStatus === 'TIER_POLICY_ENFORCED'
              ? 'Includes active customer assignments and the institution-approved KYC tier rules.'
              : allowance.profileResolution.tierPolicyStatus === 'TIER_POLICY_DISABLED'
                ? 'KYC level limits are switched off on this copy.'
                : 'Some of this customer’s limits could not be worked out, so the figures below are not complete.'}
          </div>

          <div className="mn-customer-allowance__grid">
            {allowance.products.map((product) => (
              <ProductCard key={`${product.product}:${product.direction}`} product={product} />
            ))}
          </div>

          <section className="mn-customer-allowance__shared" aria-label="Daily total">
            <div>
              <h3>Shared daily outbound allowance</h3>
              <p>The most they can send in one day, all services together.</p>
            </div>
            {allowance.sharedDailyOutbound.status === 'NOT_ENFORCED' ? (
              <p className="mn-customer-allowance__shared-state">Switched off</p>
            ) : allowance.sharedDailyOutbound.status === 'CONFIGURATION_REQUIRED' ? (
              <p className="mn-customer-allowance__shared-state is-warning">
                Switched on, but no amount is set
              </p>
            ) : (
              <dl className="mn-customer-allowance__shared-values">
                <Metric
                  label="Daily cap"
                  value={formatFinancialAmount(
                    allowance.sharedDailyOutbound.limitMinor!,
                    allowance.currency,
                  )}
                />
                <Metric
                  label="Used"
                  value={formatFinancialAmount(
                    allowance.sharedDailyOutbound.usedMinor!,
                    allowance.currency,
                  )}
                />
                <Metric
                  label="Reserved"
                  value={formatFinancialAmount(
                    allowance.sharedDailyOutbound.reservedMinor!,
                    allowance.currency,
                  )}
                />
                <Metric
                  label="Remaining"
                  value={formatFinancialAmount(
                    allowance.sharedDailyOutbound.remainingMinor!,
                    allowance.currency,
                  )}
                />
                <div className="mn-customer-allowance__metric mn-customer-allowance__metric--reset">
                  <dt>Resets</dt>
                  <dd>{resetLabel(allowance.sharedDailyOutbound.windowResetsAt!)}</dd>
                </div>
              </dl>
            )}
          </section>
          <p className="mn-customer-allowance__asof">
            Finished {resetLabel(allowance.asOf)} (Lagos time). For information only.
          </p>
        </>
      )}
    </section>
  );
};

const ProductCard: React.FC<{ product: StaffCustomerLimitProduct }> = ({ product }) => {
  const currency = product.currency;
  const unlimited = new Set(product.unlimitedDimensions);
  const unlimitedWindowDimensions = product.unlimitedDimensions.filter((dimension) =>
    WINDOWED_DIMENSIONS.has(dimension),
  );
  const dimensionLabel = (dimension: string, numeric: string | null, suffix?: string) => {
    if (unlimited.has(dimension)) return 'Unlimited';
    if (numeric === null) return product.configured ? 'Not limited' : 'Not set up';
    return `${formatFinancialAmount(numeric, currency)}${suffix ?? ''}`;
  };

  return (
    <article className="mn-customer-allowance__product">
      <header>
        <div>
          <p className="mn-customer-allowance__eyebrow">
            {product.direction === 'OUTGOING' ? 'OUTBOUND' : 'INBOUND'}
          </p>
          <h3>{productLabel(product.product)}</h3>
        </div>
        <span
          className={`mn-customer-allowance__badge ${product.configured ? 'is-configured' : 'is-unconfigured'}`}
        >
          {product.configured ? 'Limit set' : 'No limit set'}
        </span>
      </header>
      {!product.configured ? null : (
        <>
          <dl className="mn-customer-allowance__limits">
            <Metric
              label="Least each time"
              value={dimensionLabel('MIN_AMOUNT_PER_TX', product.perTransactionMinMinor)}
            />
            <Metric
              label="Most each time"
              value={dimensionLabel('MAX_AMOUNT_PER_TX', product.perTransactionMaxMinor)}
            />
            {product.direction === 'INCOMING' && (
              <Metric
                label="Most they can keep"
                value={dimensionLabel('WALLET_BALANCE_MAX', product.walletBalanceMaxMinor)}
              />
            )}
          </dl>
          {product.windows.length > 0 || unlimitedWindowDimensions.length > 0 ? (
            <div className="mn-customer-allowance__windows">
              {product.windows.map((window) => (
                <div className="mn-customer-allowance__window" key={window.dimension}>
                  <div className="mn-customer-allowance__window-title">
                    <strong>{windowName(window.period, window.kind)}</strong>
                    <span>{windowAmount(window)}</span>
                  </div>
                  <p>{usedAmount(window)}</p>
                  <p>
                    <strong>Remaining:</strong> {remainingAmount(window)}
                  </p>
                  <small>Resets {resetLabel(window.windowResetsAt)}</small>
                </div>
              ))}
              {unlimitedWindowDimensions.map((dimension) => (
                <div className="mn-customer-allowance__window" key={dimension}>
                  <div className="mn-customer-allowance__window-title">
                    <strong>{windowDimensionLabel(dimension)}</strong>
                    <span>Unlimited</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="mn-customer-allowance__empty">No daily or monthly limit.</p>
          )}
        </>
      )}
    </article>
  );
};

const Metric: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="mn-customer-allowance__metric">
    <dt>{label}</dt>
    <dd>{value}</dd>
  </div>
);
