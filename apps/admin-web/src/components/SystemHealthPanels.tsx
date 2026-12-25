import { plainWords } from '../utils/plain-words';
import React from 'react';
import type { AttentionItem, HealthComponent, UnavailableSource } from './system-health-types';
import { stamp } from './system-health-types';

const PARTS: Record<string, { name: string; ok: string; bad: string }> = {
  database: {
    name: 'Database',
    ok: 'Records can be read and saved.',
    bad: 'Records may not be saving. Call the technical team now.',
  },
  migrations: {
    name: 'Database version',
    ok: 'The database matches this version of the system.',
    bad: 'The database is not on the right version. Call the technical team.',
  },
  reconciliation: {
    name: 'Money check',
    ok: 'The books add up.',
    bad: 'The last check found something to look at. Open Money checks to see it.',
  },
  outbox: {
    name: 'Work waiting in line',
    ok: 'Nothing is waiting.',
    bad: 'Some background work is waiting. It is a problem only if it keeps growing.',
  },
  workers: {
    name: 'Background work',
    ok: 'Running on time.',
    bad: 'Some background work has stopped. Call the technical team.',
  },
};
const partOf = (component: HealthComponent) =>
  PARTS[
    Object.keys(PARTS).find((key) =>
      new RegExp(
        key === 'migrations' ? 'migration|schema' : key === 'workers' ? 'worker|supervis' : key,
        'i',
      ).test(`${component.key} ${component.label}`),
    ) ?? ''
  ];
const partName = (component: HealthComponent) => partOf(component)?.name ?? component.label;
const partAdvice = (component: HealthComponent) =>
  component.availability !== 'CHECKED'
    ? 'This could not be checked, so its state is not known.'
    : component.state === 'ok'
      ? (partOf(component)?.ok ?? component.meaning)
      : (partOf(component)?.bad ?? component.meaning);
const stateWord = (state: string) =>
  state === 'ok'
    ? 'Working'
    : state === 'degraded'
      ? 'Needs a look'
      : state === 'down'
        ? 'Not working'
        : state;

/** Readiness is deliberately coarser than the individual probes (e.g. WARNING still responds ok). */
export function HealthComponentSummary({
  status,
  components,
}: {
  status: string;
  components: HealthComponent[];
}) {
  const exceptions = components.filter((c) => c.availability !== 'CHECKED' || c.state !== 'ok');
  return (
    <div
      className="health-redesign__component-summary"
      data-attention={exceptions.length > 0}
      role="status"
    >
      <strong>
        {exceptions.length === 0 && status === 'ok'
          ? 'Everything is working'
          : exceptions.length === 0
            ? `The system reports: ${plainWords(status)}`
            : `${exceptions.length} ${exceptions.length === 1 ? 'thing needs' : 'things need'} a look`}
      </strong>
      {exceptions.length > 0 && (
        <ul>
          {exceptions.map((c) => (
            <li key={c.key}>
              <strong>{partName(c)}</strong>: {partAdvice(c)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The "components checked" table ARENA 6 added to System Health.
 *
 * A health panel that only prints `status: degraded` answers nothing. An operator needs three things
 * for every signal, and this table is built around exactly those three: **what** was checked, **what
 * the state means**, and **when** it was checked. The fourth column — read availability — exists
 * because the first three are meaningless when nothing was measured: a component whose probe could
 * not run is reported as `UNAVAILABLE` with the reason, and is rendered nowhere near "ok".
 *
 * The rows come from the diagnostics service, which is the only authority for them; nothing here
 * computes, infers or back-fills a state.
 */
export const HealthComponentsTable: React.FC<{
  components: HealthComponent[];
  /** The report-level timestamp, shown so the assembled payload is not mistaken for a single probe time. */
  reportTimestamp?: string;
}> = ({ components, reportTimestamp }) => (
  <table className="health-redesign__table" data-testid="health-components-table">
    {reportTimestamp ? (
      <caption className="health-redesign__sub">Checked {stamp(reportTimestamp)}</caption>
    ) : null}
    <thead>
      <tr>
        <th scope="col">Part</th>
        <th scope="col">State</th>
        <th scope="col">What it means</th>
      </tr>
    </thead>
    <tbody>
      {components.map((component) => (
        <tr key={component.key} data-testid={`health-component-${component.key}`}>
          <th scope="row">{partName(component)}</th>
          <td>
            <span className={`health-redesign__chip health-redesign__chip--${component.state}`}>
              {component.availability === 'CHECKED' ? stateWord(component.state) : 'Not known'}
            </span>
          </td>
          <td>
            {partAdvice(component)}
            <details>
              <summary>Technical details</summary>
              <span className="health-redesign__sub">
                <span data-testid={`health-component-${component.key}-availability`}>
                  {component.availability}
                </span>
                {component.reason ? ` · ${component.reason}` : ''}
              </span>
              <span className="health-redesign__sub">{component.meaning}</span>
              {Object.entries(component.detail ?? {}).map(([name, value]) => (
                <span key={name} className="health-redesign__detail-pair">
                  {name}=<code>{String(value)}</code>
                </span>
              ))}
              <span
                className="health-redesign__sub"
                data-testid={`health-component-${component.key}-checked-at`}
              >
                {stamp(component.checkedAt)}
              </span>
              <span className="health-redesign__sub">via {component.source}</span>
            </details>
          </td>
        </tr>
      ))}
    </tbody>
  </table>
);

/**
 * Source availability and attention items, composed from the operations centre and the operational
 * metrics snapshot.
 *
 * Both sources already state their own `unavailable` lists; this component merges them for reading
 * only, labels which read produced each entry, and — the part that matters — refuses to let an
 * unreadable source disappear. A panel that lists no problems because no probe ran looks identical
 * to a healthy system unless the difference is written out, so it is written out here.
 */
export const HealthSourceAvailability: React.FC<{
  clear: boolean;
  partial: boolean;
  generatedAt: string;
  scope?: string;
  items: AttentionItem[];
  unavailable: UnavailableSource[];
  metricsUnavailable: Array<{ signal: string; reason: string }>;
  metricsGeneratedAt: string | null;
  metricsUnreadable: boolean;
  centreUnreadable: boolean;
  onOpenNotificationOperations?: () => void;
}> = ({
  clear,
  partial,
  generatedAt,
  items,
  unavailable,
  metricsUnavailable,
  metricsGeneratedAt,
  metricsUnreadable,
  centreUnreadable,
  onOpenNotificationOperations,
}) => {
  const mergedCount = unavailable.length + metricsUnavailable.length;
  const notificationsMentioned =
    items.some((item) => item.area === 'NOTIFICATIONS') ||
    unavailable.some((entry) => entry.area === 'NOTIFICATIONS');
  return (
    <>
      <p
        className="health-redesign__verdict"
        data-testid="health-centre-verdict"
        data-clear={clear ? 'true' : 'false'}
        data-partial={partial ? 'true' : 'false'}
      >
        <strong>
          {centreUnreadable
            ? 'Not known. This list could not be loaded'
            : partial
              ? 'Some checks could not run'
              : clear
                ? 'Nothing needs attention'
                : 'Something needs attention'}
        </strong>
        <span className="health-redesign__sub">
          {centreUnreadable ? 'Press Refresh to try again.' : `Checked ${stamp(generatedAt)}`}
        </span>
      </p>

      <h3>Could not be checked</h3>
      {mergedCount === 0 ? (
        <p className="health-redesign__state" data-testid="health-no-unavailable-sources">
          {centreUnreadable
            ? 'The operations centre could not be read. Source availability is unknown.'
            : metricsUnreadable
              ? 'The operations centre reported no unreadable source, but the metrics snapshot could not be read, so availability is only partly known.'
              : 'Everything was checked.'}
        </p>
      ) : (
        <ul className="health-redesign__unavailable" data-testid="health-unavailable-sources">
          {unavailable.map((entry) => (
            <li key={`centre:${entry.area}:${entry.reason}`}>
              <strong>{entry.area}</strong>
              <span>{entry.reason}</span>
              <span className="health-redesign__sub">
                named by {entry.source} · checked {stamp(entry.checkedAt)}
              </span>
            </li>
          ))}
          {metricsUnavailable.map((entry) => (
            <li key={`metrics:${entry.signal}:${entry.reason}`}>
              <strong>{entry.signal}</strong>
              <span>{entry.reason}</span>
              <span className="health-redesign__sub">
                named by the metrics snapshot (/internal/operational-metrics) · checked{' '}
                {stamp(metricsGeneratedAt)}
              </span>
            </li>
          ))}
        </ul>
      )}

      <h3>Items needing attention</h3>
      {items.length === 0 ? (
        <p className="health-redesign__state" data-testid="health-no-attention-items">
          {centreUnreadable || partial
            ? 'Nothing listed, but some checks could not run.'
            : 'Nothing needs attention.'}
        </p>
      ) : (
        <table className="health-redesign__table" data-testid="health-attention-items">
          <thead>
            <tr>
              <th scope="col">Area</th>
              <th scope="col">Urgency</th>
              <th scope="col">Severity</th>
              <th scope="col">Finding</th>
              <th scope="col">Context</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} data-testid={`health-attention-${item.area}`}>
                <td>{item.area}</td>
                <td>{item.urgency}</td>
                <td>{plainWords(item.severity)}</td>
                <td>{item.summary}</td>
                <td>
                  {item.context
                    ? Object.entries(item.context).map(([name, value]) => (
                        <span key={name} className="health-redesign__detail-pair">
                          {name}=<code>{String(value)}</code>
                        </span>
                      ))
                    : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {notificationsMentioned && onOpenNotificationOperations ? (
        <button
          type="button"
          className="health-redesign__link"
          data-testid="health-open-notification-operations"
          onClick={onOpenNotificationOperations}
        >
          Open Message delivery
        </button>
      ) : null}
    </>
  );
};
