import React from 'react';
import { ApiClient } from '../../services/api-client';
import { useWidgetData } from './useWidgetData';
import {
  isAuditEntries,
  isReconciliationWidgetData,
  isTransactionSummary,
  type ReconciliationWidgetData,
} from './widget-validation';
import { formatDate, type TransactionSummaryResponse } from './types';
import { activityPerson, activityWords } from '../../utils/activity-words';

const DASH = '/internal/a2/workforce/dashboard/widgets';

export function TransactionStatus() {
  const { data, loading, error } = useWidgetData<TransactionSummaryResponse>(async () => {
    const value: unknown = await ApiClient.get(`${DASH}/transaction-summary?period=7d`);
    if (!isTransactionSummary(value, '7d', false))
      throw new Error('The transaction numbers could not be read');
    return value as TransactionSummaryResponse;
  }, []);
  const rows = data
    ? ([
        ['Completed', data.totalCompletedCount],
        ['Pending', data.totalPendingCount],
        ['Failed', data.totalFailedCount],
      ] as const)
    : [];
  const total = rows.reduce((sum, row) => sum + row[1], 0);
  return (
    <section className="one-overview-card one-status" aria-label="Transaction status">
      <div className="one-overview-card__head">
        <div>
          <h2>Transaction status</h2>
          <p>Last 7 days</p>
        </div>
      </div>
      {loading ? (
        <p>Loading…</p>
      ) : error ? (
        <p role="alert">Status unavailable</p>
      ) : (
        <>
          <div className="one-status__bar" aria-label={`${total} transactions`}>
            {rows.map(([label, count]) => (
              <span
                key={label}
                className={`one-status__segment one-status__segment--${label.toLowerCase()}`}
                style={{ width: total ? `${(count / total) * 100}%` : '0%' }}
              />
            ))}
          </div>
          <div className="one-status__rows">
            {rows.map(([label, count]) => (
              <div key={label}>
                <span>
                  <i className={`one-status__dot one-status__dot--${label.toLowerCase()}`} />
                  {label}
                </span>
                <strong>{count.toLocaleString()}</strong>
              </div>
            ))}
          </div>
          {total === 0 && <p>No transactions in this period.</p>}
        </>
      )}
    </section>
  );
}

export function ReconciliationNotice({ onOpen }: { onOpen?: () => void }) {
  const { data, loading, error } = useWidgetData<ReconciliationWidgetData>(async () => {
    const value: unknown = await ApiClient.get(`${DASH}/reconciliation-status`);
    if (!isReconciliationWidgetData(value)) throw new Error('The money checks could not be read');
    return value;
  }, []);
  const warning =
    !!data &&
    (data.report.status !== 'PASS' ||
      !data.trialBalance.balanced ||
      data.report.checks.some((check) => check.status !== 'PASS'));
  return (
    <section
      className={`one-reconciliation-notice${warning || error ? ' one-reconciliation-notice--warning' : ''}`}
      aria-label="Money checks"
    >
      <div>
        <strong>
          {loading
            ? 'Checking the books…'
            : error
              ? 'The money check could not run'
              : warning
                ? data?.trialBalance.balanced && data.report.status !== 'ERROR'
                  ? 'The books add up. Some things need a look.'
                  : 'Something in the books does not add up'
                : data?.trialBalance.dimensions.length === 0
                  ? 'Nothing in the books yet'
                  : 'The books add up'}
        </strong>
      </div>
      {onOpen && (
        <button type="button" onClick={onOpen}>
          Open Money checks
        </button>
      )}
    </section>
  );
}

interface Activity {
  actorName?: string | null;
  id: string;
  entityType: string;
  action: string;
  actor: string;
  occurredAt: string;
}
export function RecentActivity({ onOpen }: { onOpen?: () => void }) {
  const { data, loading, error } = useWidgetData<Activity[]>(async () => {
    // The activity log knows names and leaves out page views; the plain widget is the fallback.
    try {
      const page = (await ApiClient.get(
        '/internal/audit/inspection?actionsOnly=true&page=1&limit=5',
      )) as { data?: unknown } | null;
      if (page && Array.isArray(page.data) && isAuditEntries(page.data))
        return page.data as Activity[];
    } catch {
      // Falls through to the dashboard's own source.
    }
    const value: unknown = await ApiClient.get(`${DASH}/audit-trail`);
    if (!isAuditEntries(value)) throw new Error('The recent activity could not be read');
    return value as Activity[];
  }, []);
  return (
    <section className="one-overview-card one-activity">
      <div className="one-overview-card__head">
        <h2>Recent activity</h2>
        {onOpen && (
          <button type="button" onClick={onOpen}>
            View all →
          </button>
        )}
      </div>
      {loading ? (
        <p>Loading…</p>
      ) : error ? (
        <p role="alert">Activity unavailable</p>
      ) : !data?.length ? (
        <p>No recent activity.</p>
      ) : (
        <ul>
          {data.slice(0, 5).map((row) => (
            <li key={row.id}>
              <span className="one-activity__dot" aria-hidden="true">
                ✓
              </span>
              <div>
                <strong>{activityWords(row.entityType, row.action)}</strong>
                <small>
                  {activityPerson(row.actor, row.actorName)} · {formatDate(row.occurredAt)}
                </small>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
