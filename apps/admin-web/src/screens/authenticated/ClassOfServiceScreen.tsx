import React, { useCallback, useEffect, useState } from 'react';

import { commissionRate } from '../../components/CommissionTerms';
import { Button, PageHeader } from '../../design-system/primitives';
import { ErrorState, LoadingState } from '../../design-system/workflow-states';
import { ApiClient } from '../../services/api-client';
import { plainWords } from '../../utils/plain-words';
import { useAuthStore } from '../../store/auth-store';
import { canStart } from '../../utils/can-start';
import { EVERYONE, LimitWizard, profileFor, type LimitTarget } from './LimitWizard';
import { PricingWizard } from './PricingWizard';
import { bandWords, plainNaira, type Band } from './pricing-wizard';

type Row = Record<string, unknown>;
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const rowsOf = (page: unknown): Row[] =>
  Array.isArray(page)
    ? (page as Row[])
    : (((page as { data?: Row[]; items?: Row[] })?.data ??
        (page as { items?: Row[] })?.items ??
        []) as Row[]);

/** Every row, 100 at a time. A few classes with every kind of limit already pass 100. */
async function everyRow(path: string): Promise<Row[]> {
  const all: Row[] = [];
  for (let page = 1; page <= 20; page += 1) {
    const rows = rowsOf(await ApiClient.get<unknown>(`${path}&page=${page}&limit=100`));
    all.push(...rows);
    if (rows.length < 100) break;
  }
  return all;
}

const LIMIT_WORDS: Array<[string, string]> = [
  ['MIN_AMOUNT_PER_TX', 'smallest transfer'],
  ['MAX_AMOUNT_PER_TX', 'in one transfer'],
  ['DAILY_AMOUNT', 'in one day'],
  ['WEEKLY_AMOUNT', 'in one week'],
  ['MONTHLY_AMOUNT', 'in one month'],
  ['YEARLY_AMOUNT', 'in one year'],
];
/** Rules in force now or still to come; ended and switched-off ones are history. */
const live = (row: Row, now = Date.now()) =>
  row.isActive === true && (!row.effectiveTo || Date.parse(text(row.effectiveTo)) > now);

const withVat = (words: string, fee: Row) =>
  words === 'Free' || !fee.vatBps ? words : `${words}, plus ${Number(fee.vatBps) / 100}% VAT`;
export const feeWords = (fee: Row) => {
  if (Array.isArray(fee.amountBands))
    return withVat(bandWords(fee.amountBands as Band[]).join(' · '), fee);
  const flat = text(fee.flatFeeMinor);
  const rate = typeof fee.percentageBps === 'number' ? fee.percentageBps : 0;
  const parts = [
    flat && flat !== '0' ? plainNaira(flat) : '',
    rate ? commissionRate(rate) : '',
  ].filter(Boolean);
  const bounds = [
    fee.minimumFeeMinor ? `at least ${plainNaira(fee.minimumFeeMinor)}` : '',
    fee.maximumFeeMinor ? `at most ${plainNaira(fee.maximumFeeMinor)}` : '',
  ].filter(Boolean);
  return withVat(
    (parts.join(' plus ') || 'Free') + (bounds.length ? `, ${bounds.join(' and ')}` : ''),
    fee,
  );
};

/** One page for what each class of customer pays and how much they can send. */
export const ClassOfServiceScreen: React.FC = () => {
  const principal = useAuthStore((state) => state.principal);
  const canFee = canStart(principal, 'fee_rule.create');
  const canLimit = canStart(principal, 'limit.modify');
  const [classes, setClasses] = useState<LimitTarget[]>([]);
  const [services, setServices] = useState<LimitTarget[]>([]);
  const [fees, setFees] = useState<Row[]>([]);
  const [limits, setLimits] = useState<Row[]>([]);
  /** Classes that have moved to limits of their own; everyone's limits no longer reach them. */
  const [ownLimitClasses, setOwnLimitClasses] = useState<string[]>([]);
  /** Which KYC levels start in which class. */
  const [levels, setLevels] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState('');
  const [editing, setEditing] = useState<{ what: 'fee' | 'limit'; target: LimitTarget } | null>(
    null,
  );

  const load = useCallback(async () => {
    setLoading(true);
    setProblem('');
    try {
      const [classPage, productPage, feeRows, limitRows, linkRows, levelPage] = await Promise.all([
        ApiClient.get<unknown>(
          canFee
            ? '/internal/fee-rules/target-options/customer-classes'
            : '/internal/customer-classes',
        ).catch(() => []),
        ApiClient.get<unknown>('/internal/products?page=1&limit=100'),
        everyRow('/internal/fee-rules?isActive=true'),
        everyRow('/internal/limit-rules?isActive=true'),
        everyRow('/internal/limit-assignments?subjectType=SEGMENT&isActive=true').catch(() => []),
        // Staff who set fees get the levels with the list of classes; everyone else reads them here.
        canFee
          ? null
          : ApiClient.get<{ mappings?: Row[] }>('/internal/customer-classes/tier-defaults').catch(
              () => null,
            ),
      ]);
      const known = rowsOf(classPage).map((row) => ({
        id: text(row.code),
        name: text(row.name) || text(row.code),
      }));
      // A login that may not read the list of classes still sees every class with its own fee.
      const used = [...new Set(feeRows.map((row) => text(row.customerClassCode)))].filter(
        (code) => code && !known.some((row) => row.id === code),
      );
      setClasses([...known, ...used.map((code) => ({ id: code, name: plainWords(code) }))]);
      setServices(
        rowsOf(productPage)
          .filter((row) => row.domain !== 'FINANCE')
          .map((row) => ({ id: text(row.code), name: text(row.name) || text(row.code) })),
      );
      setLevels([
        ...(levelPage?.mappings ?? []).filter(
          (row) => row.status === 'APPROVED' && row.classUsable,
        ),
        ...rowsOf(classPage).flatMap((row) =>
          Array.isArray(row.kycLevels)
            ? (row.kycLevels as string[]).map((tier) => ({ tier, classCode: row.code }))
            : [],
        ),
      ]);
      setOwnLimitClasses(linkRows.map((row) => text(row.segmentCode)));
      setFees(feeRows.filter((row) => live(row)));
      setLimits(limitRows.filter((row) => live(row)));
    } catch {
      setProblem('The fees and limits could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [canFee]);
  useEffect(() => {
    void load();
  }, [load]);

  const close = () => {
    setEditing(null);
    void load();
  };
  if (editing?.what === 'fee')
    return (
      <div className="layout-screen">
        <PricingWizard
          kind="fees"
          {...(editing.target.id ? { initialClass: editing.target } : {})}
          onClose={close}
          onSent={() => undefined}
        />
      </div>
    );
  if (editing?.what === 'limit')
    return (
      <div className="layout-screen">
        <LimitWizard initialClass={editing.target} onClose={close} onSent={() => undefined} />
      </div>
    );

  const serviceName = (code: unknown) =>
    services.find((row) => row.id === code)?.name ?? text(code);
  /** The winning fee for each service: the highest priority among rules for these same people. */
  const feesFor = (target: LimitTarget) => {
    const best = new Map<string, Row>();
    for (const row of fees.filter((fee) => text(fee.customerClassCode) === target.id)) {
      const now = best.get(text(row.productCode));
      if (!now || Number(row.priority) > Number(now.priority)) best.set(text(row.productCode), row);
    }
    return [...best.values()];
  };
  const limitsFor = (target: LimitTarget) => {
    const own = limits.filter((row) => row.limitProfileCode === profileFor(target).code);
    return [...new Set(own.map((row) => text(row.product)))].map((product) => ({
      product,
      parts: LIMIT_WORDS.flatMap(([dimension, words]) => {
        const row = own.find((item) => item.product === product && item.dimension === dimension);
        return row ? [`${plainNaira(row.limitValueMinor)} ${words}`] : [];
      }),
    }));
  };

  return (
    <section className="class-service" aria-label="Class of service">
      <PageHeader
        breadcrumb={['Pricing', 'Class of service']}
        title="Class of service"
        description="A customer’s KYC level gives them a class. The class decides what they pay and how much they can send."
      />
      {!canFee && !canLimit ? (
        <p className="mn-hint-box" role="note">
          Your role can look here but cannot start a change. To allow it, tick “Set a new fee” or
          “Set limits” on the role under Staff, then Staff roles.
        </p>
      ) : null}
      {problem ? (
        <ErrorState title={problem} description="Try again." onRetry={() => void load()} />
      ) : loading ? (
        <LoadingState label="Loading fees and limits…" rows={4} />
      ) : (
        <div className="class-service__cards">
          {[EVERYONE, ...classes].map((target) => {
            const ownFees = feesFor(target);
            const ownLimits = limitsFor(target);
            const starts = levels
              .filter((row) => target.id && row.classCode === target.id)
              .map((row) => plainWords(text(row.tier)));
            // Once a class has limits of its own, everyone's limits no longer apply to it.
            const ownOnly = Boolean(target.id) && ownLimitClasses.includes(target.id);
            const notCovered = ownOnly
              ? limitsFor(EVERYONE).filter(
                  (item) => !ownLimits.some((own) => own.product === item.product),
                )
              : [];
            return (
              <article key={target.id || 'everyone'} className="class-service__card">
                <h2>{target.name}</h2>
                {starts.length > 0 ? (
                  <p className="class-service__starts">
                    Customers get this class automatically at KYC {starts.join(', ')}.
                  </p>
                ) : null}
                <p className="class-service__hint">
                  {target.id
                    ? ownOnly
                      ? 'A fee not set here follows “Every customer”. The limits are only the ones shown here.'
                      : 'Anything not set here follows “Every customer”.'
                    : 'Used for customers whose class has nothing of its own.'}
                </p>
                <div className="class-service__half">
                  <div className="class-service__row">
                    <h3>Fees</h3>
                    {canFee ? (
                      <Button
                        size="sm"
                        aria-label={`Set a fee for ${target.name}`}
                        onClick={() => setEditing({ what: 'fee', target })}
                      >
                        Set fee
                      </Button>
                    ) : null}
                  </div>
                  {ownFees.length === 0 ? (
                    <p>
                      {target.id ? 'Same as every customer.' : 'No fee set. Everything is free.'}
                    </p>
                  ) : (
                    <dl>
                      {ownFees.map((fee) => (
                        <div key={text(fee.id)}>
                          <dt>{serviceName(fee.productCode)}</dt>
                          <dd>{feeWords(fee)}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
                <div className="class-service__half">
                  <div className="class-service__row">
                    <h3>Limits</h3>
                    {canLimit ? (
                      <Button
                        size="sm"
                        aria-label={`Set limits for ${target.name}`}
                        onClick={() => setEditing({ what: 'limit', target })}
                      >
                        Set limits
                      </Button>
                    ) : null}
                  </div>
                  {ownLimits.length === 0 ? (
                    <p>{target.id && !ownOnly ? 'Same as every customer.' : 'No limits set.'}</p>
                  ) : (
                    <dl>
                      {ownLimits.map((item) => (
                        <div key={item.product}>
                          <dt>{serviceName(item.product)}</dt>
                          <dd>
                            {item.parts.map((part) => (
                              <span key={part}>{part}</span>
                            ))}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {notCovered.length > 0 ? (
                    <p role="note">
                      No limit in this class for{' '}
                      {notCovered.map((item) => serviceName(item.product)).join(', ')}. Press Set
                      limits to add it.
                    </p>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
