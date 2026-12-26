import React, { useEffect, useState } from 'react';

import { ApiClient } from '../../services/api-client';
import { kobo, naira } from './pricing-wizard';

const AMOUNTS = [
  ['MAX_AMOUNT_PER_TX', 'Most in one transfer', '50,000'],
  ['DAILY_AMOUNT', 'Most in one day', '100,000'],
  ['WEEKLY_AMOUNT', 'Most in one week', '500,000'],
  ['MONTHLY_AMOUNT', 'Most in one month', '2,000,000'],
  ['YEARLY_AMOUNT', 'Most in one year', '20,000,000'],
  ['MIN_AMOUNT_PER_TX', 'Smallest transfer allowed', '100'],
] as const;
type Dimension = (typeof AMOUNTS)[number][0];
type Values = Partial<Record<Dimension, string>>;

export interface LimitTarget {
  id: string;
  name: string;
  /** Set for an agent class: the name its set of limits is kept under. Its id is the class id. */
  agents?: string;
}
interface Rule {
  id: string;
  product: string;
  dimension: string;
  limitValueMinor: string | null;
  isActive: boolean;
  version?: number;
}

export const EVERYONE: LimitTarget = { id: '', name: 'Every customer' };
/** Each class keeps its limits in one profile, named after the class. */
export const profileFor = (target: LimitTarget) => ({
  code: target.agents
    ? target.agents
    : target.id
      ? `${target.id}_LIMITS`.slice(0, 80)
      : 'ALL_CUSTOMERS_LIMITS',
  name: target.id ? `${target.name} limits` : 'Limits for every customer',
});

/** The amounts that were filled in, in kobo, or the first thing that is wrong with them. */
export function limitAmounts(values: Values): {
  rows: Array<{ dimension: Dimension; label: string; minor: bigint }>;
  problem: string;
} {
  const rows: Array<{ dimension: Dimension; label: string; minor: bigint }> = [];
  for (const [dimension, label] of AMOUNTS) {
    const typed = values[dimension]?.trim();
    if (!typed) continue;
    const minor = kobo(typed);
    if (minor === null)
      return { rows: [], problem: `“${label}” must be an amount in naira, for example 50,000.` };
    rows.push({ dimension, label, minor });
  }
  const least = rows.find((row) => row.dimension === 'MIN_AMOUNT_PER_TX')?.minor;
  const most = rows.filter((row) => row.dimension !== 'MIN_AMOUNT_PER_TX');
  if (least !== undefined && most.some((row) => row.minor < least))
    return { rows: [], problem: 'The smallest transfer is bigger than one of the other amounts.' };
  for (let index = 1; index < most.length; index += 1)
    if (most[index]!.minor < most[index - 1]!.minor)
      return {
        rows: [],
        problem: `“${most[index]!.label}” is smaller than “${most[index - 1]!.label}”.`,
      };
  return { rows, problem: '' };
}

const plainNaira = (minor: string) => naira(BigInt(minor)).slice(1);
/** The amounts in use, as they stand in the boxes. */
function amountsOf(rows: Rule[]): Values {
  const known: Values = {};
  for (const [dimension] of AMOUNTS) {
    const minor = rows.find((row) => row.dimension === dimension)?.limitValueMinor;
    if (minor) known[dimension] = plainNaira(minor);
  }
  return known;
}
const statusOf = (error: unknown) => (error as { status?: number })?.status;

/** Everything about limits on one page. Each amount is approved by a second person. */
export const LimitWizard: React.FC<{
  initialClass?: LimitTarget;
  onClose: () => void;
  onSent: () => void;
}> = ({ initialClass, onClose, onSent }) => {
  const [targets, setTargets] = useState<LimitTarget[]>(
    initialClass ? [EVERYONE, initialClass] : [EVERYONE],
  );
  const [targetId, setTargetId] = useState(initialClass?.id ?? '');
  const [services, setServices] = useState<LimitTarget[]>([]);
  const [service, setService] = useState('WALLET_TO_BANK');
  const [values, setValues] = useState<Values>({});
  const [current, setCurrent] = useState<Rule[] | null>(null);
  const [profileExists, setProfileExists] = useState(false);
  /** True when the boxes start from the amounts for every customer, because this class has none. */
  const [copied, setCopied] = useState(false);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Dimension[]>([]);
  const [finished, setFinished] = useState(0);

  const target = targets.find((row) => row.id === targetId) ?? EVERYONE;
  const profile = profileFor(target);

  useEffect(() => {
    let live = true;
    ApiClient.get<{ data?: Array<Record<string, unknown>> }>('/internal/products?page=1&limit=100')
      .then((page) => {
        if (!live) return;
        const rows = (page?.data ?? [])
          .filter((row) => row.domain !== 'FINANCE')
          .map((row) => ({ id: String(row.code), name: String(row.name ?? row.code) }));
        setServices(rows);
      })
      .catch(() => live && setProblem('The services could not be loaded.'));
    ApiClient.get<{ items?: Array<{ code?: string; name?: string }> }>(
      '/internal/fee-rules/target-options/customer-classes',
    )
      .then((page) => {
        if (!live) return;
        const rows = (page?.items ?? []).map((row) => ({
          id: String(row.code ?? ''),
          name: String(row.name ?? row.code ?? ''),
        }));
        setTargets((known) => [EVERYONE, ...rows, ...known.filter((row) => row.agents)]);
      })
      .catch(() => undefined);
    ApiClient.get<{ items?: Array<{ id?: string; name?: string; limitsCode?: string }> }>(
      '/internal/fee-rules/target-options/agent-classes',
    )
      .then((page) => {
        if (!live || !Array.isArray(page?.items)) return;
        const agents = page.items.flatMap((row) =>
          row.limitsCode
            ? [
                {
                  id: String(row.id ?? ''),
                  name: String(row.name ?? ''),
                  agents: row.limitsCode,
                },
              ]
            : [],
        );
        setTargets((known) => [...known.filter((row) => !row.agents), ...agents]);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  // Show what is set now, so staff change numbers instead of guessing them.
  useEffect(() => {
    let live = true;
    setCurrent(null);
    setValues({});
    setDone([]);
    setProblem('');
    setCopied(false);
    /** A class with nothing of its own starts from everyone's amounts, so none is lost by mistake. */
    const startFromEveryone = async () => {
      if (!targetId || target.agents) return;
      try {
        const page = await ApiClient.get<{ data?: Rule[] } | Rule[]>(
          `/internal/limit-profiles/${encodeURIComponent(profileFor(EVERYONE).code)}/rules?page=1&limit=100`,
        );
        if (!live) return;
        const start = amountsOf(
          (Array.isArray(page) ? page : (page?.data ?? [])).filter(
            (row) => row.product === service && row.isActive,
          ),
        );
        if (Object.keys(start).length === 0) return;
        setValues(start);
        setCopied(true);
      } catch {
        // The boxes stay empty; staff can still type every amount.
      }
    };
    // Asked for first: the list of rules is simply empty when the profile does not exist yet.
    ApiClient.get<unknown>(`/internal/limit-profiles/${encodeURIComponent(profile.code)}`)
      .then(() =>
        ApiClient.get<{ data?: Rule[] } | Rule[]>(
          `/internal/limit-profiles/${encodeURIComponent(profile.code)}/rules?page=1&limit=100`,
        ),
      )
      .then((page) => {
        if (!live) return;
        const rows = (Array.isArray(page) ? page : (page?.data ?? [])).filter(
          (row) => row.product === service && row.isActive,
        );
        setProfileExists(true);
        setCurrent(rows);
        setValues(amountsOf(rows));
        if (rows.length === 0) void startFromEveryone();
      })
      .catch((error) => {
        if (!live) return;
        if (statusOf(error) === 404) {
          setProfileExists(false);
          setCurrent([]);
          void startFromEveryone();
        } else setProblem('The limits in use now could not be loaded. Close this and try again.');
      });
    return () => {
      live = false;
    };
  }, [profile.code, service, target.agents, targetId]);

  const send = async () => {
    const amounts = limitAmounts(values);
    if (amounts.problem) return setProblem(amounts.problem);
    if (!reason.trim()) return setProblem('Say why, in a few words.');
    const ruleOf = (dimension: string) => current?.find((row) => row.dimension === dimension);
    const changed = amounts.rows.filter(
      (row) =>
        !done.includes(row.dimension) &&
        ruleOf(row.dimension)?.limitValueMinor !== row.minor.toString(),
    );
    // A box that had an amount and is now empty takes that limit away.
    const removed = (current ?? []).filter(
      (rule) =>
        !done.includes(rule.dimension as Dimension) &&
        AMOUNTS.some(([dimension]) => dimension === rule.dimension) &&
        !values[rule.dimension as Dimension]?.trim(),
    );
    if (changed.length + removed.length === 0)
      return setProblem(
        amounts.rows.length === 0 ? 'Fill in at least one amount.' : 'Nothing has changed.',
      );
    setBusy(true);
    setProblem('');
    const sent = [...done];
    try {
      if (!profileExists) {
        await ApiClient.post('/internal/limit-profiles', {
          code: profile.code,
          name: profile.name,
          description: null,
          kind: target.agents ? 'AGENT' : 'CUSTOMER',
          status: 'ACTIVE',
          enabled: true,
          configurationStatus: 'CONFIGURED',
        });
        setProfileExists(true);
      }
      const given = await ApiClient.get<{ data?: unknown[]; total?: number }>(
        `/internal/limit-assignments?page=1&limit=1&limitProfileCode=${encodeURIComponent(profile.code)}`,
      );
      if (!given?.data?.length)
        await ApiClient.post('/internal/limit-assignments', {
          limitProfileCode: profile.code,
          subjectType: target.agents ? 'AGENT_CLASS' : target.id ? 'SEGMENT' : 'GLOBAL',
          ...(target.agents
            ? { subjectId: target.id }
            : target.id
              ? { segmentCode: target.id }
              : {}),
          precedence: target.id ? 10 : 0,
          // Starts by itself with the first approved amount, so nobody is left without limits.
          isActive: false,
        });
      for (const row of changed) {
        const rule = ruleOf(row.dimension);
        const receipt = rule
          ? await ApiClient.patch<{ status?: string }>(
              `/internal/limit-rules/${encodeURIComponent(rule.id)}`,
              {
                limitValueMinor: row.minor.toString(),
                version: rule.version,
                reason: reason.trim(),
              },
            )
          : await ApiClient.post<{ status?: string }>(
              `/internal/limit-profiles/${encodeURIComponent(profile.code)}/rules`,
              {
                product: service,
                currency: 'NGN',
                dimension: row.dimension,
                limitValueMinor: row.minor.toString(),
                effectiveFrom: new Date().toISOString(),
                isActive: true,
                reason: reason.trim(),
              },
            );
        if (receipt?.status !== 'REQUESTED') throw new Error('not confirmed');
        sent.push(row.dimension);
        setDone([...sent]);
      }
      for (const rule of removed) {
        const receipt = await ApiClient.patch<{ status?: string }>(
          `/internal/limit-rules/${encodeURIComponent(rule.id)}`,
          { isActive: false, version: rule.version, reason: reason.trim() },
        );
        if (receipt?.status !== 'REQUESTED') throw new Error('not confirmed');
        sent.push(rule.dimension as Dimension);
        setDone([...sent]);
      }
      setFinished(changed.length + removed.length);
      onSent();
    } catch (error) {
      const status = statusOf(error);
      const known = typeof status === 'number' && status >= 400 && status < 500;
      setProblem(
        `${sent.length} sent. ${
          known && error instanceof Error && error.message
            ? error.message
            : 'The connection was lost. Look in Approvals before you send the rest.'
        }`,
      );
    } finally {
      setBusy(false);
    }
  };

  if (finished)
    return (
      <section className="cm-create-panel pricing-wizard" aria-label="Set limits">
        <h2 tabIndex={-1}>Sent for approval</h2>
        <p role="status">
          A finance controller now has to approve{' '}
          {finished === 1 ? 'this limit' : `these ${finished} limits`} in Approvals. They start to
          work for {target.name.toLowerCase()} straight after that.
        </p>
        <button type="button" className="cm-button cm-button-primary" onClick={onClose}>
          Done
        </button>
      </section>
    );

  return (
    <section
      className="cm-create-panel cm-registration-wizard agent-wizard pricing-wizard"
      aria-label="Set limits"
    >
      <div className="cm-wizard-heading">
        <div>
          <h2>Set limits{initialClass ? ` for ${initialClass.name}` : ''}</h2>
          <p>
            Fill in only the boxes you want. An empty box means no limit of that kind.
            {target.agents
              ? ' Agents cannot use a service until it has at least one limit here.'
              : target.id
                ? ` Once ${target.name} has its own limits, the limits for every customer stop applying to it, so set each service it uses.`
                : ''}
          </p>
        </div>
        <button
          type="button"
          className="cm-button cm-button-secondary"
          disabled={busy}
          onClick={onClose}
        >
          Close
        </button>
      </div>
      <form
        noValidate
        aria-label="Limit details"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <fieldset className="pricing-plain" disabled={busy}>
          <div className="pricing-fields">
            {initialClass ? null : (
              <label>
                Who
                <select value={targetId} onChange={(event) => setTargetId(event.target.value)}>
                  {targets.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.agents ? `Agents: ${row.name}` : row.id ? `${row.name} class` : row.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Service
              <select value={service} onChange={(event) => setService(event.target.value)}>
                {services.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <h3>Limits</h3>
          {copied ? (
            <p role="status">
              {target.name} has no limits of its own here yet, so the boxes start with the amounts
              for every customer. Change the ones that should be different.
            </p>
          ) : null}
          <div className="pricing-fields">
            {AMOUNTS.map(([dimension, label, hint]) => (
              <label key={dimension}>
                {label} (₦)
                <input
                  inputMode="decimal"
                  value={values[dimension] ?? ''}
                  placeholder={current === null ? 'Loading…' : `For example ${hint}`}
                  disabled={current === null || done.includes(dimension)}
                  onChange={(event) => {
                    setValues((before) => ({ ...before, [dimension]: event.target.value }));
                    setProblem('');
                  }}
                />
              </label>
            ))}
          </div>
          <label>
            Why are you making this change?
            <input
              value={reason}
              maxLength={500}
              placeholder="For example, new limits for January"
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
        </fieldset>
        {problem ? (
          <p className="cm-error" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="cm-actions-row">
          <button
            type="submit"
            className="cm-button cm-button-primary"
            disabled={busy || current === null}
          >
            {busy ? 'Sending…' : 'Send for approval'}
          </button>
        </div>
      </form>
    </section>
  );
};
