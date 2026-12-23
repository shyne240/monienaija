import './operational-surfaces.css';
import './cash-to-cash-workspace.css';
import React, { useEffect, useRef, useState } from 'react';

import { PageHeader, ScrollRegion } from '../../design-system/primitives';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../design-system/workflow-states';
import { WorkspaceDrawer, WorkspaceFilterTabs } from '../../design-system/WorkspaceDrawer';
import { formatMinorUnits } from '../../utils/financial-display';
import { ApiClient } from '../../services/api-client';
import {
  fetchCashToCashExpiryStatus,
  type CashToCashExpiryStatusView,
} from '../../services/ordinary-agent-admin-api';
import { useAuthStore } from '../../store/auth-store';

interface CashToCashOperation {
  id: string;
  agentId: string;
  agentReference: string | null;
  beneficiaryPhoneMasked: string;
  principalMinor: string;
  feeMinor: string;
  vatMinor: string;
  totalMinor: string;
  currency: string;
  status: 'UNCLAIMED' | 'CLAIMED' | 'EXPIRED' | string;
  journalId: string;
  reference: string | null;
  claimantCustomerId: string | null;
  claimJournalId: string | null;
  claimReference: string | null;
  redemptionMethod: 'CUSTOMER_WALLET' | 'AGENT_CASH' | null;
  claimedAt: string | null;
  expiresAt: string;
  expiredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface CashToCashResponse {
  data: CashToCashOperation[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

interface Filters {
  status: string;
  agentId: string;
  transferId: string;
  reference: string;
}

const PAGE_SIZE = 20;
const EMPTY_FILTERS: Filters = { status: '', agentId: '', transferId: '', reference: '' };

function formatMinor(value: string, currency: string): string {
  if (!currency) return `${formatMinorUnits(value, '').trim()} (currency unavailable)`;
  if (currency !== 'NGN') return formatMinorUnits(value, currency);
  try {
    const minor = BigInt(value);
    const negative = minor < 0n;
    const absolute = negative ? -minor : minor;
    const whole = (absolute / 100n).toLocaleString('en-NG');
    const fraction = String(absolute % 100n).padStart(2, '0');
    return `${negative ? '-' : ''}${currency} ${whole}.${fraction}`;
  } catch {
    return `${currency} ${value}`;
  }
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

interface LedgerJournalLineView {
  id: string;
  accountId: string;
  direction: 'DEBIT' | 'CREDIT';
  amountMinor: string;
}

interface LedgerJournalView {
  id: string;
  status: string;
  currency: string;
  accountingUnit: string;
  reference?: string;
  description?: string;
  createdAt: string;
  lines: LedgerJournalLineView[];
}

const validTransfer = (row: any): boolean =>
  row &&
  typeof row.id === 'string' &&
  typeof row.agentId === 'string' &&
  typeof row.beneficiaryPhoneMasked === 'string' &&
  typeof row.currency === 'string' &&
  typeof row.status === 'string' &&
  ['principalMinor', 'feeMinor', 'vatMinor', 'totalMinor'].every(
    (key) => typeof row[key] === 'string' && /^\d+$/.test(row[key]),
  );
export const CashToCashOperationsScreen: React.FC = () => {
  const { principal, sessionId } = useAuthStore();
  const key = JSON.stringify([
    sessionId,
    principal?.principalId,
    principal?.sessionId,
    principal?.type,
    principal?.roles,
    principal?.scopes,
    principal?.assuranceLevel,
    principal?.customerAccess,
    principal?.readOnlyPrincipal,
  ]);
  return <CashToCashWorkspace key={key} />;
};
const CashToCashWorkspace: React.FC = () => {
  const { principal } = useAuthStore();
  const expiryRequest = useRef(0);
  useEffect(
    () => () => {
      expiryRequest.current++;
    },
    [],
  );
  const canView = Boolean(
    principal &&
      ['OPERATOR', 'SERVICE', 'PRIVILEGED'].includes(principal.type) &&
      principal.scopes.includes('transaction.view'),
  );
  const canViewLedger = principal?.scopes.includes('ledger.view') ?? false;
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState<Filters>(EMPTY_FILTERS);
  const [searchRevision, setSearchRevision] = useState(0);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<CashToCashResponse | null>(null);
  const [selected, setSelected] = useState<CashToCashOperation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [inspectedJournal, setInspectedJournal] = useState<LedgerJournalView | null>(null);
  const [inspectedJournalLabel, setInspectedJournalLabel] = useState('');
  const [journalLoading, setJournalLoading] = useState(false);
  const [journalError, setJournalError] = useState('');
  const receiptTitle = useRef<HTMLHeadingElement>(null);
  const receiptTrigger = useRef<HTMLButtonElement | null>(null);
  const receiptFocusPending = useRef(false);
  const restoreReceiptFocus = useRef(false);
  useEffect(() => {
    if (selected && !loading && receiptFocusPending.current) {
      receiptFocusPending.current = false;
      receiptTitle.current?.focus();
    }
    if (!selected && restoreReceiptFocus.current) {
      restoreReceiptFocus.current = false;
      receiptTrigger.current?.focus();
    }
  }, [selected, loading]);

  // Read-only Cash-to-Cash expiry worker & backlog status (Arena 1 integration boundary)
  const [expiryStatus, setExpiryStatus] = useState<CashToCashExpiryStatusView | null>(null);
  const [expiryBoundaryMsg, setExpiryBoundaryMsg] = useState('');
  const [expiryError, setExpiryError] = useState('');
  const [expiryLoading, setExpiryLoading] = useState(false);

  const loadExpiryStatus = async () => {
    if (!canView || expiryLoading) return;
    const request = ++expiryRequest.current;
    setExpiryStatus(null);
    setExpiryLoading(true);
    setExpiryError('');
    setExpiryBoundaryMsg('');
    try {
      const outcome = await fetchCashToCashExpiryStatus();
      if (request !== expiryRequest.current) return;
      if (outcome.status === 'BLOCKED') {
        setExpiryStatus(null);
        setExpiryBoundaryMsg(outcome.message);
      } else if (outcome.data.recognized) {
        setExpiryStatus(outcome.data);
      } else {
        setExpiryStatus(null);
        setExpiryError('Expiry status could not be confirmed from the response.');
      }
    } catch (err) {
      if (request !== expiryRequest.current) return;
      setExpiryStatus(null);
      setExpiryError(
        err instanceof Error ? err.message : 'Unable to load Cash-to-Cash expiry status.',
      );
    } finally {
      if (request === expiryRequest.current) setExpiryLoading(false);
    }
  };

  const listRequest = useRef(0);

  const load = async (targetPage: number, selectedFilters: Filters) => {
    if (!canView) return;
    const request = ++listRequest.current;
    setLoading(true);
    setError('');
    try {
      const query = new URLSearchParams({ page: String(targetPage), limit: String(PAGE_SIZE) });
      Object.entries(selectedFilters).forEach(([key, value]) => {
        if (value.trim()) query.set(key, value.trim());
      });
      const response = await ApiClient.get<CashToCashResponse>(
        `/internal/admin/cash-to-cash/transfers?${query.toString()}`,
      );
      if (request !== listRequest.current) return;
      if (
        !Array.isArray(response?.data) ||
        !response.data.every(validTransfer) ||
        !Number.isSafeInteger(response.total) ||
        response.total < 0 ||
        response.page !== targetPage ||
        !Number.isSafeInteger(response.limit) ||
        response.limit !== PAGE_SIZE ||
        response.data.length > response.limit ||
        !Number.isSafeInteger(response.totalPages) ||
        response.totalPages !== Math.ceil(response.total / response.limit) ||
        response.data.some(
          (row) =>
            (selectedFilters.status &&
              row.status !== selectedFilters.status.trim().toUpperCase()) ||
            (selectedFilters.agentId.trim() && row.agentId !== selectedFilters.agentId.trim()) ||
            (selectedFilters.transferId.trim() && row.id !== selectedFilters.transferId.trim()) ||
            (selectedFilters.reference.trim() &&
              row.reference !== selectedFilters.reference.trim()),
        )
      )
        throw new Error('Cash-to-Cash list returned an invalid or mismatched response.');
      setResult(response);
      setSelected((current) => response.data.find((item) => item.id === current?.id) ?? null);
    } catch (loadError) {
      if (request !== listRequest.current) return;
      setError(
        loadError instanceof Error ? loadError.message : 'Failed to load Cash-to-Cash operations.',
      );
      setResult(null);
      setSelected(null);
    } finally {
      if (request === listRequest.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (canView) void load(page, appliedFilters);
    return () => {
      listRequest.current += 1;
    };
  }, [canView, page, searchRevision]);

  useEffect(() => {
    if (canView) void loadExpiryStatus();
  }, [canView]);

  const journalRequest = useRef(0);
  const journalContext = useRef({
    selectedId: selected?.id,
    initiation: selected?.journalId,
    claim: selected?.claimJournalId,
    canViewLedger,
  });
  journalContext.current = {
    selectedId: selected?.id,
    initiation: selected?.journalId,
    claim: selected?.claimJournalId,
    canViewLedger,
  };
  useEffect(() => {
    setInspectedJournal(null);
    setInspectedJournalLabel('');
    setJournalError('');
    setJournalLoading(false);
    return () => {
      journalRequest.current += 1;
    };
  }, [selected?.id, selected?.journalId, selected?.claimJournalId, canViewLedger]);

  const inspectJournal = async (journalId: string, label: string) => {
    if (!canViewLedger || !journalId || journalLoading || !selected) return;
    const selectedId = selected.id;
    const initiation = selected.journalId;
    const claim = selected.claimJournalId;
    const request = ++journalRequest.current;
    const valid = () =>
      request === journalRequest.current &&
      journalContext.current.selectedId === selectedId &&
      journalContext.current.initiation === initiation &&
      journalContext.current.claim === claim &&
      journalContext.current.canViewLedger;
    setInspectedJournal(null);
    setJournalLoading(true);
    setJournalError('');
    setInspectedJournalLabel(label);
    try {
      const journal = await ApiClient.get<LedgerJournalView>(
        `/ledger/journals/${encodeURIComponent(journalId)}`,
      );
      if (!valid()) return;
      if (
        !journal ||
        journal.id !== journalId ||
        typeof journal.currency !== 'string' ||
        typeof journal.status !== 'string' ||
        !Array.isArray(journal.lines) ||
        journal.lines.some(
          (line) =>
            !line ||
            typeof line.id !== 'string' ||
            typeof line.accountId !== 'string' ||
            typeof line.direction !== 'string' ||
            typeof line.amountMinor !== 'string',
        )
      )
        throw new Error(
          'Ledger journal response is invalid or does not match the requested journal.',
        );
      setInspectedJournal(journal);
    } catch (err) {
      if (!valid()) return;
      setInspectedJournal(null);
      setJournalError(err instanceof Error ? err.message : 'Unable to load ledger journal.');
    } finally {
      if (valid()) setJournalLoading(false);
    }
  };

  const changeFilter = (key: keyof Filters, value: string) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const search = (event: React.FormEvent) => {
    event.preventDefault();
    listRequest.current++;
    setResult(null);
    setSelected(null);
    setAppliedFilters({ ...filters });
    setPage(1);
    setSearchRevision((current) => current + 1);
  };

  const resetFilters = () => {
    listRequest.current++;
    setResult(null);
    setSelected(null);
    setFilters(EMPTY_FILTERS);
    setAppliedFilters(EMPTY_FILTERS);
    setPage(1);
    setSearchRevision((current) => current + 1);
  };

  const statusStyle = (status: string): React.CSSProperties => ({
    ...styles.status,
    ...(status === 'CLAIMED'
      ? styles.claimed
      : status === 'EXPIRED'
        ? styles.expired
        : styles.unclaimed),
  });

  if (!canView) {
    return (
      <div className="mn-operational" style={styles.wrap}>
        <DeniedState
          title="Cash-to-Cash operations are not available"
          description="Cash-to-Cash operations require transaction.view."
          requiredFunction="transaction.view"
        />
      </div>
    );
  }

  return (
    <div className="mn-operational mn-c2c" style={styles.wrap}>
      <PageHeader
        breadcrumb={['Finance', 'Cash-to-Cash operations']}
        title="Cash-to-Cash Operations"
        description="Inspect transfers and expiry-worker status; never reveal or reconstruct a transfer code."
        actions={
          <div className="mn-c2c__actions">
            <button
              type="button"
              style={styles.button}
              onClick={() => void loadExpiryStatus()}
              disabled={expiryLoading}
            >
              {expiryLoading ? 'Checking expiry…' : 'Refresh expiry status'}
            </button>
            <button
              type="button"
              style={styles.button}
              onClick={() => void load(page, appliedFilters)}
              disabled={loading}
            >
              {loading ? 'Loading…' : 'Refresh'}
            </button>
          </div>
        }
      />

      {/*
        F05 KPI strip. Three tiles lead: the expiry worker's reported configuration and the two
        backlog counts. Each tile says what kind of fact it is — "Reported configuration" is not a
        guarantee the worker is running, and "Returned count" is what the read endpoint returned,
        not a claim about the whole estate. When the status endpoint refuses or is unrecognised the
        honest state is shown instead of a zero.
      */}
      <section className="mn-c2c__kpis" aria-label="Cash-to-Cash expiry status">
        <div className="mn-c2c__kpi">
          <span className="mn-c2c__kpi-label">Expiry worker</span>
          <strong className="mn-c2c__kpi-value">
            {expiryStatus && expiryStatus.workerEnabled !== undefined
              ? expiryStatus.workerEnabled
                ? 'Enabled'
                : 'Disabled'
              : expiryLoading
                ? 'Checking…'
                : expiryError
                  ? 'Unconfirmed'
                  : expiryBoundaryMsg
                    ? 'Not reported'
                    : '—'}
          </strong>
          <span className="mn-c2c__kpi-sub">
            {expiryBoundaryMsg
              ? 'Read model unavailable for this session'
              : expiryError
                ? 'Status read failed'
                : 'Reported configuration'}
          </span>
        </div>
        <div className="mn-c2c__kpi">
          <span className="mn-c2c__kpi-label">Overdue unclaimed</span>
          <strong className="mn-c2c__kpi-value">
            {expiryStatus && expiryStatus.dueUnclaimedCount !== undefined
              ? expiryStatus.dueUnclaimedCount
              : '—'}
          </strong>
          <span className="mn-c2c__kpi-sub">Returned count</span>
        </div>
        <div className="mn-c2c__kpi">
          <span className="mn-c2c__kpi-label">Expired total</span>
          <strong className="mn-c2c__kpi-value">
            {expiryStatus && expiryStatus.expiredTotalCount !== undefined
              ? expiryStatus.expiredTotalCount
              : '—'}
          </strong>
          <span className="mn-c2c__kpi-sub">Returned count</span>
        </div>
      </section>

      {expiryError && (
        <ErrorState
          title="Expiry status could not be loaded"
          description={expiryError}
          onRetry={() => void loadExpiryStatus()}
          retryLabel="Reload expiry status"
        />
      )}
      {expiryBoundaryMsg && (
        <div className="mn-c2c__kpi-note" role="note" data-testid="c2c-expiry-arena1-boundary">
          {expiryBoundaryMsg}
        </div>
      )}

      {expiryStatus && (
        <details className="mn-c2c__kpi-details">
          <summary>More expiry-worker detail</summary>
          <div style={styles.expiryMetrics} data-testid="c2c-expiry-live-status">
            {expiryStatus.workerEnabled !== undefined && (
              <div style={styles.metricTile}>
                <span style={styles.metricLabel}>Expiry worker</span>
                <span
                  style={
                    expiryStatus.workerEnabled
                      ? { ...styles.status, ...styles.claimed }
                      : { ...styles.status, ...styles.unclaimed }
                  }
                >
                  {expiryStatus.workerEnabled ? 'ENABLED' : 'DISABLED'}
                </span>
              </div>
            )}
            {expiryStatus.dueUnclaimedCount !== undefined && (
              <div style={styles.metricTile}>
                <span style={styles.metricLabel}>Overdue unclaimed backlog</span>
                <strong style={styles.metricValue}>{expiryStatus.dueUnclaimedCount}</strong>
              </div>
            )}
            {expiryStatus.totalUnclaimedCount !== undefined && (
              <div style={styles.metricTile}>
                <span style={styles.metricLabel}>Total unclaimed</span>
                <strong style={styles.metricValue}>{expiryStatus.totalUnclaimedCount}</strong>
              </div>
            )}
            {expiryStatus.oldestDueExpiresAt !== undefined && (
              <div style={styles.metricTile}>
                <span style={styles.metricLabel}>Oldest due deadline</span>
                <strong style={styles.metricValue}>
                  {formatDate(expiryStatus.oldestDueExpiresAt)}
                </strong>
              </div>
            )}
            {expiryStatus.lastSweepAt !== undefined && (
              <div style={styles.metricTile}>
                <span style={styles.metricLabel}>Last worker sweep</span>
                <strong style={styles.metricValue}>{formatDate(expiryStatus.lastSweepAt)}</strong>
              </div>
            )}
            {expiryStatus.batchSize !== undefined && (
              <div style={styles.metricTile}>
                <span style={styles.metricLabel}>Batch size</span>
                <strong style={styles.metricValue}>{expiryStatus.batchSize}</strong>
              </div>
            )}
            {expiryStatus.pollIntervalMs !== undefined && (
              <div style={styles.metricTile}>
                <span style={styles.metricLabel}>Poll interval</span>
                <strong style={styles.metricValue}>{expiryStatus.pollIntervalMs} ms</strong>
              </div>
            )}
          </div>
        </details>
      )}

      <section className="mn-c2c__investigation" aria-label="Transfer investigation">
        <WorkspaceFilterTabs
          label="Draft transfer status"
          value={filters.status}
          disabled={loading}
          options={[
            { value: '', label: 'All transfers' },
            { value: 'UNCLAIMED', label: 'Unclaimed' },
            { value: 'CLAIMED', label: 'Claimed' },
            { value: 'EXPIRED', label: 'Expired' },
          ]}
          onChange={(value) => changeFilter('status', value)}
        />
        {/*
          F05 filter row: exact reference, recorded state and agent in one line. The Transfer UUID
          field stays available for the exact-ID lookup the API supports but is not hoisted into
          the primary row — a UUID is a diagnostic identifier, not the business question.
        */}
        <form onSubmit={search} style={styles.filters} aria-label="Cash-to-Cash filters">
          <label style={styles.label}>
            Reference
            <input
              aria-label="Reference"
              style={styles.input}
              value={filters.reference}
              onChange={(event) => changeFilter('reference', event.target.value)}
              placeholder="Exact business reference"
            />
          </label>
          <label style={styles.label}>
            Transfer UUID
            <input
              aria-label="Transfer UUID"
              style={styles.input}
              value={filters.transferId}
              onChange={(event) => changeFilter('transferId', event.target.value)}
              placeholder="Exact transfer ID"
            />
          </label>
          <label style={styles.label}>
            Agent UUID
            <input
              aria-label="Agent UUID"
              style={styles.input}
              value={filters.agentId}
              onChange={(event) => changeFilter('agentId', event.target.value)}
              placeholder="Filter by Agent"
            />
          </label>
          <button type="submit" style={styles.primaryButton} disabled={loading}>
            Search
          </button>
          <button type="button" style={styles.button} disabled={loading} onClick={resetFilters}>
            Reset
          </button>
        </form>

        <p className="mn-c2c__hint">Filter edits are applied when you select Search.</p>
        <p className="mn-c2c__applied">
          Applied:{' '}
          {Object.entries(appliedFilters)
            .filter(([, value]) => value.trim())
            .map(([key, value]) => `${key}: ${value.trim()}`)
            .join(' · ') || 'All transfers'}
        </p>
        {error && (
          <ErrorState
            title="Cash-to-Cash transfers could not be loaded"
            description={error}
            onRetry={() => void load(page, appliedFilters)}
            retryLabel="Reload transfers"
          />
        )}

        <section className="mn-c2c__transfers" aria-label="Transfers">
          <h2 className="mn-c2c__transfers-title">Transfers</h2>
          {loading ? (
            <LoadingState label="Loading transfers…" rows={4} />
          ) : error ? null : !result ? (
            <LoadingState label="Loading transfers…" rows={4} />
          ) : result.data.length ? (
            <div
              style={styles.tableWrap}
              role="region"
              aria-label="Cash-to-cash transfers"
              tabIndex={0}
            >
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th>Reference</th>
                    <th>Agent</th>
                    <th>Amount</th>
                    <th>State</th>
                    <th>Receipt</th>
                  </tr>
                </thead>
                <tbody>
                  {result.data.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <code>{item.reference || item.id}</code>
                      </td>
                      <td>
                        {item.agentReference || item.agentId}
                        <span className="mn-c2c__beneficiary">{item.beneficiaryPhoneMasked}</span>
                      </td>
                      <td>{formatMinor(item.principalMinor, item.currency)}</td>
                      <td>
                        <span style={statusStyle(item.status)}>{item.status}</span>
                      </td>
                      <td>
                        <button
                          type="button"
                          style={styles.smallButton}
                          onClick={(event) => {
                            receiptTrigger.current = event.currentTarget;
                            if (selected === item) receiptTitle.current?.focus();
                            else {
                              receiptFocusPending.current = true;
                              setSelected(item);
                            }
                          }}
                        >
                          Inspect receipt
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="No Cash-to-Cash transfers match these filters."
              description="The transfer read completed successfully and returned no transfers for the applied filters."
              appliedFilters={Object.entries(appliedFilters)
                .filter(([, value]) => value.trim())
                .map(([key, value]) => `${key}: ${value.trim()}`)}
            />
          )}

          <div className="mn-c2c__investigation-note" role="note">
            <strong>Investigation only</strong>
            <p>
              This surface cannot claim, refund, release or manually expire cash. It never reveals
              or reconstructs a transfer code.
            </p>
          </div>
        </section>

        {!loading && !error && result && (
          <footer style={styles.pager}>
            <span>
              {result?.total ?? 0} transfer{result?.total === 1 ? '' : 's'} · Page{' '}
              {result?.page ?? page}
              {result?.totalPages ? ` of ${result.totalPages}` : ''}
            </span>
            <button
              type="button"
              style={styles.button}
              disabled={loading || page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Previous
            </button>
            <button
              type="button"
              style={styles.button}
              disabled={loading || !result || page >= result.totalPages}
              onClick={() => setPage((current) => current + 1)}
            >
              Next
            </button>
          </footer>
        )}
      </section>
      {selected && !loading && (
        <WorkspaceDrawer
          label="Cash-to-Cash receipt details"
          onDismiss={() => {
            restoreReceiptFocus.current = true;
            setSelected(null);
          }}
        >
          <div className="mn-c2c__receipt" style={styles.detail}>
            <div className="mn-c2c__receipt-header" style={styles.detailHeader}>
              <div>
                <p className="mn-c2c__receipt-eyebrow">CASH-TO-CASH RECEIPT</p>
                <h3 ref={receiptTitle} tabIndex={-1} style={styles.detailTitle}>
                  Transfer receipt and ledger references
                </h3>
                <p className="mn-c2c__receipt-lede">
                  Show recorded status, cash-handling responsibility and any posted-journal
                  references.
                </p>
              </div>
              <button
                type="button"
                style={styles.button}
                onClick={() => {
                  restoreReceiptFocus.current = true;
                  setSelected(null);
                }}
              >
                Close
              </button>
            </div>
            <div className="mn-c2c__receipt-body">
              <section className="mn-c2c__receipt-card" aria-label="Receipt summary">
                <dl className="mn-c2c__receipt-rows">
                  <div>
                    <dt>Transfer reference</dt>
                    <dd>
                      <code>{selected.reference || selected.id}</code>
                      {selected.reference && selected.reference !== selected.id && (
                        <span className="mn-c2c__receipt-tech">
                          {' '}
                          · <code>{selected.id}</code>
                        </span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Agent</dt>
                    <dd>
                      {selected.agentReference || selected.agentId} ·{' '}
                      <code>{selected.agentId}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>Amount</dt>
                    <dd>{formatMinor(selected.totalMinor, selected.currency)}</dd>
                  </div>
                  <div>
                    <dt>State</dt>
                    <dd>
                      <span style={statusStyle(selected.status)}>{selected.status}</span>
                    </dd>
                  </div>
                  <div>
                    <dt>Beneficiary</dt>
                    <dd>{selected.beneficiaryPhoneMasked} (masked)</dd>
                  </div>
                  <div>
                    <dt>Principal / fee / VAT / total</dt>
                    <dd>
                      {formatMinor(selected.principalMinor, selected.currency)} /{' '}
                      {formatMinor(selected.feeMinor, selected.currency)} /{' '}
                      {formatMinor(selected.vatMinor, selected.currency)} /{' '}
                      {formatMinor(selected.totalMinor, selected.currency)}
                    </dd>
                  </div>
                  <div>
                    <dt>Redemption method</dt>
                    <dd>{selected.redemptionMethod ?? 'Not recorded / legacy'}</dd>
                  </div>
                  <div>
                    <dt>Transfer code</dt>
                    <dd>
                      <span className="mn-c2c__never">Never shown to workforce</span>
                    </dd>
                  </div>
                  <div>
                    <dt>Initiation journal</dt>
                    <dd>
                      <code>{selected.journalId}</code>
                      {canViewLedger && (
                        <>
                          {' '}
                          <button
                            type="button"
                            style={styles.smallButton}
                            disabled={journalLoading}
                            onClick={() =>
                              void inspectJournal(selected.journalId, 'Initiation journal')
                            }
                          >
                            Inspect initiation journal
                          </button>
                        </>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Claim journal</dt>
                    <dd>
                      {selected.claimJournalId ? (
                        <>
                          <code>{selected.claimJournalId}</code>
                          {canViewLedger && (
                            <>
                              {' '}
                              <button
                                type="button"
                                style={styles.smallButton}
                                disabled={journalLoading}
                                onClick={() =>
                                  void inspectJournal(selected.claimJournalId!, 'Claim journal')
                                }
                              >
                                Inspect claim journal
                              </button>
                            </>
                          )}
                        </>
                      ) : (
                        <span className="mn-c2c__never">Only the actual linked record</span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Claimant customer</dt>
                    <dd>
                      {selected.claimantCustomerId ? (
                        <code>{selected.claimantCustomerId}</code>
                      ) : (
                        '—'
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Reference / claim reference</dt>
                    <dd>
                      {selected.reference || '—'} / {selected.claimReference || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt>Created / claimed / expired</dt>
                    <dd>
                      {formatDate(selected.createdAt)} / {formatDate(selected.claimedAt)} /{' '}
                      {formatDate(selected.expiredAt)}
                    </dd>
                  </div>
                  <div>
                    <dt>Expiry</dt>
                    <dd>
                      {formatDate(selected.expiresAt)}
                      <span className="mn-c2c__never"> · As recorded by the service</span>
                    </dd>
                  </div>
                </dl>
              </section>
              <aside className="mn-c2c__receipt-aside" aria-label="Cash handover">
                <strong>A screen is not proof of cash handover</strong>
                <p>
                  A recorded state is not proof that cash moved. No claim or refund button is
                  invented here — follow the supported Agent journey and record actual outcomes.
                </p>
              </aside>
            </div>
            {canViewLedger && (journalLoading || journalError || inspectedJournal) && (
              <div
                style={{
                  marginTop: 14,
                  padding: 12,
                  border: '1px solid var(--mn-border-subtle, #dde7e2)',
                  borderRadius: 6,
                  background: 'var(--mn-surface-canvas, #f5f8f6)',
                }}
                data-testid="c2c-inspected-journal"
              >
                {journalLoading && <LoadingState label="Loading ledger journal…" rows={3} />}
                {journalError && (
                  <ErrorState
                    title="Ledger journal could not be loaded"
                    description={journalError}
                  />
                )}
                {inspectedJournal &&
                  (() => {
                    const validLines =
                      inspectedJournal.lines.some((line) => line.direction === 'DEBIT') &&
                      inspectedJournal.lines.some((line) => line.direction === 'CREDIT') &&
                      inspectedJournal.lines.every(
                        (line) =>
                          (line.direction === 'DEBIT' || line.direction === 'CREDIT') &&
                          /^\d+$/.test(line.amountMinor),
                      );
                    const totalDebits = inspectedJournal.lines
                      .filter((l) => l.direction === 'DEBIT')
                      .reduce(
                        (acc, l) =>
                          acc + (/^\d+$/.test(l.amountMinor) ? BigInt(l.amountMinor) : 0n),
                        0n,
                      );
                    const totalCredits = inspectedJournal.lines
                      .filter((l) => l.direction === 'CREDIT')
                      .reduce(
                        (acc, l) =>
                          acc + (/^\d+$/.test(l.amountMinor) ? BigInt(l.amountMinor) : 0n),
                        0n,
                      );
                    const balanced = validLines && totalDebits === totalCredits;
                    return (
                      <div>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: 8,
                            marginBottom: 8,
                            fontSize: 12,
                          }}
                        >
                          <strong>
                            {inspectedJournalLabel}: <code>{inspectedJournal.id}</code>
                          </strong>
                          <span>
                            Status: <strong>{inspectedJournal.status}</strong> ·{' '}
                            <span
                              style={
                                !validLines
                                  ? styles.unknown
                                  : balanced
                                    ? styles.claimed
                                    : styles.expired
                              }
                            >
                              {!validLines
                                ? 'BALANCE UNKNOWN'
                                : balanced
                                  ? 'BALANCED'
                                  : 'UNBALANCED'}
                            </span>
                          </span>
                        </div>
                        <ScrollRegion
                          label="Journal lines"
                          hint="Scroll horizontally to see all columns."
                        >
                          <table
                            style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}
                          >
                            <thead>
                              <tr>
                                <th style={{ textAlign: 'left' }}>Direction</th>
                                <th style={{ textAlign: 'left' }}>Ledger Account</th>
                                <th style={{ textAlign: 'right' }}>Amount</th>
                              </tr>
                            </thead>
                            <tbody>
                              {inspectedJournal.lines.map((line) => (
                                <tr key={line.id}>
                                  <td>
                                    <strong>{line.direction}</strong>
                                  </td>
                                  <td>
                                    <code>{line.accountId}</code>
                                  </td>
                                  <td style={{ textAlign: 'right' }}>
                                    {formatMinor(line.amountMinor, inspectedJournal.currency)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </ScrollRegion>
                      </div>
                    );
                  })()}
              </div>
            )}
            <div className="mn-c2c__receipt-footer">
              <span className="mn-c2c__receipt-footer-note">
                Read-only receipt · no request is sent from this panel
              </span>
              <button
                type="button"
                style={styles.button}
                onClick={() => {
                  restoreReceiptFocus.current = true;
                  setSelected(null);
                }}
              >
                Back to Cash-to-Cash
              </button>
            </div>
          </div>
        </WorkspaceDrawer>
      )}
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  wrap: {
    padding: 24,
    maxWidth: 1400,
    color: 'var(--mn-text-primary, #132b25)',
    fontFamily: 'var(--mn-font-sans)',
  },
  header: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 16,
    flexWrap: 'wrap',
  },
  title: { margin: '0 0 6px', color: 'var(--mn-nav-surface-deep, #082f23)', fontSize: 22 },
  subtitle: { margin: 0, color: 'var(--mn-text-secondary, #52655f)', fontSize: 13 },
  notice: {
    margin: '18px 0',
    padding: 12,
    border: '1px solid #CBD5E1',
    borderRadius: 8,
    background: 'var(--mn-surface-canvas, #f5f8f6)',
    color: 'var(--mn-text-secondary, #52655f)',
    fontSize: 13,
    lineHeight: 1.5,
  },
  expiryPanel: {
    padding: 14,
    marginBottom: 14,
    background: '#fff',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: 8,
  },
  boundaryNote: {
    marginTop: 8,
    padding: 10,
    border: '1px solid #FCD34D',
    borderRadius: 6,
    background: '#FFFBEB',
    color: '#78350F',
    fontSize: 12,
  },
  expiryMetrics: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))',
    gap: 10,
    marginTop: 10,
  },
  metricTile: {
    padding: 10,
    background: 'var(--mn-surface-canvas, #f5f8f6)',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: 6,
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  metricLabel: { fontSize: 11, color: 'var(--mn-text-secondary, #52655f)' },
  metricValue: { fontSize: 14, color: 'var(--mn-text-primary, #132b25)' },
  filters: {
    display: 'flex',
    alignItems: 'end',
    gap: 10,
    flexWrap: 'wrap',
    padding: 14,
    marginBottom: 14,
    background: '#fff',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: 8,
  },
  label: {
    display: 'flex',
    flexDirection: 'column',
    gap: 5,
    minWidth: 160,
    color: 'var(--mn-text-primary, #132b25)',
    fontSize: 12,
    fontWeight: 600,
  },
  input: {
    padding: '8px 9px',
    border: '1px solid #CBD5E1',
    borderRadius: 5,
    font: 'inherit',
    fontWeight: 400,
  },
  button: {
    padding: '8px 12px',
    border: '1px solid #CBD5E1',
    borderRadius: 5,
    background: '#fff',
    color: 'var(--mn-text-primary, #132b25)',
    cursor: 'pointer',
  },
  primaryButton: {
    padding: '8px 14px',
    border: '1px solid var(--mn-action-primary, #0b624a)',
    borderRadius: 5,
    background: 'var(--mn-action-primary, #0b624a)',
    color: '#fff',
    fontWeight: 700,
    cursor: 'pointer',
  },
  smallButton: {
    padding: '5px 8px',
    border: '1px solid #CBD5E1',
    borderRadius: 5,
    background: '#fff',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  error: {
    padding: 11,
    marginBottom: 12,
    border: '1px solid #FCA5A5',
    borderRadius: 6,
    background: '#FEF2F2',
    color: '#991B1B',
    fontSize: 13,
  },
  empty: {
    padding: 24,
    background: '#fff',
    border: '1px dashed #CBD5E1',
    borderRadius: 8,
    color: 'var(--mn-text-secondary, #52655f)',
    textAlign: 'center',
  },
  tableWrap: {
    overflowX: 'auto',
    background: '#fff',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: 8,
  },
  table: { width: '100%', minWidth: 1000, borderCollapse: 'collapse', fontSize: 12 },
  status: {
    display: 'inline-block',
    padding: '3px 8px',
    borderRadius: 12,
    fontWeight: 700,
    fontSize: 10,
  },
  claimed: { background: '#ECFDF5', color: '#065F46' },
  expired: { background: '#FEF2F2', color: '#991B1B' },
  unclaimed: { background: '#FFFBEB', color: '#92400E' },
  unknown: {
    background: 'var(--mn-surface-canvas, #f5f8f6)',
    color: 'var(--mn-text-secondary, #52655f)',
  },
  pager: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 12,
    color: 'var(--mn-text-secondary, #52655f)',
    fontSize: 13,
  },
  detail: { padding: 24, background: '#fff' },
  detailHeader: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  detailTitle: { margin: 0, color: 'var(--mn-nav-surface-deep, #082f23)', fontSize: 16 },
  details: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))',
    gap: 12,
    marginTop: 14,
    alignItems: 'start',
  },
};
