import { shortReference } from '../../utils/short-reference';
import React, { useEffect, useState } from 'react';
import { movementTone, plainWords } from '../../utils/plain-words';
import { Button, PageHeader } from '../../design-system/primitives';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../design-system/workflow-states';
import { WorkspaceDrawer } from '../../design-system/WorkspaceDrawer';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { formatFinancialAmount } from '../../utils/financial-display';
import { nairaInputToMinor } from '../../utils/operator-display';
import { lagosDateTime } from '../../utils/display-time';
import { walletToBankAmount, walletToBankStatusCopy } from './wallet-to-bank-presentation';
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
  /** Who paid and who received, when the role may see customers. */
  from?: Party | null;
  to?: Party | null;
};
type Party = { name: string; detail: string | null };
type Result = { items: Row[]; nextCursor: string | null };
const empty = {
  from: '',
  to: '',
  type: '',
  status: '',
  reference: '',
  customer: '',
  direction: '',
  minAmount: '',
  maxAmount: '',
  account: '',
};
const date = lagosDateTime;
/**
 * The two ends of a payment. Money that starts or ends outside a wallet still has a source and a
 * destination, so it is named instead of left blank.
 */
const OUTSIDE: Record<string, { from?: Party; to?: Party }> = {
  BANK_TO_WALLET: { from: { name: 'Bank transfer', detail: 'From another bank' } },
  CUSTOMER_FUNDING: { from: { name: 'MonieNaija', detail: 'Wallet funding' } },
  AGENT_FUNDING: { from: { name: 'MonieNaija', detail: 'Agent funding' } },
  AGENT_DEFUNDING: { to: { name: 'MonieNaija', detail: 'Taken back from agent' } },
};
const ends = (row: Row) => ({
  from: row.from ?? OUTSIDE[row.type]?.from ?? null,
  to: row.to ?? OUTSIDE[row.type]?.to ?? null,
});
const PartyCell: React.FC<{ party: Party | null }> = ({ party }) =>
  party ? (
    <>
      <strong>{party.name}</strong>
      {party.detail ? <small>{party.detail}</small> : null}
    </>
  ) : (
    <span className="th-muted">Not recorded</span>
  );
const endpoint = '/internal/admin/transaction-history';
const FILTERS = [
  'from',
  'to',
  'type',
  'status',
  'reference',
  'customer',
  'direction',
  'minAmount',
  'maxAmount',
  'account',
] as const;
/** Naira as typed ("5,000" or "5000.50") in the kobo the server compares. */
function kobo(naira: string): string {
  const parsed = nairaInputToMinor(naira);
  return 'minorUnits' in parsed ? parsed.minorUnits : '';
}
/** Only the filters in use, with amounts in kobo. The list and the download share this. */
function searchParams(query: Partial<typeof empty>): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of FILTERS) {
    const value = query[key]?.trim();
    if (!value) continue;
    if (key === 'direction' && !query.customer) continue;
    params.set(key, key === 'minAmount' || key === 'maxAmount' ? kobo(value) : value);
  }
  return params;
}
const lagosDay = (daysAgo = 0) =>
  new Date(Date.now() - daysAgo * 86_400_000).toLocaleDateString('en-CA', {
    timeZone: 'Africa/Lagos',
  });
const RANGES: Array<{ label: string; range: () => { from: string; to: string } }> = [
  { label: 'Today', range: () => ({ from: lagosDay(), to: lagosDay() }) },
  { label: 'Yesterday', range: () => ({ from: lagosDay(1), to: lagosDay(1) }) },
  { label: 'Last 7 days', range: () => ({ from: lagosDay(6), to: lagosDay() }) },
  { label: 'This month', range: () => ({ from: `${lagosDay().slice(0, 8)}01`, to: lagosDay() }) },
];
const STATUSES = [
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
];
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
export function exportUrl(query: Partial<typeof empty>) {
  const qs = searchParams(query).toString();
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
  const [detailDenied, setDetailDenied] = useState('');
  const [detailRevision, setDetailRevision] = useState(0);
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
    const params = searchParams(query);
    params.set('limit', '20');
    params.set('cursor', cursors[cursors.length - 1]);
    ApiClient.get<Result>(`${endpoint}?${params}`)
      .then((r) => {
        if (
          !Array.isArray(r?.items) ||
          !r.items.every((x) => x.id && x.reference && /^\d+$/.test(x.amountMinor))
        )
          throw new Error('The transactions could not be read');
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
    setDetailDenied('');
    if (!key || !allowed) return;
    // Arena 3 / B03: both reads are enforced before the detail read, not after rendering it.
    // A target whose type needs `ledger.view` is refused here, so a principal holding only one of
    // the two entitlements never sees the instruction's detail or a journal action.
    const [type] = key.split('/');
    const missing = missingHistoryScopes(type, scopes);
    if (missing.length) {
      setDetailDenied(`This funding instruction needs ${missing.join(' and ')} access to open.`);
      return;
    }
    let active = true;
    ApiClient.get<Row>(`${endpoint}/${key}`)
      .then((r) => {
        if (`${r.type}/${r.id}` !== key) throw new Error('This is not the same transaction');
        if (active) setDetail(r);
      })
      .catch((e) => {
        if (active) setDetailError(e.message || 'This transaction is not available to you');
      });
    return () => {
      active = false;
    };
  }, [key, allowed, scopes, detailRevision]);
  const canSearchCustomers = scopes.includes('customer.view');
  const [problem, setProblem] = useState('');
  const search = (next: typeof empty) => {
    for (const [label, value] of [
      ['lowest', next.minAmount],
      ['highest', next.maxAmount],
    ]) {
      if (value.trim() && !kobo(value)) {
        setProblem(`Enter the ${label} amount in naira, for example 5000.`);
        return;
      }
    }
    if (next.from && next.to && next.from > next.to) {
      setProblem('The from date must be before the to date.');
      return;
    }
    setProblem('');
    setQuery({
      ...next,
      reference: next.reference.trim().toUpperCase(),
      customer: next.customer.trim(),
    });
    setCursors(['']);
  };
  const clearFilters = () => {
    setProblem('');
    setDraft(empty);
    setQuery(empty);
    setCursors(['']);
  };
  const runExport = async () => {
    setExporting(true);
    setExportError('');
    setExportMessage('Preparing your file. A long date range can take a minute.');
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
          ? `Downloaded ${file.fileName}.`
          : `Downloaded ${file.rowCount.toLocaleString('en-NG')} ${
              file.rowCount === 1 ? 'transaction' : 'transactions'
            } as ${file.fileName}.`,
      );
    } catch (e) {
      setExportMessage('');
      // The server's message for a size refusal already tells the operator what to do.
      setExportError((e as Error).message || 'Try again, or choose a shorter date range.');
    } finally {
      setExporting(false);
    }
  };

  if (!allowed)
    return (
      <div className="th-workspace">
        <DeniedState
          description="Your role cannot see transactions."
          requiredFunction="transaction.view"
        />
      </div>
    );
  const close = () => {
    window.location.hash = '';
    setKey('');
  };
  const detailBody = detailDenied ? (
    <DeniedState description={detailDenied} />
  ) : detailError ? (
    <ErrorState
      title="Transaction details could not be loaded"
      description={detailError}
      onRetry={() => setDetailRevision((value) => value + 1)}
      retryLabel="Reload transaction details"
    />
  ) : !detail ? (
    <LoadingState label="Loading transaction details…" rows={3} />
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
      <TransactionSummary detail={detail} />
      <dl className="th-facts">
        {facts(detail).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <JournalLinks detail={detail} canViewLedger={canViewLedger} onOpenJournal={onOpenJournal} />
    </>
  );
  if (key && page)
    return (
      <div className="th-workspace">
        <PageHeader
          breadcrumb={['Transactions', shortReference(detail?.reference) || 'Transaction']}
          title="Transaction"
          actions={
            <Button variant="secondary" onClick={close}>
              Back to transactions
            </Button>
          }
        />
        <section className="th-card" aria-label="Transaction">
          <div className="th-detail">{detailBody}</div>
        </section>
      </div>
    );
  return (
    <div className="th-workspace">
      <PageHeader
        breadcrumb={['Transactions', 'All transactions']}
        title="Transactions"
        description="Find a payment by customer, phone number or reference."
        actions={
          <div className="th-actions">
            <Button variant="secondary" onClick={() => setRevision((x) => x + 1)}>
              Refresh
            </Button>
            <Button variant="secondary" onClick={() => void runExport()} disabled={exporting}>
              {exporting ? 'Preparing…' : 'Download as spreadsheet'}
            </Button>
          </div>
        }
      />
      <div aria-live="polite">
        {(exporting || exportMessage) && !exportError ? (
          <p role="status" className="th-export-message">
            {exportMessage}
          </p>
        ) : null}
        {exportError ? (
          <ErrorState
            title="The download did not work"
            description={`${exportError} No file was made.`}
          />
        ) : null}
      </div>
      <form
        aria-label="Find transactions"
        className="th-search"
        onSubmit={(e) => {
          e.preventDefault();
          search(draft);
        }}
      >
        {canSearchCustomers ? (
          <label className="th-search__wide">
            Customer
            <input
              type="search"
              placeholder="Phone number or name"
              maxLength={160}
              value={draft.customer}
              onChange={(e) => setDraft({ ...draft, customer: e.target.value })}
            />
          </label>
        ) : null}
        <label>
          Reference
          <input
            type="search"
            placeholder="For example 000108"
            maxLength={255}
            value={draft.reference}
            onChange={(e) => setDraft({ ...draft, reference: e.target.value })}
          />
        </label>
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
          Type
          <select value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
            <option value="">All types</option>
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
            value={draft.status}
            onChange={(e) => setDraft({ ...draft, status: e.target.value })}
          >
            <option value="">All statuses</option>
            {STATUSES.map((v) => (
              <option key={v} value={v}>
                {plainWords(v)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Lowest amount
          <input
            inputMode="decimal"
            placeholder="₦"
            value={draft.minAmount}
            onChange={(e) => setDraft({ ...draft, minAmount: e.target.value })}
          />
        </label>
        <label>
          Highest amount
          <input
            inputMode="decimal"
            placeholder="₦"
            value={draft.maxAmount}
            onChange={(e) => setDraft({ ...draft, maxAmount: e.target.value })}
          />
        </label>
        <label>
          Sent to bank account
          <input
            inputMode="numeric"
            placeholder="Account number"
            maxLength={12}
            value={draft.account}
            onChange={(e) => setDraft({ ...draft, account: e.target.value })}
          />
        </label>
        {canSearchCustomers ? (
          <label>
            Money in or out
            <select
              value={draft.direction}
              disabled={!draft.customer.trim()}
              title={draft.customer.trim() ? undefined : 'Enter a customer first'}
              onChange={(e) => setDraft({ ...draft, direction: e.target.value })}
            >
              <option value="">Both</option>
              <option value="IN">Money in</option>
              <option value="OUT">Money out</option>
            </select>
          </label>
        ) : null}
        <div className="th-search__ranges" role="group" aria-label="Quick dates">
          {RANGES.map(({ label, range }) => {
            const dates = range();
            const active = query.from === dates.from && query.to === dates.to;
            return (
              <button
                key={label}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  const next = { ...draft, ...(active ? { from: '', to: '' } : dates) };
                  setDraft(next);
                  search(next);
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
        <div className="th-search__actions">
          <Button type="submit" variant="primary">
            Search
          </Button>
          {Object.values(query).some(Boolean) || Object.values(draft).some(Boolean) ? (
            <Button type="button" variant="secondary" onClick={clearFilters}>
              Clear
            </Button>
          ) : null}
        </div>
        {problem ? (
          <p className="th-search__problem" role="alert">
            {problem}
          </p>
        ) : null}
      </form>
      <section className="th-card" aria-label="History results" aria-busy={loading}>
        <header className="th-results-heading">
          <h2>{Object.values(query).some(Boolean) ? 'Search results' : 'Latest transactions'}</h2>
          {cursors.length > 1 ? <span className="th-muted">Page {cursors.length}</span> : null}
        </header>
        {loading ? (
          <LoadingState label="Loading transactions…" rows={4} />
        ) : error ? (
          <ErrorState
            title="Transactions could not be loaded"
            description={error}
            onRetry={() => setRevision((x) => x + 1)}
            retryLabel="Try again"
          />
        ) : !result?.items.length ? (
          <EmptyState
            title="No transactions found"
            description="Check the phone number, name or reference, or clear the search."
            action={
              <Button variant="secondary" onClick={clearFilters}>
                Clear search
              </Button>
            }
          />
        ) : (
          <div className="th-table" tabIndex={0} role="region" aria-label="Transaction results">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  {canSearchCustomers ? (
                    <>
                      <th>From</th>
                      <th>To</th>
                    </>
                  ) : null}
                  <th>Type</th>
                  <th>Reference</th>
                  <th className="th-amount">Amount</th>
                  <th>Status</th>
                  <th>
                    <span className="mn-visually-hidden">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((row) => (
                  <tr key={`${row.type}/${row.id}`}>
                    <td className="th-date">{date(row.createdAt)}</td>
                    {canSearchCustomers ? (
                      <>
                        <td>
                          <PartyCell party={ends(row).from} />
                        </td>
                        <td>
                          <PartyCell party={ends(row).to} />
                        </td>
                      </>
                    ) : null}
                    <td>{types[row.type as keyof typeof types] || plainWords(row.type)}</td>
                    <td>
                      <code>{shortReference(row.reference)}</code>
                    </td>
                    <td className="th-amount">
                      <strong>{formatFinancialAmount(row.amountMinor, row.currency)}</strong>
                      {row.feeMinor && !/^0+$/.test(row.feeMinor) ? (
                        <small>+ {formatFinancialAmount(row.feeMinor, row.currency)} fee</small>
                      ) : null}
                    </td>
                    <td>
                      <span
                        className={`th-status th-status--${row.status.toLowerCase()} th-tone--${movementTone(row.status)}`}
                      >
                        {plainWords(row.status)}
                      </span>
                    </td>
                    <td className="th-open">
                      <a
                        href={transactionDetailLink(row.type, row.id)}
                        aria-label={`Open ${shortReference(row.reference)}`}
                      >
                        Open
                      </a>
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
              <h2>Transaction</h2>
              <Button variant="secondary" size="sm" onClick={close}>
                Close
              </Button>
            </header>
            {detailBody}
          </div>
        </WorkspaceDrawer>
      )}
    </div>
  );
}

const TITLES: Record<string, string> = {
  failed: 'This payment did not go through.',
  suspended: 'This payment did not go through.',
};

/** What was sent, by whom, and whether it worked: the three things a caller asks about first. */
function TransactionSummary({ detail, note }: { detail: Row; note?: string }) {
  const { from, to } = ends(detail);
  const amount =
    detail.type === 'WALLET_TO_BANK'
      ? walletToBankAmount(detail)
      : { minor: detail.amountMinor, kind: 'AMOUNT' as const };
  return (
    <section className="th-summary" aria-label="Summary">
      <p className="th-summary__type">
        {types[detail.type as keyof typeof types] || plainWords(detail.type)}
      </p>
      <p className="th-summary__amount">
        {formatFinancialAmount(amount.minor ?? detail.amountMinor, detail.currency)}
      </p>
      {from || to ? (
        <div className="th-summary__ends">
          <div>
            <span>From</span>
            <PartyCell party={from} />
          </div>
          <span aria-hidden="true">→</span>
          <div>
            <span>To</span>
            <PartyCell party={to} />
          </div>
        </div>
      ) : null}
      <span
        className={`th-status th-status--${detail.status.toLowerCase()} th-tone--${movementTone(detail.status)}`}
      >
        {plainWords(detail.status)}
      </span>
      {(note ?? TITLES[movementTone(detail.status)]) ? (
        <p className="th-muted">{note ?? TITLES[movementTone(detail.status)]}</p>
      ) : null}
    </section>
  );
}

function facts(detail: Row): Array<[string, string]> {
  const money = (minor: string | null | undefined) =>
    minor && !/^0+$/.test(minor) ? formatFinancialAmount(minor, detail.currency) : null;
  const reason = detail.investigation?.rejectionReason ?? detail.investigation?.failureMessage;
  const rows: Array<[string, string | null | undefined]> = [
    ['Reference', shortReference(detail.reference)],
    ['Fee', money(detail.feeMinor)],
    ['VAT', money(detail.vatMinor)],
    ['Started', date(detail.createdAt)],
    ['Finished', detail.completedAt ? date(detail.completedAt) : null],
    ['Reason', reason],
    ['Bank reference', detail.investigation?.externalReference],
    [
      'Paid through',
      detail.investigation?.channel ? plainWords(detail.investigation.channel) : null,
    ],
  ];
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}

/** Accounting entries, for staff who may read the ledger. */
function JournalLinks({
  detail,
  canViewLedger,
  onOpenJournal,
}: {
  detail: Row;
  canViewLedger: boolean;
  onOpenJournal?: (journalId: string) => void;
}) {
  const journals = (detail.journals ?? []).filter((id): id is string => Boolean(id));
  if (!canViewLedger || !onOpenJournal || journals.length === 0) return null;
  return (
    <div className="th-journals">
      {journals.map((id, index) => (
        <Button key={id} variant="secondary" size="sm" onClick={() => onOpenJournal(id)}>
          {journals.length === 1
            ? 'See accounting entry'
            : `See accounting entry ${index + 1} of ${journals.length}`}
        </Button>
      ))}
    </div>
  );
}

/** Wallet to bank: the same summary, with the fee split out and the bank's own state in words. */
function WalletToBankDetail({
  detail,
  canViewLedger,
  onOpenJournal,
}: {
  detail: Row;
  canViewLedger: boolean;
  onOpenJournal?: (journalId: string) => void;
}) {
  const amount = walletToBankAmount(detail);
  const rows = facts(detail);
  if (amount.kind === 'TOTAL_DEBITED' && amount.transferAmountMinor != null) {
    rows.splice(1, 0, [
      'Sent to the bank',
      formatFinancialAmount(amount.transferAmountMinor, detail.currency),
    ]);
  }
  const bank = detail.investigation?.operationReference;
  if (bank && bank !== detail.reference) rows.push(['Bank operation', bank]);
  return (
    <>
      <TransactionSummary
        detail={detail}
        note={walletToBankStatusCopy(detail.status).explanation}
      />
      <dl className="th-facts">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <JournalLinks detail={detail} canViewLedger={canViewLedger} onOpenJournal={onOpenJournal} />
    </>
  );
}
