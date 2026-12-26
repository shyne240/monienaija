import { PersonName } from '../PersonName';
import { RecordNumber } from '../RecordNumber';
import React, { useState } from 'react';
import { plainWords } from '../../utils/plain-words';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { colors } from './tokens';
import { ScrollRegion } from '../../design-system/primitives';
import { WidgetCard, WidgetDrilldownButton } from './WidgetCard';
import { KpiTile } from './KpiTile';
import { PeriodControls } from './PeriodControls';
import { useWidgetData } from './useWidgetData';
import {
  isReconciliationWidgetData,
  isStatusCountData,
  isNotificationExceptions,
  isTransactionSummary,
  isTransactionTrend,
  isRecentTransactions,
  isLedgerSummary,
  isWorkforceOverview,
  isAuditEntries,
  parseDirectWidget,
  DIRECT_ENDPOINTS,
  type DirectWidgetKey,
  type DirectWidgetData,
  type ReconciliationWidgetData,
  type StatusCountData,
} from './widget-validation';
import {
  formatMinor,
  formatPercent,
  formatDate,
  type DashboardPeriod,
  type NotificationExceptionsResponse,
  type ResolvedWidget,
  type TransactionSummaryResponse,
  type TransactionTrendResponse,
  type RecentTransactionRow,
} from './types';
import { shortReference } from '../../utils/short-reference';

const DASH = '/internal/a2/workforce/dashboard';

function buildQuery(params: Record<string, string | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

/** Date inputs describe inclusive calendar days in UTC, as sent to the backend. */
function periodParams(
  period: DashboardPeriod,
  from: string,
  to: string,
  maxDays?: number,
): Record<string, string | undefined> {
  if (period !== 'custom') return { period };
  if (!from || !to) throw new Error('Choose both dates.');
  const start = new Date(`${from}T00:00:00.000Z`),
    end = new Date(`${to}T23:59:59.999Z`);
  if (
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(end.getTime()) ||
    start.getTime() > end.getTime()
  )
    throw new Error('Choose correct dates. The start must not be after the end.');
  if (maxDays && end.getTime() - start.getTime() >= maxDays * 86400000)
    throw new Error(`Choose at most ${maxDays} days.`);
  return { period, from: start.toISOString(), to: end.toISOString() };
}

function deltaTone(value: number | null | undefined): 'positive' | 'negative' | 'neutral' {
  if (value === null || value === undefined || value === 0) return 'neutral';
  return value > 0 ? 'positive' : 'negative';
}

const HEALTH_WORDS: Record<string, string> = {
  'transfers.completed': 'Transfers done',
  'transfers.failed': 'Transfers failed',
  'deposits.completed': 'Money added',
  'deposits.failed': 'Adding money failed',
  'withdrawals.completed': 'Sent to banks',
  'withdrawals.failed': 'Sending to banks failed',
  'journals.posted': 'Records written',
  'idempotency.hits': 'Repeats stopped',
  retries: 'Tried again',
};

/** `2026-12-26` as staff read it: "26 Dec 2026". */
const shortDay = (day: string | undefined): string =>
  day && /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : (day ?? '');

export const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const s = status.toUpperCase();
  let bg = '#F1F5F9';
  let fg = colors.textMuted;
  if (['COMPLETED', 'CLAIMED', 'ACTIVE', 'PASS', 'RESOLVED', 'APPROVED'].includes(s)) {
    bg = colors.successBg;
    fg = colors.success;
  } else if (['FAILED', 'CANCELLED', 'EXPIRED', 'REJECTED', 'ERROR'].includes(s)) {
    bg = colors.dangerBg;
    fg = colors.danger;
  } else if (
    ['PENDING', 'PROCESSING', 'UNCLAIMED', 'WARNING', 'UNDER_REVIEW', 'SUBMITTED'].includes(s)
  ) {
    bg = colors.warningBg;
    fg = colors.warning;
  }
  return (
    <span style={{ ...styles.badge, backgroundColor: bg, color: fg }}>{plainWords(status)}</span>
  );
};

/**
 * 4A. KPI cards + transaction breakdowns: the real Transaction Summary widget, backed by
 * `GET /internal/a2/workforce/dashboard/widgets/transaction-summary` (fixed in
 * V1-ADMIN-CONFIGURABLE-DASHBOARD-PLATFORM-02 — see Defect #2). Count (volume), value, fee
 * revenue and success rate are each labelled and defined explicitly; no "profit" figure is shown
 * anywhere — the backend does not compute or expose one (see `feeRevenueNote`/`commissionNote`).
 */
export const TransactionSummaryWidget: React.FC<{ actions?: React.ReactNode }> = ({ actions }) => {
  const [period, setPeriod] = useState<DashboardPeriod>('7d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [compare, setCompare] = useState(false);

  const { data, loading, error } = useWidgetData<TransactionSummaryResponse>(async () => {
    const params = periodParams(period, from, to);
    const result: unknown = await ApiClient.get(
      `${DASH}/widgets/transaction-summary${buildQuery({ ...params, compare: compare ? 'true' : undefined })}`,
    );
    if (!isTransactionSummary(result, period, compare))
      throw new Error('The transaction numbers could not be read.');
    return result as TransactionSummaryResponse;
  }, [period, from, to, compare]);

  return (
    <WidgetCard
      title="Transaction Summary"
      description="How many payments, how much, and how many went through."
      loading={loading}
      error={error}
      actions={
        <>
          <PeriodControls
            period={period}
            from={from}
            to={to}
            compare={compare}
            showCompare
            onPeriodChange={setPeriod}
            onFromChange={setFrom}
            onToChange={setTo}
            onCompareChange={setCompare}
          />
          {actions}
        </>
      }
    >
      {data && (
        <>
          <div style={styles.kpiRow}>
            <KpiTile
              label="Completed (volume / count)"
              value={String(data.totalCompletedCount)}
              deltaLabel={
                data.comparison
                  ? `${formatPercent(data.comparison.completedCountChangePercent)} vs prior period`
                  : undefined
              }
              deltaTone={deltaTone(data.comparison?.completedCountChangePercent)}
            />
            <KpiTile
              label="Completed Value"
              value={formatMinor(data.totalCompletedValueMinor, data.currency)}
              deltaLabel={
                data.comparison
                  ? `${formatPercent(data.comparison.completedValueChangePercent)} vs prior period`
                  : undefined
              }
              deltaTone={deltaTone(data.comparison?.completedValueChangePercent)}
            />
            <KpiTile
              label="Success Rate"
              value={data.successRatePercent === null ? '—' : `${data.successRatePercent}%`}
              caption="Completed ÷ (Completed + Failed)"
            />
            <KpiTile
              label="Fee Revenue (not profit)"
              value={formatMinor(data.totalFeeRevenueMinor, data.currency)}
              caption={data.feeRevenueNote}
              title={data.feeRevenueNote}
            />
            <KpiTile label="Failed" value={String(data.totalFailedCount)} />
            <KpiTile label="Pending" value={String(data.totalPendingCount)} />
          </div>
          <p style={styles.note}>
            <strong>Definitions:</strong> &ldquo;Volume&rdquo; is a transaction count, not a
            currency amount. &ldquo;Fee Revenue&rdquo; is recognized transaction fees only, not
            profit — no profit/margin figure is computed anywhere in this dashboard because no
            verified cost-accounting source exists in V1 ({data.commissionNote})
          </p>
          <ScrollRegion label="Dashboard data table" hint="Scroll sideways to see everything.">
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>Type</th>
                  <th style={styles.th}>Completed</th>
                  <th style={styles.th}>Value</th>
                  <th style={styles.th}>Failed</th>
                  <th style={styles.th}>Pending</th>
                  <th style={styles.th}>Fee Revenue</th>
                </tr>
              </thead>
              <tbody>
                {data.byType.map((t) => (
                  <tr key={t.type}>
                    <td style={styles.td}>{plainWords(t.type)}</td>
                    <td style={styles.td}>{t.completedCount}</td>
                    <td style={styles.td}>{formatMinor(t.completedValueMinor, data.currency)}</td>
                    <td style={styles.td}>{t.failedCount}</td>
                    <td style={styles.td}>{t.pendingCount}</td>
                    <td style={styles.td}>
                      {t.feeRevenueMinor === null
                        ? 'N/A (no fee column)'
                        : formatMinor(t.feeRevenueMinor, data.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
          {data.comparison && <p style={styles.note}>{data.comparison.definition}</p>}
        </>
      )}
    </WidgetCard>
  );
};

/** Daily completed-transaction count with an accessible exact-value table. */
export const TransactionTrendWidget: React.FC<{ actions?: React.ReactNode }> = ({ actions }) => {
  const [period, setPeriod] = useState<DashboardPeriod>('30d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const { data, loading, error } = useWidgetData<TransactionTrendResponse>(async () => {
    const params = periodParams(period, from, to, 92);
    const result: unknown = await ApiClient.get(
      `${DASH}/widgets/transaction-trend${buildQuery(params)}`,
    );
    if (!isTransactionTrend(result, period))
      throw new Error('The daily numbers could not be read.');
    return result as TransactionTrendResponse;
  }, [period, from, to]);

  const daily = data?.daily ?? [];
  const maxCount = Math.max(1, ...daily.map((d) => d.completedCount));
  const trendPoints = daily.map((day, index) => ({
    x: daily.length > 1 ? (index / (daily.length - 1)) * 1000 : 500,
    y: 118 - (day.completedCount / maxCount) * 100,
  }));
  const trendLine = trendPoints
    .map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`)
    .join(' ');

  return (
    <WidgetCard
      title="Transactions each day"
      description="Completed transactions"
      loading={loading}
      error={error}
      empty={!!data && daily.length === 0}
      actions={
        <>
          <PeriodControls
            period={period}
            from={from}
            to={to}
            onPeriodChange={setPeriod}
            onFromChange={setFrom}
            onToChange={setTo}
          />
          {actions}
        </>
      }
    >
      {daily.length > 0 && (
        <div style={styles.chartWrap}>
          <svg
            width="100%"
            height={140}
            viewBox="0 0 1000 140"
            preserveAspectRatio="none"
            role="img"
            aria-label="Daily transaction volume trend"
          >
            <defs>
              <linearGradient id="one-trend-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#58ba7d" stopOpacity=".35" />
                <stop offset="100%" stopColor="#58ba7d" stopOpacity=".03" />
              </linearGradient>
            </defs>
            {[18, 43, 68, 93, 118].map((y) => (
              <line
                key={y}
                x1="0"
                x2="1000"
                y1={y}
                y2={y}
                stroke="#e5ede6"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            <path
              d={`${trendLine} L ${trendPoints[trendPoints.length - 1].x} 118 L ${trendPoints[0].x} 118 Z`}
              fill="url(#one-trend-fill)"
            />
            <path
              d={trendLine}
              fill="none"
              stroke="#087346"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
            {daily.map((day, index) => (
              <circle
                key={day.date}
                cx={trendPoints[index].x}
                cy={trendPoints[index].y}
                r="3"
                fill="#087346"
              >
                <title>{`${shortDay(day.date)}: ${day.completedCount} completed, ${formatMinor(day.completedValueMinor, data?.currency)}`}</title>
              </circle>
            ))}
          </svg>
          <div style={styles.chartAxis}>
            <span>{shortDay(daily[0]?.date)}</span>
            <span>{shortDay(daily[daily.length - 1]?.date)}</span>
          </div>
          <details>
            <summary>See each day</summary>
            <ScrollRegion
              label="Daily transaction trend data"
              hint="Scroll sideways to see everything."
            >
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Completed count</th>
                    <th scope="col">Completed value</th>
                  </tr>
                </thead>
                <tbody>
                  {daily.map((d) => (
                    <tr key={d.date}>
                      <td>{shortDay(d.date)}</td>
                      <td>{d.completedCount}</td>
                      <td>{formatMinor(d.completedValueMinor, data?.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollRegion>
          </details>
        </div>
      )}
    </WidgetCard>
  );
};

/** 4A. Recent transaction activity (Defects #3/#4 fixed: UNION ALL syntax + wrong completed-at column for cash-to-cash). */
const TRANSACTION_NAMES: Record<string, string> = {
  W2W: 'To MonieNaija',
  W2C: 'To a bank or cash',
  C2W: 'Money added',
  C2C: 'Cash to cash',
};

export const RecentTransactionsWidget: React.FC<{ actions?: React.ReactNode }> = ({ actions }) => {
  const { data, loading, error } = useWidgetData<RecentTransactionRow[]>(async () => {
    const value: unknown = await ApiClient.get(`${DASH}/widgets/recent-transactions`);
    if (!isRecentTransactions(value)) throw new Error('The latest transactions could not be read.');
    return value as RecentTransactionRow[];
  }, []);
  const rows = (data ?? []).slice(0, 5);

  return (
    <WidgetCard
      title="Latest transactions"
      description="The last five"
      loading={loading}
      error={error}
      empty={!!data && rows.length === 0}
      emptyLabel="No transactions yet."
      actions={actions}
    >
      {rows.length > 0 && (
        <ScrollRegion label="Dashboard data table" hint="Scroll sideways to see everything.">
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>Type</th>
                <th style={styles.th}>Reference</th>
                <th style={styles.th}>Amount</th>
                <th style={styles.th}>Status</th>
                <th style={styles.th}>Created</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.reference}>
                  <td style={styles.td}>{TRANSACTION_NAMES[r.type] ?? plainWords(r.type)}</td>
                  <td style={styles.td}>{shortReference(r.reference)}</td>
                  <td style={styles.td}>{formatMinor(r.amountMinor, r.currency)}</td>
                  <td style={styles.td}>
                    <StatusBadge status={r.status} />
                  </td>
                  <td style={styles.td}>{formatDate(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}
    </WidgetCard>
  );
};

interface LedgerSummaryRow {
  currency: string;
  accounting_unit: string;
  journal_count: string;
  debits_minor: string;
  credits_minor: string;
}

export const LedgerSummaryWidget: React.FC<{ actions?: React.ReactNode }> = ({ actions }) => {
  const { data, loading, error } = useWidgetData<LedgerSummaryRow[]>(async () => {
    const value: unknown = await ApiClient.get(`${DASH}/widgets/ledger-summary`);
    if (!isLedgerSummary(value)) throw new Error('The account totals could not be read.');
    return value as LedgerSummaryRow[];
  }, []);
  const rows = data ?? [];
  return (
    <WidgetCard
      title="Books summary"
      description="Total money out and in, as written in the books."
      loading={loading}
      error={error}
      empty={!!data && rows.length === 0}
      emptyLabel="Nothing recorded yet."
      actions={actions}
    >
      {rows.length > 0 && (
        <ScrollRegion label="Dashboard data table" hint="Scroll sideways to see everything.">
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>Currency</th>
                <th style={styles.th}>Entries</th>
                <th style={styles.th}>Out</th>
                <th style={styles.th}>In</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.currency}-${r.accounting_unit}`}>
                  <td style={styles.td}>{r.currency}</td>
                  <td style={styles.td}>{r.journal_count}</td>
                  <td style={styles.td}>{formatMinor(r.debits_minor, r.currency)}</td>
                  <td style={styles.td}>{formatMinor(r.credits_minor, r.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}
    </WidgetCard>
  );
};

export const ReconciliationStatusWidget: React.FC<{ actions?: React.ReactNode }> = ({
  actions,
}) => {
  const { data, loading, error } = useWidgetData<ReconciliationWidgetData>(async () => {
    const response: unknown = await ApiClient.get(`${DASH}/widgets/reconciliation-status`);
    if (!isReconciliationWidgetData(response))
      throw new Error('The money checks could not be read.');
    return response;
  }, []);
  return (
    <WidgetCard
      title="Money checks"
      description="Whether the books add up."
      loading={loading}
      error={error}
      actions={actions}
    >
      {data && (
        <>
          <div style={styles.kpiRow}>
            <KpiTile
              label="Run Status"
              value={data.report.status}
              caption={`Reconciliation: ${formatDate(data.report.generatedAt)}`}
            />
            <KpiTile
              label="Trial Balance"
              value={data.trialBalance.balanced ? 'Balanced' : 'Out of balance'}
              caption={`Trial balance: ${formatDate(data.trialBalance.generatedAt)}`}
            />
          </div>
          {data.trialBalance.dimensions.length === 0 && (
            <p style={styles.note}>There are no account totals here yet.</p>
          )}
          {data.report.checks.length > 0 && (
            <ul style={styles.list}>
              {data.report.checks.map((c) => (
                <li key={c.name} style={styles.listItem}>
                  <StatusBadge status={c.status} />{' '}
                  <span style={{ marginLeft: 6 }}>{c.message}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </WidgetCard>
  );
};

interface WorkforceOverviewResponse {
  activeWorkforceHeadcount: number;
  roleDistribution: Array<{ roleKey: string; count: number }>;
  activeSessionCount: number;
}

export const WorkforceOverviewWidget: React.FC<{ actions?: React.ReactNode }> = ({ actions }) => {
  const { data, loading, error } = useWidgetData<WorkforceOverviewResponse>(async () => {
    const value: unknown = await ApiClient.get(`${DASH}/widgets/workforce-overview`);
    if (!isWorkforceOverview(value)) throw new Error('The staff figures could not be read.');
    return value as WorkforceOverviewResponse;
  }, []);
  return (
    <WidgetCard
      title="Staff"
      description="How many staff, their roles, and who is signed in."
      loading={loading}
      error={error}
      actions={actions}
    >
      {data && (
        <>
          <div style={styles.kpiRow}>
            <KpiTile label="Staff" value={String(data.activeWorkforceHeadcount)} />
            <KpiTile label="People signed in" value={String(data.activeSessionCount)} />
          </div>
          {data.roleDistribution?.length > 0 && (
            <ul style={styles.list}>
              {data.roleDistribution.map((r) => (
                <li key={r.roleKey} style={styles.listItem}>
                  {plainWords(r.roleKey)}: <strong>{r.count}</strong>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </WidgetCard>
  );
};

/** Generic count-by-status renderer shared by agent-lifecycle-summary / kyc-queue-summary / compliance-case-summary / fraud-case-summary. */
export const StatusCountWidget: React.FC<{
  widgetKey: string;
  title: string;
  description: string;
  actions?: React.ReactNode;
}> = ({ widgetKey, title, description, actions }) => {
  const { data, loading, error } = useWidgetData<StatusCountData>(async () => {
    const response: unknown = await ApiClient.get(`${DASH}/widgets/${widgetKey}`);
    if (!isStatusCountData(response, widgetKey))
      throw new Error('The status numbers could not be read.');
    return response;
  }, [widgetKey]);

  const rows: Array<{ label: string; count: number }> = [];
  let pendingApplicationCount: number | undefined;
  if (data) {
    if (Array.isArray(data.byStatus)) {
      for (const r of data.byStatus)
        rows.push({ label: plainWords(String(r.status)), count: r.count });
    }
    if (Array.isArray(data.byCategoryStatus)) {
      for (const r of data.byCategoryStatus)
        rows.push({
          label: `${plainWords(r.category)}, ${plainWords(r.status).toLowerCase()}`,
          count: r.count,
        });
    }
    if (typeof data.pendingApplicationCount === 'number') {
      pendingApplicationCount = data.pendingApplicationCount;
    }
  }

  return (
    <WidgetCard
      title={title}
      description={description}
      loading={loading}
      error={error}
      empty={!!data && rows.length === 0 && pendingApplicationCount === undefined}
      emptyLabel="Nothing is waiting."
      actions={actions}
    >
      {data && (
        <>
          {pendingApplicationCount !== undefined && (
            <div style={styles.kpiRow}>
              <KpiTile label="Pending Applications" value={String(pendingApplicationCount)} />
            </div>
          )}
          {rows.length > 0 && (
            <ul style={styles.list}>
              {rows.map((r) => (
                <li key={r.label} style={styles.listItem}>
                  {r.label}: <strong>&nbsp;{r.count}</strong>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </WidgetCard>
  );
};

interface AuditWidgetRow {
  id: string;
  entityType: string;
  entityId?: string;
  action: string;
  actor: string;
  occurredAt: string;
}
/**
 * Preview of the audit stream. The card is a *preview*: it shows the projection only, and the two
 * ways out of it are explicit. `onOpenSearch` hands the operator to the audit search workspace (a
 * different capability, `audit.search`, which the console gates on the server's behalf), and
 * `onOpenRecord` goes one step further for a single row — opening the search already filtered to
 * that event's entity, which is what "which record did this change touch" actually needs.
 */
export const AuditTrailWidget: React.FC<{
  onOpenSearch?: () => void;
  onOpenRecord?: (entityId: string, entityType: string) => void;
  actions?: React.ReactNode;
}> = ({ onOpenSearch, onOpenRecord, actions }) => {
  const { data, loading, error } = useWidgetData<AuditWidgetRow[]>(async () => {
    const value: unknown = await ApiClient.get(`${DASH}/widgets/audit-trail`);
    if (!isAuditEntries(value)) throw new Error('The recent activity could not be read.');
    return value as AuditWidgetRow[];
  }, []);
  return (
    <WidgetCard
      title="Latest activity"
      description="What staff and customers did last."
      loading={loading}
      error={error}
      empty={!!data && data.length === 0}
      emptyLabel="Nothing recorded for you yet."
      actions={
        <>
          {actions}
          <WidgetDrilldownButton
            label="See all activity →"
            onOpen={onOpenSearch}
            testId="audit-widget-search"
          />
        </>
      }
    >
      {data && data.length > 0 && (
        <ScrollRegion label="Recent activity" hint="Scroll sideways to see everything.">
          <table style={{ ...styles.table, minWidth: 720 }}>
            <thead>
              <tr>
                <th scope="col" style={{ ...styles.th, minWidth: 130 }}>
                  Time
                </th>
                <th scope="col" style={styles.th}>
                  Entity
                </th>
                <th scope="col" style={styles.th}>
                  Action
                </th>
                <th scope="col" style={styles.th}>
                  Actor
                </th>
                {onOpenRecord ? <th scope="col">Record</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.map((row) => (
                <tr key={row.id}>
                  <td style={styles.td}>{formatDate(row.occurredAt)}</td>
                  <td style={styles.td}>{plainWords(row.entityType)}</td>
                  <td style={styles.td}>{plainWords(row.action)}</td>
                  <td style={styles.td}>
                    <PersonName id={row.actor} />
                  </td>
                  {onOpenRecord ? (
                    <td style={styles.td}>
                      <button
                        type="button"
                        className="one-overview-link"
                        data-testid={`audit-row-open-${row.id}`}
                        disabled={!row.entityId}
                        onClick={() => onOpenRecord(String(row.entityId), String(row.entityType))}
                      >
                        Open record →
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}
    </WidgetCard>
  );
};

/** One table cell as people read it: codes in words, old long case numbers cut to their last part. */
const cellWords = (value: unknown): string => {
  const text = String(value ?? '');
  if (/^SUP-[0-9a-f-]{36}$/i.test(text)) return `SUP-${text.slice(-6).toUpperCase()}`;
  return plainWords(shortReference(text));
};

/** Direct sources use explicit projections; no arbitrary payload fields or PII are surfaced. */
export const GenericDirectWidget: React.FC<{
  title: string;
  description: string;
  widgetKey: DirectWidgetKey;
  actions?: React.ReactNode;
}> = ({ title, description, widgetKey, actions }) => {
  const { data, loading, error } = useWidgetData<DirectWidgetData>(async () => {
    const value: unknown = await ApiClient.get(DIRECT_ENDPOINTS[widgetKey]);
    const parsed = parseDirectWidget(value, widgetKey);
    if (!parsed) throw new Error('This could not be read.');
    return parsed;
  }, [widgetKey]);
  const metrics = data?.metrics
    ? Object.entries(data.metrics).filter(([key]) => key in HEALTH_WORDS)
    : [];
  const rows = data?.rows ?? [];
  const isMetrics = widgetKey === 'system-health';
  const columns =
    widgetKey === 'role-governance-queue'
      ? [
          { key: 'targetRoleKey', label: 'Role' },
          { key: 'proposalType', label: 'Type' },
          { key: 'status', label: 'Status' },
        ]
      : [
          { key: 'reference', label: 'Reference' },
          { key: 'status', label: 'Status' },
        ];
  return (
    <WidgetCard
      title={title}
      description={description}
      loading={loading}
      error={error}
      empty={!!data && (isMetrics ? metrics.length === 0 : rows.length === 0)}
      actions={actions}
    >
      {isMetrics && data && (
        <>
          <p style={styles.note}>Checked {formatDate(data.generatedAt)}.</p>
          <div style={styles.kpiRow}>
            {metrics.slice(0, 8).map(([key, value]) => (
              <KpiTile key={key} label={HEALTH_WORDS[key] ?? key} value={value} />
            ))}
          </div>
          {metrics.length > 8 && <p style={styles.note}>Showing 8 of {metrics.length} metrics.</p>}
        </>
      )}
      {!isMetrics && data && (
        <>
          <p style={styles.note}>
            The latest {Math.min(rows.length, 10)} of {data.total ?? rows.length}.
          </p>
          <ScrollRegion label={`${title} records`} hint="Scroll sideways to see everything.">
            <table style={styles.table}>
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column.key} scope="col" style={styles.th}>
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 10).map((row, index) => (
                  <tr key={String(row.id ?? index)}>
                    {columns.map((column) => (
                      <td key={column.key} style={styles.td}>
                        {cellWords(row[column.key])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        </>
      )}
    </WidgetCard>
  );
};

export const DirectoryLinkWidget: React.FC<{
  title: string;
  description: string;
  onNavigate?: () => void;
}> = ({ title, description, onNavigate }) => (
  <div style={styles.linkCard}>
    <div>
      <h3 style={styles.title}>{title}</h3>
      <p style={styles.description}>{description}</p>
    </div>
    <button
      style={styles.linkButton}
      onClick={onNavigate}
      disabled={!onNavigate}
      aria-disabled={!onNavigate}
    >
      Open →
    </button>
  </div>
);

/**
 * Self-evidence tiles. `identity-session` and `entitlements-scopes` are the two widgets the registry
 * declares with no required functions, because they are always the caller's own data — the session
 * that was minted for you and the grants that were resolved for you at that moment. They are rendered
 * from the authenticated session already held in the store, so no endpoint is called and no other
 * principal's identity can appear here.
 *
 * Their value on a dashboard is not decorative: every other card's meaning depends on who is looking.
 * A restricted tile, an empty queue and a "you may not assign templates" note are only explainable
 * against the roles and assurance level in force, so putting that information next to the numbers
 * removes the most common source of "the dashboard is broken" reports.
 */
export const IdentitySessionWidget: React.FC = () => {
  const principal = useAuthStore((state) => state.principal);
  return (
    <WidgetCard title="Your login" description="Who you are signed in as.">
      {principal ? (
        <ul style={styles.list} data-testid="identity-session-values">
          <li style={styles.listItem}>
            Signed in as:{' '}
            <code style={styles.code}>{<RecordNumber value={principal.principalId} />}</code>
          </li>
          <li style={styles.listItem}>
            Type: <strong>{plainWords(principal.type)}</strong>
          </li>
          <li style={styles.listItem}>
            Audience: <strong>{principal.audience}</strong>
          </li>
          <li style={styles.listItem}>
            Signed in with: <strong>{plainWords(principal.assuranceLevel)}</strong>
          </li>
          {principal.readOnlyPrincipal ? (
            <li style={styles.listItem}>
              <span style={{ color: colors.warning }}>
                You can only look. Your role cannot change anything.
              </span>
            </li>
          ) : null}
        </ul>
      ) : (
        <p style={styles.note}>You are not signed in here.</p>
      )}
    </WidgetCard>
  );
};

export const EntitlementsWidget: React.FC = () => {
  const principal = useAuthStore((state) => state.principal);
  const roles = principal?.roles ?? [];
  const scopes = principal?.scopes ?? [];
  return (
    <WidgetCard
      title="What you can do"
      description="Your role and permissions."
      empty={roles.length === 0 && scopes.length === 0}
      emptyLabel="Your login has no role yet."
    >
      <div style={styles.kpiRow}>
        <KpiTile label="Roles" value={String(roles.length)} />
        <KpiTile label="Functions" value={String(scopes.length)} />
      </div>
      {roles.length > 0 ? (
        <ul style={styles.list} data-testid="entitlements-roles">
          {roles.map((role) => (
            <li key={role} style={styles.listItem}>
              {plainWords(role)}
            </li>
          ))}
        </ul>
      ) : null}
      {scopes.length > 0 ? (
        <details>
          <summary style={{ fontSize: 12, color: colors.textMuted }}>
            Allowed functions ({scopes.length})
          </summary>
          <ul style={styles.list}>
            {scopes.map((scope) => (
              <li key={scope} style={styles.listItem}>
                <code style={styles.code}>{plainWords(scope)}</code>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </WidgetCard>
  );
};

/**
 * V1-ADMIN-DASHBOARD-DRILLDOWN (ARENA 6) — the notification exception card.
 *
 * The card exists to answer one question without a trip through three screens: "is anything failing
 * to reach customers right now, and what is the sanitized reason?" It therefore renders the three
 * states the delivery log can be in — measured, unreadable, or not provisioned — separately, and it
 * never offers a retry: recovery is the worker's bounded automatic retry, and the read-only policy
 * is stated on the card rather than hidden behind a disabled control.
 */
export const NotificationExceptionsWidget: React.FC<{
  onOpenQueue?: (context?: WidgetDrilldownContext) => void;
  /** Deep link into the operations workspace with these failures already filtered. */
  onOpenFailures?: (context?: WidgetDrilldownContext) => void;
}> = ({ onOpenQueue, onOpenFailures }) => {
  const [period, setPeriod] = useState<DashboardPeriod>('7d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const { data, loading, error } = useWidgetData<NotificationExceptionsResponse>(async () => {
    const params = periodParams(period, from, to);
    const result: unknown = await ApiClient.get(
      `${DASH}/widgets/notification-delivery-exceptions${buildQuery(params)}`,
    );
    if (!isNotificationExceptions(result))
      throw new Error('The delivery exception source did not return a usable answer.');
    return result as NotificationExceptionsResponse;
  }, [period, from, to]);

  const unavailable = !error && data?.availability === 'UNAVAILABLE' ? data.reason : undefined;
  const exceptions = data?.availability === 'MEASURED' ? (data.totals.exceptions ?? 0) : undefined;
  const windowLabel = data?.window?.label ?? `${data?.from ?? ''} to ${data?.to ?? ''}`;
  const noTransport = data?.configuration === 'NO_TRANSPORT_CONFIGURED';

  return (
    <WidgetCard
      title="Messages that failed"
      description="SMS and emails that did not go out."
      loading={loading}
      error={error}
      unavailable={unavailable}
      notConfigured={
        noTransport && data?.configurationNote
          ? 'No SMS or email sender is set up yet, so no messages were tried.'
          : undefined
      }
      empty={data?.availability === 'MEASURED' && (exceptions ?? 0) === 0 && !noTransport}
      emptyLabel="No failed messages."
      checkedAt={data?.checkedAt}
      source={data?.source}
      actions={
        <>
          <PeriodControls
            period={period}
            from={from}
            to={to}
            onPeriodChange={setPeriod}
            onFromChange={setFrom}
            onToChange={setTo}
          />
          {data?.availability === 'MEASURED' ? (
            <WidgetDrilldownButton
              label="See messages"
              onOpen={() => {
                // The queue is asked for the interval the number was computed over, not for "all time".
                // Without the exclusive bound the two differ by exactly the rows stamped at `to`.
                const windowContext: WidgetDrilldownContext | undefined =
                  data?.window?.from && data?.window?.to
                    ? {
                        notificationFrom: data.window.from,
                        notificationTo: data.window.to,
                        notificationToExclusive: true,
                      }
                    : undefined;
                (exceptions && exceptions > 0 ? onOpenFailures : onOpenQueue)?.(windowContext);
              }}
              testId="notification-exceptions-drilldown"
            />
          ) : null}
        </>
      }
    >
      {data && data.availability === 'MEASURED' && (
        <>
          <div style={styles.kpiRow}>
            <KpiTile
              label="Failed"
              value={String(data.totals.exceptions ?? 0)}
              caption="Or not confirmed"
            />
            <KpiTile
              label="All messages"
              value={String(data.totals.deliveries ?? 0)}
              caption="In these dates"
            />
          </div>
        </>
      )}
    </WidgetCard>
  );
};

/**
 * Dispatches a resolved `my-dashboard` widget entry to its rendering component. A widget the
 * backend already marked `authorized: false` is shown as a restricted tile WITHOUT any data
 * fetch being attempted — this mirrors the backend's own defense-in-depth re-check per widget and
 * ensures a tampered/stale client-side widget list can never even attempt an unauthorized call.
 */
/**
 * Context a drill-down may carry, so a card can open a workspace *on the thing it was looking at*
 * rather than on an unfiltered list. Keys mirror the admin console's own navigation context.
 */
export interface WidgetDrilldownContext {
  customerId?: string;
  agentId?: string;
  auditEntityId?: string;
  auditEntityType?: string;
  correlationId?: string;
  openAgentApplications?: boolean;
  notificationStatus?: string;
  /** Half-open window the card aggregated, carried into the queue so the two agree. */
  notificationFrom?: string;
  notificationTo?: string;
  notificationToExclusive?: boolean;
}

export const WidgetRenderer: React.FC<{
  widget: ResolvedWidget;
  onNavigateToCustomers?: () => void;
  onNavigateToAgents?: (options?: { openApplications?: boolean }) => void;
  /**
   * Opens the workspace the registry declared for this card. The console decides whether the
   * current principal may have it (`canAccessAdminView`); an unavailable target yields no button
   * at all rather than a button that leads to a denial.
   */
  onOpenView?: (view: string, context?: WidgetDrilldownContext) => void;
  /**
   * Whether the current principal may open a view at all. A declared destination this role cannot
   * reach renders no button rather than a button that leads nowhere — a dead control is worse than a
   * missing one, because it reads as a fault in the workspace rather than a limit on the session.
   * Omitting the predicate means "the caller already gated what it passes".
   */
  canOpenView?: (view: string) => boolean;
}> = ({ widget, onNavigateToCustomers, onNavigateToAgents, onOpenView, canOpenView }) => {
  /**
   * Resolves the registry-declared destination into an affordance. The registry is the only source
   * of `view`: a payload that names a workspace the console does not know is ignored, so the
   * server can never be the origin of an unexpected navigation.
   */
  const reachable = (view: string | undefined): boolean =>
    Boolean(view && onOpenView && (!canOpenView || canOpenView(view)));
  const openFor = (context?: WidgetDrilldownContext) => {
    const declared = widget.drilldown;
    if (!declared || !onOpenView || !reachable(declared.view)) return undefined;
    const open = onOpenView;
    return () =>
      open(declared.view, {
        // Only presets the console actually implements are translated; an unrecognized
        // preset still navigates to the declared view, it just cannot invent a behavior.
        ...(declared.preset === 'openAgentApplications' ? { openAgentApplications: true } : {}),
        ...(context ?? {}),
      });
  };
  const drilldownActions =
    widget.drilldown && reachable(widget.drilldown.view) ? (
      <WidgetDrilldownButton
        label={widget.drilldown.label}
        onOpen={openFor()}
        testId={`widget-drilldown-${widget.widgetKey}`}
      />
    ) : undefined;

  if (!widget.authorized) {
    return (
      <WidgetCard
        title={widget.title || widget.displayName}
        description={widget.description}
        restricted
        missingFunctions={widget.requiredFunctions}
      />
    );
  }

  switch (widget.widgetKey) {
    case 'identity-session':
      return <IdentitySessionWidget />;
    case 'entitlements-scopes':
      return <EntitlementsWidget />;
    case 'transaction-summary':
      return <TransactionSummaryWidget actions={drilldownActions} />;
    case 'transaction-trend':
      return <TransactionTrendWidget actions={drilldownActions} />;
    case 'recent-transactions':
      return <RecentTransactionsWidget actions={drilldownActions} />;
    case 'ledger-summary':
      return <LedgerSummaryWidget actions={drilldownActions} />;
    case 'reconciliation-status':
      return <ReconciliationStatusWidget actions={drilldownActions} />;
    case 'audit-trail':
      return (
        <AuditTrailWidget
          actions={drilldownActions}
          onOpenSearch={reachable('auditEvents') ? () => onOpenView!('auditEvents') : undefined}
          onOpenRecord={
            reachable('auditEvents')
              ? (entityId, entityType) =>
                  onOpenView!('auditEvents', {
                    auditEntityId: entityId,
                    auditEntityType: entityType,
                  })
              : undefined
          }
        />
      );
    case 'notification-delivery-exceptions':
      return (
        <NotificationExceptionsWidget
          onOpenQueue={
            reachable('notificationOperations')
              ? (context) => onOpenView!('notificationOperations', context)
              : undefined
          }
          onOpenFailures={
            reachable('notificationOperations')
              ? (context) =>
                  onOpenView!('notificationOperations', {
                    ...context,
                    notificationStatus: 'FAILED',
                  })
              : undefined
          }
        />
      );
    case 'workforce-overview':
      return <WorkforceOverviewWidget actions={drilldownActions} />;
    case 'agent-lifecycle-summary':
      return (
        <StatusCountWidget
          widgetKey={widget.widgetKey}
          title={widget.title || widget.displayName}
          description={widget.description}
          actions={
            <>
              {drilldownActions}
              {onNavigateToAgents ? (
                <button
                  type="button"
                  style={styles.linkButton}
                  onClick={() => onNavigateToAgents()}
                >
                  Open agents →
                </button>
              ) : null}
            </>
          }
        />
      );
    case 'kyc-queue-summary':
    case 'compliance-case-summary':
    case 'fraud-case-summary':
      return (
        <StatusCountWidget
          widgetKey={widget.widgetKey}
          title={widget.title || widget.displayName}
          description={widget.description}
          actions={drilldownActions}
        />
      );
    case 'customer-directory-shortcut':
      return (
        <DirectoryLinkWidget
          title={widget.title || widget.displayName}
          description={widget.description}
          onNavigate={
            openFor() ?? (onNavigateToCustomers ? () => onNavigateToCustomers() : undefined)
          }
        />
      );
    case 'agent-network-shortcut':
      return (
        <DirectoryLinkWidget
          title={widget.title || widget.displayName}
          description={widget.description}
          onNavigate={onNavigateToAgents ? () => onNavigateToAgents() : undefined}
        />
      );
    default:
      if (
        widget.fetchMode === 'direct' &&
        widget.widgetKey in DIRECT_ENDPOINTS &&
        widget.endpoint === DIRECT_ENDPOINTS[widget.widgetKey as DirectWidgetKey]
      ) {
        const isAgentApplicationsQueue = widget.widgetKey === 'agent-applications-queue';
        const directCopy: Record<DirectWidgetKey, { title: string; description: string }> = {
          'system-health': {
            title: 'System health',
            description: 'How the system is running.',
          },
          'role-governance-queue': {
            title: 'Changes to roles',
            description: 'The latest requests to make or change a role.',
          },
          'agent-applications-queue': {
            title: 'People asking to be agents',
            description: 'The latest applications.',
          },
          'support-ticket-queue': {
            title: 'Support cases',
            description: 'The latest cases from customers.',
          },
        };
        return (
          <GenericDirectWidget
            title={directCopy[widget.widgetKey as DirectWidgetKey].title}
            description={directCopy[widget.widgetKey as DirectWidgetKey].description}
            widgetKey={widget.widgetKey as DirectWidgetKey}
            actions={
              <>
                {drilldownActions}
                {isAgentApplicationsQueue && onNavigateToAgents ? (
                  <button
                    type="button"
                    style={styles.linkButton}
                    onClick={() => onNavigateToAgents({ openApplications: true })}
                  >
                    Open applications →
                  </button>
                ) : null}
              </>
            }
          />
        );
      }
      return (
        <WidgetCard
          title={widget.title || widget.displayName}
          description={widget.description}
          error="This widget is not yet supported in Admin Web."
        />
      );
  }
};

const styles: Record<string, React.CSSProperties> = {
  kpiRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 10,
  },
  note: {
    fontSize: 11,
    color: colors.textFaint,
    margin: 0,
    lineHeight: 1.5,
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: 12,
  },
  th: {
    textAlign: 'left',
    padding: '6px 8px',
    borderBottom: `2px solid ${colors.border}`,
    color: colors.textMuted,
    fontWeight: 600,
    textTransform: 'uppercase',
    fontSize: 10,
    letterSpacing: 0.3,
  },
  td: {
    padding: '6px 8px',
    borderBottom: `1px solid ${colors.borderLight}`,
    color: colors.textPrimary,
  },
  code: {
    fontFamily: 'monospace',
    fontSize: 11,
    color: colors.textMuted,
  },
  badge: {
    fontSize: 10,
    fontWeight: 700,
    padding: '2px 8px',
    borderRadius: 10,
    textTransform: 'uppercase',
  },
  list: {
    listStyle: 'none',
    margin: 0,
    padding: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    fontSize: 12,
    color: colors.textSecondary,
  },
  listItem: {
    display: 'flex',
    alignItems: 'center',
  },
  chartWrap: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  chartAxis: {
    display: 'flex',
    justifyContent: 'space-between',
    fontSize: 10,
    color: colors.textFaint,
  },
  linkCard: {
    backgroundColor: colors.cardBg,
    borderRadius: 8,
    border: `1px solid ${colors.border}`,
    padding: 20,
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  title: {
    fontSize: 15,
    fontWeight: 'bold',
    color: colors.textPrimary,
    margin: 0,
  },
  description: {
    fontSize: 12,
    color: colors.textMuted,
    margin: '4px 0 0 0',
  },
  linkButton: {
    backgroundColor: colors.brandGreen,
    color: '#FFFFFF',
    border: 'none',
    borderRadius: 6,
    padding: '10px 16px',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
};
