import React, { useEffect, useState } from 'react';
import { PageHeader } from '../../design-system/primitives';
import { EmptyState, ErrorState, LoadingState } from '../../design-system/workflow-states';
import { WorkspaceDrawer } from '../../design-system/WorkspaceDrawer';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { formatFinancialAmount } from '../../utils/financial-display';
import {
  hasHumanReadableReference,
  walletToBankAmount,
  walletToBankStatusCopy,
  walletToBankTechnicalRows,
} from './wallet-to-bank-presentation';
import './transaction-history.css';

const types = {
  WALLET_TRANSFER: 'Wallet transfer',
  CASH_IN: 'Cash to Wallet',
  CASH_OUT: 'Wallet to Cash',
  CASH_TO_CASH: 'Cash to Cash',
  WALLET_TO_BANK: 'Wallet to Bank',
  BANK_TO_WALLET: 'Bank to Wallet',
  CUSTOMER_FUNDING: 'Customer Funding',
  AGENT_FUNDING: 'Agent Funding',
  AGENT_DEFUNDING: 'Agent Defunding',
};
/**
 * Arena 3 / B03 — which catalogue reads a Finance → History return target needs.
 *
 * `transaction.view` is always required (the drawer reads the scoped History detail and the shell
 * never resolves a target the caller cannot read). Agent Funding and Agent Defunding instructions
 * add the explicit `ledger.view` pairing because the return link exists *only* to reopen a journal
 * that itself requires `ledger.view`; without it the drawer would open an instruction whose
 * journal the operator was never permitted to see.
 */
export const HISTORY_DETAIL_REQUIRED_SCOPES: Record<string, readonly string[]> = {
  AGENT_FUNDING: ['transaction.view', 'ledger.view'],
  AGENT_DEFUNDING: ['transaction.view', 'ledger.view'],
};
export function missingHistoryScopes(type: string, scopes: readonly string[]): string[] {
  const required = ['transaction.view', ...(HISTORY_DETAIL_REQUIRED_SCOPES[type] ?? [])];
  return [...new Set(required)].filter((scope) => !scopes.includes(scope));
}
type Row = {
  id: string;
  type: string;
  reference: string;
  status: string;
  createdAt: string;
  completedAt?: string;
  amountMinor: string;
  feeMinor: string | null;
  vatMinor?: string | null;
  currency: string;
  institutionId?: string;
  investigation?: Record<string, string | null>;
  journals?: (string | null)[];
};
type Result = { items: Row[]; nextCursor: string | null };
const empty = { from: '', to: '', type: '', status: '', reference: '' };
const date = (v: string) =>
  new Date(v).toLocaleString('en-NG', {
    timeZone: 'Africa/Lagos',
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
const endpoint = '/internal/admin/transaction-history';
export function transactionDetailLink(type: string, id: string) {
  return `#transaction-history/${encodeURIComponent(type)}/${encodeURIComponent(id)}`;
}
/** Standalone trace page for the same business record (F02). Same key, same guards. */
export function transactionTraceLink(type: string, id: string) {
  return `#transaction-trace/${encodeURIComponent(type)}/${encodeURIComponent(id)}`;
}
/**
 * Export URL for a set of applied filters.
 *
 * Built from the SAME `query` state the list uses, so "the filters on screen" and "the filters in
 * the file" cannot drift. Only the four supported filters are forwarded: paging belongs to the
 * export itself and the server rejects `limit`/`cursor` on this route.
 */
export function exportUrl(query: {
  from: string;
  to: string;
  type: string;
  status: string;
  reference: string;
}) {
  const params = new URLSearchParams();
  for (const key of ['from', 'to', 'type', 'status', 'reference'] as const) {
    if (query[key]) params.set(key, query[key]);
  }
  const qs = params.toString();
  return `${endpoint}/export.csv${qs ? `?${qs}` : ''}`;
}
export const TransactionHistoryScreen: React.FC<{
  onOpenJournal?: (journalId: string) => void;
}> = ({ onOpenJournal }) => {
  const { principal, sessionId } = useAuthStore();
  return (
    <History
      key={JSON.stringify([sessionId, principal])}
      allowed={!!principal?.scopes.includes('transaction.view')}
      canViewLedger={!!principal?.scopes.includes('ledger.view')}
      scopes={principal?.scopes ?? []}
      onOpenJournal={onOpenJournal}
    />
  );
};
function History({
  allowed,
  canViewLedger,
  scopes,
  onOpenJournal,
}: {
  allowed: boolean;
  canViewLedger: boolean;
  scopes: readonly string[];
  onOpenJournal?: (journalId: string) => void;
}) {
  const [draft, setDraft] = useState(empty);
  const [query, setQuery] = useState(empty);
  const [cursors, setCursors] = useState<string[]>(['']);
  const [result, setResult] = useState<Result | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [key, setKey] = useState('');
  const [page, setPage] = useState(false);
  const [detail, setDetail] = useState<Row | null>(null);
  const [detailError, setDetailError] = useState('');
  // Export state is deliberately separate from list loading: a slow export must not make the
  // table look like it is reloading, and a list reload must not cancel a running export.
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState('');
  const [exportError, setExportError] = useState('');
  useEffect(() => {
    const sync = () => {
      const drawer = /^#transaction-history\/([A-Z_]+)\/([0-9a-f-]+)$/i.exec(window.location.hash);
      const trace = /^#transaction-trace\/([A-Z_]+)\/([0-9a-f-]+)$/i.exec(window.location.hash);
      const match = drawer ?? trace;
      setPage(Boolean(trace));
      setKey(match ? `${match[1]}/${match[2]}` : '');
    };
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  useEffect(() => {
    if (!allowed) return;
    let active = true;
    setLoading(true);
    setError('');
    setResult(null);
    const params = new URLSearchParams({
      ...query,
      limit: '20',
      cursor: cursors[cursors.length - 1],
    });
    ApiClient.get<Result>(`${endpoint}?${params}`)
      .then((r) => {
        if (
          !Array.isArray(r?.items) ||
          !r.items.every((x) => x.id && x.reference && /^\d+$/.test(x.amountMinor))
        )
          throw new Error('Invalid transaction history response');
        if (active) setResult(r);
      })
      .catch((e) => {
        if (active) setError(e.message || 'Unable to load history');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [allowed, query, cursors, revision]);
  useEffect(() => {
    setDetail(null);
    setDetailError('');
    if (!key || !allowed) return;
    // Arena 3 / B03: both reads are enforced before the detail read, not after rendering it.
    // A target whose type needs `ledger.view` is refused here, so a principal holding only one of
    // the two entitlements never sees the instruction's detail or a journal action.
    const [type] = key.split('/');
    const missing = missingHistoryScopes(type, scopes);
    if (missing.length) {
      setDetailError(`This funding instruction needs ${missing.join(' and ')} access to open.`);
      return;
    }
    let active = true;
    ApiClient.get<Row>(`${endpoint}/${key}`)
      .then((r) => {
        if (`${r.type}/${r.id}` !== key) throw new Error('Mismatched transaction');
        if (active) setDetail(r);
      })
      .catch((e) => {
        if (active) setDetailError(e.message || 'Transaction unavailable or outside your scope');
      });
    return () => {
      active = false;
    };
  }, [key, allowed, scopes]);
  const runExport = async () => {
    setExporting(true);
    setExportError('');
    setExportMessage('Preparing export… this can take a moment for a wide date range.');
    try {
      const file = await ApiClient.getFile(exportUrl(query));
      // The browser owns the save dialog; we only hand it a correctly named object URL.
      const objectUrl = URL.createObjectURL(file.blob);
      const anchor = window.document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = file.fileName;
      anchor.rel = 'noopener noreferrer';
      anchor.style.display = 'none';
      window.document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
      setExportMessage(
        file.rowCount === null
          ? `Exported ${file.fileName}.`
          : `Exported ${file.rowCount.toLocaleString('en-NG')} ${
              file.rowCount === 1 ? 'transaction' : 'transactions'
            } to ${file.fileName}. These are all records matching the applied filters, not just this page.`,
      );
    } catch (e) {
      setExportMessage('');
      // The server's message for a size refusal already tells the operator what to do.
      setExportError(
        (e as Error).message ||
          'Export failed. No file was produced. Try again, or narrow the date range.',
      );
    } finally {
      setExporting(false);
    }
  };

  if (!allowed)
    return (
      <div className="th-workspace" role="alert">
        Permission required: transaction.view. Contact your workforce administrator.
      </div>
    );
  const close = () => {
    window.location.hash = '';
    setKey('');
  };
  const detailBody = (
  detailError ? (
              <p role="alert">{detailError}</p>
            ) : !detail ? (
              <p role="status">Loading transaction details…</p>
            ) : detail.type === 'WALLET_TO_BANK' ? (
              /*
                Arena 3 / B11 usability slice. Wallet to Bank leads with the transfer type, the total
                debited and a plain-language status; raw ids and lifecycle codes move behind
                "Technical details". The journal affordance and its ledger.view gate are unchanged,
                and every other History type keeps the rendering below.
              */
              <WalletToBankDetail
                detail={detail}
                canViewLedger={canViewLedger}
                onOpenJournal={onOpenJournal}
              />
            ) : (
              <>
                {/*
                  F02 (approved frame `proposed/F02.png`). Summary first, then the recorded state, a
                  trace built only from recorded timestamps and flags, a no-replay statement, and
                  the raw identifiers in a labelled diagnostics disclosure. Maker and checker are
                  shown as roles: the History contract returns only principal identifiers, and no
                  display name exists in it, so none is invented here.
                */}
                <section className="th-trace-summary" aria-label="Recorded transaction">
                  <p className="th-muted">
                    {types[detail.type as keyof typeof types] || detail.type}
                  </p>
                  <h3>{detail.reference}</h3>
                  <span className={`th-status th-status--${detail.status.toLowerCase()}`}>
                    {detail.status.replaceAll('_', ' ')}
                  </span>
                </section>
                <section aria-label="Recorded details">
                  <h4>Recorded transaction</h4>
                  <dl>
                    {Object.entries({
                      Amount: formatFinancialAmount(detail.amountMinor, detail.currency),
                      Status: detail.status.replaceAll('_', ' '),
                      'Created · Lagos': date(detail.createdAt),
                      'Completed · Lagos': detail.completedAt
                        ? date(detail.completedAt)
                        : 'Not recorded',
                      Fee:
                        detail.feeMinor == null
                          ? 'Not recorded'
                          : formatFinancialAmount(detail.feeMinor, detail.currency),
                      VAT:
                        detail.vatMinor == null
                          ? 'Not recorded'
                          : formatFinancialAmount(detail.vatMinor, detail.currency),
                      Institution: detail.institutionId || 'Unattributed',
                      'Recorded maker': detail.investigation?.makerId
                        ? 'Recorded (identifier in diagnostics)'
                        : 'Not recorded',
                      'Recorded checker': detail.investigation?.checkerId
                        ? 'Recorded (identifier in diagnostics)'
                        : 'Not recorded',
                      ...(detail.investigation?.rejectionReason
                        ? { 'Rejection reason': detail.investigation.rejectionReason }
                        : {}),
                    }).map(([label, value]) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd>{value || 'Not recorded'}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
                <section aria-label="Trace events">
                  <h4>Trace events</h4>
                  <ol className="th-trace-events">
                    <li>
                      <strong>Request accepted</strong>
                      <span className="th-muted"> · {date(detail.createdAt)}</span>
                    </li>
                    {detail.investigation?.checkerId && (
                      <li>
                        <strong>Checker recorded</strong>
                        <span className="th-muted"> · time not recorded</span>
                      </li>
                    )}
                    {canViewLedger && detail.journals?.some(Boolean) && (
                      <li>
                        <strong>Posted</strong>
                        <span className="th-muted"> · journal linked by the service</span>
                      </li>
                    )}
                    {detail.investigation?.rejectionReason ? (
                      <li>
                        <strong>Rejected</strong>
                        <span className="th-muted"> · see rejection reason above</span>
                      </li>
                    ) : (
                      detail.completedAt && (
                        <li>
                          <strong>Completed</strong>
                          <span className="th-muted"> · {date(detail.completedAt)}</span>
                        </li>
                      )
                    )}
                  </ol>
                </section>
                <p role="note" className="th-no-replay">
                  <strong>No manual replay.</strong> This investigation screen is read-only. It does
                  not resubmit or re-execute the transaction.
                </p>
                <section aria-label="Receipt and ledger references">
                  <h4>Receipt &amp; ledger references</h4>
                  <p>
                    Reference: <code>{detail.reference}</code>
                  </p>
                  {canViewLedger && detail.journals ? (
                    detail.journals.filter(Boolean).length ? (
                      detail.journals.filter(Boolean).map((id) => (
                        <p key={id}>
                          <code>{id}</code>
                          {onOpenJournal && (
                            <button type="button" onClick={() => onOpenJournal(id!)}>
                              Open posted journal
                            </button>
                          )}
                        </p>
                      ))
                    ) : (
                      <p>No journal recorded.</p>
                    )
                  ) : (
                    <p>Ledger information requires ledger.view.</p>
                  )}
                </section>
                <details className="th-diagnostics">
                  <summary>Diagnostics · raw identifiers</summary>
                  <dl>
                    {Object.entries({
                      'Business transaction ID': detail.id,
                      'Maker principal': detail.investigation?.makerId,
                      'Checker principal': detail.investigation?.checkerId,
                      'Approval ID': detail.investigation?.approvalId,
                      'Agent ID': detail.investigation?.agentId,
                      'Customer ID': detail.investigation?.customerId,
                      Channel: detail.investigation?.channel,
                      'External reference': detail.investigation?.externalReference,
                      'Scope evidence ID': detail.investigation?.scopeEvidenceId,
                      'Scope captured': detail.investigation?.scopeCapturedAt,
                    }).map(([label, value]) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd>{value || 'Not recorded'}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
                <p className="th-muted">
                  A recorded lifecycle state is not proof of external settlement. Transfer codes
                  and security credentials are never displayed.
                </p>
              </>
            )
  );
  if (key && page)
    return (
      <div className="th-workspace">
        <section className="th-trace-page" aria-label="Transaction trace">
          <p className="th-muted">Finance / Transaction trace</p>
          <h1>Transaction trace</h1>
          <p className="th-muted">Read the recorded state before deciding who acts next.</p>
          <p>
            <button type="button" onClick={close}>
              Back to transaction history
            </button>
          </p>
          <div className="th-detail">{detailBody}</div>
        </section>
      </div>
    );
  return (
    <div className="th-workspace">
      {/*
        Breadcrumb only. This is NOT frame F01: F01 is the two-column "find the originating record /
        exact transaction lookup" surface, which is the trace screen reached with a transaction or
        customer context. Treating this list as F01 and copying its "no global listing promised"
        warning would have been false — `/internal/admin/transaction-history` is a real paginated
        read endpoint, so a filtered list genuinely exists and understating it would be its own kind
        of dishonesty. The name stays "Transaction history" because that is what it is.
      */}
      <PageHeader
        breadcrumb={['Finance', 'Transaction history']}
        eyebrow="MONEY MOVEMENT · READ ONLY"
        title="Transaction History"
        description="One history for business transactions. Investigate recorded activity without moving money."
        actions={
          <div className="th-actions">
            <button onClick={() => setRevision((x) => x + 1)}>Refresh history</button>
            <button
              className="th-primary"
              type="button"
              onClick={() => void runExport()}
              disabled={exporting}
              aria-describedby="th-export-note"
            >
              {exporting ? 'Exporting…' : 'Export CSV'}
            </button>
          </div>
        }
      />
      <div className="th-export" aria-live="polite">
        {exporting && (
          <p role="status" className="th-export-progress">
            <span className="th-spinner" aria-hidden="true" />
            {exportMessage}
          </p>
        )}
        {!exporting && exportMessage && (
          <p role="status" className="th-export-success">
            {exportMessage}
          </p>
        )}
        {exportError && (
          <div role="alert" className="th-export-error">
            <strong>Export CSV failed</strong>
            <p>{exportError}</p>
            <p className="th-muted">
              No file was produced. The export covers every record matching the applied filters,
              across all pages; if the result set is above the supported size, narrow the date range
              or add a product, status or reference filter.
            </p>
          </div>
        )}
        <p className="th-muted" id="th-export-note">
          Export CSV writes every record matching the applied filters — all pages, not just the page
          on screen — using the same Lagos date boundaries and institution scope as the list. Only
          CSV is supported.
        </p>
      </div>
      <p className="th-muted" role="note">
        Customer Funding includes pending and rejected requests with captured historical custody
        evidence. Requests without trustworthy institution evidence remain hidden from institution
        staff; platform funding is not institution funding.
      </p>
      <section className="th-card">
        <form
          aria-label="Transaction history filters"
          className="th-filters"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery({ ...draft });
            setCursors(['']);
          }}
        >
          <label>
            From date
            <input
              type="date"
              value={draft.from}
              onChange={(e) => setDraft({ ...draft, from: e.target.value })}
            />
          </label>
          <label>
            To date
            <input
              type="date"
              min={draft.from}
              value={draft.to}
              onChange={(e) => setDraft({ ...draft, to: e.target.value })}
            />
          </label>
          <label>
            Transaction type
            <select
              aria-label="Transaction type"
              value={draft.type}
              onChange={(e) => setDraft({ ...draft, type: e.target.value })}
            >
              <option value="">All supported types</option>
              {Object.entries(types).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            Status
            <select
              aria-label="Status"
              value={draft.status}
              onChange={(e) => setDraft({ ...draft, status: e.target.value })}
            >
              <option value="">All statuses</option>
              {[
                'PENDING',
                'PROCESSING',
                'COMPLETED',
                'FAILED',
                'UNKNOWN',
                'PENDING_RECOVERY',
                'CANCELLED',
                'UNCLAIMED',
                'CLAIMED',
                'EXPIRED',
                'POSTED',
                'REVERSED',
                'RESERVED',
                'SETTLED',
                'RELEASED',
                'APPROVED',
                'REJECTED',
                'EXECUTED',
                'CREDITED',
                'UNVERIFIED',
                'VERIFIED',
              ].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label className="th-reference">
            Exact reference
            <input
              placeholder="Enter a transaction reference"
              maxLength={255}
              value={draft.reference}
              onChange={(e) => setDraft({ ...draft, reference: e.target.value })}
            />
          </label>
          <button className="th-primary" type="submit">
            Apply filters
          </button>
          <button
            type="button"
            onClick={() => {
              setDraft(empty);
              setQuery(empty);
              setCursors(['']);
            }}
          >
            Reset
          </button>
        </form>
        <p className="th-muted">
          Dates include the entire selected day in Africa/Lagos (UTC+01:00). Reference search is
          exact. Only authorized institutions are included.
        </p>
      </section>
      <section className="th-card" aria-label="History results" aria-busy={loading}>
        <header className="th-results-heading">
          <h2>Transactions</h2>
          <span className="th-muted">Page {cursors.length} · newest first</span>
        </header>
        {loading ? (
          <LoadingState
            label="Loading scoped transaction history…"
            retainedContext={<span>The applied filters and institution scope remain in effect.</span>}
            rows={4}
          />
        ) : error ? (
          <ErrorState
            title="Transaction history could not be loaded"
            description={error}
            onRetry={() => setRevision((x) => x + 1)}
            retryLabel="Reload history"
          />
        ) : !result?.items.length ? (
          <EmptyState
            title="No matching transactions"
            description="The scoped history read succeeded and returned no records for the applied filters."
            appliedFilters={[
              ...(query.type ? [`Type: ${types[query.type as keyof typeof types] || 'selected'}`] : []),
              ...(query.status ? [`Status: ${query.status}`] : []),
              ...(query.reference ? ['Exact reference filter applied'] : []),
              ...(query.from || query.to ? ['Date range applied'] : []),
            ]}
            action={
              <button
                className="th-primary"
                type="button"
                onClick={() => {
                  setDraft(empty);
                  setQuery(empty);
                  setCursors(['']);
                }}
              >
                Reset filters
              </button>
            }
          />
        ) : (
          <div className="th-table" tabIndex={0} role="region" aria-label="Transaction results">
            <table>
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Created · Lagos</th>
                  <th>Amount</th>
                  <th>Fee</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((row) => (
                  <tr key={`${row.type}/${row.id}`}>
                    <td>
                      <code>{row.reference}</code>
                    </td>
                    <td>{types[row.type as keyof typeof types] || row.type}</td>
                    <td>
                      <span className={`th-status th-status--${row.status.toLowerCase()}`}>
                        {row.status.replaceAll('_', ' ')}
                      </span>
                    </td>
                    <td>{date(row.createdAt)}</td>
                    <td>{formatFinancialAmount(row.amountMinor, row.currency)}</td>
                    <td>
                      {row.feeMinor == null
                        ? 'Not recorded'
                        : formatFinancialAmount(row.feeMinor, row.currency)}
                    </td>
                    <td>
                      <a href={transactionDetailLink(row.type, row.id)}>View details</a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <footer className="th-pager">
          <button
            disabled={loading || cursors.length === 1}
            onClick={() => setCursors((c) => c.slice(0, -1))}
          >
            Previous
          </button>
          <button
            disabled={loading || !result?.nextCursor}
            onClick={() => setCursors((c) => [...c, result!.nextCursor!])}
          >
            Next
          </button>
        </footer>
      </section>
      {key && !page && (
        <WorkspaceDrawer label="Transaction details" onDismiss={close}>
          <div className="th-detail">
            <header className="th-results-heading">
              <div>
                <p className="th-muted">READ-ONLY INVESTIGATION</p>
                <h2>Transaction details</h2>
              </div>
              <div>
                <a href={transactionTraceLink(key.split('/')[0], key.split('/')[1])}>
                  Open full trace
                </a>{' '}
                <button onClick={close}>Close</button>
              </div>
            </header>
            {detailBody}
          </div>
        </WorkspaceDrawer>
      )}
    </div>
  );
}

/**
 * Wallet to Bank detail panel (Arena 3 / B11 usability slice).
 *
 * Reading order is the operator's question order: what kind of transfer is this, how much left the
 * wallet, and what does the recorded state actually mean. Identifiers, timestamps and provider
 * plumbing stay one click away in "Technical details" instead of competing with that answer.
 */
function WalletToBankDetail({
  detail,
  canViewLedger,
  onOpenJournal,
}: {
  detail: Row;
  canViewLedger: boolean;
  onOpenJournal?: (journalId: string) => void;
}) {
  const status = walletToBankStatusCopy(detail.status);
  // The headline is a debit only when the records substantiate one; otherwise it is the transfer
  // amount, said plainly. See walletToBankAmount() for the rule.
  const amount = walletToBankAmount(detail);
  const humanReadable = hasHumanReadableReference(detail.reference);
  const journals = (detail.journals ?? []).filter((id): id is string => !!id);
  const technical = walletToBankTechnicalRows(detail);
  return (
    <>
      <section className="th-w2b" data-testid="wallet-to-bank-summary">
        <h3 className="th-w2b-type" data-testid="wallet-to-bank-type">
          {types.WALLET_TO_BANK}
        </h3>
        {amount.minor != null && (
          <p className="th-w2b-total">
            <span className="th-w2b-total-label" data-testid="wallet-to-bank-amount-label">
              {amount.label}
            </span>
            <strong data-testid="wallet-to-bank-amount">
              {formatFinancialAmount(amount.minor, detail.currency)}
            </strong>
          </p>
        )}
        {amount.kind === 'TOTAL_DEBITED' && amount.transferAmountMinor != null && (
          <p className="th-muted th-w2b-breakdown" data-testid="wallet-to-bank-breakdown">
            Transfer amount {formatFinancialAmount(amount.transferAmountMinor, detail.currency)}
            {amount.chargesMinor != null &&
              !/^0+$/.test(amount.chargesMinor) &&
              ` · ${formatFinancialAmount(amount.chargesMinor, detail.currency)} fees and tax`}
          </p>
        )}
        {amount.kind === 'TRANSFER_AMOUNT' && amount.note && (
          <p className="th-muted th-w2b-breakdown" data-testid="wallet-to-bank-amount-note">
            {amount.note}
          </p>
        )}
        <p className="th-w2b-status" data-testid="wallet-to-bank-status">
          <span className={`th-status th-status--${detail.status.toLowerCase()}`}>
            {status.label}
          </span>{' '}
          <span>{status.explanation}</span>
        </p>
        <p className="th-muted th-w2b-when">
          Created {date(detail.createdAt)} · Completed{' '}
          {detail.completedAt ? date(detail.completedAt) : 'Not recorded'}
        </p>
      </section>
      <section className="th-w2b-reference" data-testid="wallet-to-bank-reference">
        <h4>Reference</h4>
        <p>
          <code>{detail.reference}</code>
        </p>
        {!humanReadable && (
          <p className="th-muted" data-testid="wallet-to-bank-reference-note">
            No human-readable reference was issued for this transfer, so the exact system reference
            is shown. Give this value to support, or paste it into “Exact reference” to find this
            record again.
          </p>
        )}
      </section>
      <details className="th-technical" data-testid="wallet-to-bank-technical">
        <summary>Technical details</summary>
        <dl>
          {technical.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      </details>
      <h4>Ledger</h4>
      {canViewLedger && detail.journals ? (
        journals.length ? (
          journals.map((id, index) => (
            <p className="th-w2b-journal" key={id} data-testid="wallet-to-bank-journal">
              <span>{index === 0 ? 'Reservation journal' : 'Settlement journal'}</span>{' '}
              {onOpenJournal && (
                <button type="button" onClick={() => onOpenJournal(id)}>
                  Open journal
                </button>
              )}
            </p>
          ))
        ) : (
          <p>No journal recorded.</p>
        )
      ) : (
        <p>Ledger information requires ledger.view.</p>
      )}
      <p className="th-muted">
        A recorded lifecycle state is not proof of external settlement. Reserving funds does not
        mean the bank transfer completed. Transfer codes and security credentials are never
        displayed.
      </p>
    </>
  );
}
