import React, { useEffect, useRef, useState } from 'react';

import { ApiClient } from '../../services/api-client';
import { plainWords } from '../../utils/plain-words';
import {
  PRICING_STEPS,
  bandStart,
  basisPoints,
  emptyPricing,
  kobo,
  naira,
  nextPriority,
  pricingExample,
  pricingPayload,
  pricingProblem,
  pricingSentence,
  type ExistingRule,
  type PricingForm,
  type PricingKind,
} from './pricing-wizard';

interface Choice {
  id: string;
  name: string;
}
interface Receipt {
  approvalId?: string;
  id?: string;
  status?: string;
}

const SERVICE_HINTS: Record<string, string> = {
  WALLET_TRANSFER: 'From one MonieNaija customer to another',
  WALLET_TO_BANK: 'From MonieNaija to any other bank',
  BANK_TO_WALLET: 'From another bank into MonieNaija',
  CASH_TO_WALLET: 'Customer pays cash in with an agent',
  WALLET_TO_CASH: 'Customer collects cash from an agent',
  CASH_TO_CASH: 'Cash sent and collected through agents',
  CUSTOMER_FUNDING: 'Money added by staff',
  AGENT_FUNDING: 'Money added to an agent',
  AGENT_DEFUNDING: 'Money taken back from an agent',
};
/** Services customers and agents use come first; staff-only money movements come last. */
const ORDER = [
  'WALLET_TO_BANK',
  'WALLET_TRANSFER',
  'WALLET_TO_CASH',
  'CASH_TO_WALLET',
  'CASH_TO_CASH',
  'BANK_TO_WALLET',
];
const rank = (code: string) => (ORDER.includes(code) ? ORDER.indexOf(code) : ORDER.length);

async function services(): Promise<Array<Choice & { enabled: boolean }>> {
  const page = await ApiClient.get<{ data?: Array<Record<string, unknown>> }>(
    '/internal/products?page=1&limit=100',
  );
  return (page?.data ?? [])
    .map((row) => ({
      id: String(row.code ?? ''),
      name: String(row.name ?? row.code ?? ''),
      enabled: row.enabled === true && row.status === 'ACTIVE',
    }))
    .filter((row) => row.id)
    .sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
}

async function classes(kind: PricingKind): Promise<Choice[]> {
  if (kind === 'fees') {
    const page = await ApiClient.get<{ items?: Array<{ code?: string; name?: string }> }>(
      '/internal/fee-rules/target-options/customer-classes',
    );
    return (page?.items ?? []).map((row) => ({
      id: String(row.code ?? ''),
      name: String(row.name ?? row.code ?? ''),
    }));
  }
  const rows = await ApiClient.get<Array<Record<string, unknown>>>('/internal/agents/classes');
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row.isActive === true)
    .map((row) => ({ id: String(row.id), name: String(row.name ?? row.code) }));
}

/** Step-by-step fee and commission form. It asks for a change; a second person approves it. */
export const PricingWizard: React.FC<{
  kind: PricingKind;
  /** Start with a class already chosen, when opened from that class. */
  initialClass?: Choice;
  onClose: () => void;
  onSent: (receipt: Receipt) => void;
}> = ({ kind, initialClass, onClose, onSent }) => {
  const noun = kind === 'fees' ? 'fee' : 'commission';
  const [form, setForm] = useState<PricingForm>(() => ({
    ...emptyPricing(),
    ...(initialClass
      ? { who: 'class' as const, classId: initialClass.id, className: initialClass.name }
      : {}),
  }));
  const [step, setStep] = useState(0);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [unsure, setUnsure] = useState(false);
  const [serviceList, setServiceList] = useState<Array<Choice & { enabled: boolean }> | null>(null);
  const [classList, setClassList] = useState<Choice[] | null>(initialClass ? [initialClass] : null);
  const [loadProblem, setLoadProblem] = useState('');
  const [classProblem, setClassProblem] = useState('');
  const [example, setExample] = useState('10000');
  const heading = useRef<HTMLHeadingElement>(null);
  const change = (patch: Partial<PricingForm>) => {
    setForm((current) => ({ ...current, ...patch }));
    setProblem('');
  };
  const goTo = (next: number) => {
    setStep(next);
    setProblem('');
    requestAnimationFrame(() => heading.current?.focus());
  };

  useEffect(() => {
    let live = true;
    services()
      .then((rows) => live && setServiceList(rows))
      .catch(() => live && setLoadProblem('The list of services could not be loaded.'));
    classes(kind)
      .then((rows) => live && setClassList(rows))
      .catch(() => {
        if (!live) return;
        setClassList((current) => current ?? []);
        setClassProblem('Your login cannot see the list of classes.');
      });
    return () => {
      live = false;
    };
  }, [kind]);

  const send = async () => {
    setBusy(true);
    setProblem('');
    try {
      const existing = await ApiClient.get<{ data?: ExistingRule[] }>(
        `/internal/${kind === 'fees' ? 'fee' : 'commission'}-rules?productCode=${encodeURIComponent(form.productCode)}&page=1&limit=100`,
      );
      const priority = nextPriority(existing?.data ?? [], form.who === 'class' ? form.classId : '');
      const receipt = await ApiClient.post<Receipt>(
        `/internal/${kind === 'fees' ? 'fee' : 'commission'}-rules`,
        pricingPayload(form, kind, priority, new Date()),
      );
      if (!(receipt?.approvalId ?? receipt?.id) || receipt.status !== 'REQUESTED') {
        setUnsure(true);
        return;
      }
      setSent(true);
      onSent(receipt);
    } catch (error) {
      const status = (error as { status?: number })?.status;
      if (typeof status === 'number' && status >= 400 && status < 500)
        setProblem(
          error instanceof Error && error.message ? error.message : `The ${noun} was not accepted.`,
        );
      else setUnsure(true);
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const missing = pricingProblem(step, form, kind);
    if (missing) {
      setProblem(missing);
      return;
    }
    if (step < PRICING_STEPS.length - 1) goTo(step + 1);
    else void send();
  };

  const amount = kobo(example);
  const worked = amount === null ? null : pricingExample(form, kind, amount);
  const hasAmount = !pricingProblem(1, form, kind);
  const percentOnly = form.how === 'percent' || (kind === 'fees' && form.how === 'both');
  const who =
    form.who === 'class' ? form.className : kind === 'fees' ? 'Every customer' : 'Every agent';

  if (sent || unsure)
    return (
      <section className="cm-create-panel pricing-wizard" aria-label={`New ${noun}`}>
        <h2 tabIndex={-1}>{sent ? 'Sent for approval' : 'Not sure it was sent'}</h2>
        <p role="status">
          {sent
            ? `A finance controller now has to approve this ${noun}. They will find it in Approvals. Nothing changes for customers until then.`
            : `The connection was lost while sending. Look in Approvals before you try again, so you do not send it twice.`}
        </p>
        <button type="button" className="cm-button cm-button-primary" onClick={onClose}>
          Done
        </button>
      </section>
    );

  return (
    <section
      className="cm-create-panel cm-registration-wizard agent-wizard pricing-wizard"
      aria-label={`New ${noun}`}
    >
      <div className="cm-wizard-heading">
        <div>
          <h2 ref={heading} tabIndex={-1}>
            New {noun}
          </h2>
          <p>
            {kind === 'fees'
              ? 'Set what customers pay. A second person approves it.'
              : 'Set what agents and partners earn. A second person approves it.'}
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
      <ol className="cm-wizard-stepper" aria-label="Progress">
        {PRICING_STEPS.map((label, index) => (
          <li
            key={label}
            className={index === step ? 'is-active' : index < step ? 'is-visited' : ''}
            aria-current={index === step ? 'step' : undefined}
          >
            <span>{index < step ? '✓' : index + 1}</span>
            <small>{label}</small>
          </li>
        ))}
      </ol>
      <fieldset className="cm-wizard-content" disabled={busy}>
        <form
          className="cm-wizard-form"
          noValidate
          onSubmit={submit}
          aria-label={`${noun} details`}
        >
          {step === 0 ? (
            <div className="pricing-choices" role="radiogroup" aria-label="Which service?">
              <h3>Which service is this {noun} for?</h3>
              {loadProblem ? <p role="alert">{loadProblem}</p> : null}
              {!serviceList && !loadProblem ? <p role="status">Loading services…</p> : null}
              {(serviceList ?? []).map((service) => (
                <label key={service.id} className="pricing-choice">
                  <input
                    type="radio"
                    name="pricing-service"
                    checked={form.productCode === service.id}
                    onChange={() => change({ productCode: service.id, productName: service.name })}
                  />
                  <span>
                    <strong>{service.name}</strong>
                    <small>
                      {SERVICE_HINTS[service.id] ?? plainWords(service.id)}
                      {service.enabled ? '' : ' · switched off now'}
                    </small>
                  </span>
                </label>
              ))}
            </div>
          ) : null}

          {step === 1 ? (
            <div className="pricing-amount">
              {kind === 'commissions' ? (
                <label>
                  Who earns it?
                  <select
                    value={form.recipientType}
                    onChange={(event) =>
                      change({
                        recipientType: event.target.value as PricingForm['recipientType'],
                      })
                    }
                  >
                    <option value="AGENT">The agent</option>
                    <option value="AGGREGATOR">The agent’s group head</option>
                    <option value="PLATFORM">MonieNaija</option>
                  </select>
                </label>
              ) : null}
              <fieldset className="pricing-how">
                <legend>How is it worked out?</legend>
                {(
                  [
                    ['fixed', 'A fixed amount', 'For example ₦50 each time'],
                    ['percent', 'A percentage', 'For example 1.5% of the amount'],
                    ['both', 'Both together', 'For example ₦50 plus 1.5%'],
                    ...(kind === 'fees'
                      ? [['bands', 'By amount range', 'A different fee for each range'] as const]
                      : []),
                  ] as const
                ).map(([value, label, hint]) => (
                  <label key={value} className="pricing-choice">
                    <input
                      type="radio"
                      name="pricing-how"
                      checked={form.how === value}
                      onChange={() => change({ how: value })}
                    />
                    <span>
                      <strong>{label}</strong>
                      <small>{hint}</small>
                    </span>
                  </label>
                ))}
              </fieldset>
              {form.how === 'bands' ? (
                <div className="pricing-bands" role="group" aria-label="Fee for each range">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">From</th>
                        <th scope="col">Up to (₦)</th>
                        <th scope="col">Fee (₦ or %)</th>
                        <th scope="col">
                          <span className="sr-only">Remove</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {form.bands.map((line, index) => {
                        const last = index === form.bands.length - 1;
                        const edit = (patch: Partial<typeof line>) =>
                          change({
                            bands: form.bands.map((row, at) =>
                              at === index ? { ...row, ...patch } : row,
                            ),
                          });
                        return (
                          <tr key={index}>
                            <td>{bandStart(form.bands, index)}</td>
                            <td>
                              {last ? (
                                'and above'
                              ) : (
                                <input
                                  aria-label={`Line ${index + 1}, up to`}
                                  inputMode="decimal"
                                  value={line.upTo}
                                  placeholder={index === 0 ? '5,000' : '50,000'}
                                  onChange={(event) => edit({ upTo: event.target.value })}
                                />
                              )}
                            </td>
                            <td>
                              <input
                                aria-label={`Line ${index + 1}, fee`}
                                value={line.fee}
                                placeholder={last ? '50' : index === 0 ? '10' : '25'}
                                onChange={(event) => edit({ fee: event.target.value })}
                              />
                            </td>
                            <td>
                              {form.bands.length > 2 && !last ? (
                                <button
                                  type="button"
                                  aria-label={`Remove line ${index + 1}`}
                                  onClick={() =>
                                    change({
                                      bands: form.bands.filter((_, at) => at !== index),
                                    })
                                  }
                                >
                                  Remove
                                </button>
                              ) : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {form.bands.length < 20 ? (
                    <button
                      type="button"
                      className="cm-button cm-button-secondary"
                      onClick={() =>
                        change({
                          bands: [
                            ...form.bands.slice(0, -1),
                            { upTo: '', fee: '' },
                            form.bands[form.bands.length - 1]!,
                          ],
                        })
                      }
                    >
                      Add another range
                    </button>
                  ) : null}
                </div>
              ) : null}
              <div className="pricing-fields">
                {form.how === 'fixed' || form.how === 'both' ? (
                  <label>
                    Fixed amount (₦)
                    <input
                      inputMode="decimal"
                      value={form.fixed}
                      placeholder="50"
                      onChange={(event) => change({ fixed: event.target.value })}
                    />
                  </label>
                ) : null}
                {form.how === 'percent' || form.how === 'both' ? (
                  <label>
                    Percentage (%)
                    <input
                      inputMode="decimal"
                      value={form.percent}
                      placeholder="1.5"
                      onChange={(event) => change({ percent: event.target.value })}
                    />
                  </label>
                ) : null}
                {(form.how === 'percent' || form.how === 'both') && kind === 'commissions' ? (
                  <label>
                    Percentage of
                    <select
                      value={form.basis}
                      onChange={(event) =>
                        change({ basis: event.target.value as PricingForm['basis'] })
                      }
                    >
                      <option value="PRINCIPAL">the amount moved</option>
                      <option value="FEE">the fee the customer paid</option>
                    </select>
                  </label>
                ) : null}
                {percentOnly ? (
                  <>
                    <label>
                      Never less than (₦, optional)
                      <input
                        inputMode="decimal"
                        value={form.least}
                        placeholder="10"
                        onChange={(event) => change({ least: event.target.value })}
                      />
                    </label>
                    <label>
                      Never more than (₦, optional)
                      <input
                        inputMode="decimal"
                        value={form.most}
                        placeholder="500"
                        onChange={(event) => change({ most: event.target.value })}
                      />
                    </label>
                  </>
                ) : null}
                {kind === 'fees' ? (
                  <label>
                    VAT on the fee (%)
                    <input
                      inputMode="decimal"
                      value={form.vat}
                      placeholder="7.5"
                      onChange={(event) => change({ vat: event.target.value })}
                    />
                  </label>
                ) : null}
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="pricing-amount">
              <fieldset className="pricing-how">
                <legend>Who does it apply to?</legend>
                <label className="pricing-choice">
                  <input
                    type="radio"
                    name="pricing-who"
                    checked={form.who === 'everyone'}
                    onChange={() => change({ who: 'everyone' })}
                  />
                  <span>
                    <strong>{kind === 'fees' ? 'Every customer' : 'Every agent'}</strong>
                    <small>Unless their class has its own {noun}</small>
                  </span>
                </label>
                <label className="pricing-choice">
                  <input
                    type="radio"
                    name="pricing-who"
                    checked={form.who === 'class'}
                    onChange={() => change({ who: 'class' })}
                  />
                  <span>
                    <strong>{kind === 'fees' ? 'One customer class' : 'One agent class'}</strong>
                    <small>For example a lower price for Premium</small>
                  </span>
                </label>
              </fieldset>
              <div className="pricing-fields">
                {form.who === 'class' ? (
                  <label>
                    Class
                    <select
                      value={form.classId}
                      onChange={(event) =>
                        change({
                          classId: event.target.value,
                          className:
                            classList?.find((item) => item.id === event.target.value)?.name ?? '',
                        })
                      }
                    >
                      <option value="">
                        {classList?.length === 0
                          ? classProblem || 'No classes to choose'
                          : 'Choose a class'}
                      </option>
                      {(classList ?? []).map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label>
                  When does it start?
                  <select
                    value={form.start}
                    onChange={(event) =>
                      change({ start: event.target.value as PricingForm['start'] })
                    }
                  >
                    <option value="approved">As soon as it is approved</option>
                    <option value="date">On a date</option>
                  </select>
                </label>
                {form.start === 'date' ? (
                  <label>
                    Start date
                    <input
                      type="date"
                      value={form.startDate}
                      onChange={(event) => change({ startDate: event.target.value })}
                    />
                  </label>
                ) : null}
              </div>
            </div>
          ) : null}

          {step === 3 ? (
            <>
              <dl className="agent-wizard__check">
                {(
                  [
                    ['Service', 0, form.productName],
                    [kind === 'fees' ? 'Fee' : 'Commission', 1, pricingSentence(form, kind)],
                    ...(kind === 'fees' && form.vat
                      ? [['VAT on the fee', 1, `${form.vat.replace('%', '')}%`] as const]
                      : []),
                    ...(kind === 'commissions'
                      ? [
                          [
                            'Earned by',
                            1,
                            {
                              AGENT: 'The agent',
                              AGGREGATOR: 'The group head',
                              PLATFORM: 'MonieNaija',
                            }[form.recipientType],
                          ] as const,
                        ]
                      : []),
                    ['Applies to', 2, who],
                    [
                      'Starts',
                      2,
                      form.start === 'date' ? form.startDate : 'As soon as it is approved',
                    ],
                  ] as ReadonlyArray<readonly [string, number, string]>
                ).map(([label, from, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                    <button type="button" aria-label={`Change ${label}`} onClick={() => goTo(from)}>
                      Change
                    </button>
                  </div>
                ))}
              </dl>
              <label className="agent-wizard__wide">
                Why are you making this change?
                <input
                  value={form.reason}
                  maxLength={500}
                  placeholder="For example, new price list for January"
                  onChange={(event) => change({ reason: event.target.value })}
                />
              </label>
            </>
          ) : null}

          {(step === 1 || step === 3) && hasAmount ? (
            <div className="pricing-example" role="status">
              <label>
                Try an amount (₦)
                <input
                  inputMode="decimal"
                  value={example}
                  onChange={(event) => setExample(event.target.value)}
                />
              </label>
              <p>
                {worked === null || amount === null ? (
                  kind === 'commissions' && form.basis === 'FEE' ? (
                    'This one depends on the fee the customer paid.'
                  ) : (
                    'Type an amount to see an example.'
                  )
                ) : (
                  <>
                    On {naira(amount)},{' '}
                    {kind === 'fees'
                      ? 'the customer pays a fee of'
                      : `${{ AGENT: 'the agent', AGGREGATOR: 'the aggregator', PLATFORM: 'MonieNaija' }[form.recipientType]} earns`}{' '}
                    <strong>{naira(worked)}</strong>
                    {kind === 'fees' && worked > 0n && (basisPoints(form.vat) ?? 0n) > 0n ? (
                      <>
                        {' '}
                        plus {naira((worked * basisPoints(form.vat)!) / 10_000n)} VAT, so{' '}
                        <strong>
                          {naira(amount + worked + (worked * basisPoints(form.vat)!) / 10_000n)}
                        </strong>{' '}
                        leaves the wallet
                      </>
                    ) : null}
                    .
                  </>
                )}
              </p>
            </div>
          ) : null}

          {problem ? (
            <p className="cm-error" role="alert">
              {problem}
            </p>
          ) : null}
          <div className="cm-actions-row">
            {step > 0 ? (
              <button
                type="button"
                className="cm-button cm-button-secondary"
                onClick={() => goTo(step - 1)}
              >
                Back
              </button>
            ) : null}
            <button type="submit" className="cm-button cm-button-primary" disabled={busy}>
              {step < PRICING_STEPS.length - 1
                ? 'Continue'
                : busy
                  ? 'Sending…'
                  : 'Send for approval'}
            </button>
          </div>
        </form>
      </fieldset>
    </section>
  );
};
